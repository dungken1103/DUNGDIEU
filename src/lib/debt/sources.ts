import { coreNameKey, DAY_MS, normalizeText, parseVnDate } from '../core/text.ts';
import { interestReason, isRetail, receiptKey, saleKey, uniqueKeys, type Receipt, type Sale } from './debtMatch.ts';
import type { Transaction } from '../../types/transaction';

/** Phần dữ liệu cần lấy của hóa đơn trong phiên đồng bộ (khớp InvoiceView). */
export interface PortalSale {
  kind: 'purchase' | 'sold'; khmshdon: string; khhdon: string; shdon: string; issueDate: string;
  buyerTaxCode: string; buyerName: string; totalAmount: number | null; currency: string; status: number | null;
  extra?: { exchangeRate?: number | null };
}
interface Customer { code: string; name: string; taxCode: string }

/** Tiền vào của một phiên sao kê đã lưu; dòng phí, trùng, loại trừ, chuyển nội bộ… giữ lại kèm lý do bỏ qua. */
export function receiptsFromSession(transactions: Transaction[]): Receipt[] {
  return uniqueKeys(transactions.flatMap((row): Receipt[] => {
    if (!row.creditAmount || row.creditAmount <= 0 || row.duplicateOf || !parseVnDate(row.transactionDate)) return [];
    const accounting = row.accounting;
    const account = accounting?.creditAccount || '';
    const party = (row.nameOverride || '').split('\n')[0].trim() || row.counterName || accounting?.objectName || '';
    const receipt = {
      date: row.transactionDate, voucher: row.documentNo || '', amount: row.creditAmount, description: row.description || '',
      party: isRetail(party) ? '' : party, code: accounting?.objectCode || '', key: '',
    };
    const skip = accounting?.excluded ? `Đã loại trừ ở sao kê${accounting.excludedBy ? ` (${accounting.excludedBy})` : ''}`
      : interestReason(receipt.description) || (/^(515|11[1-3]|341|411)/.test(account) ? `Hạch toán TK Có ${account}, không phải tiền bán hàng` : undefined);
    return [{ ...receipt, key: receiptKey(receipt), skip }];
  }));
}

/** Tra mã khách trong danh mục: theo MST, rồi theo tên; khách lẻ lấy mã "khách lẻ" chung nếu danh mục có. */
export function customerCodes(customers: Customer[]) {
  const byTax = new Map<string, string>();
  const byName = new Map<string, string | null>();
  let retail = '';
  for (const { code, name, taxCode } of customers) {
    if (!code) continue;
    if (taxCode && !byTax.has(taxCode.trim())) byTax.set(taxCode.trim(), code);
    const key = coreNameKey(name);
    // Hai mã cùng tên: không biết mã nào đúng → để trống.
    if (key) byName.set(key, byName.has(key) && byName.get(key) !== code ? null : code);
    if (!retail && /KHACH LE|KHACH HANG LE/.test(normalizeText(name))) retail = code;
  }
  return (name: string, taxCode: string) => {
    const code = (taxCode && byTax.get(taxCode.trim())) || byName.get(coreNameKey(name));
    return code || (code === null || taxCode ? '' : retail);
  };
}

/** Hóa đơn bán ra trong phiên đồng bộ → danh sách đối soát. Bỏ hóa đơn đã hủy / bị thay thế, ngoại tệ không có tỷ giá. */
export function salesFromPortal(invoices: PortalSale[], customers: Customer[]): { sales: Sale[]; cancelled: number; noAmount: number } {
  const codeOf = customerCodes(customers);
  const retailCode = codeOf('', '');
  let cancelled = 0;
  let noAmount = 0;
  const sales = invoices.flatMap((invoice): Sale[] => {
    if (invoice.kind !== 'sold') return [];
    if (invoice.status === 4 || invoice.status === 6) { cancelled += 1; return []; }
    const rate = (invoice.currency || 'VND') === 'VND' ? 1 : Number(invoice.extra?.exchangeRate) || 0;
    if (invoice.totalAmount === null || !rate || !parseVnDate(invoice.issueDate)) { noAmount += 1; return []; }
    const name = invoice.buyerName || '';
    const taxCode = invoice.buyerTaxCode || '';
    const code = codeOf(name, taxCode);
    const sale = { date: invoice.issueDate, voucher: '', series: `${invoice.khmshdon || ''}${invoice.khhdon || ''}`, number: invoice.shdon, amount: Math.round(invoice.totalAmount * rate), name, taxCode, code, sharedCode: !!code && code === retailCode, key: '' };
    return [{ ...sale, key: saleKey(sale) }];
  });
  return { sales: uniqueKeys(sales), cancelled, noAmount };
}

/**
 * Gộp nhiều nguồn (nhiều phiên sao kê, phiên hóa đơn hai năm liền nhau, nhiều file): dòng trùng khóa giữa các nguồn chỉ tính
 * một lần. Hai dòng giống hệt nhau trong CÙNG một nguồn là hai giao dịch thật (khóa đã có #2) nên vẫn giữ.
 */
export function mergeByKey<T extends { key: string }>(lists: T[][]): { items: T[]; dropped: number[] } {
  const seen = new Set<string>();
  const items: T[] = [];
  const dropped = lists.map((list) => {
    const before = items.length;
    for (const item of list) if (!seen.has(item.key)) { seen.add(item.key); items.push(item); }
    return list.length - (items.length - before);
  });
  return { items, dropped };
}

const pad = (value: number) => String(value).padStart(2, '0');
/** dd/mm/yyyy → yyyy-mm-dd (so sánh được bằng chữ); không phải ngày → ''. */
export const isoDate = (date: string) => (parseVnDate(date) ? date.split('/').reverse().join('-') : '');
export const vnDate = (iso: string) => iso.split('-').reverse().join('/');
export const shiftIso = (iso: string, days: number) => {
  const date = new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};
/** Ngày đầu – ngày cuối của danh sách; null = không có dòng nào có ngày. */
export function dateRange(items: { date: string }[]): { from: string; to: string } | null {
  let from = '';
  let to = '';
  for (const { date } of items) {
    const iso = isoDate(date);
    if (!iso) continue;
    if (!from || iso < from) from = iso;
    if (iso > to) to = iso;
  }
  return from ? { from, to } : null;
}
/** Các năm có phiên hóa đơn cần mở để đủ hóa đơn cho kỳ (mỗi phiên là một công ty + một năm). */
export function yearsBetween(from: string, to: string): number[] {
  const [first, last] = [Number(from.slice(0, 4)), Number(to.slice(0, 4))];
  return first && last >= first ? Array.from({ length: last - first + 1 }, (_value, index) => first + index) : [];
}
/** Trong các năm cần: năm chưa tải (còn phải mở phiên) và năm đã mở nhưng công ty chưa có phiên (null). */
export function yearGaps(need: number[], loaded: Record<number, unknown[] | null>): { waiting: number[]; empty: number[] } {
  return { waiting: need.filter((year) => loaded[year] === undefined), empty: need.filter((year) => loaded[year] === null) };
}
/**
 * Dữ liệu đọc xong có còn đúng công ty lúc bắt đầu đọc không. Bắt đầu khi chưa chọn công ty rồi mới chọn thì vẫn nhận
 * (nạp file trước, chọn công ty sau là cách dùng được phép).
 */
export const stillFor = (started: string, current: string) => !started || started === current;
