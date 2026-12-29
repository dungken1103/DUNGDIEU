import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import axios from 'axios';
import { confirmLeave } from '../ui/leaveGuard';
import { api, AUTH_EXPIRED_EVENT } from './api';

export type UserRole = 'ADMIN' | 'MANAGER' | 'USER';
export const ROLE_LABELS: Record<UserRole, string> = { ADMIN: 'Quản trị viên', MANAGER: 'Quản lý', USER: 'Người dùng' };
export type UserStatus = 'PENDING' | 'ACTIVE' | 'DISABLED';

export interface User {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  hasPassword: boolean;
  hasGoogle: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  /** Chỉ có trong danh sách quản lý người dùng (admin). */
  activeSessions?: number;
  /** Tài khoản admin khai báo trong backend/.env — không sửa / xóa trên web. */
  isEnvAdmin?: boolean;
}

interface AuthState {
  /** undefined = đang kiểm tra phiên; null = chưa đăng nhập. */
  user: User | null | undefined;
  isAdmin: boolean;
  /** Admin hoặc quản lý: thấy mọi công ty, thêm công ty, phân quyền công ty. */
  isStaff: boolean;
  setUser: (user: User | null) => void;
  refresh: () => Promise<void>;
  /** Trang nào còn dữ liệu chưa lưu thì lưu nốt / hỏi lại trước; người dùng chọn ở lại thì không đăng xuất. */
  logout: () => Promise<void>;
  /** Đang lưu nốt / đang đăng xuất: hiện trên nút tài khoản ở mọi trang. */
  loggingOut: boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      setUser((await api.get<User>('/auth/me')).data);
    } catch (error) {
      if (axios.isAxiosError(error) && (error.response?.status === 401 || error.response?.status === 403)) setUser(null);
      else throw error;
    }
  }, []);

  const [loggingOut, setLoggingOut] = useState(false);
  const leaving = useRef(false);
  const logout = useCallback(async () => {
    if (leaving.current) return;
    leaving.current = true;
    setLoggingOut(true);
    try {
      if (!(await confirmLeave())) return;
      // Máy chủ treo thì không bắt người dùng đợi mãi.
      await api.post('/auth/logout', undefined, { timeout: 10_000 }).catch(() => undefined);
      setUser(null);
    } finally {
      leaving.current = false;
      setLoggingOut(false);
    }
  }, []);

  useEffect(() => {
    refresh().catch(() => setUser(null));
    // API trả 401 (phiên hết hạn / bị khóa) → quay về màn hình đăng nhập.
    const onExpired = () => setUser(null);
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, [refresh]);

  return (
    <AuthContext.Provider value={{ user, isAdmin: user?.role === 'ADMIN' && user.status === 'ACTIVE', isStaff: (user?.role === 'ADMIN' || user?.role === 'MANAGER') && user.status === 'ACTIVE', setUser, refresh, logout, loggingOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth phải nằm trong AuthProvider');
  return context;
}
