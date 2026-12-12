import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ComparePage } from './components/compare/ComparePage';
import { LoginScreen, PendingScreen } from './components/account/AuthScreen';
import { HomePage, type ModuleId } from './components/home/HomePage';
import { InvoicePortalPage } from './components/invoice/InvoicePortalPage';
import { LaborPage } from './components/labor/LaborPage';
import { AuthProvider, useAuth } from './lib/core/auth';
import './styles.css';

/** Màn hình theo địa chỉ: #/sao-ke = sao kê → MISA; còn lại = trang chủ (F5 vẫn giữ đúng màn hình). */
const HASH_BY_MODULE: Record<ModuleId, string> = { statement: '#/sao-ke', invoices: '#/hoa-don', invoiceSync: '#/dong-bo-hoa-don', labor: '#/nguoi-lao-dong', compare: '#/so-sanh-hoa-don' };
const moduleFromHash = (): ModuleId | 'home' =>
  (Object.entries(HASH_BY_MODULE).find(([, hash]) => hash === window.location.hash)?.[0] as ModuleId | undefined) || 'home';

/** Chỉ vào được công cụ khi đã đăng nhập và tài khoản đã được duyệt. */
function Root() {
  const { user } = useAuth();
  const [screen, setScreen] = useState<ModuleId | 'home'>(moduleFromHash);
  const [compareMounted, setCompareMounted] = useState(screen === 'compare');
  // Đã mở màn hình sao kê thì giữ nguyên (chỉ ẩn) khi về trang chủ — không mất bản đang làm.
  const [statementMounted, setStatementMounted] = useState(screen === 'statement');

  useEffect(() => {
    const onHashChange = () => setScreen(moduleFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  useEffect(() => {
    if (screen === 'statement') setStatementMounted(true);
    if (screen === 'compare') setCompareMounted(true);
  }, [screen]);

  const go = (next: ModuleId | 'home') => {
    window.location.hash = next === 'home' ? '' : HASH_BY_MODULE[next];
    setScreen(next);
    window.scrollTo({ top: 0 });
  };

  if (user === undefined) return <div className="auth-page"><span className="spinner" /></div>;
  if (!user) return <LoginScreen />;
  if (user.status !== 'ACTIVE') return <PendingScreen />;
  return (
    <>
      {screen === 'home' && <HomePage onOpen={go} />}
      {screen === 'invoices' && <InvoicePortalPage onHome={() => go('home')} />}
      {/* Nút gạt của admin chỉ ẩn / hiện card trên trang chủ: card đang ẩn vẫn mở được bằng địa chỉ. */}
      {screen === 'invoiceSync' && <InvoicePortalPage key="sync" onHome={() => go('home')} sync />}
      {screen === 'labor' && <LaborPage onHome={() => go('home')} />}
      {/* Giữ lại khi về trang chủ để không phải chọn file lại. */}
      {compareMounted && <div hidden={screen !== 'compare'}><ComparePage onHome={() => go('home')} /></div>}
      {statementMounted && (
        <div hidden={screen !== 'statement'}>
          <App onHome={() => go('home')} />
        </div>
      )}
    </>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>,
);
