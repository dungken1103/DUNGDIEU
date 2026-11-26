import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { LoginScreen, PendingScreen } from './components/AuthScreen';
import { AuthProvider, useAuth } from './lib/auth';
import './styles.css';

/** Chỉ vào được công cụ khi đã đăng nhập và tài khoản đã được duyệt. */
function Root() {
  const { user } = useAuth();
  if (user === undefined) return <div className="auth-page"><span className="spinner" /></div>;
  if (!user) return <LoginScreen />;
  if (user.status !== 'ACTIVE') return <PendingScreen />;
  return <App />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>,
);
