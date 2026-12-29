import { useEffect, useRef, useState } from 'react';
import { Building2, Gauge, KeySquare, Puzzle, RefreshCw, ScrollText, Server, ShieldCheck, ToggleRight, Users } from 'lucide-react';
import { useAuth } from '../../lib/core/auth';
import { confirmDialog } from '../../lib/ui/confirm';
import { useLeaveGuard } from '../../lib/ui/leaveGuard';
import { PageHeader } from '../common/PageHeader';
import { CompanyAccessPanel } from '../company/CompanyAccessPanel';
import { CompanyManagePanel } from '../company/CompanyManagePanel';
import { FEATURE_TILES } from '../home/HomePage';
import { AuditPanel } from './AuditPanel';
import { ExtensionsPanel } from './ExtensionsPanel';
import { RunnerSlot } from './RunnerHost';
import { FeaturesPanel } from './FeaturesPanel';
import { KeysManagePanel } from './KeysPanel';
import { SystemUpdatePanel } from './SystemUpdatePanel';
import { ServerDashboard } from './ServerDashboard';
import { UsersPanel } from './UsersPanel';

type PanelId = 'companies' | 'runner' | 'access' | 'users' | 'keys' | 'features' | 'extensions' | 'update' | 'audit';
type View = 'overview' | PanelId;
type Group = 'quanly' | 'hethong';

interface NavItem {
  id: PanelId;
  title: string;
  description: string;
  icon: React.ReactNode;
  group: Group;
  /** true = chỉ admin; false = quản lý cũng thấy. */
  adminOnly: boolean;
}

const NAV: NavItem[] = [
  { id: 'companies', title: 'Công ty', description: 'Thêm, đổi tên, gắn MST, xóa / khôi phục công ty.', icon: <Building2 size={18} />, group: 'quanly', adminOnly: false },
  { id: 'access', title: 'Phân quyền công ty', description: 'Chọn nhân viên nào được xem / làm công ty nào.', icon: <ShieldCheck size={18} />, group: 'quanly', adminOnly: false },
  { id: 'users', title: 'Người dùng', description: 'Duyệt tài khoản mới, đổi vai trò, khóa / mở tài khoản.', icon: <Users size={18} />, group: 'quanly', adminOnly: true },
  { id: 'keys', title: 'API key Gemini', description: 'Thêm, tắt, xem mức dùng các key AI.', icon: <KeySquare size={18} />, group: 'hethong', adminOnly: true },
  { id: 'features', title: 'Tính năng', description: 'Chọn chức năng hiện ở trang chủ của nhân viên và của quản trị viên.', icon: <ToggleRight size={18} />, group: 'hethong', adminOnly: true },
  { id: 'runner', title: 'Máy chạy hóa đơn', description: 'Mở trên Chrome của máy chủ: tự nhận và chạy các lượt "Đẩy lên máy chủ chạy".', icon: <Server size={18} />, group: 'hethong', adminOnly: false },
  { id: 'extensions', title: 'Tiện ích trình duyệt', description: 'Đẩy bản tiện ích mới cho máy nhân viên.', icon: <Puzzle size={18} />, group: 'hethong', adminOnly: true },
  { id: 'update', title: 'Cập nhật phần mềm', description: 'Kiểm tra và cập nhật bản mới cho máy chủ ngay từ web.', icon: <RefreshCw size={18} />, group: 'hethong', adminOnly: true },
  { id: 'audit', title: 'Nhật ký thao tác', description: 'Xem ai đã làm gì, lúc nào.', icon: <ScrollText size={18} />, group: 'hethong', adminOnly: true },
];

/** Tab đang mở: F5 vẫn ở nguyên chỗ; rời trang quản trị thì quên. */
const VIEW_KEY = 'adminView';

const GROUP_LABEL: Record<Group, string> = { quanly: 'Quản lý', hethong: 'Hệ thống' };

/** Trang quản trị dạng bảng điều khiển: thanh bên chọn chức năng, nội dung hiện ngay trong khung giữa (cuộn được). */
export function AdminPage({ onHome }: { onHome: () => void }) {
  const { isAdmin, isStaff } = useAuth();
  const items = NAV.filter((item) => isAdmin || (isStaff && !item.adminOnly));
  // #/may-chay-hoa-don (trình canh trên máy chủ mở) → vào thẳng Máy chạy hóa đơn. Quản lý không có trang tổng quan → vào thẳng Công ty.
  const [view, setView] = useState<View>(() => {
    if (window.location.hash === '#/may-chay-hoa-don') return 'runner';
    const last = sessionStorage.getItem(VIEW_KEY);
    return items.find((item) => item.id === last)?.id || (isAdmin ? 'overview' : 'companies');
  });
  useEffect(() => {
    sessionStorage.setItem(VIEW_KEY, view);
    return () => sessionStorage.removeItem(VIEW_KEY);
  }, [view]);
  const current = NAV.find((item) => item.id === view);

  /** Số dòng đang sửa chưa lưu ở tab Công ty / Phân quyền: chuyển tab là mất nên hỏi trước. */
  const pending = useRef(0);
  const [reportPending] = useState(() => (count: number) => { pending.current = count; });
  const confirmPending = async () => !pending.current || confirmDialog({ title: 'Còn thay đổi chưa lưu', message: `Còn ${pending.current} dòng đang sửa chưa bấm Lưu. Rời khỏi đây sẽ mất các thay đổi này.`, confirmText: 'Bỏ thay đổi', cancelText: 'Ở lại', danger: true });
  useLeaveGuard(confirmPending);
  const leave = async (action: () => void) => {
    if (!(await confirmPending())) return;
    pending.current = 0;
    action();
  };
  const open = (next: View) => { if (next !== view) void leave(() => setView(next)); };

  const navButton = (item: NavItem) => (
    <button
      key={item.id}
      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition ${
        view === item.id ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200' : 'text-slate-600 hover:bg-slate-100'
      }`}
      onClick={() => open(item.id)}
      title={item.description}
      type="button"
    >
      <span className={view === item.id ? 'text-teal-700' : 'text-slate-400'}>{item.icon}</span>
      <span className="truncate">{item.title}</span>
    </button>
  );

  const content = () => {
    if (!isStaff) return <p className="error-banner">Tài khoản này không có quyền quản trị.</p>;
    switch (view) {
      case 'overview':
        return isAdmin ? <ServerDashboard onOpen={setView} /> : null;
      case 'companies': return <CompanyManagePanel onPending={reportPending} />;
      case 'access': return <CompanyAccessPanel onPending={reportPending} />;
      case 'users': return isAdmin ? <UsersPanel /> : null;
      case 'keys': return isAdmin ? <KeysManagePanel /> : null;
      case 'features': return isAdmin ? <FeaturesPanel features={FEATURE_TILES} /> : null;
      case 'runner': return <RunnerSlot />; // máy chạy sống ngầm ở RunnerHost, đây chỉ là chỗ hiện
      case 'extensions': return isAdmin ? <ExtensionsPanel /> : null;
      case 'update': return isAdmin ? <SystemUpdatePanel /> : null;
      case 'audit': return isAdmin ? <AuditPanel /> : null;
      default: return null;
    }
  };

  return (
    <main className="min-h-screen bg-slate-50/60 pb-12">
      <PageHeader title="Quản trị" onHome={() => void leave(onHome)} />

      <div className="mx-auto flex max-w-[1500px] flex-col gap-6 px-4 pt-6 sm:px-6 lg:flex-row lg:px-8">
        {/* Thanh bên: dính theo khi cuộn, tự cuộn riêng khi dài. */}
        <nav className="shrink-0 lg:w-64">
          <div className="card space-y-3 p-2 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
            {isAdmin && <button
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition ${
                view === 'overview' ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200' : 'text-slate-700 hover:bg-slate-100'
              }`}
              onClick={() => open('overview')}
              type="button"
            >
              <span className={view === 'overview' ? 'text-teal-700' : 'text-slate-400'}><Gauge size={18} /></span>
              Tổng quan
            </button>}
            {(['quanly', 'hethong'] as Group[]).map((group) => {
              const groupItems = items.filter((item) => item.group === group);
              if (!groupItems.length) return null;
              return (
                <div key={group} className="space-y-0.5">
                  <div className="px-3 pb-1 pt-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{GROUP_LABEL[group]}</div>
                  {groupItems.map(navButton)}
                </div>
              );
            })}
          </div>
        </nav>

        {/* Khung nội dung: hiện thẳng chức năng đang chọn, cuộn cùng trang. */}
        <div className="min-w-0 flex-1 space-y-4">
          {current && (
            <div className="flex items-center gap-2 text-slate-500">
              <span className="text-teal-700">{current.icon}</span>
              <h1 className="text-lg font-bold text-slate-900">{current.title}</h1>
              <span className="hidden text-sm sm:inline">· {current.description}</span>
            </div>
          )}
          {content()}
        </div>
      </div>
    </main>
  );
}
