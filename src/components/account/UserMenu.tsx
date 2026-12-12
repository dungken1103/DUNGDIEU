import { useEffect, useRef, useState } from 'react';
import { ChevronDown, KeyRound, KeySquare, LogOut, Puzzle, ToggleRight, ScrollText, ShieldCheck, Users } from 'lucide-react';
import { ExtensionsPanel } from '../admin/ExtensionsPanel';

interface UserMenuProps {
  name: string;
  email: string;
  isAdmin: boolean;
  /** Admin hoặc quản lý → có mục Phân quyền công ty. */
  isStaff: boolean;
  onAccess: () => void;
  onAccount: () => void;
  onUsers: () => void;
  onAudit: () => void;
  /** Quản lý API key Gemini (chỉ admin). */
  onKeys: () => void;
  /** Bảng bật / tắt giao diện từng tính năng (chỉ admin). */
  onFeatures?: () => void;
  onLogout: () => void;
}

/** Nút tài khoản ở góc phải header: gom Tài khoản / Người dùng / Nhật ký / Đăng xuất vào một menu. */
export function UserMenu({ name, email, isAdmin, isStaff, onAccess, onAccount, onUsers, onAudit, onKeys, onFeatures, onLogout }: UserMenuProps) {
  const [open, setOpen] = useState(false);
  // Menu dùng ở cả trang chủ lẫn trang công cụ nên tự mở bảng này, khỏi nối qua từng trang.
  const [extensions, setExtensions] = useState(false);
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
      <button className="user-chip" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title={email} type="button">
        <span className="user-avatar">{(name || email).trim().charAt(0).toUpperCase()}</span>
        <span className="max-w-40 truncate">{name || email}</span>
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
          {isStaff && (
            <>
              <div className="menu-label">Quản trị</div>
              {item(<ShieldCheck size={15} />, 'Phân quyền công ty', onAccess)}
              {isAdmin && item(<Users size={15} />, 'Người dùng', onUsers)}
              {isAdmin && item(<KeySquare size={15} />, 'API key Gemini', onKeys)}
              {isAdmin && onFeatures && item(<ToggleRight size={15} />, 'Tính năng', onFeatures)}
              {isAdmin && item(<Puzzle size={15} />, 'Tiện ích trình duyệt', () => setExtensions(true))}
              {isAdmin && item(<ScrollText size={15} />, 'Nhật ký thao tác', onAudit)}
            </>
          )}
          <div className="my-1 border-t border-slate-100" />
          {item(<LogOut size={15} />, 'Đăng xuất', onLogout, true)}
        </div>
      )}
      {extensions && <ExtensionsPanel onClose={() => setExtensions(false)} />}
    </div>
  );
}
