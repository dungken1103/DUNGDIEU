import { useEffect, useState } from 'react';
import { Building2, CalendarRange, Trash2 } from 'lucide-react';
import { api } from '../../lib/core/api';
import type { InvoiceSessionInfo, InvoiceVersion } from '../../lib/invoice/invoiceSessions';
import type { CompanySummary } from '../../types/transaction';
import { RunInfo } from './RunInfo';
import { SearchSelect } from '../common/SearchSelect';
import { confirmDialog } from '../../lib/ui/confirm';

const formatDay = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

/**
 * Chọn công ty + năm → phiên hóa đơn gom nhiều tháng. 12 ô T1–T12 chỉ để ĐẾM và BỎ tháng; bảng hóa đơn bên dưới là một
 * bảng chung của cả phiên. Số ngày tự xóa phiên đặt ở "Cài đặt cho quản trị" cuối trang.
 */
export function InvoiceSessionBar({
  companyId, year, session, keepDays, busy, dropHint, runs, onChange, onDropMonth, onDelete, onShowVersions,
}: {
  companyId: string;
  year: number;
  session: InvoiceSessionInfo | null;
  keepDays: number;
  busy: boolean;
  /** Các lượt gần nhất của phiên, mới trước. */
  runs: InvoiceVersion[];
  /** Chú thích thêm (trang kéo file: gỡ file không xóa hóa đơn đã gộp). */
  dropHint?: string;
  onChange: (companyId: string, year: number) => void;
  onDropMonth: (month: number) => void;
  onDelete: () => void;
  /** Mở danh sách các bản đã lấy (nằm dưới bảng kết quả). */
  onShowVersions: () => void;
}) {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  useEffect(() => {
    api.get<CompanySummary[]>('/companies').then(({ data }) => setCompanies(data)).catch(() => undefined);
  }, []);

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
        <p className="muted mt-3 text-sm">Chọn công ty để <b>lưu</b> hóa đơn và <b>gom nhiều tháng</b> vào một bảng. Không chọn thì vẫn lấy được nhưng không lưu.</p>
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
          {session && runs.length > 0 && (
            <div className="mt-4 text-sm" data-testid="recent-runs">
              <div className="mb-1.5 font-semibold text-slate-600">Lượt chạy gần nhất</div>
              <ul className="space-y-1.5">
                {runs.map((run) => <li key={run.id} className="flex flex-wrap items-center gap-2"><RunInfo version={run} />{run.createdBy && <span className="text-slate-500">· {run.createdBy}</span>}</li>)}
              </ul>
            </div>
          )}
          <div className="muted mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {session ? (
              <span>
                Phiên có <b>{session.invoiceCount}</b> hóa đơn{session.otherYears ? ` (khác năm ${year}: ${session.otherYears})` : ''}; lấy thêm tháng nào thì cộng vào bảng chung.
                {' '}{session.starred
                  ? <>Có <b>{session.starred}</b> bản gắn sao nên phiên <b>không tự xóa</b>.</>
                  : <>Tự xóa ngày <b>{formatDay(session.expiresAt)}</b> nếu không sửa thêm; gắn sao một bản để giữ.</>}
              </span>
            ) : (
              <span>Chưa có hóa đơn nào của năm {year}. Phiên tự xóa sau <b>{keepDays}</b> ngày không sửa.</span>
            )}
            {session && <button type="button" className="link-button" onClick={onShowVersions}>Xem tất cả các lượt đã lấy</button>}
            {dropHint && <span>{dropHint}</span>}
          </div>
        </>
      )}
    </section>
  );
}
