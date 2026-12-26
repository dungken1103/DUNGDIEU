import type { CatalogObject } from '../../types/transaction';

/** Một dòng "Danh sách hàng hóa, dịch vụ" của công ty. */
export interface CatalogItem { code: string; name: string; unit: string; altUnit: string }
export type Row = Record<string, string | number | null>;

export interface MatchResult {
  rows: Row[];
  /** Số dòng đã gán mã theo danh mục / số dòng phải tạo mã mới. */
  stats: { supplierFound: number; supplierNew: number; itemFound: number; itemNew: number; unitMismatch: number };
}

/** Tên so khớp không phân biệt hoa thường, dấu và dấu câu: "Áp-tô-mát  ABN" = "ap to mat abn". */
export const plain = (text: unknown) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const digits = (text: unknown) => String(text ?? '').replace(/\D/g, '');

const NEW_PREFIX = 'VT_';
/** Tên đối tượng khách lẻ (đã qua `plain`). */
const RETAIL = /nguoi tieu dung|khach (hang )?(le|vang lai)\b|khong lay hoa don/;
const PLACEHOLDER = /chưa có chi tiết hàng/i;

/** Mã mới "VT_01", "VT_02"… bỏ qua mã đã có trong danh mục (không phân biệt hoa thường). */
function codeAllocator(used: Set<string>) {
  let next = 1;
  return () => {
    for (;;) {
      const code = `${NEW_PREFIX}${String(next).padStart(2, '0')}`;
      next += 1;
      if (!used.has(code.toUpperCase())) {
        used.add(code.toUpperCase());
        return code;
      }
    }
  };
}

/**
 * Gán mã đối tượng và mã hàng cho các dòng chứng từ mua hàng theo danh mục của công ty:
 * - Nhà cung cấp: khớp theo MST trong danh sách nhà cung cấp (rồi danh sách khách hàng); không có thì mã mới = MST.
 * - Hàng hóa: khớp khi trùng tên và trùng ĐVT chính (hoặc ĐVT chuyển đổi); không có thì mã mới VT_01, VT_02… (không trùng mã đã có).
 *   Trùng tên nhưng khác ĐVT: vẫn tạo mã mới, ghi chú dòng đó để kế toán xem.
 * Không có danh mục hàng hóa (chưa nhập file) thì giữ nguyên cột mã hàng như hóa đơn.
 */
export function applyCatalog(rows: Row[], suppliers: CatalogObject[], customers: CatalogObject[], items: CatalogItem[]): MatchResult {
  return matchCatalog(rows, [suppliers, customers], items, 'supplierCode', 'catalogNewSupplier');
}

export interface SalesMatchResult {
  rows: Row[];
  stats: { customerFound: number; customerNew: number; itemFound: number; itemNew: number; unitMismatch: number };
}

/**
 * Như applyCatalog, cho chứng từ bán hàng. Mã khách hàng tra trong danh sách khách hàng (rồi nhà cung cấp) theo:
 * MST người mua → số CCCD của người mua (khách cá nhân: hóa đơn để CCCD ở ô riêng; danh sách khách hàng AMIS ghi CCCD ở cột
 * Mã số thuế) → mã khách hàng in trên hóa đơn trùng một mã trong danh mục. Không có thì mã mới = MST, không có MST thì = CCCD;
 * người mua không có cả hai (khách lẻ) giữ nguyên mã đang có. Mã hàng giống chiều mua vào.
 */
export function applySalesCatalog(rows: Row[], customers: CatalogObject[], suppliers: CatalogObject[], items: CatalogItem[]): SalesMatchResult {
  const { rows: matched, stats } = matchCatalog(rows, [customers, suppliers], items, 'customerCode', 'catalogNewCustomer', { idKey: 'buyerIdNumber', ownCodeKey: 'invoiceBuyerCode' });
  return { rows: matched, stats: { customerFound: stats.supplierFound, customerNew: stats.supplierNew, itemFound: stats.itemFound, itemNew: stats.itemNew, unitMismatch: stats.unitMismatch } };
}

function matchCatalog(rows: Row[], parties: CatalogObject[][], items: CatalogItem[], partyKey: string, partyFlag: string,
  extra: { idKey?: string; ownCodeKey?: string } = {}): MatchResult {
  const stats = { supplierFound: 0, supplierNew: 0, itemFound: 0, itemNew: 0, unitMismatch: 0 };
  const byTax = new Map<string, string>();
  const byCode = new Map<string, string>();
  for (const list of parties) {
    for (const object of list) {
      const tax = digits(object.taxCode) || digits(object.code);
      if (tax.length >= 10 && !byTax.has(tax)) byTax.set(tax, object.code);
      const code = object.code.trim().toUpperCase();
      if (code && !byCode.has(code)) byCode.set(code, object.code);
    }
  }

  const byName = new Map<string, CatalogItem[]>();
  for (const item of items) {
    const key = plain(item.name);
    byName.set(key, [...(byName.get(key) || []), item]);
  }
  const allocate = codeAllocator(new Set(items.map((item) => item.code.trim().toUpperCase())));
  const created = new Map<string, string>();

  // Đối tượng khách lẻ trong danh mục ("Bán cho người tiêu dùng", "Khách lẻ"…): chỉ dùng khi danh mục có đúng một đối tượng như vậy.
  const retail = extra.idKey ? parties[0].filter((object) => RETAIL.test(plain(object.name))) : [];
  const retailCode = retail.length === 1 ? retail[0].code : '';

  const result = rows.map((source): Row => {
    const row: Row = { ...source };
    delete row[partyFlag];
    delete row.catalogNewItem;
    delete row.catalogNote;

    const tax = digits(row.taxCode);
    const idNumber = extra.idKey ? digits(row[extra.idKey]) : '';
    const ownCode = extra.ownCodeKey ? String(row[extra.ownCodeKey] || '').trim().toUpperCase() : '';
    const code = (tax && byTax.get(tax)) || (idNumber.length >= 9 && byTax.get(idNumber)) || (ownCode && byCode.get(ownCode)) || '';
    if (code) {
      row[partyKey] = code;
      stats.supplierFound += 1;
    } else if (tax || idNumber.length >= 9) {
      row[partyKey] = tax ? String(row.taxCode || '').trim() : idNumber;
      row[partyFlag] = 1;
      stats.supplierNew += 1;
    } else if (retailCode && !String(row[partyKey] || '').trim()) {
      // Người mua không có MST, CCCD, mã (khách lẻ) → mã khách lẻ của danh mục.
      row[partyKey] = retailCode;
      stats.supplierFound += 1;
    }

    if (items.length && !PLACEHOLDER.test(String(row.itemName || '')) && String(row.itemName || '').trim()) {
      const unit = plain(row.unit);
      const sameName = byName.get(plain(row.itemName)) || [];
      const hit = sameName.find((item) => plain(item.unit) === unit || (!!item.altUnit && plain(item.altUnit) === unit));
      if (hit) {
        row.itemCode = hit.code;
        stats.itemFound += 1;
      } else {
        const key = `${plain(row.itemName)}|${unit}`;
        if (!created.has(key)) created.set(key, allocate());
        row.itemCode = created.get(key)!;
        row.catalogNewItem = 1;
        stats.itemNew += 1;
        if (sameName.length) {
          const first = sameName[0];
          row.catalogNote = `Hàng "${row.itemName}" đã có trong kho (mã ${first.code}, ĐVT ${first.unit || '(trống)'}) nhưng đơn vị tính trên hóa đơn (${row.unit || 'trống'}) không giống`;
          stats.unitMismatch += 1;
        }
      }
    }
    return row;
  });
  return { rows: result, stats };
}

/** Nhà cung cấp / hàng hóa mới trong bảng hiện tại (theo mã và tên đang hiện, nên sửa tay vẫn được tính). */
export function newEntries(rows: Row[]) {
  const suppliers = new Map<string, { code: string; name: string; address: string; taxCode: string }>();
  const items = new Map<string, { code: string; name: string; unit: string; property: string; vatRate: number | null }>();
  for (const row of rows) {
    if (row.catalogNewSupplier && row.supplierCode && !suppliers.has(String(row.supplierCode))) {
      suppliers.set(String(row.supplierCode), { code: String(row.supplierCode), name: String(row.supplierName || ''), address: String(row.address || ''), taxCode: String(row.taxCode || '') });
    }
    if (row.catalogNewItem && row.itemCode && !items.has(String(row.itemCode))) {
      const unit = String(row.unit || '');
      items.set(String(row.itemCode), { code: String(row.itemCode), name: String(row.itemName || ''), unit, property: unit ? 'Hàng hóa' : 'Dịch vụ', vatRate: typeof row.vatRate === 'number' ? row.vatRate : null });
    }
  }
  const customers = new Map<string, { code: string; name: string; address: string; taxCode: string; idNumber: string }>();
  for (const row of rows) {
    if (row.catalogNewCustomer && row.customerCode && !customers.has(String(row.customerCode))) {
      customers.set(String(row.customerCode), {
        code: String(row.customerCode), name: String(row.customerName || ''), address: String(row.address || ''),
        taxCode: String(row.taxCode || ''), idNumber: String(row.buyerIdNumber || ''),
      });
    }
  }
  const notes = [...new Set(rows.map((row) => String(row.catalogNote || '')).filter(Boolean))];
  return { suppliers: [...suppliers.values()], customers: [...customers.values()], items: [...items.values()], notes };
}
