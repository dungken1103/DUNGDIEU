import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, RefreshCw, Upload } from 'lucide-react';
import { api, downloadFile, errorMessage } from '../../lib/core/api';
import type { Company } from '../../types/transaction';
import { Editable } from '../statement/TransactionTable';
import { VoucherTable } from './VoucherTable';
import { applyCatalog, newEntries, type MatchResult } from '../../lib/invoice/catalogMatch';
import {
  AMIS_COLUMNS, ASP_COLUMNS, DETAIL_COLUMNS, SME_NO_STOCK_COLUMNS, SME_STOCK_COLUMNS, SUMMARY_COLUMNS, type PurchaseColumn,
} from '../../lib/invoice/purchaseColumns';

type Row = Record<string, string | number | null>;
type Tab = 'summary' | 'detail' | 'ASP' | 'AMIS' | 'SME';

interface Options {
  purchaseType: string;
  expenseAccount: string;
  warehouse: string;
  purchaseGroup: string;
  numberPrefix: string;
  noStockPrefix: string;
  startNumber: string;
}

const STOCK = 'Mua hàng trong nước nhập kho';
const NO_STOCK = 'Mua hàng trong nước không qua kho';
const ALL = 'Tất cả';
/** Nhập kho luôn về TK 156 (Hàng hóa) — cố định; không qua kho thì tùy hóa đơn nên để nhập (user chốt 07/12/2026). */
const STOCK_ACCOUNT = '156';
const KEY = 'soSach.purchaseVoucher.v3';
const DEFAULTS: Options = { purchaseType: ALL, expenseAccount: '', warehouse: '', purchaseGroup: '1', numberPrefix: 'NK', noStockPrefix: 'MH', startNumber: '1' };
const TABS: { id: Tab; label: string }[] = [
  { id: 'summary', label: 'Tổng hợp' }, { id: 'detail', label: 'Chi tiết' }, { id: 'ASP', label: 'ASP' }, { id: 'AMIS', label: 'AMIS' }, { id: 'SME', label: 'SME' },
];

const saved = (): Options => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULTS; }
};

const groupKey = (row: Row) => `${row.taxCode}|${row.invoiceTemplate}${row.invoiceSeries}|${row.invoiceNo}`;
const isStock = (row: Row) => row.purchaseType === STOCK;
const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 });
const show = (value: string | number | null | undefined, type: PurchaseColumn['type']) =>
  type === 'number' ? (typeof value === 'number' ? numberFormat.format(value) : String(value ?? '')) : String(value ?? '');

/** "1.500.000" / "1500000" / "12,5" → số; trống → null; không đọc được → undefined (bỏ qua lần sửa). */
function parseNumber(text: string): number | null | undefined {
  const value = text.trim();
  if (!value) return null;
  const plain = value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : /^-?\d{1,3}(\.\d{3})+$/.test(value) ? value.replace(/\./g, '') : value;
  const number = Number(plain);
  return Number.isFinite(number) ? number : undefined;
}

/** Cùng hóa đơn dùng chung một số phiếu; nhập kho và không qua kho hai dãy số riêng, đánh lại liên tục theo thứ tự dòng. */
function renumber(rows: Row[], options: Options): Row[] {
  const start = Math.max(1, Math.floor(Number(options.startNumber) || 1));
  let stockNext = start;
  let noStockNext = start;
  const assigned = new Map<string, string>();
  return rows.map((row) => {
    const key = groupKey(row);
    let number = assigned.get(key);
    if (!number) {
      number = isStock(row) ? `${options.numberPrefix}${String(stockNext++).padStart(4, '0')}` : `${options.noStockPrefix}${String(noStockNext++).padStart(4, '0')}`;
      assigned.set(key, number);
    }
    return { ...row, receiptNo: isStock(row) ? number : '', voucherNo: isStock(row) ? '' : number };
  });
}

/** Chọn hóa đơn ASP/AMIS/SME và các tab xem trên cùng một bảng dòng: sửa ở tab nào thì các tab khác đổi theo. */
export function PurchaseVoucherPanel({ jobId, count, companyId }: { jobId: string; count: number; companyId: string }) {
  const [options, setOptions] = useState<Options>(saved);
  const [rows, setRows] = useState<Row[]>([]);
  const [tab, setTab] = useState<Tab>('summary');
  const [smeSide, setSmeSide] = useState<'stock' | 'noStock'>('stock');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [catalog, setCatalog] = useState<{ suppliers: number; customers: number; items: number } | null>(null);
  const [matchStats, setMatchStats] = useState<MatchResult['stats'] | null>(null);
  const [catalogFormat, setCatalogFormat] = useState<'ASP' | 'AMIS' | 'SME'>('ASP');
  const supplierInput = useRef<HTMLInputElement>(null);
  const customerInput = useRef<HTMLInputElement>(null);
  const itemInput = useRef<HTMLInputElement>(null);

  const set = (patch: Partial<Options>) => setOptions((current) => ({ ...current, ...patch }));
  const stockOption = options.purchaseType !== NO_STOCK;
  const noStockOption = options.purchaseType !== STOCK;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      try { localStorage.setItem(KEY, JSON.stringify(options)); } catch { /* bỏ qua */ }
      const supplierCodes: Record<string, string> = {};
      let company: Company | null = null;
      if (companyId) {
        const { data } = await api.get<Company>(`/companies/${companyId}`);
        company = data;
        setCatalog({ suppliers: data.suppliers.length, customers: data.customers.length, items: data.items?.length || 0 });
        for (const supplier of data.suppliers) {
          const tax = (supplier.taxCode || '').replace(/\D/g, '');
          if (tax && !supplierCodes[tax]) supplierCodes[tax] = supplier.code;
        }
        setNote(`Lấy mã nhà cung cấp theo MST từ danh mục (${Object.keys(supplierCodes).length} NCC có MST).`);
      } else {
        setNote('');
      }
      const { startNumber, ...rest } = options;
      const { data } = await api.post<{ rows: Row[] }>(`/tax-portal/sync/${jobId}/purchase-rows`, { ...rest, startNumber: Number(startNumber) || 1, supplierCodes });
      if (company) {
        // Mã nhà cung cấp theo MST và mã hàng theo tên + đơn vị tính từ danh mục; không thấy thì tạo mã mới.
        const matched = applyCatalog(data.rows, company.suppliers, company.customers, company.items || []);
        setRows(matched.rows);
        setMatchStats(matched.stats);
      } else {
        setRows(data.rows);
        setMatchStats(null);
      }
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tạo được bảng chứng từ mua hàng.'));
    } finally {
      setLoading(false);
    }
  }, [companyId, jobId, options]);

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Nạp danh sách nhà cung cấp / khách hàng / hàng hóa của công ty (cùng file xuất từ phần mềm kế toán) rồi tính lại mã. */
  const importCatalog = async (kind: 'suppliers' | 'customers' | 'items', file: File) => {
    if (!companyId) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      await api.post(kind === 'items' ? `/companies/${companyId}/catalog-items` : `/companies/${companyId}/catalog/${kind}`, form);
      await load();
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không nhập được file danh mục.'));
    } finally {
      setBusy(false);
    }
  };

  const catalogInput = (kind: 'suppliers' | 'customers' | 'items', ref: React.RefObject<HTMLInputElement>) => (
    <input ref={ref} className="hidden" type="file" accept=".xlsx,.xls" onChange={(event) => {
      const file = event.target.files?.[0];
      if (file) void importCatalog(kind, file);
      event.target.value = '';
    }} />
  );

  const fresh = useMemo(() => newEntries(rows), [rows]);

  const downloadNewCatalogs = () => run(async () => {
    await downloadFile('/export/catalog-templates', { format: catalogFormat, suppliers: fresh.suppliers, items: fresh.items }, `Danh_muc_moi_${catalogFormat}.zip`);
  }, 'Không tải được danh mục mới.');

  const patchRow = (target: Row, patch: Row) => setRows((current) => current.map((row) => (row === target ? { ...row, ...patch } : row)));
  const patchGroup = (key: string, patch: Row) => setRows((current) => current.map((row) => (groupKey(row) === key ? { ...row, ...patch } : row)));

  /** Đổi cả hóa đơn giữa nhập kho / không qua kho: TK Nợ, kho, số phiếu tự tính lại. */
  const setStock = (key: string, stock: boolean) => setRows((current) => renumber(current.map((row) => (groupKey(row) === key
    ? { ...row, purchaseType: stock ? STOCK : NO_STOCK, debitAccount: stock ? STOCK_ACCOUNT : options.expenseAccount, warehouse: stock ? options.warehouse : '' }
    : row)), options));

  const toValue = (column: PurchaseColumn, text: string): string | number | null | undefined => {
    if (column.type !== 'number') return text.trim();
    return parseNumber(text);
  };

  const cell = (column: PurchaseColumn, row: Row, onPatch: (patch: Row) => void, key: string, readOnly: string[]) => {
    if (readOnly.includes(column.key)) {
      return <td key={key} className={`text-slate-600 ${column.type === 'number' ? 'text-right' : ''}`}>{show(row[column.key], column.type)}</td>;
    }
    const isNewCode = (column.key === 'itemCode' && !!row.catalogNewItem) || (column.key === 'supplierCode' && !!row.catalogNewSupplier);
    const missing = (column.key === 'debitAccount' && !row.debitAccount) || isNewCode;
    return (
      <td key={key} className={column.type === 'number' ? 'text-right' : ''}>
        <Editable
          value={show(row[column.key], column.type)}
          align={column.type === 'number' ? 'right' : undefined}
          highlight={missing}
          placeholder={missing ? 'nhập TK' : '—'}
          onChange={(text) => {
            const value = toValue(column, text);
            if (value !== undefined) onPatch({ [column.key]: value });
          }}
        />
      </td>
    );
  };

  const stockSelect = (row: Row) => (
    <td key="stock-select" className="whitespace-nowrap">
      <select className="cell-select" value={isStock(row) ? 'stock' : 'noStock'} onChange={(event) => setStock(groupKey(row), event.target.value === 'stock')} title="Đổi cả hóa đơn: TK Nợ, kho và số phiếu tự tính lại">
        <option value="stock">Qua kho (nhập kho)</option>
        <option value="noStock">Không qua kho</option>
      </select>
    </td>
  );

  const summaryRows = useMemo<Row[]>(() => {
    const groups = new Map<string, Row>();
    for (const row of rows) {
      const key = groupKey(row);
      const current = groups.get(key);
      const amount = Number(row.amount) || 0;
      const vat = Number(row.vatAmount) || 0;
      if (current) {
        current.lineCount = Number(current.lineCount) + 1;
        current.amount = Number(current.amount) + amount;
        current.vatAmount = Number(current.vatAmount) + vat;
        current.total = Number(current.amount) + Number(current.vatAmount);
      } else {
        groups.set(key, { ...row, lineCount: 1, amount, vatAmount: vat, total: amount + vat });
      }
    }
    return [...groups.values()];
  }, [rows]);

  const stockRows = useMemo(() => rows.filter(isStock), [rows]);
  const noStockRows = useMemo(() => rows.filter((row) => !isStock(row)), [rows]);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (requestError) { setError(await errorMessage(requestError, fallback)); } finally { setBusy(false); }
  };

  const download = () => run(async () => {
    if (tab === 'summary') await downloadFile('/export/rows', { rows: summaryRows, columns: SUMMARY_COLUMNS.map((c) => ({ ...c, width: 18 })), sheetName: 'Tổng hợp', fileName: 'Mua_hang_tong_hop.xlsx' }, 'Mua_hang_tong_hop.xlsx');
    else if (tab === 'detail') await downloadFile('/export/rows', { rows, columns: DETAIL_COLUMNS.map((c) => ({ ...c, width: 18 })), sheetName: 'Chi tiết', fileName: 'Mua_hang_chi_tiet.xlsx' }, 'Mua_hang_chi_tiet.xlsx');
    else if (tab === 'SME') await downloadFile('/export/purchase-voucher-sme', { stockRows, noStockRows }, 'Mua_hang_trong_nuoc_SME.zip');
    else await downloadFile('/export/purchase-voucher', { rows, format: tab }, tab === 'AMIS' ? 'Mua_hang_trong_nuoc_AMIS.xlsx' : 'Mua_hang_trong_nuoc.xlsx');
  }, 'Không tải được file.');

  const downloadLabel = tab === 'summary' ? 'Tải Tổng hợp (.xlsx)' : tab === 'detail' ? 'Tải Chi tiết (.xlsx)' : tab === 'SME' ? 'Tải file SME (.zip: qua kho + không qua kho)' : `Tải file ${tab} (.xlsx)`;

  const field = (label: string, key: keyof Options, width = 'w-28', title?: string) => (
    <label className="flex flex-col gap-1 text-xs text-slate-600" title={title}>
      {label}
      <input className={`text-input ${width}`} value={options[key]} onChange={(event) => set({ [key]: event.target.value } as Partial<Options>)} />
    </label>
  );

  const table = (columns: PurchaseColumn[], data: Row[], patch: (row: Row) => (p: Row) => void, withSelect = true, keyPrefix = '', readOnly: string[] = []) => (
    <VoucherTable
      key={keyPrefix}
      columns={columns}
      data={data}
      renderCell={(column, row) => cell(column, row, patch(row), column.key, readOnly)}
      extraHeader={withSelect ? 'Qua kho?' : undefined}
      extraFilterKey="purchaseType"
      extraCell={withSelect ? stockSelect : undefined}
    />
  );

  const lineTable = (columns: PurchaseColumn[], keyPrefix: string) => table(columns, rows, (row) => (p) => patchRow(row, p), true, keyPrefix);

  return (
    <div className="px-5 pb-5">
      <div>
        <div>
          <p className="eyebrow">CHỨNG TỪ MUA HÀNG TRONG NƯỚC</p>
          <h2>{count} hóa đơn mua vào · {rows.length} dòng hàng</h2>
          <p className="muted mt-1">Bấm vào ô để sửa; sửa ở tab nào thì các tab khác đổi theo. Đổi "Qua kho?" thì TK Nợ, kho và số phiếu của cả hóa đơn tự tính lại (qua kho: TK {STOCK_ACCOUNT} cố định; không qua kho: TK chi phí tùy hóa đơn). Dưới 5 triệu: Tiền mặt (TK Có 1111); từ 5 triệu: Chưa thanh toán (TK Có 331). TK thuế GTGT 1331.</p>
          {!companyId && <p className="mt-1 text-sm font-medium text-amber-700">Chưa chọn công ty ở trang hóa đơn nên cột mã nhà cung cấp để trống.</p>}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Hình thức mua hàng ban đầu
          <select className="cell-select w-64" value={options.purchaseType} onChange={(event) => set({ purchaseType: event.target.value })}>
            <option>{ALL}</option>
            <option>{STOCK}</option>
            <option>{NO_STOCK}</option>
          </select>
        </label>
        {stockOption && (
          <div className="flex flex-col gap-1 text-xs text-slate-600">
            TK kho
            <span className="text-input flex w-20 items-center bg-slate-50 text-slate-500" title="Nhập kho luôn về TK 156 — cố định, không chọn được">{STOCK_ACCOUNT}</span>
          </div>
        )}
        {noStockOption && field('TK chi phí', 'expenseAccount', 'w-28', 'TK Nợ của chứng từ không qua kho; để trống thì điền ngay trên bảng')}
        {stockOption && field('Mã kho', 'warehouse')}
        {field('Nhóm HHDV mua vào', 'purchaseGroup')}
        {stockOption && field('Tiền tố phiếu nhập', 'numberPrefix', 'w-24')}
        {noStockOption && field('Tiền tố không qua kho', 'noStockPrefix', 'w-24')}
        {field('Số bắt đầu', 'startNumber', 'w-20')}
        <button className="button button-secondary" disabled={loading} onClick={() => void load()} title="Tính lại từ hóa đơn — mất các chỗ đã sửa" type="button">
          {loading ? <span className="spinner spinner-dark" /> : <RefreshCw size={15} />} Tạo lại bảng
        </button>
      </div>

      {companyId && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <span className="font-medium text-slate-700">Danh mục của công ty:</span>
          <button className="link-button" disabled={busy || loading} onClick={() => supplierInput.current?.click()} type="button"><Upload size={13} /> Nhà cung cấp ({catalog?.suppliers ?? 0})</button>
          <button className="link-button" disabled={busy || loading} onClick={() => itemInput.current?.click()} type="button"><Upload size={13} /> Hàng hóa, dịch vụ ({catalog?.items ?? 0})</button>
          <button className="link-button" disabled={busy || loading} onClick={() => customerInput.current?.click()} type="button" title="Khách hàng cũng được dùng để tìm mã khi nhà cung cấp đồng thời là khách"><Upload size={13} /> Khách hàng ({catalog?.customers ?? 0})</button>
          {catalogInput('suppliers', supplierInput)}{catalogInput('items', itemInput)}{catalogInput('customers', customerInput)}
          <span className="muted text-xs">Nhập file "Danh sách …" xuất từ phần mềm. Mã nhà cung cấp lấy theo MST; mã hàng lấy khi trùng tên và đơn vị tính; không có thì tạo mã mới (NCC = MST, hàng = VT_01, VT_02…).</span>
        </div>
      )}
      {matchStats && (
        <p className="muted mt-2 text-xs">
          Nhà cung cấp: {matchStats.supplierFound} dòng có mã trong danh mục, {matchStats.supplierNew} dòng mã mới (MST).
          {catalog && catalog.items > 0 ? ` Hàng hóa: ${matchStats.itemFound} dòng khớp danh mục, ${matchStats.itemNew} dòng mã mới VT_xx${matchStats.unitMismatch ? `, ${matchStats.unitMismatch} dòng trùng tên nhưng khác đơn vị tính` : ''}.` : ' Chưa nhập danh sách hàng hóa nên cột mã hàng giữ như hóa đơn.'}
          {' '}Ô mã mới được tô vàng.
        </p>
      )}
      {error && <div className="error-banner mt-3" role="alert">{error}</div>}
      {note && <p className="muted mt-2 text-xs">{note}</p>}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="tab-switch pill-tabs" role="tablist">
          {TABS.map((item) => (
            <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'tab-active' : ''} onClick={() => setTab(item.id)} type="button">{item.label}</button>
          ))}
        </div>
        <button className="button button-primary" disabled={busy || loading || !rows.length} onClick={() => void download()} type="button">
          {busy ? <span className="spinner" /> : <ArrowDownToLine size={15} />} {downloadLabel}
        </button>
      </div>

      {(fresh.suppliers.length > 0 || fresh.items.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span>Cần thêm vào phần mềm: <strong>{fresh.suppliers.length}</strong> nhà cung cấp mới, <strong>{fresh.items.length}</strong> hàng hóa mới.</span>
          <select className="cell-select w-24" value={catalogFormat} onChange={(event) => setCatalogFormat(event.target.value as 'ASP' | 'AMIS' | 'SME')} title="Phần mềm nhận file danh mục">
            <option>ASP</option><option>AMIS</option><option>SME</option>
          </select>
          <button className="button button-secondary" disabled={busy || loading} onClick={() => void downloadNewCatalogs()} type="button"><ArrowDownToLine size={15} /> Tải file mẫu danh mục mới (.zip)</button>
        </div>
      )}
      {!rows.length && !loading && <p className="muted mt-4 text-sm">Chưa có dòng nào (không có hóa đơn mua vào hợp lệ).</p>}
      {rows.length > 0 && tab === 'summary' && table(SUMMARY_COLUMNS, summaryRows, (row) => (p) => patchGroup(groupKey(row), p), true, 's', ['lineCount', 'amount', 'vatAmount', 'total'])}
      {rows.length > 0 && tab === 'detail' && lineTable(DETAIL_COLUMNS, 'd')}
      {rows.length > 0 && tab === 'ASP' && lineTable(ASP_COLUMNS, 'asp')}
      {rows.length > 0 && tab === 'AMIS' && lineTable(AMIS_COLUMNS, 'amis')}
      {rows.length > 0 && tab === 'SME' && (
        <>
          <p className="muted mt-3 text-xs">MISA SME không nhập chung được: nhập kho và không qua kho là 2 file riêng (tải về trong một .zip).</p>
          <div className="tab-switch pill-tabs mt-2" role="tablist">
            <button role="tab" aria-selected={smeSide === 'stock'} className={smeSide === 'stock' ? 'tab-active' : ''} onClick={() => setSmeSide('stock')} type="button">Nhập kho ({stockRows.length})</button>
            <button role="tab" aria-selected={smeSide === 'noStock'} className={smeSide === 'noStock' ? 'tab-active' : ''} onClick={() => setSmeSide('noStock')} type="button">Không qua kho ({noStockRows.length})</button>
          </div>
          {smeSide === 'stock'
            ? table(SME_STOCK_COLUMNS, stockRows, (row) => (p) => setRows((current) => current.map((r) => (r === row ? { ...r, ...p } : r))), true, 'k')
            : table(SME_NO_STOCK_COLUMNS, noStockRows, (row) => (p) => setRows((current) => current.map((r) => (r === row ? { ...r, ...p } : r))), true, 'n')}
        </>
      )}
      {fresh.notes.length > 0 && (
        <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <p className="font-medium">Ghi chú hàng hóa ({fresh.notes.length}):</p>
          <ul className="mt-1 list-disc pl-5">{fresh.notes.map((text) => <li key={text}>{text}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
