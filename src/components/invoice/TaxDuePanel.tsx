import { useEffect, useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { formatMoney } from '../../lib/core/text';
import type { RunMissing } from '../../lib/invoice/missing';
import { type OpeningKind, parseMoney, taxDue } from '../../lib/invoice/taxDue';
import { copyText } from '../../lib/ui/copyText';
import { DateInput } from '../common/DateInput';
import { PeriodButtons } from './PeriodButtons';
import type { InvoiceView } from './InvoiceDetailModal';

const vnDate = (iso: string) => iso.split('-').reverse().join('/');
const money = (value: number) => `${formatMoney(value) || '0'} ₫`;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Số đầu kỳ đã gõ, nhớ trên máy này theo công ty + kỳ. */
const storeKey = (company: string, from: string, to: string) => `soSach.taxOpening.${company}.${from}.${to}`;
function savedOpening(key: string): { text: string; kind: OpeningKind } {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}') as { text?: string; kind?: string };
    return { text: saved.text || '', kind: saved.kind === 'debt' ? 'debt' : 'credit' };
  } catch { return { text: '', kind: 'credit' }; }
}

/** Tab Tải tổng hợp: chọn kỳ + số đầu kỳ → thuế GTGT của kỳ (đầu kỳ + mua vào − bán ra) để báo khách. */
export function TaxDuePanel({ invoices, companyId, companyName, range, missing }: {
  invoices: InvoiceView[];
  companyId: string;
  companyName: string;
  /** Khoảng ngày của lượt vừa tải → kỳ tính mặc định. */
  range: { from: string; to: string } | null;
  missing: RunMissing | null;
}) {
  const [from, setFrom] = useState(() => { const now = new Date(); return range?.from || iso(new Date(now.getFullYear(), now.getMonth(), 1)); });
  const [to, setTo] = useState(() => range?.to || iso(new Date()));
  const [opening, setOpening] = useState<{ text: string; kind: OpeningKind }>({ text: '', kind: 'credit' });
  const [copied, setCopied] = useState('');
  useEffect(() => { if (range) { setFrom(range.from); setTo(range.to); } }, [range?.from, range?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = storeKey(companyId || companyName, from, to);
  useEffect(() => { setOpening(savedOpening(key)); setCopied(''); }, [key]);
  const saveOpening = (next: { text: string; kind: OpeningKind }) => {
    setOpening(next);
    setCopied('');
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* không lưu được thì thôi */ }
  };

  const validPeriod = !!from && !!to && from <= to;
  const due = useMemo(() => taxDue(invoices, validPeriod ? from : '9', validPeriod ? to : '0', parseMoney(opening.text), opening.kind), [invoices, from, to, validPeriod, opening]);
  const resultText = due.balance < 0 ? 'Thuế GTGT phải nộp' : due.balance > 0 ? 'Thuế GTGT còn được khấu trừ, chuyển kỳ sau' : 'Không phải nộp, không còn khấu trừ';
  const openingText = opening.kind === 'debt' ? 'Thuế còn phải nộp đầu kỳ' : 'Thuế còn được khấu trừ đầu kỳ';
  const unfinished = (missing?.ranges || []).filter((item) => item.from <= to && item.to >= from);
  const warnings = [
    !validPeriod && 'Kỳ tính thuế chưa đúng: ngày bắt đầu phải trước ngày kết thúc.',
    validPeriod && !due.purchase.count && 'Trong kỳ chưa có hóa đơn mua vào nào.',
    validPeriod && !due.sold.count && 'Trong kỳ chưa có hóa đơn bán ra nào.',
    unfinished.length > 0 && 'Lượt vừa rồi chưa tải đủ kỳ này (xem bảng Chưa lấy được), số thuế có thể thiếu.',
    due.noVat > 0 && `${due.noVat} hóa đơn GTGT không có tiền thuế trên danh sách, đang tính là 0.`,
    due.noRate > 0 && `${due.noRate} hóa đơn ngoại tệ chưa có tỷ giá, chưa tính vào.`,
  ].filter((text): text is string => !!text);

  const report = [
    `${companyName ? `${companyName}\n` : ''}Thuế GTGT kỳ ${vnDate(from)} – ${vnDate(to)}`,
    `- ${openingText}: ${money(Math.abs(due.opening))}`,
    `- Thuế GTGT mua vào: ${money(due.purchase.vat)} (${due.purchase.count} hóa đơn)`,
    `- Thuế GTGT bán ra: ${money(due.sold.vat)} (${due.sold.count} hóa đơn)`,
    `=> ${resultText}${due.balance ? `: ${money(Math.abs(due.balance))}` : ''}`,
  ].join('\n');
  const copy = async () => setCopied(await copyText(report) ? 'Đã chép.' : 'Trình duyệt không cho chép.');

  const line = (label: string, note: string, value: number) => (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-slate-100 py-2">
      <span className="text-slate-700">{label} <span className="muted text-sm">{note}</span></span>
      <span className="font-semibold tabular-nums text-slate-800">{money(value)}</span>
    </div>
  );
  return (
    <section className="card space-y-4">
      <div>
        <h2>Thuế GTGT trong kỳ</h2>
        <p className="muted mt-1 text-sm">Đầu kỳ + thuế mua vào − thuế bán ra, tính từ danh sách hóa đơn đang có trong bảng. Không tính hóa đơn đã bị thay thế và đã hủy; hóa đơn điều chỉnh và bị điều chỉnh đều tính.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block"><span className="mb-1 block text-sm font-medium text-slate-600">Kỳ tính thuế từ</span><DateInput className="text-input h-12 w-44 text-base" value={from} onChange={setFrom} /></label>
        <label className="block"><span className="mb-1 block text-sm font-medium text-slate-600">đến</span><DateInput className="text-input h-12 w-44 text-base" value={to} onChange={setTo} /></label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Thuế đầu kỳ</span>
          <select className="text-input h-12 text-base" value={opening.kind} onChange={(event) => saveOpening({ ...opening, kind: event.target.value === 'debt' ? 'debt' : 'credit' })}>
            <option value="credit">Còn được khấu trừ</option>
            <option value="debt">Còn phải nộp</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Số tiền đầu kỳ (₫)</span>
          <input className="text-input h-12 w-52 text-right text-base tabular-nums" inputMode="numeric" value={opening.text} placeholder="0"
            onChange={(event) => { const value = event.target.value.replace(/[^\d]/g, ''); saveOpening({ ...opening, text: value ? Number(value).toLocaleString('vi-VN') : '' }); }} />
        </label>
      </div>
      <PeriodButtons from={from} to={to} onPick={(start, end) => { setFrom(start); setTo(end); }} />
      <div>
        {line(openingText, opening.kind === 'debt' ? '(trừ)' : '(cộng)', Math.abs(due.opening))}
        {line('Thuế mua vào', `(cộng, ${due.purchase.count.toLocaleString('vi-VN')} hóa đơn)`, due.purchase.vat)}
        {line('Thuế bán ra', `(trừ, ${due.sold.count.toLocaleString('vi-VN')} hóa đơn)`, due.sold.vat)}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 pt-3" data-testid="tax-result">
          <span className="text-lg font-semibold text-slate-800">{resultText}</span>
          <span className={`text-2xl font-bold tabular-nums ${due.balance < 0 ? 'text-red-700' : 'text-teal-800'}`}>{money(Math.abs(due.balance))}</span>
        </div>
      </div>
      {warnings.map((text) => <p key={text} className="text-sm font-medium text-amber-700">{text}</p>)}
      <div className="flex flex-wrap items-center gap-3">
        <button className="button button-secondary" type="button" disabled={!validPeriod} onClick={() => void copy()}><Copy size={15} /> Chép nội dung báo khách</button>
        {copied && <span className="text-sm text-slate-600">{copied}</span>}
        {due.excluded > 0 && <span className="muted text-sm">Đã loại {due.excluded} hóa đơn bị thay thế / đã hủy.</span>}
      </div>
    </section>
  );
}
