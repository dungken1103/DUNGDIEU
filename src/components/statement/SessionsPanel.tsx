import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Cloud, CloudOff, FolderOpen, History, LoaderCircle, Save, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { matchesSearch } from '../../lib/core/text';
import { SearchInput } from '../common/SearchInput';

export interface SessionIssue {
  level: 'error' | 'warning';
  message: string;
  row?: number | null;
}

export interface SessionSummary {
  id: string;
  name: string;
  companyId: string | null;
  note: string;
  issues: SessionIssue[];
  errorCount: number;
  warningCount: number;
  fileNames: string[];
  /** Từ phần đầu sao kê (backend cũ có thể chưa trả về). */
  accountNumbers?: string[];
  transactionCount: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Tên phiên hiển thị: thêm số tài khoản ngân hàng ở cuối nếu tên chưa có
 * (phiên mới đã được đặt tên đủ; phiên cũ hoặc đổi tên tay thì bổ sung khi hiển thị).
 */
export function sessionTitle(session: Pick<SessionSummary, 'name' | 'accountNumbers'>) {
  let title = session.name;
  const accounts = (session.accountNumbers || []).filter((account) => !title.includes(account));
  if (accounts.length) title += ` · TK ${accounts.join(', ')}`;
  return title;
}

export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

interface CurrentSession {
  id: string;
  name: string;
  note: string;
}

interface SessionsPanelProps {
  current: CurrentSession | null;
  saveState: SaveState;
  savedAt: Date | null;
  /** Lưu ý sẽ được lưu kèm phiên hiện tại. */
  issues: SessionIssue[];
  /** Đổi khi phiên hiện tại được lưu → tải lại danh sách. */
  refreshKey: number;
  opening: boolean;
  onOpen: (id: string) => void;
  onChange: (patch: Partial<CurrentSession>) => void;
  onSaveNow: () => void;
  onDeleted: (id: string) => void;
  /** Công ty đang chọn: chỉ hiện bản lưu của công ty này (null = chưa chọn → hiện tất cả). */
  companyId: string | null;
  /** id → tên công ty, để ghi tên công ty khi xem bản của công ty khác. */
  companyNames: Map<string, string>;
}

const formatTime = (value: string | Date) => new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

/** Phiên làm việc đã lưu của chính tài khoản + ghi chú / lưu ý cần sửa của phiên đang mở. */
export function SessionsPanel({ current, saveState, savedAt, issues, refreshKey, opening, onOpen, onChange, onSaveNow, onDeleted, companyId, companyNames }: SessionsPanelProps) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  /** Xem cả bản lưu của công ty khác / chưa gán công ty. */
  const [includeOthers, setIncludeOthers] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      setSessions((await api.get<SessionSummary[]>('/sessions')).data);
      setError('');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh sách phiên đã lưu.'));
    }
  }, []);

  useEffect(() => void load(), [load, refreshKey]);

  const remove = async (id: string) => {
    try {
      await api.delete(`/sessions/${id}`);
      setConfirmDelete(null);
      onDeleted(id);
      await load();
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xóa được phiên.'));
    }
  };

  const errors = issues.filter((issue) => issue.level === 'error').length;
  // Chỉ bản lưu của công ty đang chọn (bản đang mở luôn hiện).
  const ofCompany = companyId ? sessions.filter((session) => session.companyId === companyId || session.id === current?.id) : sessions;
  const others = sessions.length - ofCompany.length;
  const companyLabel = (id: string | null) => (id ? companyNames.get(id) || 'công ty đã xóa' : 'chưa gán công ty');
  // Tìm theo tên bản lưu, số tài khoản, tên file, ghi chú, công ty, ngày.
  const listed = (includeOthers ? sessions : ofCompany).filter((session) =>
    matchesSearch(query, session.name, session.note, session.fileNames, session.accountNumbers, companyLabel(session.companyId), new Date(session.updatedAt).toLocaleDateString('vi-VN')));
  const visible = showAll || query.trim() ? listed : listed.slice(0, 5);

  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">PHIÊN LÀM VIỆC</p>
          <h2><History className="mr-2 inline text-slate-400" size={17} />Đã lưu của bạn</h2>
          <p className="muted mt-1">Tự lưu ngay khi AI đọc xong, sau đó cứ 5 giây tự lưu nếu có chỉnh sửa (hoặc bấm "Lưu ngay"). Lưu kèm ghi chú và các lỗi / lưu ý cần sửa. Chỉ tài khoản của bạn thấy các phiên này.</p>
        </div>
      </div>

      {current && (
        <div className="session-current mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="text-input min-w-64 flex-1 font-semibold"
              value={current.name}
              onChange={(event) => onChange({ name: event.target.value })}
              aria-label="Tên phiên"
            />
            <button className="button button-primary" disabled={saveState === 'saving'} onClick={onSaveNow} type="button"><Save size={14} /> Lưu ngay</button>
            <span className="session-save-state">
              {saveState === 'saving' ? <><LoaderCircle size={14} className="animate-spin" /> Đang lưu…</>
                : saveState === 'pending' ? <><LoaderCircle size={14} /> Có thay đổi — tự lưu sau vài giây</>
                : saveState === 'error' ? <><CloudOff size={14} className="text-rose-600" /> Chưa lưu được</>
                  : savedAt ? <><Cloud size={14} className="text-emerald-600" /> Đã lưu {formatTime(savedAt)}</> : null}
            </span>
          </div>
          <textarea
            className="text-input mt-2 min-h-16 w-full py-2"
            value={current.note}
            onChange={(event) => onChange({ note: event.target.value })}
            placeholder="Ghi chú cần sửa cho lần sau, vd: hỏi lại khách khoản 9.000.000 ngày 17/02; chờ bảng TK tháng 3…"
            aria-label="Ghi chú cần sửa"
          />
          <p className="muted mt-1 flex items-center gap-1 text-xs">
            <AlertTriangle size={13} /> Lưu kèm {errors} lỗi và {issues.length - errors} lưu ý hiện tại (chụp lại mỗi lần lưu).
          </p>
        </div>
      )}

      {error && <div className="error-banner mt-3" role="alert">{error}</div>}

      {(includeOthers ? sessions : ofCompany).length > 5 && (
        <SearchInput className="mt-4 w-full sm:w-96" value={query} onChange={setQuery} placeholder="Tìm bản lưu theo tên, số tài khoản, tên file, ngày…" count={listed.length} />
      )}
      <ul className="mt-4 space-y-2">
        {query.trim() && !listed.length && <li className="muted text-sm">Không có bản lưu nào khớp "{query}".</li>}
        {!query.trim() && !listed.length && (
          <li className="muted text-sm">
            {companyId ? `Chưa có bản lưu nào của ${companyLabel(companyId)}.` : 'Chưa có phiên nào.'} Bóc tách sao kê xong sẽ tự tạo phiên.
          </li>
        )}
        {visible.map((session) => {
          const isCurrent = session.id === current?.id;
          return (
            <li className={`session-row ${isCurrent ? 'session-row-current' : ''}`} key={session.id}>
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-slate-700" title={sessionTitle(session)}>{sessionTitle(session)}{isCurrent && <span className="badge badge-info ml-2">Đang mở</span>}
                  {companyId && session.companyId !== companyId && <span className="badge badge-neutral ml-2" title="Mở bản này sẽ chuyển sang công ty của bản lưu">{companyLabel(session.companyId)}</span>}
                </div>
                <div className="muted truncate text-xs">
                  {session.transactionCount} giao dịch · {session.fileNames.join(', ') || '—'} · sửa lần cuối {formatTime(session.updatedAt)}
                </div>
                {session.note && <div className="mt-1 truncate text-xs text-slate-600" title={session.note}>📝 {session.note}</div>}
                {(session.errorCount > 0 || session.warningCount > 0) && (
                  <button className="link-button mt-1" onClick={() => setExpanded(expanded === session.id ? null : session.id)} type="button">
                    {session.errorCount > 0 && <span className="badge badge-error">{session.errorCount} lỗi</span>}
                    {session.warningCount > 0 && <span className="badge badge-warn ml-1">{session.warningCount} lưu ý</span>}
                    <span className="ml-1">{expanded === session.id ? 'Ẩn' : 'Xem cần sửa'}</span>
                  </button>
                )}
                {expanded === session.id && (
                  <ul className="issue-list mt-2 max-h-48 overflow-y-auto">
                    {session.issues.map((issue, index) => (
                      <li key={index} className={issue.level === 'error' ? 'issue-error' : 'issue-warning'}>
                        <span>{issue.row ? `Dòng ${issue.row}: ` : ''}{issue.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {!isCurrent && (
                  <button className="button button-secondary" disabled={opening} onClick={() => onOpen(session.id)} type="button"><FolderOpen size={14} /> Mở</button>
                )}
                {confirmDelete === session.id ? (
                  <>
                    <button className="button button-ghost text-rose-700" onClick={() => void remove(session.id)} type="button">Xác nhận xóa</button>
                    <button className="button button-ghost" onClick={() => setConfirmDelete(null)} type="button">Hủy</button>
                  </>
                ) : (
                  <button className="icon-button danger-icon" onClick={() => setConfirmDelete(session.id)} title="Xóa phiên" type="button"><Trash2 size={15} /></button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        {listed.length > 5 && (
          <button className="link-button" onClick={() => setShowAll(!showAll)} type="button">{showAll ? 'Thu gọn' : `Xem tất cả ${listed.length} phiên`}</button>
        )}
        {companyId && others > 0 && (
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" checked={includeOthers} onChange={(event) => setIncludeOthers(event.target.checked)} />
            Hiện cả {others} bản của công ty khác / chưa gán công ty
          </label>
        )}
      </div>
    </section>
  );
}
