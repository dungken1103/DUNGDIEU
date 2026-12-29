import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AdminPage } from './components/admin/AdminPage';
import { RunnerHost } from './components/admin/RunnerHost';
import { ComparePage } from './components/compare/ComparePage';
import { DebtPage } from './components/debt/DebtPage';
import { LoginScreen, PendingScreen } from './components/account/AuthScreen';
import { HomePage, type ModuleId } from './components/home/HomePage';
import { InvoicePortalPage } from './components/invoice/InvoicePortalPage';
import { RunNotices } from './components/invoice/RunNoticeDialog';
import { LaborPage } from './components/labor/LaborPage';
import { StockIssuePage } from './components/stock/StockIssuePage';
import { AuthProvider, useAuth } from './lib/core/auth';
import './styles.css';

/** Màn hình theo địa chỉ: #/sao-ke = sao kê → MISA; còn lại = trang chủ (F5 vẫn giữ đúng màn hình). */
const HASH_BY_MODULE: Record<ModuleId, string> = { statement: '#/sao-ke', invoices: '#/hoa-don', invoiceSync: '#/dong-bo-hoa-don', labor: '#/nguoi-lao-dong', compare: '#/so-sanh-hoa-don', debt: '#/doi-soat-cong-no', stockIssue: '#/phieu-xuat-kho' };
const ADMIN_HASH = '#/quan-tri';
/** Trang máy chạy hóa đơn (trình canh trên máy chủ tự mở Chrome vào đây): mở Quản trị → Máy chạy, tự bật. */
const RUNNER_HASH = '#/may-chay-hoa-don';
type Screen = ModuleId | 'home' | 'admin';
const moduleFromHash = (): Screen =>
  window.location.hash === ADMIN_HASH || window.location.hash === RUNNER_HASH ? 'admin' : (Object.entries(HASH_BY_MODULE).find(([, hash]) => hash === window.location.hash)?.[0] as ModuleId | undefined) || 'home';

/** Chỉ vào được công cụ khi đã đăng nhập và tài khoản đã được duyệt. */
function Root() {
  const { user } = useAuth();
  const [screen, setScreen] = useState<Screen>(moduleFromHash);
  const [compareMounted, setCompareMounted] = useState(screen === 'compare');
  const [laborMounted, setLaborMounted] = useState(screen === 'labor');
  const [stockMounted, setStockMounted] = useState(screen === 'stockIssue');
  const [debtMounted, setDebtMounted] = useState(screen === 'debt');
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
    if (screen === 'debt') setDebtMounted(true);
    if (screen === 'labor') setLaborMounted(true);
    if (screen === 'stockIssue') setStockMounted(true);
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
      {/* Máy chạy hóa đơn: sống ngầm suốt phiên, chuyển màn hình / tab quản trị không tắt. */}
      <RunnerHost />
      {/* Lượt lấy hóa đơn đẩy lên máy chủ đã xong: báo cho đúng tài khoản đẩy, ở màn hình nào cũng hiện. */}
      <RunNotices key={`notices-${user.id}`} />
      {screen === 'home' && <HomePage onOpen={go} />}
      {screen === 'admin' && <AdminPage onHome={() => go('home')} />}
      {screen === 'invoices' && <InvoicePortalPage onHome={() => go('home')} />}
      {/* Nút gạt của admin chỉ ẩn / hiện card trên trang chủ: card đang ẩn vẫn mở được bằng địa chỉ. */}
      {screen === 'invoiceSync' && <InvoicePortalPage key="sync" onHome={() => go('home')} sync />}
      {/* Giữ lại khi về trang chủ để không phải chọn file lại, không mất bảng đang sửa. */}
      {laborMounted && <div hidden={screen !== 'labor'}><LaborPage onHome={() => go('home')} active={screen === 'labor'} /></div>}
      {stockMounted && <div hidden={screen !== 'stockIssue'}><StockIssuePage onHome={() => go('home')} active={screen === 'stockIssue'} /></div>}
      {compareMounted && <div hidden={screen !== 'compare'}><ComparePage onHome={() => go('home')} /></div>}
      {debtMounted && <div hidden={screen !== 'debt'}><DebtPage onHome={() => go('home')} /></div>}
      {statementMounted && (
        <div hidden={screen !== 'statement'}>
          <App key={user.id} onHome={() => go('home')} />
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
