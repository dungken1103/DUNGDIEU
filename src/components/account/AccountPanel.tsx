import { useState, type FormEvent } from 'react';
import { LogOut, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { ROLE_LABELS, useAuth } from '../../lib/core/auth';
import { useEscape } from '../../lib/ui/useEscape';
import { PasswordInput } from './PasswordInput';

/** Tài khoản của tôi: đổi mật khẩu, đăng xuất các thiết bị khác. */
export function AccountPanel({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  useEscape(onClose);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const run = async (request: () => Promise<unknown>, failure: string, success: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request();
      setNotice(success);
      return true;
    } catch (requestError) {
      setError(await errorMessage(requestError, failure));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (next !== confirm) {
      setError('Mật khẩu nhập lại không khớp.');
      return;
    }
    const ok = await run(
      () => api.post('/auth/change-password', { currentPassword: current, newPassword: next }),
      'Không đổi được mật khẩu.',
      'Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.',
    );
    if (ok) {
      setCurrent('');
      setNext('');
      setConfirm('');
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <section className="card w-full max-w-md">
        <div className="section-heading">
          <div>
            <p className="eyebrow">TÀI KHOẢN CỦA TÔI</p>
            <h2>{user?.name || user?.email}</h2>
            <p className="muted mt-1">{user?.email} · {user ? ROLE_LABELS[user.role] : ''}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        {notice && <div className="notice-banner mt-3" role="status">{notice}</div>}

        <form className="mt-4 space-y-3" onSubmit={changePassword}>
          <p className="eyebrow">ĐỔI MẬT KHẨU</p>
          {user?.hasPassword && (
            <label className="auth-field">Mật khẩu hiện tại<PasswordInput className="text-input" required autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} /></label>
          )}
          {!user?.hasPassword && <p className="muted text-xs">Tài khoản chưa có mật khẩu (trước đây đăng nhập bằng Google) — đặt mật khẩu để đăng nhập bằng email.</p>}
          <label className="auth-field">Mật khẩu mới<PasswordInput className="text-input" required autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} /></label>
          <label className="auth-field">Nhập lại mật khẩu mới<PasswordInput className="text-input" required autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
          <p className="muted text-xs">Ít nhất 8 ký tự, có cả chữ và số, không chứa tên email.</p>
          <button className="button button-primary w-full justify-center" disabled={busy} type="submit">Đổi mật khẩu</button>
        </form>

        <div className="auth-divider"><span>bảo mật</span></div>
        <button
          className="button button-secondary w-full justify-center"
          disabled={busy}
          onClick={() => void run(() => api.post('/auth/logout-all'), 'Không đăng xuất được.', 'Đã đăng xuất mọi thiết bị khác (thiết bị này vẫn đăng nhập).')}
          type="button"
        >
          <LogOut size={15} /> Đăng xuất tất cả thiết bị khác
        </button>
        <p className="muted mt-2 text-xs">Dùng khi nghi ngờ người khác đang dùng tài khoản của bạn, hoặc quên đăng xuất ở máy khác.</p>
      </section>
    </div>
  );
}
