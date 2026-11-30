import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { User } from '../lib/auth';
import { ExcelFilterCell, ExcelFilterStatus } from './ExcelFilter';
import { useExcelFilter } from '../lib/excelFilter';

export interface AuditRow {
  id: number;
  at: string;
  userId: number | null;
  userEmail: string | null;
  action: string;
  summary: string;
  entityType: string | null;
  entityId: string | null;
  ip: string | null;
  success: boolean;
  count: number;
}

const GROUPS: [string, string][] = [
  ['', 'Tất cả thao tác'],
  ['auth', 'Đăng nhập / tài khoản'],
  ['user', 'Quản lý người dùng'],
  ['company', 'Công ty, danh mục, quy tắc'],
  ['statement', 'Bóc tách sao kê'],
  ['invoice', 'Đọc hóa đơn'],
  ['export', 'Xuất file'],
  ['session', 'Phiên làm việc'],
  ['key', 'API key'],
];

const formatTime = (value: string) => new Date(value).toLocaleString('vi-VN');

/** Nhật ký thao tác (admin): ai làm gì, lúc nào, thành công hay thất bại. */
export function AuditPanel({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [userId, setUserId] = useState('');
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');
  const auditValues = useCallback((row: AuditRow): Record<string, unknown> => ({ at: formatTime(row.at), user: row.userEmail, summary: row.summary, count: row.count, ip: row.ip }), []);
  const excel = useExcelFilter(auditValues);
  const [failedOnly, setFailedOnly] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<AuditRow[]>('/audit', { params: { limit: 500, userId: userId || undefined, action: action || undefined, search: search.trim() || undefined } });
      setRows(data);
      setError('');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được nhật ký.'));
    } finally {
      setLoading(false);
    }
  }, [userId, action, search]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 300);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    api.get<User[]>('/auth/users').then(({ data }) => setUsers(data)).catch(() => undefined);
  }, []);

  const visible = failedOnly ? rows.filter((row) => !row.success) : rows;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <section className="card max-h-[90vh] w-full max-w-6xl overflow-y-auto">
        <div className="section-heading">
          <div>
            <p className="eyebrow">QUẢN TRỊ</p>
            <h2>Nhật ký thao tác</h2>
            <p className="muted mt-1">Ai làm gì, lúc nào. Tự lưu phiên làm việc được gộp thành một dòng (cột "Số lần", giờ là lần sửa cuối). Lưu 365 ngày.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <select className="cell-select" value={userId} onChange={(event) => setUserId(event.target.value)} aria-label="Người dùng">
            <option value="">Mọi người dùng</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.email}</option>)}
          </select>
          <select className="cell-select" value={action} onChange={(event) => setAction(event.target.value)} aria-label="Loại thao tác">
            {GROUPS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <input className="text-input min-w-56" placeholder="Tìm theo nội dung / email…" value={search} onChange={(event) => setSearch(event.target.value)} />
          <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={failedOnly} onChange={(event) => setFailedOnly(event.target.checked)} /> Chỉ thao tác thất bại</label>
          <button className="button button-ghost ml-auto" disabled={loading} onClick={() => void load()} type="button"><RefreshCw size={14} /> Tải lại</button>
        </div>

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}

        <ExcelFilterStatus state={excel} shown={excel.apply(visible).length} total={visible.length} />
        <div className="table-scroll mt-4">
          <table className="transaction-table">
            <thead>
              <tr><th>Thời gian</th><th>Người dùng</th><th>Thao tác</th><th>Số lần</th><th>IP</th></tr>
              <tr>
                {['at', 'user', 'summary', 'count', 'ip'].map((name) => <ExcelFilterCell key={name} name={name} rows={visible} state={excel} />)}
              </tr>
            </thead>
            <tbody>
              {!visible.length && <tr><td className="empty-table" colSpan={5}>{loading ? 'Đang tải…' : 'Chưa có thao tác nào.'}</td></tr>}
              {excel.apply(visible).map((row) => (
                <tr key={row.id} className={row.success ? '' : 'row-error'}>
                  <td className="whitespace-nowrap text-xs">{formatTime(row.at)}</td>
                  <td className="text-xs">{row.userEmail || '—'}</td>
                  <td className="text-sm">{row.summary}</td>
                  <td className="text-xs">{row.count > 1 ? row.count : ''}</td>
                  <td className="text-[11px] text-slate-500">{row.ip || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
