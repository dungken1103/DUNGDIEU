import { useState } from 'react';
import { ArrowRight, FileSpreadsheet, Landmark, ReceiptText } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { AccountPanel } from './AccountPanel';
import { AuditPanel } from './AuditPanel';
import { UserMenu } from './UserMenu';
import { UsersPanel } from './UsersPanel';

export type ModuleId = 'statement' | 'invoices';

interface Tile {
  id: ModuleId;
  title: string;
  description: string;
  features: string[];
  icon: React.ReactNode;
  ready: boolean;
}

const TILES: Tile[] = [
  {
    id: 'statement',
    title: 'Sao kê ngân hàng → Phiếu thu, chi MISA',
    description: 'Bóc tách sao kê (PDF, ảnh, Excel), đối chiếu số dư, ghép sổ bán / mua hàng và xuất file import.',
    features: ['Đọc sao kê PDF / ảnh bằng AI, Excel đọc thẳng', 'Gộp nhiều kỳ, sắp theo ngày', 'Ghép đối tượng theo sổ bán / mua hàng', 'Xuất Phiếu thu / chi tiền gửi, tiền mặt'],
    icon: <FileSpreadsheet size={26} />,
    ready: true,
  },
  {
    id: 'invoices',
    title: 'Hóa đơn điện tử đầu vào / đầu ra',
    description: 'Đăng nhập cổng hoadondientu.gdt.gov.vn, lấy hóa đơn mua vào / bán ra kèm chi tiết hàng hóa.',
    features: [
      'Lấy hóa đơn từ cổng Tổng cục Thuế (thử nghiệm)',
      'Tải hóa đơn PDF / XML hàng loạt',
      'Kết xuất bảng kê chi tiết hàng hóa ra Excel',
      'Kiểm tra ngày lập – ngày ký – ngày cấp mã',
      'Thống kê hóa đơn điều chỉnh, thay thế, hủy',
    ],
    icon: <ReceiptText size={26} />,
    ready: true,
  },
];

/** Trang chủ: các ô chức năng của công cụ. */
export function HomePage({ onOpen }: { onOpen: (id: ModuleId) => void }) {
  const { user, isAdmin, logout } = useAuth();
  const [panel, setPanel] = useState<'account' | 'users' | 'audit' | null>(null);

  return (
    <main className="min-h-screen pb-12">
      <header className="app-header">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="brand-mark"><Landmark size={20} /></div>
            <div className="font-bold tracking-tight text-slate-900">Sổ Sách <span className="font-normal text-slate-400">· Công cụ kế toán</span></div>
          </div>
          <UserMenu
            name={user?.name || ''}
            email={user?.email || ''}
            isAdmin={isAdmin}
            onAccount={() => setPanel('account')}
            onUsers={() => setPanel('users')}
            onAudit={() => setPanel('audit')}
            onLogout={() => void logout()}
          />
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Xin chào{user?.name ? `, ${user.name}` : ''} 👋</h1>
        <p className="muted mt-1">Chọn chức năng để bắt đầu.</p>

        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {TILES.map((tile) => (
            <button
              key={tile.id}
              className={`home-tile ${tile.ready ? '' : 'home-tile-soon'}`}
              onClick={() => tile.ready && onOpen(tile.id)}
              disabled={!tile.ready}
              type="button"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="home-tile-icon">{tile.icon}</div>
                {tile.ready ? <span className="badge badge-ok">Đang dùng</span> : <span className="badge badge-neutral">Đang phát triển</span>}
              </div>
              <h2 className="mt-4 text-lg font-bold text-slate-900">{tile.title}</h2>
              <p className="muted mt-1 text-sm">{tile.description}</p>
              <ul className="mt-3 space-y-1 text-sm text-slate-600">
                {tile.features.map((feature) => <li key={feature}>• {feature}</li>)}
              </ul>
              {tile.ready && (
                <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-teal-700">Mở <ArrowRight size={15} /></span>
              )}
            </button>
          ))}
        </div>
      </div>

      {panel === 'account' && <AccountPanel onClose={() => setPanel(null)} />}
      {panel === 'users' && isAdmin && <UsersPanel onClose={() => setPanel(null)} />}
      {panel === 'audit' && isAdmin && <AuditPanel onClose={() => setPanel(null)} />}
    </main>
  );
}
