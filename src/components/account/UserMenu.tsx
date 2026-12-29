import { useEffect, useRef, useState } from 'react';
import { ChevronDown, KeyRound, LoaderCircle, LogOut, Settings2 } from 'lucide-react';
import { useAuth } from '../../lib/core/auth';

interface UserMenuProps {
  name: string;
  email: string;
  isAdmin: boolean;
  /** Admin hoặc quản lý → có mục Phân quyền công ty. */
  isStaff: boolean;
  onAccount: () => void;
  onLogout: () => void;
}

/** Nút tài khoản ở góc phải header: gom Tài khoản / Trang quản trị / Đăng xuất; chức năng admin nằm ở trang quản trị riêng. */
export function UserMenu({ name, email, isAdmin, isStaff, onAccount, onLogout }: UserMenuProps) {
  const [open, setOpen] = useState(false);
  const { loggingOut } = useAuth();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const item = (icon: React.ReactNode, label: string, action: () => void, danger = false) => (
    <button className={`menu-item ${danger ? 'menu-item-danger' : ''}`} onClick={() => { setOpen(false); action(); }} role="menuitem" type="button">
      {icon} {label}
    </button>
  );

  return (
    <div className="relative" ref={ref}>
      <button className="user-chip" disabled={loggingOut} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title={email} type="button">
        <span className="user-avatar">{loggingOut ? <LoaderCircle size={14} className="animate-spin" /> : (name || email).trim().charAt(0).toUpperCase()}</span>
        <span className="max-w-40 truncate" role={loggingOut ? 'status' : undefined}>{loggingOut ? 'Đang lưu, đăng xuất…' : name || email}</span>
        {isAdmin ? <span className="badge badge-info">Admin</span> : isStaff && <span className="badge badge-info">Quản lý</span>}
        <ChevronDown size={14} className="text-slate-400" />
      </button>
      {open && (
        <div className="menu-panel" role="menu">
          <div className="border-b border-slate-100 px-3 pb-2 pt-1">
            <div className="truncate text-sm font-semibold text-slate-800">{name || email}</div>
            <div className="truncate text-xs text-slate-500">{email}</div>
          </div>
          {item(<KeyRound size={15} />, 'Tài khoản & đổi mật khẩu', onAccount)}
          {isStaff && item(<Settings2 size={15} />, 'Trang quản trị', () => { window.location.hash = '#/quan-tri'; })}
          <div className="my-1 border-t border-slate-100" />
          {item(<LogOut size={15} />, 'Đăng xuất', onLogout, true)}
        </div>
      )}
    </div>
  );
}
