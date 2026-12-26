import { useEffect, useState } from 'react';
import { Building2, CalendarRange, Trash2 } from 'lucide-react';
import { api } from '../../lib/core/api';
import type { InvoiceSessionInfo } from '../../lib/invoice/invoiceSessions';
import type { CompanySummary } from '../../types/transaction';
import { SearchSelect } from '../common/SearchSelect';
import { confirmDialog } from '../../lib/ui/confirm';

const formatDay = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

/**
 * Chọn công ty + năm → phiên hóa đơn gom nhiều tháng. 12 ô T1–T12 chỉ để ĐẾM và BỎ tháng; bảng hóa đơn bên dưới là một
 * bảng chung của cả phiên. Admin đặt số ngày tự xóa phiên.
 */
export function InvoiceSessionBar({
  companyId, year, session, keepDays, isAdmin, busy, dropHint, onChange, onDropMonth, onDelete, onKeepDays,
}: {
  companyId: string;
  year: number;
  session: InvoiceSessionInfo | null;
  keepDays: number;
  isAdmin: boolean;
  busy: boolean;
  /** Chú thích thêm (trang kéo file: gỡ file không xóa hóa đơn đã gộp). */
  dropHint?: string;
  onChange: (companyId: string, year: number) => void;
  onDropMonth: (month: number) => void;
  onDelete: () => void;
  onKeepDays: (days: number) => void;
}) {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [days, setDays] = useState(String(keepDays));
  useEffect(() => {
    api.get<CompanySummary[]>('/companies').then(({ data }) => setCompanies(data)).catch(() => undefined);
  }, []);
  useEffect(() => setDays(String(keepDays)), [keepDays]);

  const thisYear = new Date().getFullYear();
  // Năm nay và tối đa 30 năm trước; năm đã nhớ nằm ngoài khoảng đó vẫn được hiện để không mất lựa chọn.
  const years = Array.from({ length: 31 }, (_, index) => thisYear - index);
  if (!years.includes(year)) years.push(year);
  const months = session?.months || new Array<number>(12).fill(0);

  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-3">
        <Building2 size={16} className="text-slate-400" />
        <SearchSelect
          className="w-full sm:w-[28rem]"
          options={[{ value: '', label: '— Không lưu phiên —' }, ...companies.map((company) => ({ value: company.id, label: company.name }))]}
          value={companyId}
          onChange={(id) => onChange(id, year)}
          placeholder="— Chọn công ty —"
          disabled={busy}
        />
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <CalendarRange size={15} className="text-slate-400" /> Năm
          <select className="cell-select" value={year} disabled={busy} onChange={(event) => onChange(companyId, Number(event.target.value))}>
            {years.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        {session && (
          <button className="button button-ghost text-rose-700" disabled={busy} type="button"
            onClick={async () => (await confirmDialog({
              title: 'Xóa phiên hóa đơn',
              message: `Xóa cả phiên hóa đơn năm ${session.year} (${session.invoiceCount} hóa đơn) và mọi bản đã lưu của phiên${session.starred ? ` — kể cả ${session.starred} bản đã gắn sao` : ''}?`,
              confirmText: 'Xóa phiên', danger: true,
            })) && onDelete()}>
            <Trash2 size={14} /> Xóa phiên
          </button>
        )}
      </div>

      {!companyId ? (
        <p className="muted mt-3 text-sm">Chọn công ty để <b>lưu</b> và <b>gom nhiều tháng</b> (tháng 1, tháng 2… đến tháng 12) vào một bảng, tải một lần cho cả năm. Không chọn thì chạy như cũ, không lưu.</p>
      ) : (
        <>
          <div className="month-chips mt-4" aria-label="Số hóa đơn theo tháng">
            {months.map((count, index) => (
              <div key={index} className={`month-chip ${count ? 'month-chip-on' : ''}`}>
                <span>T{index + 1}</span>
                <b>{count}</b>
                {count > 0 && (
                  <button type="button" disabled={busy} title={`Bỏ ${count} hóa đơn tháng ${index + 1} để lấy lại`}
                    onClick={async () => (await confirmDialog({ title: 'Bỏ hóa đơn của tháng', message: `Bỏ ${count} hóa đơn tháng ${index + 1}/${year} khỏi phiên?`, confirmText: 'Bỏ', danger: true })) && onDropMonth(index + 1)}>
                    Bỏ
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="muted mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {session ? (
              <span>
                Phiên có <b>{session.invoiceCount}</b> hóa đơn{session.otherYears ? ` (khác năm ${year}: ${session.otherYears})` : ''} — đồng bộ / kéo thêm tháng nào sẽ cộng vào bảng chung.
                {' '}{session.starred
                  ? <>Có <b>{session.starred}</b> bản gắn sao ⭐ — phiên <b>không tự xóa</b>.</>
                  : <>Tự xóa sau <b>{keepDays}</b> ngày không sửa (hết hạn {formatDay(session.expiresAt)}) — gắn sao một bản để giữ.</>}
              </span>
            ) : (
              <span>Chưa có hóa đơn nào trong phiên năm {year}. Đồng bộ / kéo file tháng đầu tiên để bắt đầu. Phiên tự xóa sau <b>{keepDays}</b> ngày không sửa.</span>
            )}
            {dropHint && <span>{dropHint}</span>}
          </div>
        </>
      )}

      {isAdmin && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
          Admin: tự xóa phiên hóa đơn sau
          <input className="text-input w-20" type="number" min={1} max={365} value={days} onChange={(event) => setDays(event.target.value)} />
          ngày không sửa — cả bản không gắn sao cũ hơn số ngày này (dọn lúc 11–12 giờ trưa; phiên có bản gắn sao không tự xóa)
          <button className="button button-secondary" type="button" disabled={busy || Number(days) === keepDays || !(Number(days) >= 1 && Number(days) <= 365)}
            onClick={() => onKeepDays(Math.floor(Number(days)))}>
            Lưu
          </button>
        </div>
      )}
    </section>
  );
}
