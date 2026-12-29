import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatMoney } from '../../lib/core/text';
import { type RunMissing, countByDay, invoiceState, missingReasons, reasonOf } from '../../lib/invoice/missing';
import { SheetTable } from '../common/SheetTable';
import type { InvoiceView } from './InvoiceDetailModal';

/** Vẽ tối đa ngần này dòng hóa đơn (nhiều hơn làm trang chậm); số đếm phía trên vẫn đủ. */
const MAX_ROWS = 500;
const CHECK_TEXT: Record<string, string> = { 5: 'đã cấp mã', 6: 'nhận không mã', 8: 'máy tính tiền' };
const vnDate = (iso: string) => iso.split('-').reverse().join('/');
const kindText = (kind: 'purchase' | 'sold') => (kind === 'purchase' ? 'Mua vào' : 'Bán ra');

/** Hóa đơn nào, ngày nào chưa tải được / chưa xem được. Tab tổng hợp chỉ nêu khoảng ngày (vốn không tải chi tiết từng hóa đơn). */
export function MissingPanel({ invoices, missing, listOnly, onSelect }: {
  invoices: InvoiceView[];
  /** Phần chưa lấy được của lượt vừa chạy (chưa chạy lượt nào → null). */
  missing: RunMissing | null;
  listOnly: boolean;
  onSelect: (invoice: InvoiceView) => void;
}) {
  const [open, setOpen] = useState(true);
  const ranges = missing?.ranges || [];
  const { none, noXml } = useMemo(() => {
    const result = { none: [] as InvoiceView[], noXml: 0 };
    if (!listOnly) for (const invoice of invoices) {
      const state = invoiceState(invoice);
      if (state === 'none') result.none.push(invoice);
      else if (state === 'noXml') result.noXml += 1;
    }
    return result;
  }, [invoices, listOnly]);
  const reasons = useMemo(() => missingReasons(missing?.invoices || []), [missing]);
  const days = useMemo(() => countByDay(none), [none]);
  if (!ranges.length && !none.length && !noXml) return null;
  const title = [
    ranges.length ? `${ranges.length} khoảng ngày chưa tải xong` : '',
    none.length ? `${none.length.toLocaleString('vi-VN')} hóa đơn chưa có XML / chi tiết (${days.length} ngày)` : '',
  ].filter(Boolean).join(' · ');
  const noXmlNote = noXml ? `${noXml.toLocaleString('vi-VN')} hóa đơn đã xem được chi tiết nhưng không có file XML.` : '';

  if (!title) return <p className="muted px-1 text-sm">{noXmlNote}</p>;
  return (
    <section className="card overflow-hidden p-0">
      <button type="button" className="flex w-full items-center gap-2 px-5 py-3 text-left sm:px-6" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={18} className="shrink-0 text-slate-500" /> : <ChevronRight size={18} className="shrink-0 text-slate-500" />}
        <span className="eyebrow shrink-0">CHƯA LẤY ĐƯỢC</span>
        <span className="font-semibold text-slate-800">{title}</span>
      </button>
      {open && (
        <div className="space-y-4 px-5 pb-5 sm:px-6">
          {ranges.length > 0 && (
            <div className="table-scroll max-h-60">
              <SheetTable sheet="portal-missing-days" className="transaction-table">
                <thead><tr><th>Loại</th><th>Từ ngày</th><th>Đến ngày</th><th>Lý do</th></tr></thead>
                <tbody>
                  {ranges.map((range, index) => (
                    <tr key={index}>
                      <td className="whitespace-nowrap">{kindText(range.kind)}{range.check && CHECK_TEXT[range.check] ? ` (${CHECK_TEXT[range.check]})` : ''}</td>
                      <td className="whitespace-nowrap">{vnDate(range.from)}</td>
                      <td className="whitespace-nowrap">{vnDate(range.to)}</td>
                      <td className="text-amber-700">{range.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </SheetTable>
            </div>
          )}
          {none.length > 0 && (
            <>
              <p className="text-sm text-slate-700"><b>Theo ngày lập:</b> {days.map(([day, count]) => `${day} (${count})`).join(', ')}</p>
              <div className="table-scroll max-h-80">
                <SheetTable sheet="portal-missing" className="transaction-table">
                  <thead><tr><th>Ngày lập</th><th>Loại</th><th>Ký hiệu</th><th>Số</th><th>Người bán</th><th>Người mua</th><th className="text-right">Tổng</th><th>Lý do</th></tr></thead>
                  <tbody>
                    {none.slice(0, MAX_ROWS).map((invoice) => (
                      <tr key={`${invoice.kind}-${invoice.sellerTaxCode}-${invoice.khmshdon}${invoice.khhdon}-${invoice.shdon}`} className="cursor-pointer hover:bg-teal-50/60" onClick={() => onSelect(invoice)}>
                        <td className="whitespace-nowrap">{invoice.issueDate}</td>
                        <td className="whitespace-nowrap">{kindText(invoice.kind)}</td>
                        <td>{invoice.khmshdon}{invoice.khhdon}</td>
                        <td>{invoice.shdon}</td>
                        <td className="max-w-64"><div className="truncate-2">{invoice.sellerName}</div><div className="muted text-[11px]">{invoice.sellerTaxCode}</div></td>
                        <td className="max-w-64"><div className="truncate-2">{invoice.buyerName}</div><div className="muted text-[11px]">{invoice.buyerTaxCode}</div></td>
                        <td className="text-right font-semibold">{formatMoney(invoice.totalAmount)}</td>
                        <td className="text-amber-700">{reasonOf(reasons, invoice) || 'Mới có trong danh sách, chưa lấy chi tiết'}</td>
                      </tr>
                    ))}
                  </tbody>
                </SheetTable>
              </div>
              {none.length > MAX_ROWS && <p className="muted text-sm">Bảng hiện {MAX_ROWS} hóa đơn đầu trong {none.length.toLocaleString('vi-VN')} hóa đơn.</p>}
            </>
          )}
          {noXmlNote && <p className="muted text-sm">{noXmlNote}</p>}
        </div>
      )}
    </section>
  );
}
