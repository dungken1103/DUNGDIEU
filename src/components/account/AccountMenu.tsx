import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../lib/core/auth';
import { AccountPanel } from './AccountPanel';
import { UserMenu } from './UserMenu';

type Panel = 'account';

/**
 * Menu tài khoản (góc phải header) tự mở các bảng của nó — dùng ở các trang công cụ (Hóa đơn, Người lao động,
 * Đối chiếu…) để trang nào cũng có cùng menu như trang chủ mà không phải nối từng bảng qua props.
 */
export function AccountMenu() {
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
        onAccount={() => setPanel('account')}
        onLogout={() => void logout()}
      />
      {/* Gắn thẳng vào <body>: menu nằm trong thanh đầu trang (sticky, có z-index), để trong đó thì cửa sổ
          bị nhốt theo header và phần trang bên dưới đè lên. */}
      {panel && createPortal(
        <>
          {panel === 'account' && <AccountPanel onClose={close} />}
        </>,
        document.body,
      )}
    </>
  );
}
