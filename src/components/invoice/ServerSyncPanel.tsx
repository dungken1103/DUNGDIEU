import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollText, Square, Server, KeyRound, Users } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { PasswordInput } from '../account/PasswordInput';
import type { CompanySummary } from '../../types/transaction';
import { RunnerJobLog } from './RunLog';
import { SheetTable } from '../common/SheetTable';
import { FetchChoice, RunButtons, type DetailMode } from './FetchChoice';
import { PeriodButtons } from './PeriodButtons';
import { DateInput } from '../common/DateInput';
import { isoDay as isoDate, monthEndOf } from '../../lib/invoice/periods';
import { useLoginTaxCode } from '../../lib/invoice/useLoginTaxCode';
import type { RunMissing } from '../../lib/invoice/missing';

/**
 * Lấy hóa đơn từ cổng thuế do MÁY CHỦ chạy (không mở trình duyệt trên máy nhân viên).
 * Nhân viên chọn công ty, nhập MST + mật khẩu + khoảng ngày rồi "Đẩy lên máy chủ": máy chủ tự đăng nhập
 * (tự giải captcha), lấy hóa đơn. Mật khẩu chỉ gửi lúc đẩy, máy chủ dùng một lần rồi bỏ — KHÔNG lưu.
 * Nhiều người đẩy cùng lúc thì xếp hàng: còn chỗ chạy ngay, hết chỗ chờ tới lượt. Danh sách hàng chờ mọi người thấy.
 */
type Mode = 'purchase' | 'sold' | 'both';
type JobStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';
export interface ServerJobView {
  id: string;
  status: JobStatus;
  phase: string;
  done: number;
  total: number;
  invoiceCount: number;
  error?: string;
  queueAhead?: number;
  /** Phần chưa lấy được (có khi lượt kết thúc). */
  missing?: RunMissing;
}
type JobView = ServerJobView;
interface QueueRow {
  id: string;
  companyName: string;
  username: string;
  submittedBy: string;
  status: JobStatus;
  queueAhead?: number;
  phase: string;
  done: number;
  total: number;
  createdAt: string;
  startedAt?: string;
}
interface QueueView { runningCount: number; waitingCount: number; maxConcurrent: number; runnerOnline?: boolean; jobs: QueueRow[] }

/** Ô "Kết quả kiểm tra" của hóa đơn mua vào trên cổng (mã ttxly). Cổng mặc định "Đã cấp mã hóa đơn". */
const REFRESH_MS = 30_000; // đang chạy: làm tươi bảng hóa đơn tối đa 30 giây / lần
/** Mỗi lần hỏi tình trạng lượt / hàng chờ tối đa 20 giây (axios mặc định chờ mãi → các lần hỏi 2–3 giây/lần dồn đống). */
const POLL_TIMEOUT_MS = 20_000;
const CHECKS = [
  ['5', 'Đã cấp mã hóa đơn'],
  ['6', 'Cục Thuế đã nhận không mã'],
  ['8', 'Cục Thuế đã nhận hóa đơn có mã khởi tạo từ máy tính tiền'],
] as const;

const shortTime = (iso?: string) => (iso ? new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '');
/** Lượt mình đã đẩy (của tab này) — tải lại trang vẫn theo dõi tiếp, vẫn bấm Dừng được. */
const JOB_KEY = 'soSach.serverJob';
interface PushedJob { id: string; companyId: string; companyName?: string; /** Năm của phiên nhận kết quả. */ year?: number; from: string; to: string }
function savedJob(): PushedJob | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(JOB_KEY) || 'null') as PushedJob | null;
    return saved?.id ? saved : null;
  } catch { return null; }
}
const saveJob = (job: PushedJob | null) => {
  try { if (job) sessionStorage.setItem(JOB_KEY, JSON.stringify(job)); else sessionStorage.removeItem(JOB_KEY); } catch { /* trình duyệt chặn lưu → chỉ mất phần theo dõi lại sau F5 */ }
};
const isGone = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 404;

export function ServerSyncPanel({ tab, companyId, year, preferMerge, loading = false, onStart, onJobDone }: {
  /** Trang đang mở phiên → chờ xong mới cho đẩy (chưa biết phiên đã có hóa đơn chưa). */
  loading?: boolean;
  /** Phiên đã có hóa đơn → nút gộp là nút chính. */
  preferMerge?: boolean;
  /** 'list' = tab Tải tổng hợp; 'detail' = tab Tải chi tiết. */
  tab: 'list' | 'detail';
  /** Đẩy lượt mới thành công. */
  onStart?: () => void;
  /** Công ty đang chọn trên trang → tự tra tên + MST điền sẵn, và là phiên để máy chủ lưu kết quả về. */
  companyId?: string;
  /** Năm của phiên để máy chủ lưu kết quả về. */
  year?: number;
  /** Lượt chạy xong trên máy chủ (đã tự lưu vào phiên) → báo trang làm tươi phiên. */
  onJobDone?: (job: ServerJobView, range: { from: string; to: string }) => void;
}) {
  const now = new Date();
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const company = companies.find((item) => item.id === companyId);
  const companyName = company?.name;
  const taxCode = company?.taxCode;
  const [mode, setMode] = useState<Mode>('both');
  const [check, setCheck] = useState<string>(tab === 'list' ? 'all' : '5'); // kết quả kiểm tra hóa đơn mua vào; 'all' = cả 3 loại
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [from, setFrom] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(isoDate(now));
  /** Cách lấy ở tab Tải chi tiết — người đẩy chọn cho từng lượt. */
  const [detailChoice, setDetailChoice] = useState<DetailMode>('xml');
  const [error, setError] = useState('');
  /** Lượt đang theo dõi: công ty + khoảng ngày lúc đẩy (ô nhập / công ty trên trang có thể đã đổi). */
  const pushed = useRef<PushedJob | null>(savedJob());
  const [job, setJob] = useState<JobView | null>(() => (pushed.current ? { id: pushed.current.id, status: 'QUEUED', phase: '', done: 0, total: 0, invoiceCount: 0 } : null));
  const [queue, setQueue] = useState<QueueView | null>(null);
  const [pushing, setPushing] = useState(false);
  /** Đang mở nhật ký lượt của mình (máy chạy gửi lên máy chủ vài giây một lần). */
  const [showLog, setShowLog] = useState(false);
  const doneRef = useRef<(job: ServerJobView) => void>();
  // Lượt của công ty khác với công ty đang chọn → không đụng tới bảng đang xem (chọn lại công ty đó là thấy dữ liệu mới).
  doneRef.current = (done) => { const run = pushed.current; if (run && run.companyId === companyId && (run.year ?? year) === year) onJobDone?.(done, { from: run.from, to: run.to }); };

  useEffect(() => { setMode('both'); setCheck(tab === 'list' ? 'all' : '5'); }, [tab]);

  // Tra tên + MST của công ty đang chọn.
  useEffect(() => {
    if (!companyId) return;
    let live = true;
    api.get<CompanySummary[]>('/companies').then(({ data }) => { if (live) setCompanies(data); }).catch(() => { if (live) setCompanies([]); });
    return () => { live = false; };
  }, [companyId]);

  useLoginTaxCode(companyId, taxCode, username, setUsername);

  const live = job?.status === 'RUNNING' || job?.status === 'QUEUED';
  /** Lượt đang theo dõi là của công ty khác với công ty đang chọn trên trang (đổi công ty trong lúc máy chủ chạy). */
  const run = job ? pushed.current : null;
  const otherYear = !!run?.year && !!year && run.year !== year;
  const otherCompany = !!run && (run.companyId !== companyId || otherYear);
  const runCompany = run ? run.companyName || companies.find((item) => item.id === run.companyId)?.name || (otherCompany ? 'công ty khác' : '') : '';
  const runName = runCompany && otherYear ? `${runCompany} (năm ${run!.year})` : runCompany;
  const jobLabel = useRef('');
  jobLabel.current = runName ? `lượt này của ${runName}` : 'lượt này';

  // Theo dõi lượt của mình.
  useEffect(() => {
    if (!job || !live) return;
    let stop = false;
    // Máy chủ lưu từng hóa đơn vào phiên ngay khi máy chạy tải xong → đang chạy mà có thêm hóa đơn thì
    // làm tươi bảng (cách nhau ít nhất REFRESH_MS cho đỡ giật); dừng / lỗi / xong cũng làm tươi để thấy phần đã lấy.
    let shown = job.done || 0;
    let lastRefresh = Date.now();
    // Hỏi 2 giây/lần nhưng KHÔNG chồng lần hỏi (máy chủ chậm thì chờ lần trước xong), mỗi lần tối đa POLL_TIMEOUT_MS.
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const next = (await api.get<JobView>(`/tax-portal/sync/${job.id}?invoices=0`, { timeout: POLL_TIMEOUT_MS })).data;
        if (stop) return;
        setJob(next);
        const finished = next.status !== 'RUNNING' && next.status !== 'QUEUED';
        const more = (next.done || 0) > shown && Date.now() - lastRefresh >= REFRESH_MS;
        if (finished || more) {
          shown = next.done || 0;
          lastRefresh = Date.now();
          if (finished) saveJob(null);
          doneRef.current?.(next);
        }
      } catch (pollError) {
        // Mạng chập chờn → lần sau hỏi lại. Máy chủ báo không còn lượt → thôi chờ, mở khóa ô nhập (hỏi tiếp cũng không bao giờ có).
        if (stop || !isGone(pollError)) return;
        saveJob(null);
        setJob(null);
        setError(`Máy chủ không còn ${jobLabel.current} (máy chủ vừa khởi động lại hoặc lượt đã quá hạn). Hóa đơn đã lấy vẫn nằm trong phiên của công ty; bấm "Chạy gộp phiên cũ" để lấy nốt phần còn thiếu.`);
        doneRef.current?.({ ...job, status: 'CANCELLED' });
      } finally { busy = false; }
    };
    void tick();
    const timer = setInterval(tick, 2000);
    return () => { stop = true; clearInterval(timer); };
  }, [job?.id, live]); // eslint-disable-line react-hooks/exhaustive-deps

  // Danh sách hàng chờ: ai cũng thấy; làm tươi đều, và ngay sau khi có thao tác.
  const queueBusy = useRef(false);
  const loadQueue = useCallback(async () => {
    if (queueBusy.current) return; // lần trước chưa xong → không chồng lệnh
    queueBusy.current = true;
    try { setQueue((await api.get<QueueView>('/tax-portal/queue', { timeout: POLL_TIMEOUT_MS })).data); } catch { /* bỏ qua */ } finally { queueBusy.current = false; }
  }, []);
  useEffect(() => {
    void loadQueue();
    const timer = setInterval(loadQueue, 3000);
    return () => clearInterval(timer);
  }, [loadQueue]);

  /** Đổi ngày bắt đầu → ngày kết thúc là cuối tháng đó (giống cách lấy bằng tiện ích). */
  const changeFrom = (value: string) => { setFrom(value); if (value) setTo(monthEndOf(value)); };
  const push = async (fresh: boolean) => {
    setError('');
    if (!companyId) { setError('Chọn công ty trước để máy chủ lưu kết quả vào phiên của công ty.'); return; }
    if (!username.trim() || !password) { setError('Nhập tài khoản (MST) và mật khẩu cổng thuế.'); return; }
    // Chrome hay tự điền email + mật khẩu đăng nhập web vào 2 ô này → chặn, không đẩy nhầm.
    if (!/^\d{10}(-\d{3})?$/.test(username.trim())) { setError('Tài khoản HĐĐT phải là MST (10 số, chi nhánh thêm -3 số). Nếu ô đang là email thì do trình duyệt tự điền — xóa đi, nhập MST và mật khẩu CỔNG THUẾ.'); return; }
    if (!from || !to || from > to) { setError('Khoảng ngày không hợp lệ.'); return; }
    setPushing(true);
    try {
      const kinds: Mode[] = mode === 'both' ? ['purchase', 'sold'] : [mode];
      const fetchMode = tab === 'list' ? 'list' : detailChoice;
      const body = { username: username.trim(), password, companyName, companyId, year, kinds, from, to, xml: fetchMode === 'xml', fetchMode, fresh, check: mode === 'sold' ? 'all' : check };
      const started = (await api.post<JobView>('/tax-portal/push', body)).data;
      setPassword(''); // mật khẩu không giữ lại trên trang
      pushed.current = { id: started.id, companyId, companyName, year, from, to };
      saveJob(pushed.current);
      onStart?.();
      setJob(started);
      void loadQueue();
    } catch (e) {
      setError(await errorMessage(e, 'Không đẩy được lượt lên máy chủ.'));
    } finally {
      setPushing(false);
    }
  };

  const cancel = async () => {
    if (!job) return;
    setError('');
    try {
      const next = (await api.post<JobView>(`/tax-portal/sync/${job.id}/cancel`, {})).data;
      if (next.status !== 'RUNNING' && next.status !== 'QUEUED') { saveJob(null); doneRef.current?.(next); }
      setJob(next);
      void loadQueue();
    } catch (cancelError) {
      setError(await errorMessage(cancelError, 'Chưa dừng được lượt trên máy chủ, bấm Dừng lại lần nữa.'));
    }
  };

  const kindButton = (value: Mode, label: string) => (
    <button key={value} type="button" disabled={live} onClick={() => setMode(value)}
      className={`rounded-full px-5 py-2.5 text-base font-semibold transition ${mode === value ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>
      {label}
    </button>
  );

  const myLine = () => {
    if (!job) return null;
    if (job.status === 'QUEUED') return !job.phase && !queue ? 'Đang hỏi lại lượt đã đẩy…' : `Đang chờ tới lượt${job.queueAhead ? ` — còn ${job.queueAhead} người trước bạn` : ' — sắp tới lượt'}.`;
    if (job.status === 'RUNNING') return `${job.phase}${job.total ? ` (${job.done}/${job.total})` : ''}`;
    if (job.status === 'DONE') return job.phase || 'Xong.'; // câu tổng kết của máy chạy; invoiceCount luôn 0 vì hóa đơn lưu thẳng vào phiên
    if (job.status === 'CANCELLED') return 'Đã dừng.';
    if (job.status === 'FAILED') return `Lỗi: ${job.error || 'không rõ'}`;
    return job.phase;
  };

  return (
    <section className="card space-y-4">
      <div className="flex items-center gap-2 text-base font-semibold text-slate-700">
        <Server size={18} /> Máy chủ tự lấy hóa đơn {companyName ? <span className="text-slate-500 font-normal">· {companyName}</span> : null}
      </div>
      <p className="muted text-sm">Đẩy xong có thể tắt máy: lấy được tới đâu máy chủ lưu vào phiên của công ty tới đó. Mật khẩu dùng một lần rồi xóa.</p>
      {!companyId && <p className="text-sm font-medium text-amber-700">Hãy chọn công ty ở trên trước, rồi mới đẩy lên máy chủ.</p>}

      <div className="flex">
        <div className="flex rounded-full border border-slate-200 p-1">
          {kindButton('purchase', 'Mua vào')}{kindButton('sold', 'Bán ra')}{kindButton('both', 'Cả hai')}
        </div>
      </div>
      {tab === 'detail' && <FetchChoice value={detailChoice} disabled={live} onChange={setDetailChoice} />}
      {mode !== 'sold' && (
        <label className="flex flex-wrap items-center gap-2 text-base text-slate-700">
          <span className="font-medium text-slate-600">Kết quả kiểm tra (hóa đơn mua vào)</span>
          <select className="text-input h-12 w-full max-w-xl text-base" value={check} disabled={live} onChange={(e) => setCheck(e.target.value)}>
            {CHECKS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            <option value="all">Cả 3 loại (chạy lần lượt)</option>
          </select>
        </label>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_auto_auto]">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Tài khoản HĐĐT (MST)</span>
          <input className="text-input h-12 w-full text-base" value={username} disabled={live} onChange={(e) => setUsername(e.target.value)} placeholder="VD: 2902194847" name="hddt-mst" autoComplete="off" data-lpignore="true" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600"><KeyRound size={13} className="mr-1 inline" />Mật khẩu (không lưu)</span>
          <PasswordInput className="text-input h-12 w-full text-base" value={password} disabled={live} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !live && !pushing && !loading) void push(!preferMerge); }} name="hddt-password" autoComplete="new-password" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Ngày lập từ</span>
          <DateInput className="text-input h-12 w-44 text-base" value={from} disabled={live} onChange={changeFrom} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">đến</span>
          <DateInput className="text-input h-12 w-44 text-base" value={to} disabled={live} onChange={setTo} />
        </label>
      </div>

      <PeriodButtons from={from} to={to} disabled={live} onPick={(start, end) => { setFrom(start); setTo(end); }} />
      <div className="flex flex-wrap items-center gap-2">
        {live ? (
          <button className="button button-secondary h-12 px-6 text-base" onClick={() => void cancel()} type="button"><Square size={16} /> Dừng{otherCompany ? ` lượt của ${runName}` : ''}</button>
        ) : (
          <RunButtons list={tab === 'list'} disabled={pushing || loading || !companyId} blocked={companyId ? '' : 'Chọn công ty trước.'} preferMerge={preferMerge} onRun={(fresh) => void push(fresh)} />
        )}
      </div>

      {error && <div className="text-sm font-medium text-red-700" role="alert">{error}</div>}
      {job && (
        <div data-testid="my-server-job" className={`rounded-lg px-3 py-2 text-sm font-medium ${job.status === 'FAILED' ? 'bg-red-50 text-red-700' : job.status === 'DONE' ? 'bg-green-50 text-green-700' : 'bg-slate-50 text-slate-700'}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1">{runName && <b>{runName}: </b>}{myLine()}
              {otherCompany && <span className="block text-xs font-normal">Đây không phải {otherYear && run!.companyId === companyId ? 'năm' : 'công ty'} đang chọn. {live ? 'Lượt này xong (hoặc bấm Dừng) mới đẩy được lượt khác.' : 'Chọn lại công ty và năm đó ở trên để xem hóa đơn vừa lấy.'}</span>}</span>
            <button className={showLog ? 'button button-primary' : 'button button-secondary'} type="button" onClick={() => setShowLog(!showLog)} title="Xem quá trình máy chủ chạy lượt này">
              <ScrollText size={14} /> {showLog ? 'Ẩn nhật ký' : 'Xem nhật ký'}
            </button>
          </div>
        </div>
      )}
      {job && showLog && <RunnerJobLog key={job.id} jobId={job.id} onClose={() => setShowLog(false)} />}

      <div className="space-y-1">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-600">
          <Users size={15} /> Hàng chờ máy chủ
          {queue && <span className="font-normal text-slate-500">· {queue.runningCount ? 'đang chạy 1 lượt' : 'đang rảnh'}{queue.waitingCount ? `, chờ ${queue.waitingCount}` : ''}</span>}
          {queue && (queue.runnerOnline
            ? <span className="font-normal text-green-700">· máy chạy đang bật</span>
            : <span className="font-normal text-red-700">· máy chạy trên máy chủ CHƯA BẬT — lượt sẽ chờ tới khi quản trị bật</span>)}
        </div>
        {queue && queue.jobs.length === 0 && <p className="muted text-sm">Không có lượt nào đang chạy hay chờ.</p>}
        {queue && queue.jobs.length > 0 && (
          <div className="overflow-x-auto">
            <SheetTable sheet="server-queue" className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="py-1 pr-3">#</th>
                  <th className="py-1 pr-3">Công ty</th>
                  <th className="py-1 pr-3">MST</th>
                  <th className="py-1 pr-3">Trạng thái</th>
                  <th className="py-1 pr-3">Người đẩy</th>
                  <th className="py-1 pr-3">Lúc</th>
                </tr>
              </thead>
              <tbody>
                {queue.jobs.map((row, index) => (
                  <tr key={row.id} className={`border-t border-slate-100 ${row.id === job?.id ? 'bg-teal-50/60' : ''}`}>
                    <td className="py-1 pr-3 text-slate-400">{index + 1}</td>
                    <td className="py-1 pr-3">{row.companyName || <span className="text-slate-400">—</span>}</td>
                    <td className="py-1 pr-3 tabular-nums">{row.username}</td>
                    <td className="py-1 pr-3">
                      {row.status === 'RUNNING'
                        ? <span className="text-teal-700">Đang chạy{row.total ? ` ${row.done}/${row.total}` : ''}</span>
                        : <span className="text-amber-700">Chờ{row.queueAhead ? ` (sau ${row.queueAhead})` : ''}</span>}
                    </td>
                    <td className="py-1 pr-3">{row.submittedBy || <span className="text-slate-400">—</span>}</td>
                    <td className="py-1 pr-3 text-slate-500">{shortTime(row.startedAt || row.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </SheetTable>
          </div>
        )}
      </div>
    </section>
  );
}
