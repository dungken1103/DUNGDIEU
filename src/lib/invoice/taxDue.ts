/**
 * Thuế GTGT của kỳ tính từ danh sách hóa đơn: đầu kỳ + thuế mua vào − thuế bán ra.
 * Kết quả dương = còn được khấu trừ chuyển kỳ sau; âm = phải nộp. Đầu kỳ còn NỢ thuế thì tính là số âm.
 */
export interface TaxInvoice {
  kind: 'purchase' | 'sold'; khmshdon: string; issueDate: string; vatAmount: number | null; amountBeforeTax: number | null;
  currency?: string; status: number | null; extra?: { exchangeRate?: number | null };
}
export type OpeningKind = 'credit' | 'debt';
export interface TaxSide { count: number; beforeTax: number; vat: number }
export interface TaxDue {
  purchase: TaxSide;
  sold: TaxSide;
  /** Hóa đơn bị thay thế / đã hủy trong kỳ: không tính. Điều chỉnh và bị điều chỉnh vẫn tính. */
  excluded: number;
  /** Hóa đơn GTGT mà cổng không ghi tiền thuế (đang tính là 0). */
  noVat: number;
  /** Hóa đơn ngoại tệ chưa có tỷ giá: chưa tính được. */
  noRate: number;
  opening: number;
  /** Dương = còn được khấu trừ, âm = phải nộp. */
  balance: number;
}

const isoOf = (dmy: string) => dmy.split('/').reverse().join('-');

export function taxDue(invoices: TaxInvoice[], from: string, to: string, openingAmount: number, openingKind: OpeningKind = 'credit'): TaxDue {
  const side = (): TaxSide => ({ count: 0, beforeTax: 0, vat: 0 });
  const result = { purchase: side(), sold: side(), excluded: 0, noVat: 0, noRate: 0 };
  for (const invoice of invoices) {
    const day = isoOf(invoice.issueDate);
    if (!day || day < from || day > to) continue;
    if (invoice.status === 4 || invoice.status === 6) { result.excluded += 1; continue; }
    const rate = (invoice.currency || 'VND') === 'VND' ? 1 : Number(invoice.extra?.exchangeRate) || 0;
    if (!rate) { result.noRate += 1; continue; }
    // Mẫu số 1 = hóa đơn GTGT; mẫu khác (hóa đơn bán hàng…) vốn không có thuế nên không cảnh báo.
    if (invoice.vatAmount === null && invoice.khmshdon.startsWith('1')) result.noVat += 1;
    const total = result[invoice.kind];
    total.count += 1;
    total.beforeTax += Math.round((invoice.amountBeforeTax || 0) * rate);
    total.vat += Math.round((invoice.vatAmount || 0) * rate);
  }
  const opening = (openingKind === 'debt' ? -1 : 1) * Math.abs(openingAmount || 0);
  return { ...result, opening, balance: opening + result.purchase.vat - result.sold.vat };
}

/** Gõ "1.250.000" / "1,250,000" / "1250000" → số. */
export const parseMoney = (text: string) => Number(text.replace(/[^\d]/g, '')) || 0;
