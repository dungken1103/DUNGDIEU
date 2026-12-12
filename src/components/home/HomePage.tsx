import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { CompareIcon, IdCardIcon, InvoiceIcon, StatementIcon, SyncIcon, WaveIcon } from './ModuleIcons';
import { BrandLogo } from '../BrandLogo';
import { api, errorMessage } from '../../lib/core/api';
import { useAuth } from '../../lib/core/auth';
import { AccountPanel } from '../account/AccountPanel';
import { KeysManagePanel } from '../admin/KeysPanel';
import { AuditPanel } from '../admin/AuditPanel';
import { UserMenu } from '../account/UserMenu';
import { FeaturesPanel } from '../admin/FeaturesPanel';
import { UsersPanel } from '../admin/UsersPanel';
import { CompanyAccessPanel } from '../company/CompanyAccessPanel';

export type ModuleId = 'statement' | 'invoices' | 'invoiceSync' | 'labor' | 'compare';

interface Tile {
  id: ModuleId;
  title: string;
  description: string;
  features: string[];
  icon: React.ReactNode;
  ready: boolean;
  beta?: boolean;
}

const TILES: Tile[] = [
  {
    id: 'statement',
    title: 'Sao kê ngân hàng → Phiếu thu, chi MISA',
    description: 'Bóc tách sao kê (PDF, ảnh, Excel), đối chiếu số dư, ghép sổ bán / mua hàng và xuất file import.',
    features: ['Đọc sao kê PDF / ảnh bằng AI, Excel đọc thẳng', 'Gộp nhiều kỳ, sắp theo ngày', 'Ghép đối tượng theo sổ bán / mua hàng', 'Xuất Phiếu thu / chi tiền gửi, tiền mặt'],
    icon: <StatementIcon />,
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
    icon: <InvoiceIcon />,
    ready: true,
  },
  {
    id: 'invoiceSync',
    title: 'Đồng bộ hóa đơn từ cổng thuế',
    description: 'Nhập MST, mật khẩu cổng thuế ngay trên web, chọn ngày, bấm Đồng bộ — tiện ích tự đăng nhập, tự điền captcha, lấy hóa đơn về.',
    features: [
      'Không phải mở trang hoadondientu.gdt.gov.vn',
      'Tự điền captcha, mật khẩu không lưu',
      'Mua vào / bán ra / cả hai theo khoảng ngày',
      'Cần cài tiện ích extension-sync (bản thử)',
    ],
    icon: <SyncIcon />,
    ready: true,
    beta: true,
  },
  {
    id: 'labor',
    title: 'Thông tin người lao động từ ảnh CCCD',
    description: 'Đưa ảnh CCCD / căn cước / CMND (mặt trước, mặt sau) — AI đọc và xuất file "Thông tin người lao động".',
    features: [
      'Nhận ảnh, file Word (.docx) hoặc .zip chứa ảnh',
      'Tự ghép mặt trước – mặt sau theo số CCCD',
      'Họ tên, CCCD, địa chỉ, ngày sinh, nơi cấp, ngày cấp',
      'Sửa trên bảng rồi tải Excel theo mẫu',
    ],
    icon: <IdCardIcon />,
    ready: true,
    beta: true,
  },
  {
    id: 'compare',
    title: 'So sánh file hóa đơn',
    description: 'Đưa các file hóa đơn (cổng thuế hôm trước, hôm nay, bảng kê MISA) vào để biết lệch ở đâu.',
    features: [
      'So theo ký hiệu, số hóa đơn, ngày, tổng tiền',
      'Chỉ ra hóa đơn thiếu, lệch tiền, lệch ngày',
      'Tự tách trang tính, chia bán ra / mua vào',
      'Tải bảng kết quả ra Excel',
    ],
    icon: <CompareIcon />,
    ready: true,
  },
];

/** Trang chủ: các ô chức năng của công cụ. */
export function HomePage({ onOpen }: { onOpen: (id: ModuleId) => void }) {
  const { user, isAdmin, isStaff, logout } = useAuth();
  const [panel, setPanel] = useState<'account' | 'users' | 'audit' | 'access' | 'keys' | 'features' | null>(null);
  /** null = chưa tải xong: chưa hiện card nào để card đang ẩn không nháy lên. */
  const [visible, setVisible] = useState<Partial<Record<ModuleId, boolean>> | null>(null);
  /** Card nào hiện trên trang chủ của admin (menu Tính năng); null = chưa tải xong. */
  const [adminShown, setAdminShown] = useState<Record<string, boolean> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<Record<ModuleId, boolean>>('/features')
      .then(({ data }) => setVisible(data))
      .catch(async (requestError) => {
        // Không tải được cài đặt → vẫn hiện các card thường, chỉ ẩn bản thử nghiệm.
        setVisible(Object.fromEntries(TILES.map((tile) => [tile.id, !tile.beta])));
        setError(await errorMessage(requestError, 'Không tải được cài đặt ẩn / hiện card.'));
      });
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    api.get<Record<string, boolean>>('/features/admin').then(({ data }) => setAdminShown(data)).catch(() => setAdminShown({}));
  }, [isAdmin]);

  const toggle = async (id: ModuleId, next: boolean) => {
    setSaving(true);
    setError('');
    try {
      setVisible((await api.put<Record<ModuleId, boolean>>(`/features/${id}`, { visible: next })).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được cài đặt ẩn / hiện card.'));
    } finally {
      setSaving(false);
    }
  };

  const tiles = visible && (!isAdmin || adminShown) ? TILES.filter((tile) => (isAdmin ? adminShown?.[tile.id] !== false : visible[tile.id])) : [];

  return (
    <main className="min-h-screen pb-12">
      <header className="app-header">
        <div className="page-wide flex items-center justify-between gap-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="brand-mark"><BrandLogo /></div>
            <div className="font-bold tracking-tight text-slate-900">Dịch vụ kế toán <span className="font-normal text-slate-400">· Công cụ kế toán</span></div>
          </div>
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
            onFeatures={() => setPanel('features')}
            onLogout={() => void logout()}
          />
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900">Xin chào{user?.name ? `, ${user.name}` : ''} <WaveIcon /></h1>
        <p className="muted mt-1">Chọn chức năng để bắt đầu.</p>

        {error && <div className="error-banner mt-4">{error}</div>}
        {visible && tiles.length === 0 && <p className="muted mt-6">Hiện chưa có chức năng nào được hiển thị. Vui lòng liên hệ quản trị viên.</p>}

        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {/* Admin luôn thấy mọi card kèm nút gạt; người khác chỉ thấy card đang hiện. */}
          {tiles.map((tile) => (
            <div key={tile.id} className="relative flex">
            <button
              className={`home-tile w-full ${tile.ready ? '' : 'home-tile-soon'} ${visible?.[tile.id] ? '' : 'home-tile-hidden'}`}
              onClick={() => tile.ready && onOpen(tile.id)}
              disabled={!tile.ready}
              type="button"
            >
              <div className={`flex items-start justify-between gap-3 ${isAdmin ? 'pr-36' : ''}`}>
                <div className="home-tile-icon">{tile.icon}</div>
                {tile.beta ? <span className="badge badge-warn">Thử nghiệm</span> : tile.ready ? <span className="badge badge-ok">Đang dùng</span> : <span className="badge badge-neutral">Đang phát triển</span>}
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
            {/* Nằm ngoài nút mở card nên gạt không làm mở chức năng. */}
            {isAdmin && (
              <label className="tile-switch" title="Bật: mọi người thấy card này. Tắt: chỉ admin thấy; ai có địa chỉ vẫn dùng được.">
                <span>{visible?.[tile.id] ? 'Đang hiện' : 'Đang ẩn'}</span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Hiện card "${tile.title}" cho mọi người`}
                  checked={!!visible?.[tile.id]}
                  disabled={saving}
                  onChange={(event) => void toggle(tile.id, event.target.checked)}
                />
              </label>
            )}
            </div>
          ))}
        </div>
      </div>

      {panel === 'account' && <AccountPanel onClose={() => setPanel(null)} />}
      {panel === 'users' && isAdmin && <UsersPanel onClose={() => setPanel(null)} />}
      {panel === 'audit' && isAdmin && <AuditPanel onClose={() => setPanel(null)} />}
      {panel === 'keys' && isAdmin && <KeysManagePanel onClose={() => setPanel(null)} />}
      {panel === 'features' && isAdmin && <FeaturesPanel features={TILES.map((tile) => ({ id: tile.id, title: tile.title }))} onClose={() => setPanel(null)} onChanged={setAdminShown} />}
      {panel === 'access' && isStaff && <CompanyAccessPanel onClose={() => setPanel(null)} />}
    </main>
  );
}
