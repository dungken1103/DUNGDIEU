import { useState, type FormEvent } from 'react';
import { Clock, LogOut } from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { api, errorMessage } from '../../lib/core/api';
import { useAuth, type User } from '../../lib/core/auth';
import { PasswordInput } from './PasswordInput';

/** Màn hình đăng nhập / đăng ký bằng email + mật khẩu (chạy nội bộ, không cần Internet). */
export function LoginScreen() {
  const { setUser } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'register' && password !== confirm) {
      setError('Mật khẩu nhập lại không khớp.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post<User>(mode === 'login' ? '/auth/login' : '/auth/register', mode === 'login' ? { email, password } : { email, password, name });
      setUser(data);
    } catch (requestError) {
      setError(await errorMessage(requestError, mode === 'login' ? 'Không đăng nhập được.' : 'Không đăng ký được.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="card auth-card">
        <div className="flex items-center gap-3">
          <div className="brand-mark"><BrandLogo size={32} /></div>
          <div><div className="font-bold tracking-tight text-slate-900">Dịch vụ kế toán</div><div className="text-xs text-slate-500">Công cụ kế toán nội bộ</div></div>
        </div>

        <div className="tab-switch mt-6 w-full">
          <button className={`flex-1 ${mode === 'login' ? 'tab-active' : ''}`} onClick={() => { setMode('login'); setError(''); }} type="button">Đăng nhập</button>
          <button className={`flex-1 ${mode === 'register' ? 'tab-active' : ''}`} onClick={() => { setMode('register'); setError(''); }} type="button">Đăng ký</button>
        </div>

        <form className="mt-5 space-y-3" onSubmit={submit}>
          {mode === 'register' && (
            <label className="auth-field">Họ tên<input className="text-input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" /></label>
          )}
          <label className="auth-field">Email<input className="text-input" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label>
          <label className="auth-field">Mật khẩu<PasswordInput className="text-input" required minLength={mode === 'register' ? 8 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
          {mode === 'register' && (
            <label className="auth-field">Nhập lại mật khẩu<PasswordInput className="text-input" required value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" /></label>
          )}
          {error && <div className="error-banner" role="alert">{error}</div>}
          <button className="button button-primary w-full justify-center" disabled={busy} type="submit">
            {busy ? <span className="spinner" /> : null}
            {mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}
          </button>
          {mode === 'register' && <p className="muted text-xs">Mật khẩu ít nhất 8 ký tự, có cả chữ và số. Tài khoản mới cần quản trị viên duyệt trước khi dùng.</p>}
        </form>

      </section>
    </main>
  );
}

/** Đã đăng nhập nhưng tài khoản chưa được duyệt. */
export function PendingScreen() {
  const { user, refresh, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  /** Được duyệt thì màn hình này tự biến mất; còn ở đây nghĩa là vẫn chờ, phải nói rõ để không tưởng nút hỏng. */
  const check = async () => {
    setBusy(true);
    setMessage('');
    try {
      await refresh();
      setMessage(`Vẫn chưa được duyệt (kiểm tra lúc ${new Date().toLocaleTimeString('vi-VN')}).`);
    } catch (requestError) {
      setMessage(await errorMessage(requestError, 'Không kiểm tra được, thử lại sau.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="auth-page">
      <section className="card auth-card text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-amber-50 text-amber-600"><Clock size={24} /></div>
        <h2 className="mt-4 text-lg font-bold text-slate-900">Đang chờ duyệt</h2>
        <p className="muted mt-2 text-sm">Tài khoản <b>{user?.email}</b> đã đăng ký. Quản trị viên cần duyệt trước khi bạn dùng được công cụ.</p>
        {message && <p className="mt-3 text-sm font-medium text-amber-700" role="status">{message}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <button className="button button-primary" disabled={busy} onClick={() => void check()} type="button">{busy && <span className="spinner" />} Kiểm tra lại</button>
          <button className="button button-ghost" onClick={() => void logout()} type="button"><LogOut size={15} /> Đăng xuất</button>
        </div>
      </section>
    </main>
  );
}
