import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Trash2, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth, type User, type UserRole, type UserStatus } from '../lib/auth';

const STATUS_BADGE: Record<UserStatus, [string, string]> = {
  PENDING: ['Chờ duyệt', 'badge-warn'],
  ACTIVE: ['Hoạt động', 'badge-ok'],
  DISABLED: ['Đã khóa', 'badge-error'],
};

/** Admin: duyệt tài khoản mới, khóa / mở khóa, cấp quyền admin, xóa. */
export function UsersPanel({ onClose }: { onClose: () => void }) {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setUsers((await api.get<User[]>('/auth/users')).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh sách người dùng.'));
    }
  }, []);

  useEffect(() => void load(), [load]);

  const run = async (request: () => Promise<{ data: User[] }>, failure: string) => {
    setBusy(true);
    setError('');
    try {
      setUsers((await request()).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, failure));
    } finally {
      setBusy(false);
      setConfirmDelete(null);
    }
  };

  const update = (id: number, patch: { role?: UserRole; status?: UserStatus }) =>
    run(() => api.patch<User[]>(`/auth/users/${id}`, patch), 'Không cập nhật được người dùng.');

  const pending = users.filter((user) => user.status === 'PENDING').length;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <section className="card max-h-[90vh] w-full max-w-4xl overflow-y-auto">
        <div className="section-heading">
          <div>
            <p className="eyebrow">QUẢN TRỊ</p>
            <h2>Người dùng {pending > 0 && <span className="badge badge-warn">{pending} chờ duyệt</span>}</h2>
            <p className="muted mt-1">Tài khoản mới đăng ký phải được duyệt mới dùng được. Khóa tài khoản sẽ đăng xuất người đó ngay.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>
        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        <div className="table-scroll mt-4">
          <table className="transaction-table">
            <thead>
              <tr><th>Email</th><th>Họ tên</th><th>Đăng nhập bằng</th><th>Quyền</th><th>Trạng thái</th><th>Lần đăng nhập cuối</th><th /></tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const self = user.id === me?.id;
                const [statusLabel, statusClass] = STATUS_BADGE[user.status];
                return (
                  <tr key={user.id}>
                    <td className="font-medium text-slate-700">{user.email}{self && <span className="muted"> (bạn)</span>}</td>
                    <td>{user.name}</td>
                    <td className="text-xs">{[user.hasPassword && 'Mật khẩu', user.hasGoogle && 'Google'].filter(Boolean).join(', ')}</td>
                    <td>
                      <select className="cell-select" value={user.role} disabled={busy || self} onChange={(event) => void update(user.id, { role: event.target.value as UserRole })}>
                        <option value="USER">Người dùng</option>
                        <option value="ADMIN">Quản trị viên</option>
                      </select>
                    </td>
                    <td><span className={`badge ${statusClass}`}>{statusLabel}</span></td>
                    <td className="whitespace-nowrap text-xs">{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString('vi-VN') : '—'}</td>
                    <td className="whitespace-nowrap">
                      {!self && (
                        <div className="flex items-center gap-1">
                          {user.status !== 'ACTIVE' && (
                            <button className="button button-primary" disabled={busy} onClick={() => void update(user.id, { status: 'ACTIVE' })} type="button">
                              <ShieldCheck size={14} /> {user.status === 'PENDING' ? 'Duyệt' : 'Mở khóa'}
                            </button>
                          )}
                          {user.status !== 'DISABLED' && (
                            <button className="button button-ghost" disabled={busy} onClick={() => void update(user.id, { status: 'DISABLED' })} type="button">Khóa</button>
                          )}
                          {confirmDelete === user.id ? (
                            <>
                              <button className="button button-ghost text-rose-700" disabled={busy} onClick={() => void run(() => api.delete<User[]>(`/auth/users/${user.id}`), 'Không xóa được người dùng.')} type="button">Xác nhận xóa</button>
                              <button className="button button-ghost" onClick={() => setConfirmDelete(null)} type="button">Hủy</button>
                            </>
                          ) : (
                            <button className="icon-button danger-icon" disabled={busy} onClick={() => setConfirmDelete(user.id)} title="Xóa tài khoản" type="button"><Trash2 size={15} /></button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
