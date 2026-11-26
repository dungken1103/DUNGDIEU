import { useEffect, useState, type FormEvent } from 'react';
import { Clock, Landmark, LogOut } from 'lucide-react';
import { API_URL, api, errorMessage } from '../lib/api';
import { useAuth, type User } from '../lib/auth';

/** Màn hình đăng nhập / đăng ký (email + mật khẩu hoặc Google). */
export function LoginScreen() {
  const { setUser } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [googleEnabled, setGoogleEnabled] = useState(false);

  useEffect(() => {
    api.get<{ googleEnabled: boolean }>('/auth/config').then(({ data }) => setGoogleEnabled(data.googleEnabled)).catch(() => undefined);
    // Lỗi từ luồng Google OAuth được trả về qua ?authError=…
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('authError');
    if (authError) {
      setError(authError);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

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
          <div className="brand-mark"><Landmark size={21} /></div>
          <div><div className="font-bold tracking-tight text-slate-900">Sổ Sách</div><div className="text-xs text-slate-500">Bank statement assistant</div></div>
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
          <label className="auth-field">Mật khẩu<input className="text-input" type="password" required minLength={mode === 'register' ? 8 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
          {mode === 'register' && (
            <label className="auth-field">Nhập lại mật khẩu<input className="text-input" type="password" required value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" /></label>
          )}
          {error && <div className="error-banner" role="alert">{error}</div>}
          <button className="button button-primary w-full justify-center" disabled={busy} type="submit">
            {busy ? <span className="spinner" /> : null}
            {mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}
          </button>
          {mode === 'register' && <p className="muted text-xs">Tài khoản mới cần quản trị viên duyệt trước khi dùng (tài khoản đầu tiên tự là quản trị viên).</p>}
        </form>

        <div className="auth-divider"><span>hoặc</span></div>
        <a
          className={`button button-secondary w-full justify-center ${googleEnabled ? '' : 'pointer-events-none opacity-50'}`}
          href={`${API_URL}/auth/google`}
          title={googleEnabled ? '' : 'Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET trong backend/.env'}
        >
          <GoogleIcon /> Đăng nhập bằng Google
        </a>
        {!googleEnabled && <p className="muted mt-2 text-center text-[11px]">Đăng nhập Google chưa được cấu hình trên máy chủ.</p>}
      </section>
    </main>
  );
}

/** Đã đăng nhập nhưng tài khoản chưa được duyệt. */
export function PendingScreen() {
  const { user, refresh, logout } = useAuth();
  return (
    <main className="auth-page">
      <section className="card auth-card text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-amber-50 text-amber-600"><Clock size={24} /></div>
        <h2 className="mt-4">Đang chờ duyệt</h2>
        <p className="muted mt-2 text-sm">Tài khoản <b>{user?.email}</b> đã đăng ký. Quản trị viên cần duyệt trước khi bạn dùng được công cụ.</p>
        <div className="mt-5 flex justify-center gap-2">
          <button className="button button-primary" onClick={() => void refresh()} type="button">Kiểm tra lại</button>
          <button className="button button-ghost" onClick={() => void logout()} type="button"><LogOut size={15} /> Đăng xuất</button>
        </div>
      </section>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
