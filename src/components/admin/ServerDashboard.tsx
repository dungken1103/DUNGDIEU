import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, Database, FileText, HeartPulse, RefreshCw, Server, Users, Activity, XCircle } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';

type HealthStatus = 'ok' | 'warn' | 'error';
interface HealthItem { key: string; label: string; status: HealthStatus; detail: string }

const HEALTH_LOOK: Record<HealthStatus, { icon: React.ReactNode; word: string; text: string; bg: string }> = {
  ok: { icon: <CheckCircle2 size={18} className="text-teal-600" />, word: 'Ổn', text: 'text-teal-700', bg: 'bg-teal-50 border-teal-200' },
  warn: { icon: <AlertTriangle size={18} className="text-amber-600" />, word: 'Cần để ý', text: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
  error: { icon: <XCircle size={18} className="text-red-600" />, word: 'Cần xử lý', text: 'text-red-700', bg: 'bg-red-50 border-red-200' },
};

/** Tình trạng hệ thống: dòng tóm tắt + từng mục (biểu tượng + chữ, không chỉ màu). Mục có vấn đề xếp lên đầu. */
function HealthPanel({ items }: { items: HealthItem[] }) {
  const rank: Record<HealthStatus, number> = { error: 0, warn: 1, ok: 2 };
  const sorted = [...items].sort((a, b) => rank[a.status] - rank[b.status]);
  const errors = items.filter((i) => i.status === 'error').length;
  const warns = items.filter((i) => i.status === 'warn').length;
  const overall: HealthStatus = errors ? 'error' : warns ? 'warn' : 'ok';
  const look = HEALTH_LOOK[overall];
  return (
    <section className="card">
      <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${look.bg}`}>
        <HeartPulse size={22} className={look.text} />
        <div>
          <div className={`font-bold ${look.text}`}>
            {overall === 'ok' ? 'Hệ thống hoạt động bình thường' : `${errors ? `${errors} mục cần xử lý` : ''}${errors && warns ? ', ' : ''}${warns ? `${warns} mục cần để ý` : ''}`}
          </div>
          <div className="text-sm text-slate-600">{items.length} mục kiểm tra · {items.length - errors - warns} mục ổn</div>
        </div>
      </div>
      <ul className="mt-3 grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
        {sorted.map((item) => (
          <li key={item.key} className="flex items-start gap-2.5 border-t border-slate-100 py-2.5">
            <span className="mt-0.5 shrink-0">{HEALTH_LOOK[item.status].icon}</span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-800">{item.label} <span className={`ml-1 text-xs font-medium ${HEALTH_LOOK[item.status].text}`}>{HEALTH_LOOK[item.status].word}</span></span>
              <span className="block text-sm text-slate-500">{item.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface ServerStats {
  at: string;
  health: HealthItem[];
  server: { hostname: string; os: string; node: string; version: string; uptimeSec: number; appUptimeSec: number };
  cpu: { model: string; cores: number; usagePct: number };
  memory: { totalMB: number; freeMB: number; appMB: number };
  disk: { path: string; totalGB: number; freeGB: number } | null;
  companies: number;
  database: { sizeMB: number; tables: { name: string; sizeMB: number; rows: number }[] };
  users: { total: number; pending: number; active: number; today: number; online: number };
  invoices: { sessions: number; invoices: number; xmls: number };
  audit: { today: number; failedToday: number };
  activity: { day: string; count: number }[];
  recentErrors: { at: string; user: string; summary: string }[];
}

const num = (n: number) => n.toLocaleString('vi-VN');
const duration = (sec: number) => {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d} ngày ${h} giờ` : h ? `${h} giờ ${m} phút` : `${m} phút`;
};
const size = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} GB` : `${mb.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`);
const TABLE_NAMES: Record<string, string> = {
  invoice_session_xml: 'File XML hóa đơn', invoice_sessions: 'Phiên hóa đơn', audit_logs: 'Nhật ký thao tác', users: 'Người dùng',
  sessions: 'Phiên đăng nhập', statement_files: 'File sao kê', extraction_chunks: 'Bóc tách sao kê', work_sessions: 'Phiên sao kê',
  api_keys: 'API key', key_events: 'Lượt dùng key', company_access: 'Phân quyền công ty', app_settings: 'Cài đặt',
};

/** Mức tải: dưới 70% bình thường, 70–90% cao, trên 90% quá tải — luôn kèm chữ, không chỉ màu. */
function level(pct: number): { bar: string; text: string; label: string } {
  if (pct >= 90) return { bar: 'bg-red-600', text: 'text-red-700', label: 'Quá tải' };
  if (pct >= 70) return { bar: 'bg-amber-500', text: 'text-amber-700', label: 'Cao' };
  return { bar: 'bg-teal-600', text: 'text-slate-500', label: 'Bình thường' };
}

function Meter({ label, pct, detail }: { label: string; pct: number; detail: string }) {
  const lv = level(pct);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="tabular-nums text-slate-900"><b>{pct}%</b> <span className={`ml-1 text-xs ${lv.text}`}>{lv.label}</span></span>
      </div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full ${lv.bar}`} style={{ width: `${Math.min(100, Math.max(1, pct))}%` }} />
      </div>
      <div className="mt-1 text-xs text-slate-500">{detail}</div>
    </div>
  );
}

function Tile({ icon, label, value, sub, warn, onClick }: { icon: React.ReactNode; label: string; value: string; sub?: string; warn?: string; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={`card flex flex-col gap-1 text-left ${onClick ? 'transition hover:border-brand-300 hover:shadow-md' : ''}`} onClick={onClick} type={onClick ? 'button' : undefined}>
      <div className="flex items-center gap-2 text-sm font-medium text-slate-500">{icon}{label}</div>
      <div className="text-3xl font-bold tabular-nums tracking-tight text-slate-900">{value}</div>
      {sub && <div className="text-sm text-slate-500">{sub}</div>}
      {warn && <div className="flex items-center gap-1 text-sm font-medium text-amber-700"><AlertTriangle size={14} />{warn}</div>}
    </Tag>
  );
}

/** Cột thao tác mỗi ngày trong 14 ngày gần nhất (một chuỗi số → không cần chú thích; rê chuột xem số). */
function ActivityChart({ data }: { data: { day: string; count: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.count));
  const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
  const shown = hover === null ? data[data.length - 1] : data[hover];
  return (
    <div>
      <div className="h-6 text-sm text-slate-600">{shown && <><b className="tabular-nums text-slate-900">{num(shown.count)}</b> thao tác ngày {dm(shown.day)}</>}</div>
      <div className="mt-2 flex h-36 items-end gap-[2px] border-b border-slate-200" onMouseLeave={() => setHover(null)}>
        {data.map((d, i) => (
          <div key={d.day} className="flex h-full flex-1 cursor-default items-end" onMouseEnter={() => setHover(i)}>
            <div className={`w-full rounded-t ${hover === i ? 'bg-teal-700' : 'bg-teal-500'}`} style={{ height: `${d.count ? Math.max(3, (d.count / max) * 100) : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-slate-400"><span>{data[0] && dm(data[0].day)}</span><span>Hôm nay</span></div>
    </div>
  );
}

/** Bảng điều khiển số liệu máy chủ (chỉ admin), tự làm mới mỗi 30 giây. */
export function ServerDashboard({ onOpen }: { onOpen: (panel: 'users' | 'audit' | 'update' | 'companies') => void }) {
  const [stats, setStats] = useState<ServerStats | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStats((await api.get<ServerStats>('/system-update/stats')).data);
      setError('');
    } catch (err) {
      setError(await errorMessage(err, 'Không tải được số liệu máy chủ.'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30000);
    return () => clearInterval(timer);
  }, [load]);

  if (!stats) return error ? <p className="error-banner">{error}</p> : <p className="muted">Đang tải số liệu máy chủ…</p>;
  const memUsed = stats.memory.totalMB - stats.memory.freeMB;
  const memPct = Math.round((memUsed / Math.max(1, stats.memory.totalMB)) * 100);
  const disk = stats.disk;
  const diskPct = disk ? Math.round(((disk.totalGB - disk.freeGB) / Math.max(0.1, disk.totalGB)) * 100) : 0;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Tổng quan máy chủ</h1>
          <p className="muted mt-0.5 text-sm">Cập nhật lúc {new Date(stats.at).toLocaleTimeString('vi-VN')} · tự làm mới mỗi 30 giây</p>
        </div>
        <button className="button button-ghost" disabled={loading} onClick={() => void load()} type="button"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Làm mới</button>
      </div>
      {error && <p className="error-banner">Lần làm mới gần nhất bị lỗi: {error}</p>}
      {stats.health && <HealthPanel items={stats.health} />}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile icon={<Users size={16} />} label="Người dùng" value={num(stats.users.total)} sub={`${num(stats.users.online)} đang đăng nhập · ${num(stats.users.today)} vào hôm nay`}
          warn={stats.users.pending ? `${stats.users.pending} tài khoản chờ duyệt` : undefined} onClick={() => onOpen('users')} />
        <Tile icon={<Building2 size={16} />} label="Công ty" value={num(stats.companies)} sub="Bấm để thêm / sửa / xóa" onClick={() => onOpen('companies')} />
        <Tile icon={<FileText size={16} />} label="Hóa đơn đang lưu" value={num(stats.invoices.invoices)} sub={`${num(stats.invoices.sessions)} phiên · ${num(stats.invoices.xmls)} file XML`} />
        <Tile icon={<Activity size={16} />} label="Thao tác hôm nay" value={num(stats.audit.today)}
          warn={stats.audit.failedToday ? `${stats.audit.failedToday} thao tác lỗi` : undefined} onClick={() => onOpen('audit')} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card space-y-4">
          <h2 className="font-bold text-slate-900">Tài nguyên</h2>
          <Meter label="CPU" pct={stats.cpu.usagePct} detail={`${stats.cpu.cores} luồng · ${stats.cpu.model}`} />
          <Meter label="Bộ nhớ (RAM)" pct={memPct} detail={`Đã dùng ${size(memUsed)} / ${size(stats.memory.totalMB)} · phần mềm dùng ${size(stats.memory.appMB)}`} />
          {disk && <Meter label={`Ổ đĩa ${disk.path}`} pct={diskPct} detail={`Còn trống ${disk.freeGB.toLocaleString('vi-VN')} GB / ${disk.totalGB.toLocaleString('vi-VN')} GB`} />}
        </section>

        <section className="card">
          <h2 className="flex items-center gap-2 font-bold text-slate-900"><Server size={17} /> Máy chủ</h2>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-slate-500">Tên máy</dt><dd className="font-medium text-slate-800">{stats.server.hostname}</dd>
            <dt className="text-slate-500">Phiên bản</dt>
            <dd><button className="font-medium text-brand-700 hover:underline" onClick={() => onOpen('update')} type="button">{stats.server.version || 'không rõ'}</button></dd>
            <dt className="text-slate-500">Phần mềm chạy được</dt><dd className="text-slate-800">{duration(stats.server.appUptimeSec)}</dd>
            <dt className="text-slate-500">Máy bật được</dt><dd className="text-slate-800">{duration(stats.server.uptimeSec)}</dd>
            <dt className="text-slate-500">Hệ điều hành</dt><dd className="text-slate-800">{stats.server.os}</dd>
            <dt className="text-slate-500">Node.js</dt><dd className="text-slate-800">{stats.server.node}</dd>
          </dl>
        </section>

        <section className="card">
          <h2 className="font-bold text-slate-900">Thao tác 14 ngày gần nhất</h2>
          <ActivityChart data={stats.activity} />
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card">
          <h2 className="flex items-center gap-2 font-bold text-slate-900"><Database size={17} /> Cơ sở dữ liệu · {size(stats.database.sizeMB)}</h2>
          <table className="mt-3 w-full text-sm">
            <thead><tr className="text-left text-slate-500"><th className="pb-1.5 font-medium">Bảng</th><th className="pb-1.5 text-right font-medium">Số dòng</th><th className="pb-1.5 text-right font-medium">Dung lượng</th></tr></thead>
            <tbody>
              {stats.database.tables.map((t) => (
                <tr key={t.name} className="border-t border-slate-100">
                  <td className="py-1.5 text-slate-800">{TABLE_NAMES[t.name] || t.name}</td>
                  <td className="py-1.5 text-right tabular-nums text-slate-600">{t.rows || t.sizeMB < 0.5 ? num(t.rows) : "—"}</td>
                  <td className="py-1.5 text-right tabular-nums text-slate-800">{size(t.sizeMB)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-400">Số dòng là ước tính của CSDL, có thể lệch chút ít.</p>
        </section>

        <section className="card">
          <h2 className="flex items-center gap-2 font-bold text-slate-900"><AlertTriangle size={17} /> Lỗi gần đây</h2>
          {stats.recentErrors.length === 0 ? <p className="muted mt-3 text-sm">Không có thao tác lỗi nào.</p> : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {stats.recentErrors.map((e, i) => (
                <li key={i} className="py-2">
                  <div className="text-slate-800">{e.summary}</div>
                  <div className="text-xs text-slate-500">{new Date(e.at).toLocaleString('vi-VN')}{e.user ? ` · ${e.user}` : ''}</div>
                </li>
              ))}
            </ul>
          )}
          <button className="button button-ghost mt-2" onClick={() => onOpen('audit')} type="button">Xem nhật ký thao tác</button>
        </section>
      </div>
    </div>
  );
}
