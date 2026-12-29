/** Phần CHƯA lấy được của một lượt đồng bộ: khoảng ngày (cả lượt tra cứu hỏng) và từng hóa đơn (kèm lý do). */
type Kind = 'purchase' | 'sold';
export interface MissingRange { kind: Kind; check?: string; from: string; to: string; reason: string }
export interface MissingLabel { kind: Kind; label: string }
export interface RunMissing { ranges: MissingRange[]; invoices: MissingLabel[] }

interface InvoiceLike {
  kind: Kind; khhdon: string; shdon: string; issueDate: string; lines: unknown[]; detailError?: string; hasXml?: boolean; detailFetched?: boolean;
}

const noZero = (value: string) => value.trim().replace(/^0+(?=\d)/, '');

/** none = chưa có XML lẫn chi tiết; noXml = đã xem được chi tiết nhưng không có file XML; full = đủ. */
export function invoiceState(invoice: InvoiceLike): 'none' | 'noXml' | 'full' {
  if (!invoice.detailError || invoice.hasXml) return 'full';
  return invoice.lines.length || invoice.detailFetched ? 'noXml' : 'none';
}

/** Nhãn hóa đơn lỗi của tiện ích "stt · MST · mẫu số · ký hiệu · số (lý do)" → khóa loại|ký hiệu|số + lý do. */
export function missingReasons(labels: MissingLabel[]): Map<string, string> {
  const reasons = new Map<string, string>();
  for (const { kind, label } of labels) {
    const at = label.indexOf(' (');
    const parts = (at < 0 ? label : label.slice(0, at)).split(' · ').map((part) => part.trim());
    if (parts.length < 5) continue;
    reasons.set(`${kind}|${parts[3]}|${noZero(parts[4])}`, at < 0 ? '' : label.slice(at + 2).replace(/\)\s*$/, ''));
  }
  return reasons;
}
export const reasonOf = (reasons: Map<string, string>, invoice: InvoiceLike) => reasons.get(`${invoice.kind}|${invoice.khhdon}|${noZero(invoice.shdon)}`);

/** Số hóa đơn theo ngày lập (DD/MM/YYYY), ngày cũ trước. */
export function countByDay(invoices: { issueDate: string }[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const { issueDate } of invoices) counts.set(issueDate, (counts.get(issueDate) || 0) + 1);
  const order = (day: string) => day.split('/').reverse().join('');
  return [...counts].sort((a, b) => order(a[0]).localeCompare(order(b[0])));
}
