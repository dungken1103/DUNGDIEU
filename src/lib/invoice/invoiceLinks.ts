/** Nối hóa đơn thay thế / điều chỉnh với hóa đơn gốc trong danh sách đang xem. Hàm thuần. */
interface LinkExtra { relationType?: number; relatedKhmshdon?: string; relatedKhhdon?: string; relatedShdon?: string; relatedDate?: string; relatedNote?: string; relatedRef?: string }
export interface LinkInvoice {
  kind: string; khmshdon: string; khhdon: string; shdon: string; issueDate: string; sellerTaxCode: string; status?: number | null; totalAmount?: number | null;
  extra?: object;
}
/** missing = biết là có hóa đơn liên quan nhưng chưa rõ hóa đơn nào. */
export interface InvoiceLink { text: string; note?: string; amount?: number; missing?: boolean }

const plainNumber = (value: string) => value.replace(/^0+(?=\d)/, '');
const place = (kind: string, seller: string, series: string, number: string) => [kind, seller, series.toUpperCase(), plainNumber(number)].join('|');

function originalOf(invoice: LinkInvoice) {
  const extra = (invoice.extra || {}) as LinkExtra;
  const byStatus = invoice.status === 2 ? 1 : invoice.status === 3 ? 2 : 0;
  if (extra.relatedKhhdon && extra.relatedShdon) {
    return { type: extra.relationType || byStatus, form: extra.relatedKhmshdon || '', series: extra.relatedKhhdon, number: extra.relatedShdon, date: extra.relatedDate || '', note: extra.relatedNote || '' };
  }
  // Phiên cũ chỉ lưu chuỗi "1/C26TAA/12 ngày 05/01/2026 (thay thế)".
  const ref = /^(?:(\d)\/)?([^/\s]+)\/(\d+)(?: ngày (\d{1,2}\/\d{1,2}\/\d{4}))?(?: \((thay thế|điều chỉnh)\))?/.exec(extra.relatedRef || '');
  return ref && { type: extra.relationType || (ref[5] === 'thay thế' ? 1 : ref[5] ? 2 : byStatus), form: ref[1] || '', series: ref[2], number: ref[3], date: ref[4] || '', note: extra.relatedNote || '' };
}

export function invoiceLinks<T extends LinkInvoice>(invoices: T[]): Map<T, InvoiceLink[]> {
  const byNumber = new Map<string, T[]>();
  for (const invoice of invoices) {
    const key = place(invoice.kind, invoice.sellerTaxCode, invoice.khhdon, invoice.shdon);
    const list = byNumber.get(key);
    if (list) list.push(invoice); else byNumber.set(key, [invoice]);
  }
  const links = new Map<T, InvoiceLink[]>();
  const add = (invoice: T, link: InvoiceLink) => { const list = links.get(invoice); if (list) list.push(link); else links.set(invoice, [link]); };
  for (const invoice of invoices) {
    const goc = originalOf(invoice);
    if (!goc) {
      if (invoice.status === 2 || invoice.status === 3) add(invoice, { text: 'Chưa có số hóa đơn gốc, lấy lại để bổ sung', missing: true });
      continue;
    }
    add(invoice, { text: `${goc.type === 1 ? 'Thay thế cho' : goc.type === 2 ? 'Điều chỉnh cho' : 'Liên quan'} HĐ ${goc.form}${goc.series} số ${goc.number}${goc.date ? ` ngày ${goc.date}` : ''}`, note: goc.note });
    const original = byNumber.get(place(invoice.kind, invoice.sellerTaxCode, goc.series, goc.number))?.find((item) => item !== invoice && (!goc.form || !item.khmshdon || item.khmshdon === goc.form));
    if (original && (goc.type === 1 || goc.type === 2)) {
      add(original, {
        text: `Bị ${goc.type === 1 ? 'thay thế' : 'điều chỉnh'} bởi HĐ ${invoice.khmshdon}${invoice.khhdon} số ${invoice.shdon}${invoice.issueDate ? ` ngày ${invoice.issueDate}` : ''}`,
        note: goc.note, ...(goc.type === 2 && typeof invoice.totalAmount === 'number' ? { amount: invoice.totalAmount } : {}),
      });
    }
  }
  for (const invoice of invoices) {
    if ((invoice.status === 4 || invoice.status === 5) && !links.get(invoice)?.some((link) => link.text.startsWith('Bị '))) {
      add(invoice, { text: `Chưa thấy hóa đơn ${invoice.status === 4 ? 'thay thế' : 'điều chỉnh'} trong danh sách này`, missing: true });
    }
  }
  return links;
}
