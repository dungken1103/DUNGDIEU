import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../lib/core/auth';
import { AccountPanel } from './AccountPanel';
import { UserMenu } from './UserMenu';
import { AuditPanel } from '../admin/AuditPanel';
import { KeysManagePanel } from '../admin/KeysPanel';
import { UsersPanel } from '../admin/UsersPanel';
import { CompanyAccessPanel } from '../company/CompanyAccessPanel';

type Panel = 'account' | 'users' | 'audit' | 'access' | 'keys';

/**
 * Menu tài khoản (góc phải header) tự mở các bảng của nó — dùng ở các trang công cụ (Hóa đơn, Người lao động,
 * Đối chiếu…) để trang nào cũng có cùng menu như trang chủ mà không phải nối từng bảng qua props.
 * onAccessClosed: trang cần tải lại danh sách công ty sau khi đổi phân quyền.
 */
export function AccountMenu({ onAccessClosed }: { onAccessClosed?: () => void } = {}) {
  const { user, isAdmin, isStaff, logout } = useAuth();
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);

  return (
    <>
      <UserMenu
        name={user?.name || ''}
        email={user?.email || ''}
        isAdmin={isAdmin}
        isStaff={isStaff}
        onAccess={() => setPanel('access')}
        onAccount={() => setPanel('account')}
        onUsers={() => setPanel('users')}
        onAudit={() => setPanel('audit')}
        onKeys={() => setPanel('keys')}
        onLogout={() => void logout()}
      />
      {/* Gắn thẳng vào <body>: menu nằm trong thanh đầu trang (sticky, có z-index), để trong đó thì cửa sổ
          bị nhốt theo header và phần trang bên dưới đè lên. */}
      {panel && createPortal(
        <>
          {panel === 'account' && <AccountPanel onClose={close} />}
          {panel === 'users' && isAdmin && <UsersPanel onClose={close} />}
          {panel === 'audit' && isAdmin && <AuditPanel onClose={close} />}
          {panel === 'keys' && isAdmin && <KeysManagePanel onClose={close} />}
          {panel === 'access' && isStaff && <CompanyAccessPanel onClose={() => { close(); onAccessClosed?.(); }} />}
        </>,
        document.body,
      )}
    </>
  );
}
