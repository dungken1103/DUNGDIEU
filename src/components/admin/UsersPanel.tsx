import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { KeyRound, LogOut, Pencil, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { confirmDialog } from '../../lib/ui/confirm';
import { api, errorMessage } from '../../lib/core/api';
import { ROLE_LABELS, useAuth, type User, type UserRole, type UserStatus } from '../../lib/core/auth';
import { PasswordInput } from '../account/PasswordInput';
import { matchesSearch } from '../../lib/core/text';
import { SearchInput } from '../common/SearchInput';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { SheetTable } from '../common/SheetTable';
import { useExcelFilter } from '../../lib/core/excelFilter';

const STATUS_BADGE: Record<UserStatus, [string, string]> = {
  PENDING: ['Chờ duyệt', 'badge-warn'],
  ACTIVE: ['Hoạt động', 'badge-ok'],
  DISABLED: ['Đã khóa', 'badge-error'],
};

/** Thao tác đang mở trên một dòng (nhập tên mới / mật khẩu mới / xác nhận xóa). */
type RowAction = { id: number; kind: 'rename' | 'password' | 'delete'; value: string } | null;

const PASSWORD_HINT = 'Ít nhất 8 ký tự, có cả chữ và số.';

/** Admin: tạo tài khoản, duyệt, khóa / mở khóa, phân quyền, đổi tên, đặt lại mật khẩu, buộc đăng xuất, xóa. */
export function UsersPanel() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [query, setQuery] = useState('');
  const userValues = useCallback((user: User): Record<string, unknown> => ({
    email: user.email,
    name: user.name,
    method: [user.hasPassword && 'Mật khẩu', user.hasGoogle && 'Google'].filter(Boolean).join(', '),
    role: ROLE_LABELS[user.role] || user.role,
    status: STATUS_BADGE[user.status][0],
    sessions: user.activeSessions || 0,
    lastLogin: user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString('vi-VN') : '',
  }), []);
  const excel = useExcelFilter(userValues);
  const searchedUsers = users.filter((user) => matchesSearch(query, user.name, user.email, ROLE_LABELS[user.role], user.status === 'ACTIVE' ? 'hoạt động' : user.status === 'PENDING' ? 'chờ duyệt' : 'đã khóa'));
  const shownUsers = excel.apply(searchedUsers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<RowAction>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ email: '', name: '', password: '', role: 'USER' as UserRole });

  const load = useCallback(async () => {
    try {
      setUsers((await api.get<User[]>('/auth/users')).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh sách người dùng.'));
    }
  }, []);

  useEffect(() => void load(), [load]);

  const run = async (request: () => Promise<{ data: User[] }>, failure: string, success = '') => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setUsers((await request()).data);
      setAction(null);
      if (success) setNotice(success);
      return true;
    } catch (requestError) {
      setError(await errorMessage(requestError, failure));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const update = (id: number, patch: { role?: UserRole; status?: UserStatus; name?: string }) =>
    run(() => api.patch<User[]>(`/auth/users/${id}`, patch), 'Không cập nhật được người dùng.');

  const changeRole = async (user: User, role: UserRole) => {
    if (role === 'ADMIN' && !(await confirmDialog({ title: 'Đổi thành Quản trị viên', message: `Cho ${user.name || user.email} làm Quản trị viên?\n\nNgười này sẽ thấy mọi công ty và sửa / xóa được mọi tài khoản, API key, cài đặt.`, confirmText: 'Đổi quyền' }))) return;
    await update(user.id, { role });
  };
  const disable = async (user: User) => {
    if (await confirmDialog({ title: 'Khóa tài khoản', message: `Khóa ${user.name || user.email}? Người này bị đăng xuất ngay và không vào được web cho tới khi mở khóa.`, confirmText: 'Khóa', danger: true })) await update(user.id, { status: 'DISABLED' });
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(() => api.post<User[]>('/auth/users', draft), 'Không tạo được tài khoản.', `Đã tạo tài khoản ${draft.email}.`);
    if (ok) {
      setDraft({ email: '', name: '', password: '', role: 'USER' });
      setCreating(false);
    }
  };

  const confirmAction = () => {
    if (!action || busy || (action.kind !== 'delete' && !action.value.trim())) return;
    const target = users.find((item) => item.id === action.id);
    if (action.kind === 'rename') void update(action.id, { name: action.value });
    if (action.kind === 'password') {
      void run(() => api.patch<User[]>(`/auth/users/${action.id}/password`, { newPassword: action.value }), 'Không đặt lại được mật khẩu.',
        `Đã đặt lại mật khẩu cho ${target?.email}. Người đó đã bị đăng xuất khỏi mọi thiết bị.`);
    }
    if (action.kind === 'delete') void run(() => api.delete<User[]>(`/auth/users/${action.id}`), 'Không xóa được người dùng.', `Đã xóa ${target?.email}.`);
  };

  const pending = users.filter((user) => user.status === 'PENDING').length;

  return (
    <div className="admin-embed" role="dialog" aria-modal="true">
      <section className="card panel-modal">
        <div className="flex items-start justify-between gap-4">
          <div>
            {pending > 0 && <span className="badge badge-warn mb-1 inline-block">{pending} tài khoản chờ duyệt</span>}
            <p className="muted text-sm">
              Tài khoản tự đăng ký phải được duyệt mới dùng được. Khóa, đặt lại mật khẩu hoặc buộc đăng xuất sẽ đăng xuất người đó khỏi mọi thiết bị ngay.
            </p>
          </div>
          <div className="flex flex-none items-center gap-2">
            <button className="button button-primary whitespace-nowrap" onClick={() => setCreating(!creating)} type="button">{creating ? 'Đóng' : <><UserPlus size={14} /> Tạo tài khoản</>}</button>
          </div>
        </div>

        {creating && (
          <form className="option-group mt-4 grid grid-cols-1 gap-2 sm:grid-cols-5" onSubmit={create}>
            <input className="text-input" type="email" required placeholder="Email" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
            <input className="text-input" placeholder="Họ tên" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <PasswordInput className="text-input" required placeholder="Mật khẩu" title={PASSWORD_HINT} autoComplete="new-password" value={draft.password} onChange={(event) => setDraft({ ...draft, password: event.target.value })} />
            <select className="cell-select" value={draft.role} onChange={(event) => setDraft({ ...draft, role: event.target.value as UserRole })}>
              <option value="USER">Người dùng</option>
              <option value="MANAGER">Quản lý</option>
              <option value="ADMIN">Quản trị viên</option>
            </select>
            <button className="button button-primary" disabled={busy} type="submit">Tạo (dùng được ngay)</button>
            <p className="muted text-xs sm:col-span-5">{PASSWORD_HINT} Gửi mật khẩu cho người dùng qua kênh riêng; họ nên tự đổi sau lần đăng nhập đầu.</p>
          </form>
        )}

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        {notice && <div className="notice-banner mt-3" role="status">{notice}</div>}

        {users.length > 5 && (
          <SearchInput className="mt-4 w-full sm:w-96" value={query} onChange={setQuery} placeholder="Tìm theo tên, email, quyền, trạng thái…"
            count={searchedUsers.length} total={users.length} />
        )}
        <ExcelFilterStatus state={excel} shown={shownUsers.length} total={searchedUsers.length} />
        <div className="table-scroll mt-4">
          <SheetTable sheet="users" className="transaction-table users-table admin-table">
            <thead>
              <tr><th>Email</th><th>Họ tên</th><th title="Cách đăng nhập">Cách vào</th><th>Quyền</th><th>Trạng thái</th><th title="Số thiết bị đang đăng nhập">Thiết bị</th><th>Đăng nhập cuối</th><th /></tr>
              <tr>
                {['email', 'name', 'method', 'role', 'status', 'sessions', 'lastLogin', ''].map((name, index) => (
                  <ExcelFilterCell key={index} name={name || undefined} rows={searchedUsers} state={excel} />
                ))}
              </tr>
            </thead>
            <tbody>
              {shownUsers.map((user) => {
                const self = user.id === me?.id;
                const locked = self || !!user.isEnvAdmin;
                const [statusLabel, statusClass] = STATUS_BADGE[user.status];
                const editing = action?.id === user.id ? action : null;
                return (
                  <tr key={user.id}>
                    <td className="font-medium text-slate-700">
                      {user.email}
                      {self && <span className="muted"> (bạn)</span>}
                      {user.isEnvAdmin && <span className="badge badge-info ml-1" title="Khai báo trong backend/.env — sửa trong .env">.env</span>}
                    </td>
                    <td>{user.name}</td>
                    <td className="text-xs">{[user.hasPassword && 'Mật khẩu', user.hasGoogle && 'Google'].filter(Boolean).join(', ')}</td>
                    <td>
                      <select className="cell-select" value={user.role} disabled={busy || locked} onChange={(event) => void changeRole(user, event.target.value as UserRole)}>
                        <option value="USER">Người dùng</option>
                        <option value="MANAGER">Quản lý</option>
                        <option value="ADMIN">Quản trị viên</option>
                      </select>
                    </td>
                    <td><span className={`badge ${statusClass}`}>{statusLabel}</span></td>
                    <td className="text-xs">{user.activeSessions ? `${user.activeSessions} thiết bị` : '—'}</td>
                    <td className="text-xs">{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString('vi-VN') : '—'}</td>
                    <td className="whitespace-nowrap">
                      {editing ? (
                        <div className="flex items-center gap-1">
                          {editing.kind === 'delete' ? (
                            <span className="max-w-40 whitespace-normal text-xs text-rose-700">Xóa vĩnh viễn {user.email}?</span>
                          ) : editing.kind === 'password' ? (
                            <PasswordInput
                              className="text-input w-44"
                              autoFocus
                              autoComplete="new-password"
                              placeholder="Mật khẩu mới"
                              title={PASSWORD_HINT}
                              value={editing.value}
                              onChange={(event) => setAction({ ...editing, value: event.target.value })}
                              onKeyDown={(event) => { if (event.key === 'Enter') confirmAction(); if (event.key === 'Escape') setAction(null); }}
                            />
                          ) : (
                            <input
                              className="text-input w-44"
                              autoFocus
                              autoComplete="off"
                              placeholder="Tên mới"
                              value={editing.value}
                              onChange={(event) => setAction({ ...editing, value: event.target.value })}
                              onKeyDown={(event) => { if (event.key === 'Enter') confirmAction(); if (event.key === 'Escape') setAction(null); }}
                            />
                          )}
                          <button className={`button ${editing.kind === 'delete' ? 'button-ghost text-rose-700' : 'button-primary'}`} disabled={busy || (editing.kind !== 'delete' && !editing.value.trim())} onClick={confirmAction} type="button">
                            {editing.kind === 'delete' ? 'Xác nhận xóa' : 'Lưu'}
                          </button>
                          <button className="button button-ghost" onClick={() => setAction(null)} type="button">Hủy</button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          {!locked && user.status !== 'ACTIVE' && (
                            <button className="button button-primary" disabled={busy} onClick={() => void update(user.id, { status: 'ACTIVE' })} type="button">
                              <ShieldCheck size={14} /> {user.status === 'PENDING' ? 'Duyệt' : 'Mở khóa'}
                            </button>
                          )}
                          {!locked && user.status !== 'DISABLED' && (
                            <button className="button button-ghost" disabled={busy} onClick={() => void disable(user)} type="button">Khóa</button>
                          )}
                          <button className="icon-button" disabled={busy} onClick={() => setAction({ id: user.id, kind: 'rename', value: user.name })} title="Đổi tên" type="button"><Pencil size={15} /></button>
                          {!locked && (
                            <>
                              <button className="icon-button" disabled={busy} onClick={() => setAction({ id: user.id, kind: 'password', value: '' })} title="Đặt lại mật khẩu" type="button"><KeyRound size={15} /></button>
                              <button
                                className="icon-button"
                                disabled={busy || !user.activeSessions}
                                onClick={() => void run(() => api.post<User[]>(`/auth/users/${user.id}/logout`), 'Không đăng xuất được.', `Đã đăng xuất ${user.email} khỏi mọi thiết bị.`)}
                                title="Buộc đăng xuất mọi thiết bị"
                                type="button"
                              >
                                <LogOut size={15} />
                              </button>
                              <button className="icon-button danger-icon" disabled={busy} onClick={() => setAction({ id: user.id, kind: 'delete', value: '' })} title="Xóa tài khoản" type="button"><Trash2 size={15} /></button>
                            </>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </SheetTable>
        </div>
      </section>
    </div>
  );
}
