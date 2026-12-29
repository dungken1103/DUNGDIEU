import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { SearchInput } from '../common/SearchInput';
import { SheetTable } from '../common/SheetTable';
import { formatMoney, matchesSearch } from '../../lib/core/text';
import { useEscape } from '../../lib/ui/useEscape';
import { rankSales, type Receipt, type Sale } from '../../lib/debt/debtMatch';

/** Vẽ tối đa ngần này hóa đơn; xếp gần đúng nhất lên đầu nên phần sau chỉ cần gõ tìm. */
const MAX_ROWS = 200;

/** Chọn tay hóa đơn cho một khoản thu: hóa đơn cùng khách, gần số tiền, gần ngày xếp trước; tích được nhiều hóa đơn. */
export function SalePicker({ receipt, sales, initial, noteOf, onSave, onClose }: {
  receipt: Receipt;
  sales: Sale[];
  initial: string[];
  /** Hóa đơn đã ghép khoản khác / đã thu tiền mặt: ghi chú để không chọn nhầm; hide = chỉ hiện khi tìm hoặc tích "Hiện cả…". */
  noteOf: (sale: Sale) => { text: string; hide: boolean };
  onSave: (sales: string[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(() => new Set(initial));
  const [query, setQuery] = useState('');
  const [showBusy, setShowBusy] = useState(false);
  useEscape(onClose);

  const ranked = useMemo(() => rankSales(receipt, sales.filter((sale) => sale.amount)), [receipt, sales]);
  const start = useMemo(() => new Set(initial), [initial]);
  const found = ranked.filter((sale) => picked.has(sale.key)
    || ((showBusy || !!query.trim() || start.has(sale.key) || !noteOf(sale).hide) && matchesSearch(query, sale.series + sale.number, sale.number, sale.date, sale.code, sale.name, sale.taxCode, sale.amount)));
  // Hóa đơn chọn sẵn đứng đầu; đang tích thì giữ nguyên chỗ, không nhảy dòng.
  const shown = [...found.filter((sale) => start.has(sale.key)), ...found.filter((sale) => !start.has(sale.key))];
  const total = sales.reduce((sum, sale) => (picked.has(sale.key) ? sum + sale.amount : sum), 0);
  const diff = receipt.amount - total;
  /** Hóa đơn điều chỉnh giảm chỉ để trừ bớt, phải đi cùng ít nhất một hóa đơn bán. */
  const hasSale = sales.some((sale) => sale.amount > 0 && picked.has(sale.key));
  const toggle = (key: string) => setPicked((current) => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="card panel-modal !max-w-5xl" role="dialog" aria-modal="true" aria-label="Chọn hóa đơn cho khoản thu" onClick={(event) => event.stopPropagation()}>
        <div className="section-heading">
          <div className="min-w-0">
            <h2>Chọn hóa đơn cho khoản thu {formatMoney(receipt.amount)} ₫</h2>
            <p className="mt-1 text-sm text-slate-600">{receipt.date}{receipt.party ? ` · ${receipt.party}` : ''} · {receipt.description || 'không có diễn giải'}</p>
          </div>
          <button className="icon-button" onClick={onClose} title="Đóng" type="button"><X size={18} /></button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <SearchInput className="w-full sm:w-96" value={query} onChange={setQuery} placeholder="Tìm số hóa đơn, tên khách, mã, số tiền, ngày…" />
          <label className="flex items-center gap-1.5 text-sm text-slate-600">
            <input type="checkbox" checked={showBusy} onChange={(event) => setShowBusy(event.target.checked)} /> Hiện cả hóa đơn đã ghép khoản khác
          </label>
        </div>
        <div className="table-scroll mt-3">
          <SheetTable sheet="debt-picker" className="transaction-table">
            <thead><tr><th></th><th>Ngày</th><th>Ký hiệu</th><th>Số</th><th>Mã khách</th><th>Tên khách</th><th className="text-right">Số tiền</th><th>Ghi chú</th></tr></thead>
            <tbody>
              {shown.slice(0, MAX_ROWS).map((sale) => (
                <tr key={sale.key} className={`cursor-pointer ${picked.has(sale.key) ? 'row-focus' : ''}`} onClick={() => toggle(sale.key)}>
                  <td><input type="checkbox" checked={picked.has(sale.key)} onChange={() => toggle(sale.key)} onClick={(event) => event.stopPropagation()} aria-label={`Chọn hóa đơn ${sale.number}`} /></td>
                  <td className="whitespace-nowrap">{sale.date}</td>
                  <td>{sale.series}</td>
                  <td className="font-medium">{sale.number || sale.voucher}</td>
                  <td>{sale.code}</td>
                  <td className="max-w-72">{sale.name}</td>
                  <td className={`whitespace-nowrap text-right ${sale.amount === receipt.amount ? 'font-bold text-teal-800' : sale.amount < 0 ? 'text-rose-700' : ''}`}>{formatMoney(sale.amount)}</td>
                  <td className="text-amber-700">{[sale.amount < 0 && 'điều chỉnh giảm', noteOf(sale).text].filter(Boolean).join(', ')}</td>
                </tr>
              ))}
              {!shown.length && <tr><td className="empty-table" colSpan={8}>Không có hóa đơn nào khớp.</td></tr>}
            </tbody>
          </SheetTable>
        </div>
        {shown.length > MAX_ROWS && <p className="muted mt-2 text-xs">Đang hiện {MAX_ROWS} hóa đơn gần đúng nhất trong {shown.length.toLocaleString('vi-VN')} — gõ để tìm hóa đơn khác.</p>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-700" data-testid="picker-total">
            Đang chọn <b>{picked.size}</b> hóa đơn, tổng <b>{formatMoney(total)} ₫</b>
            {picked.size > 0 && !hasSale && <span className="ml-2 font-semibold text-amber-700">Chọn thêm hóa đơn bán được điều chỉnh giảm</span>}
            {hasSale && <span className={`ml-2 font-semibold ${diff ? 'text-amber-700' : 'text-teal-800'}`}>{diff === 0 ? 'Vừa đúng số tiền' : diff > 0 ? `Thu thừa ${formatMoney(diff)} ₫` : `Còn thiếu ${formatMoney(-diff)} ₫`}</span>}
          </div>
          <div className="flex gap-2">
            <button className="button button-secondary" onClick={onClose} type="button">Hủy</button>
            <button className="button button-primary" disabled={!hasSale} onClick={() => onSave(sales.filter((sale) => picked.has(sale.key)).map((sale) => sale.key))} type="button">Ghép với khoản thu</button>
          </div>
        </div>
      </section>
    </div>
  );
}
