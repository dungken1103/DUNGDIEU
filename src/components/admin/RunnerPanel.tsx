import { useEffect, useRef, useState } from 'react';
import { Play, ScrollText, Server, Square, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { PortalSyncBar, isSyncBusy, type AutoJob, type Mode, type SyncedList } from '../invoice/PortalSyncBar';
import { SkipFetchedToggle } from '../invoice/SkipFetchedToggle';
import { getSkipFetched, setSkipFetched } from '../../lib/invoice/invoiceSessions';
import { useAuth } from '../../lib/core/auth';
import { RunnerJobLog } from '../invoice/RunLog';

type Kind = 'purchase' | 'sold';
interface ClaimedJob { id: string; username: string; companyName: string; password: string; kinds: Kind[]; from: string; to: string; check: string }
type Skip = Record<Kind, string[]>;
/** 1 lượt trong hàng chờ máy chủ (GET /tax-portal/queue — không kèm mật khẩu). phase = dòng tiến độ máy chạy báo gần nhất. */
interface ServerJob { id: string; companyName: string; username: string; submittedBy?: string; status: 'RUNNING' | 'QUEUED'; queueAhead?: number; phase?: string; done?: number; total?: number; startedAt?: string; logLines?: number }
/** Lượt máy chạy vừa kết thúc (máy chủ giữ 3 giờ) — bấm xem lại nhật ký. */
interface RecentJob { id: string; companyName: string; username: string; submittedBy?: string; status: string; phase?: string; done?: number; startedAt?: string; finishedAt: string; logLines?: number }
const RECENT_STATUS: Record<string, { text: string; badge: string }> = {
  DONE: { text: 'Xong', badge: 'badge-ok' }, FAILED: { text: 'Lỗi', badge: 'badge-error' }, CANCELLED: { text: 'Đã dừng', badge: 'badge-neutral' },
};
/** Lượt đang mở nhật ký — nhớ qua F5 (mở lại trang là thấy luôn nhật ký đang chạy tiếp). */
const LOG_VIEW_KEY = 'soSach.runnerLogJob';
type FetchMode = 'xml' | 'detail';

const ON_KEY = 'soSach.runnerOn';
/**
 * Cờ bật máy chạy lưu chung cho cả hồ sơ Chrome → MỌI tab admin đều là máy chạy, có thể nhận lượt chồng nhau.
 * Khóa giữa các tab: chỉ tab giữ 'phiếu' (làm mới mỗi 10 giây, quá 45 giây không làm mới = bỏ) mới nhận lượt; tab khác chỉ xem.
 */
const LEASE_KEY = 'soSach.runnerLease';
const LEASE_STALE_MS = 45_000;
const TAB_ID = Math.random().toString(36).slice(2);
function readLease(): { tab: string; at: number } | null {
  try { return JSON.parse(localStorage.getItem(LEASE_KEY) || 'null'); } catch { return null; }
}
/** Giữ / làm mới phiếu nếu trống, quá hạn hoặc của chính tab này. Trả true nếu tab này đang giữ phiếu. */
function takeLease(): boolean {
  const lease = readLease();
  if (lease && lease.tab !== TAB_ID && Date.now() - lease.at < LEASE_STALE_MS) return false;
  try { localStorage.setItem(LEASE_KEY, JSON.stringify({ tab: TAB_ID, at: Date.now() })); } catch { return true; }
  return readLease()?.tab === TAB_ID; // 2 tab ghi cùng lúc: tab ghi sau thắng
}
function dropLease() {
  try { if (readLease()?.tab === TAB_ID) localStorage.removeItem(LEASE_KEY); } catch { /* bỏ qua */ }
}
window.addEventListener('pagehide', dropLease);
const POLL_MS = 10_000; // hỏi việc mỗi 10 giây
const BEAT_MS = 30_000; // đang chạy: báo "còn sống" mỗi 30 giây (máy chủ coi im lặng 10 phút là mất liên lạc)
/** Có dòng nhật ký mới thì gửi sớm hơn (mỗi 5 giây) — người xem nhật ký ở tab / máy khác thấy gần như tức thì. */
const LOG_PUSH_MS = 5_000;
/** Máy chủ tắt / mạng hỏng: giữ tối đa ngần này dòng chưa gửi (bỏ dòng cũ nhất). */
const LOG_PENDING_MAX = 3000;
// Hạn chờ các lệnh gọi máy chủ (axios mặc định chờ mãi): treo 1 lệnh không được làm đứng cả máy chạy.
const CLAIM_TIMEOUT_MS = 60_000; // nhận việc: máy chủ đọc phiên công ty (CSDL) → cho 1 phút
const BEAT_TIMEOUT_MS = 20_000; // báo sống: lệnh nhẹ
const IMPORT_TIMEOUT_MS = 5 * 60_000; // gửi hóa đơn + XML về máy chủ (có thể vài chục MB, máy chủ bóc tách + lưu CSDL)
const FINISH_TIMEOUT_MS = 30_000;
/**
 * Nhận việc xong mà thanh đồng bộ không BẮT ĐẦU chạy trong 90 giây (tiện ích chưa sẵn sàng, ô nhập sai…) → báo lỗi lượt đó,
 * nhận lượt kế. (Thanh đồng bộ cần ~2 giây chờ tiện ích trả lời ping; 90 giây là dư.)
 */
const START_TIMEOUT_MS = 90_000;
/**
 * Đã bấm Dừng (máy chủ báo hủy / cắt lượt kẹt) mà thanh đồng bộ không kết thúc trong 3 phút → buộc kết thúc lượt, báo lỗi,
 * rồi TẢI LẠI trang máy chạy (trang mở bằng #/may-chay-hoa-don tự bật lại) để nhận lượt kế với trạng thái sạch.
 * Thanh đồng bộ dừng chậm nhất ~1 nhịp (1 giây) ở mọi chỗ chờ; 3 phút là dư cho lần gửi hóa đơn cuối.
 */
const STOP_GRACE_MS = 3 * 60_000;
const extensionReady = () => !!document.documentElement.dataset.soSachSync;
/** Rảnh mà hỏi việc hỏng liên tiếp ngần này lần (≈ 1 phút) → tự tải lại trang máy chạy, không đợi người tắt/mở lại. */
const BAD_POLLS_BEFORE_RELOAD = 6;
/** Tự tải lại tối đa 1 lần / 3 phút (tránh vòng lặp tải lại vô tận khi lỗi thật: chưa cài tiện ích, máy chủ tắt…). */
const RELOAD_GAP_MS = 3 * 60_000;
function selfReload() {
  try {
    const last = Number(sessionStorage.getItem('soSach.runnerReloadAt') || 0);
    if (Date.now() - last < RELOAD_GAP_MS) return;
    sessionStorage.setItem('soSach.runnerReloadAt', String(Date.now()));
    localStorage.setItem(ON_KEY, '1');
  } catch { return; }
  window.location.reload();
}

/**
 * MÁY CHẠY HÓA ĐƠN — mở trang này trong Chrome thật trên MÁY CHỦ (đã cài tiện ích đồng bộ, đăng nhập web bằng tài khoản admin).
 * Bật lên là trang tự hỏi máy chủ có lượt nào nhân viên đẩy lên ("Máy chủ tự chạy") → nhận lượt (kèm mật khẩu, máy chủ xóa
 * ngay khi giao) → chạy y như bấm Đồng bộ (tiện ích mở cổng, đăng nhập, tải XML) → gửi từng phần về máy chủ, máy chủ lưu
 * thẳng vào phiên của công ty → báo xong → nhận lượt kế. Cổng chặn gọi thẳng từ chương trình (F5) nên phải qua Chrome thật.
 */
export function RunnerPanel({ onClose }: { onClose: () => void }) {
  // Mở bằng đường dẫn #/may-chay-hoa-don (trình canh trên máy chủ tự mở) → tự bật luôn.
  const [on, setOn] = useState(() => {
    const viaLink = window.location.hash === '#/may-chay-hoa-don';
    try { if (viaLink) localStorage.setItem(ON_KEY, '1'); return viaLink || localStorage.getItem(ON_KEY) === '1'; } catch { return viaLink; }
  });
  const [job, setJob] = useState<ClaimedJob | null>(null);
  const [auto, setAuto] = useState<AutoJob | null>(null);
  const [stopKey, setStopKey] = useState(0);
  const [status, setStatus] = useState('');
  const [history, setHistory] = useState<{ at: string; text: string; ok: boolean }[]>([]);
  const [hasExtension, setHasExtension] = useState(extensionReady);
  // Lượt máy chủ đang chạy / chờ — xem được cả khi lượt do TAB / MÁY KHÁC chạy (thanh đồng bộ dưới đây chỉ là của tab này).
  const [serverJobs, setServerJobs] = useState<ServerJob[]>([]);
  const [recentJobs, setRecentJobs] = useState<RecentJob[]>([]);
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [viewing, setViewingState] = useState<string | null>(() => { try { return localStorage.getItem(LOG_VIEW_KEY); } catch { return null; } });
  const setViewing = (id: string | null) => {
    setViewingState(id);
    try { if (id) localStorage.setItem(LOG_VIEW_KEY, id); else localStorage.removeItem(LOG_VIEW_KEY); } catch { /* bỏ qua */ }
  };
  const [stopping, setStopping] = useState('');
  const [stopError, setStopError] = useState('');
  /** Dừng một lượt trong hàng (kẹt / nghẽn): máy chủ nhả chỗ ngay cho lượt sau; máy chạy đang chạy lượt đó tự dừng ở nhịp báo kế tiếp. */
  const stopServerJob = async (row: ServerJob) => {
    if (!window.confirm(`Dừng lượt lấy hóa đơn của ${row.companyName || row.username}?
Phần hóa đơn đã lưu vẫn giữ; muốn lấy tiếp thì đẩy lại lượt.`)) return;
    setStopping(row.id);
    setStopError('');
    try {
      await api.post(`/tax-portal/queue/${encodeURIComponent(row.id)}/stop`, {});
      setServerJobs((list) => list.filter((item) => item.id !== row.id));
    } catch (error) {
      setStopError(await errorMessage(error, 'Không dừng được lượt này.'));
    } finally {
      setStopping('');
    }
  };
  useEffect(() => {
    let live = true;
    const load = () => api.get<{ jobs: ServerJob[]; recent?: RecentJob[] }>('/tax-portal/queue', { timeout: 20_000 })
      .then(({ data }) => { if (live) { setServerJobs(data.jobs || []); setRecentJobs(data.recent || []); } })
      .catch(() => undefined);
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 5_000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  // Cách lấy dữ liệu (lưu trên máy chủ, admin chuyển ở đây): 'xml' = tải file XML như cũ; 'detail' = chỉ xem chi tiết hóa đơn.
  // Áp dụng từ LƯỢT KẾ TIẾP — lượt đang chạy vẫn chạy nốt theo cách cũ.
  const [fetchMode, setFetchModeState] = useState<FetchMode>('xml');
  const [fetchModeError, setFetchModeError] = useState('');
  const fetchModeRef = useRef<FetchMode>('xml');
  fetchModeRef.current = fetchMode;
  /** Đã đọc được cách lấy dữ liệu từ máy chủ chưa (chưa thì lượt đầu sau khi mở trang phải đọc trước khi nhận việc). */
  const fetchModeKnown = useRef(false);
  const loadFetchMode = () => api.get<{ mode: FetchMode }>('/tax-portal/fetch-mode', { timeout: BEAT_TIMEOUT_MS }).then(({ data }) => {
    const mode: FetchMode = data.mode === 'detail' ? 'detail' : 'xml';
    fetchModeRef.current = mode; // dùng ngay (chưa chờ vẽ lại) — lần hỏi việc ngay sau đó đọc ref này
    fetchModeKnown.current = true;
    setFetchModeState(mode);
  }).catch(() => undefined);
  useEffect(() => {
    void loadFetchMode();
    const timer = window.setInterval(() => void loadFetchMode(), 30_000); // admin máy khác đổi → máy chạy biết trước lượt kế
    return () => window.clearInterval(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Bỏ qua hóa đơn phiên đã lấy (cài đặt chung trên máy chủ, chỉ admin đổi). Máy chủ tự áp khi giao lượt; ở đây chỉ hiện + đổi.
  const { isAdmin } = useAuth();
  const [skipFetched, setSkipFetchedState] = useState(true);
  useEffect(() => {
    const load = () => getSkipFetched().then(setSkipFetchedState).catch(() => undefined);
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const changeSkipFetched = async (skip: boolean) => {
    const previous = skipFetched;
    setSkipFetchedState(skip);
    setFetchModeError('');
    try {
      setSkipFetchedState(await setSkipFetched(skip));
    } catch (error) {
      setSkipFetchedState(previous);
      setFetchModeError(await errorMessage(error, 'Không đổi được cài đặt bỏ qua hóa đơn đã lấy.'));
    }
  };
  const changeFetchMode = async (mode: FetchMode) => {
    const previous = fetchMode;
    setFetchModeState(mode);
    setFetchModeError('');
    try {
      const { data } = await api.put<{ mode: FetchMode }>('/tax-portal/fetch-mode', { mode });
      fetchModeRef.current = data.mode === 'detail' ? 'detail' : 'xml';
      fetchModeKnown.current = true;
      setFetchModeState(fetchModeRef.current);
    } catch (error) {
      setFetchModeState(previous);
      setFetchModeError(await errorMessage(error, 'Không đổi được cách lấy dữ liệu.'));
    }
  };
  const jobRef = useRef<ClaimedJob | null>(null);
  jobRef.current = job;
  const skip = useRef<Skip>({ purchase: [], sold: [] });
  const lastLine = useRef('');
  /** Dòng nhật ký của lượt đang chạy chưa gửi lên máy chủ (gửi kèm nhịp báo / lúc báo xong). */
  const pendingLines = useRef<{ at: number; text: string }[]>([]);
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** Số lần gửi hóa đơn về máy chủ bị lỗi trong lượt đang chạy (phần đó CHƯA vào phiên) → lượt không được báo "Xong". */
  const importErrors = useRef<string[]>([]);
  /** Đang hỏi máy chủ nhận việc: không hỏi chồng lần nữa (lần sau có thể nhận thêm 1 lượt rồi bỏ rơi nó). */
  const claiming = useRef(false);
  /** Thanh đồng bộ đã thật sự bắt đầu lượt đang nhận (onStart). */
  const startedRef = useRef(false);
  /** Lý do máy chủ cắt lượt (kẹt / quá giờ / mất liên lạc) — ghi vào lịch sử thay cho "Đã dừng.". */
  const cutReason = useRef('');
  const finishing = useRef(false);

  const toggle = (value: boolean) => {
    setOn(value);
    try { localStorage.setItem(ON_KEY, value ? '1' : '0'); } catch { /* bỏ qua */ }
  };

  // Đang chạy lượt: làm mới phiếu để tab khác không nhận chồng. Tắt máy chạy: trả phiếu.
  useEffect(() => {
    if (!on) { dropLease(); return; }
    const timer = window.setInterval(() => { if (jobRef.current) takeLease(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [on]);

  // Hỏi việc khi đang bật và rảnh.
  useEffect(() => {
    if (!on || job) return;
    let live = true;
    /** Số lần hỏi liên tiếp mà không hỏi được (không thấy tiện ích / máy chủ lỗi) — đủ lâu thì tự tải lại trang. */
    let bad = 0;
    const poll = async () => {
      setHasExtension(extensionReady());
      if (!extensionReady()) {
        setStatus('Chưa thấy tiện ích đồng bộ trên Chrome này — cài tiện ích rồi tải lại trang.');
        // Tiện ích vừa tự cập nhật/khởi động lại thì trang đang mở mất kết nối với nó và KHÔNG tự hồi lại → tự tải lại trang.
        if (++bad >= BAD_POLLS_BEFORE_RELOAD) selfReload();
        return;
      }
      if (claiming.current) return; // lần hỏi trước chưa xong
      // Màn Đồng bộ hóa đơn trên CHÍNH trang này đang chạy (máy chạy sống ngầm toàn trang) → chưa nhận lượt, không chạy chồng.
      if (isSyncBusy()) { setStatus('Màn Đồng bộ hóa đơn trên trang này đang chạy một lượt — chờ lượt đó xong mới nhận lượt mới.'); return; }
      if (!takeLease()) { setStatus('Máy chạy đang chạy ở một tab khác của trình duyệt này — tab này chỉ xem (danh sách lượt bên dưới).'); return; }
      claiming.current = true;
      try {
        // Vừa mở trang: lần hỏi việc đầu chạy ngay, có thể trước khi đọc xong cách lấy dữ liệu → lượt đầu chạy nhầm "Tải XML"
        // dù admin đã chọn "Chỉ xem chi tiết". Chưa đọc được thì đọc trước (lỗi thì dùng cách đang hiện).
        if (!fetchModeKnown.current) await loadFetchMode();
        // Gửi kèm cách lấy của lượt này: "chỉ xem chi tiết" thì máy chủ tính cả hóa đơn đã xem chi tiết là đã lấy (bỏ qua).
        const { data } = await api.post<{ job: ClaimedJob | null; skip?: Skip }>('/tax-portal/runner/claim', { fetchMode: fetchModeRef.current }, { timeout: CLAIM_TIMEOUT_MS });
        bad = 0;
        if (!live) {
          // Trang vừa chuyển trạng thái trong lúc chờ mà máy chủ đã giao lượt → báo trả ngay, không để lượt đứng "đang chạy".
          if (data.job) void api.post(`/tax-portal/runner/${data.job.id}/finish`, { ok: false, error: 'Máy chạy nhận trùng lượt — trả lại, đẩy lại lượt này.' }, { timeout: FINISH_TIMEOUT_MS }).catch(() => undefined);
          return;
        }
        if (!data.job) { setStatus(`Đang chờ lượt mới… (hỏi lúc ${new Date().toLocaleTimeString('vi-VN')})`); return; }
        const next = data.job;
        // Hóa đơn phiên công ty đã có XML (lượt trước…) → bỏ qua, không tải lại từ đầu.
        skip.current = data.skip || { purchase: [], sold: [] };
        lastLine.current = '';
        pendingLines.current = [];
        importErrors.current = [];
        startedRef.current = false;
        cutReason.current = '';
        finishing.current = false;
        setJob({ ...next, password: '' }); // mật khẩu chỉ đi vào thanh đồng bộ (auto), không giữ thêm bản trong job

        setStatus(`Đang chạy: ${next.companyName || next.username} (${next.from} → ${next.to})`);
        const kinds = next.kinds.length > 1 ? 'both' : next.kinds[0] || 'purchase';
        setAuto({ key: next.id, username: next.username, password: next.password, from: next.from, to: next.to, mode: kinds as Mode, check: kinds === 'sold' ? '5' : (next.check === 'all' ? 'all' : next.check || '5'), fetchMode: fetchModeRef.current });
      } catch (error) {
        if (live) setStatus(await errorMessage(error, 'Không hỏi được máy chủ — thử lại sau.'));
        if (++bad >= BAD_POLLS_BEFORE_RELOAD) selfReload(); // hỏi lỗi mãi (phiên đăng nhập web hết hạn, mạng kẹt…) → tải lại cho sạch
      } finally {
        claiming.current = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [on, job]);

  // Đang chạy: báo tiến độ + "còn sống" đều đặn (kèm các dòng nhật ký mới); người đẩy hủy thì bấm Dừng.
  useEffect(() => {
    if (!job) return;
    let lastBeat = Date.now();
    let beating = false;
    const beat = async () => {
      // Có dòng nhật ký mới → gửi mỗi LOG_PUSH_MS; không có thì chỉ báo sống mỗi BEAT_MS.
      if (beating || finishing.current || (!pendingLines.current.length && Date.now() - lastBeat < BEAT_MS)) return;
      beating = true;
      const lines = pendingLines.current.slice(0, 500);
      try {
        const { data } = await api.post<{ cancelled: boolean; reason?: string }>(`/tax-portal/runner/${job.id}/progress`, { phase: lastLine.current, lines }, { timeout: BEAT_TIMEOUT_MS });
        lastBeat = Date.now();
        const sent = new Set(lines); // gửi được mới bỏ (lỗi thì lần sau gửi lại); bỏ đúng các dòng đã gửi
        pendingLines.current = pendingLines.current.filter((line) => !sent.has(line));
        // Người đẩy hủy, hoặc máy chủ cắt lượt (kẹt / quá giờ / mất liên lạc) → bấm Dừng (1 lần), canh dừng hẳn.
        if (data.cancelled && !cutReason.current) {
          cutReason.current = data.reason || 'Người đẩy đã hủy lượt.';
          setStopKey(Date.now());
        }
      } catch { /* mạng chập chờn — lần sau báo tiếp (máy chủ chỉ coi là mất liên lạc sau 10 phút) */ } finally {
        beating = false;
      }
    };
    const timer = setInterval(() => void beat(), LOG_PUSH_MS);
    return () => clearInterval(timer);
  }, [job]);

  // Canh lượt không bắt đầu được (START_TIMEOUT_MS) / đã bấm Dừng mà không kết thúc (STOP_GRACE_MS) → buộc kết thúc.
  useEffect(() => {
    if (!job) return;
    const claimedAt = Date.now();
    let stopSeenAt = 0;
    const timer = setInterval(() => {
      if (finishing.current) return;
      if (!startedRef.current && Date.now() - claimedAt > START_TIMEOUT_MS) {
        void finished({ ok: false, message: `Máy chạy không bắt đầu được lượt trong ${START_TIMEOUT_MS / 1000} giây (tiện ích đồng bộ chưa sẵn sàng?). Đẩy lại lượt này.` });
        return;
      }
      if (cutReason.current) {
        stopSeenAt ||= Date.now();
        if (Date.now() - stopSeenAt > STOP_GRACE_MS) {
          // Thanh đồng bộ không dừng được: báo xong (lỗi) cho máy chủ, rồi tải lại trang để nhận lượt kế với trạng thái sạch.
          void finished({ ok: false, message: `${cutReason.current}\nĐã bấm Dừng mà lượt không kết thúc sau ${STOP_GRACE_MS / 60_000} phút → buộc kết thúc, tải lại trang máy chạy.` }, true);
        }
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [job]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Gửi hóa đơn vừa lấy về máy chủ (lần lượt, không chen nhau) — máy chủ lưu ngay vào phiên công ty. */
  const send = (lists: SyncedList[]) => {
    const current = jobRef.current;
    if (!current) return Promise.resolve();
    queue.current = queue.current.then(async () => {
      const form = new FormData();
      let count = 0;
      for (const list of lists) {
        if (!list.rows.length && !list.xmls.length && !list.listOnly?.length) continue;
        // listOnly: hóa đơn phiên đã có XML (bỏ qua, không tải lại) — máy chủ chỉ cập nhật trạng thái… và ghi lịch sử thay đổi.
        const data = { source: 'so-sach-extension', items: [
          ...list.rows.map((row) => ({ kind: list.kind, row, detail: list.details?.[`${row.nbmst}|${row.khhdon}|${row.shdon}`] })),
          ...(list.listOnly || []).map((row) => ({ kind: list.kind, row, listOnly: true })),
        ] };
        form.append(list.kind, new File([JSON.stringify(data)], `dong_bo_${list.kind}.json`, { type: 'application/json' }));
        for (const xml of list.xmls) {
          const bytes = Uint8Array.from(atob(xml.base64), (c) => c.charCodeAt(0));
          form.append(list.kind, new File([bytes], xml.name, { type: /\.zip$/i.test(xml.name) ? 'application/zip' : 'application/xml' }));
        }
        count += 1;
      }
      if (!count) return;
      try {
        const { data } = await api.post<{ skip: Skip; saved: number }>(`/tax-portal/runner/${current.id}/import`, form, { timeout: IMPORT_TIMEOUT_MS });
        skip.current = data.skip;
      } catch (error) {
        lastLine.current = await errorMessage(error, 'Không gửi được hóa đơn về máy chủ.');
        importErrors.current.push(lastLine.current);
      }
    }).catch(() => undefined);
    return queue.current;
  };

  /** Kết thúc lượt đang chạy (1 lần duy nhất). forced = buộc kết thúc vì thanh đồng bộ không dừng được → tải lại trang. */
  const finished = async (result: { ok: boolean; message: string }, forced = false) => {
    const current = jobRef.current;
    if (!current || finishing.current) return;
    finishing.current = true;
    // Gửi hết phần còn lại trước khi báo xong — có hạn chờ (mỗi lần gửi tối đa IMPORT_TIMEOUT_MS; buộc kết thúc thì 30 giây).
    await Promise.race([queue.current, new Promise((r) => setTimeout(r, forced ? 30_000 : IMPORT_TIMEOUT_MS + 60_000))]);
    await new Promise((r) => setTimeout(r, 300)); // để các dòng nhật ký cuối của thanh đồng bộ (vẽ sau) kịp vào hàng gửi
    // Máy chủ đã cắt lượt (kẹt / quá giờ / mất liên lạc) → ghi đúng lý do thay cho "Đã dừng.".
    if (!result.ok && cutReason.current && !forced) result = { ok: false, message: `${cutReason.current}\n${result.message}` };
    // Có đợt hóa đơn gửi về máy chủ bị lỗi → phần đó chưa vào phiên: không báo "Xong", báo lỗi để người đẩy chạy lại.
    const lost = importErrors.current.splice(0);
    if (lost.length) result = { ok: false, message: `${result.ok ? '' : `${result.message}\n`}${lost.length} lần gửi hóa đơn về máy chủ bị lỗi (phần đó CHƯA lưu vào phiên — đẩy lại lượt này): ${lost[0]}` };
    const lines = pendingLines.current.splice(0).slice(-LOG_PENDING_MAX); // các dòng nhật ký chưa kịp gửi
    try { await api.post(`/tax-portal/runner/${current.id}/finish`, { ok: result.ok, error: result.ok ? undefined : result.message, summary: result.ok ? result.message : undefined, lines }, { timeout: FINISH_TIMEOUT_MS }); } catch { /* máy chủ tự coi là mất liên lạc sau 10 phút */ }
    setHistory((list) => [{ at: new Date().toLocaleTimeString('vi-VN'), text: `${current.companyName || current.username}: ${result.message.split('\n')[0]}`, ok: result.ok }, ...list].slice(0, 30));
    setAuto(null); // bỏ mật khẩu khỏi trang
    setJob(null);
    setStatus('Xong lượt — đang chờ lượt mới…');
    if (forced) {
      // Thanh đồng bộ còn kẹt ở đâu đó (lời hứa không bao giờ xong): tải lại trang = bỏ hết trạng thái kẹt; trang mở bằng
      // #/may-chay-hoa-don tự bật lại, bật sẵn (localStorage) cũng vậy. Tiện ích đóng cửa sổ cổng còn giữ (webLoaded).
      try { localStorage.setItem(ON_KEY, '1'); } catch { /* bỏ qua */ }
      window.location.reload();
    }
  };

  return (
    <div className="admin-embed">
      <section className="card panel-modal">
        <div className="section-heading">
          <div>
            <p className="eyebrow">QUẢN TRỊ</p>
            <h2><Server className="mr-2 inline text-slate-400" size={18} />Máy chạy hóa đơn {on ? <span className="badge badge-info">Đang bật</span> : <span className="badge badge-neutral">Đang tắt</span>}</h2>
            <p className="muted mt-1">
              Mở trang này trong <b>Chrome trên máy chủ</b> (đã cài tiện ích đồng bộ) rồi bật. Trang tự nhận các lượt nhân viên bấm "Đẩy lên máy chủ chạy",
              chạy lần lượt từng lượt như bấm Đồng bộ, và máy chủ lưu kết quả vào phiên của công ty.
              Để Chrome và trang này luôn mở (đừng thu nhỏ cửa sổ có trang này), máy chủ không ngủ.
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {on
            ? <button className="button button-secondary" onClick={() => toggle(false)} type="button" title="Lượt đang chạy vẫn chạy nốt; không nhận lượt mới."><Square size={15} /> Tắt máy chạy</button>
            : <button className="button button-primary" onClick={() => toggle(true)} type="button"><Play size={15} /> Bật máy chạy</button>}
          {!hasExtension && <span className="text-sm font-medium text-red-700">Chưa thấy tiện ích đồng bộ trên Chrome này.</span>}
          {status && <span className="text-sm text-slate-600">{status}</span>}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold text-slate-700">Cách lấy dữ liệu</span>
          <div className="flex rounded-full border border-slate-200 p-1">
            <button type="button" onClick={() => void changeFetchMode('xml')}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${fetchMode === 'xml' ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>
              Tải XML
            </button>
            <button type="button" onClick={() => void changeFetchMode('detail')}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${fetchMode === 'detail' ? 'bg-amber-100 text-amber-800' : 'text-slate-600 hover:bg-slate-100'}`}>
              Chỉ xem chi tiết
            </button>
          </div>
          <span className="muted text-sm">
            {fetchMode === 'detail'
              ? 'Nhanh hơn, cổng ít chặn hơn — đủ dữ liệu làm sổ nhưng KHÔNG có file XML gốc. Áp dụng từ lượt kế tiếp.'
              : 'Tải file XML gốc từng hóa đơn (như cũ); hóa đơn nào không tải được thì xem chi tiết.'}
          </span>
          {fetchModeError && <span className="text-sm font-medium text-red-700">{fetchModeError}</span>}
        </div>
        {isAdmin && <div className="mt-3"><SkipFetchedToggle skip={skipFetched} onChange={(value) => void changeSkipFetched(value)} /></div>}

        <div className="mt-4">
          <PortalSyncBar
            auto={auto}
            stopKey={stopKey}
            onStart={() => { startedRef.current = true; }}
            onLine={(text) => { lastLine.current = text; }}
            onLogLine={(text) => {
              if (!jobRef.current) return; // rảnh (không có lượt) thì không gửi
              pendingLines.current.push({ at: Date.now(), text });
              if (pendingLines.current.length > LOG_PENDING_MAX) pendingLines.current.splice(0, pendingLines.current.length - LOG_PENDING_MAX);
            }}
            onFinished={(result) => void finished(result)}
            onPartial={(list) => void send([list])}
            onSynced={async (lists) => { await send(lists); }}
            getSkip={async (kind) => { await queue.current; return skip.current[kind]; }}
          />
        </div>

        {serverJobs.length > 0 && (
          <div className="mt-4 space-y-2 text-sm">
            <div className="font-semibold text-slate-700">Lượt trên máy chủ (tự làm mới mỗi 5 giây)</div>
            <div className="muted text-xs">Bấm <b>Xem nhật ký</b> để theo dõi quá trình chạy của lượt — xem được cả lượt chạy ở tab / máy khác, F5 không mất.</div>
            {stopError && <div className="text-sm font-medium text-red-700">{stopError}</div>}
            {serverJobs.map((row) => {
              const mine = job?.id === row.id;
              const since = row.startedAt ? Math.max(0, Math.round((Date.now() - new Date(row.startedAt).getTime()) / 60_000)) : null;
              return (
                <div key={row.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold text-slate-800">{row.companyName || row.username}</span>
                    <span className="text-slate-500">MST {row.username}</span>
                    <span className={row.status === 'RUNNING' ? 'badge badge-info' : 'badge badge-neutral'}>{row.status === 'RUNNING' ? 'Đang chạy' : `Đang chờ${row.queueAhead ? ` (còn ${row.queueAhead} lượt trước)` : ''}`}</span>
                    {row.status === 'RUNNING' && <span className="text-slate-500">{mine ? 'chạy ở tab này' : 'chạy ở tab / máy khác'}{since !== null ? ` · ${since} phút` : ''}</span>}
                    {row.total ? <span className="text-slate-600">{row.done || 0}/{row.total} hóa đơn</span> : row.done ? <span className="text-slate-600">đã lưu {row.done} hóa đơn</span> : null}
                    {row.submittedBy && <span className="text-slate-400">· {row.submittedBy} đẩy</span>}
                    <div className="ml-auto flex items-center gap-1">
                      <button className={viewing === row.id ? 'button button-primary' : 'button button-secondary'} onClick={() => setViewing(viewing === row.id ? null : row.id)} type="button"
                        title="Xem quá trình chạy của lượt này (tự cập nhật)"><ScrollText size={14} /> {viewing === row.id ? 'Ẩn nhật ký' : `Xem nhật ký${row.logLines ? ` (${row.logLines})` : ''}`}</button>
                      <button className="button button-secondary" disabled={stopping === row.id} onClick={() => void stopServerJob(row)} type="button" title="Dừng lượt này để các đơn vị sau không bị nghẽn"><Square size={14} /> {stopping === row.id ? 'Đang dừng…' : 'Dừng'}</button>
                    </div>
                  </div>
                  {row.phase && <div className="mt-1 break-words text-slate-600">{row.phase}</div>}
                  {viewing === row.id && <RunnerJobLog jobId={row.id} onClose={() => setViewing(null)} />}
                </div>
              );
            })}
          </div>
        )}

        {recentJobs.length > 0 && (
          <div className="mt-4 space-y-2 text-sm">
            <div className="font-semibold text-slate-700">Lượt vừa xong (máy chủ giữ nhật ký 3 giờ; sau đó xem ở thẻ "Các bản đã lấy" của phiên công ty)</div>
            {(showAllRecent ? recentJobs : recentJobs.slice(0, 5)).map((row) => {
              const state = RECENT_STATUS[row.status] || { text: row.status, badge: 'badge-neutral' };
              return (
                <div key={row.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold text-slate-800">{row.companyName || row.username}</span>
                    <span className="text-slate-500">MST {row.username}</span>
                    <span className={`badge ${state.badge}`}>{state.text}</span>
                    <span className="text-slate-500">{new Date(row.finishedAt).toLocaleTimeString('vi-VN', { hour12: false })}</span>
                    {row.done ? <span className="text-slate-600">lấy thêm {row.done} hóa đơn</span> : null}
                    {row.submittedBy && <span className="text-slate-400">· {row.submittedBy} đẩy</span>}
                    <button className={`${viewing === row.id ? 'button button-primary' : 'button button-secondary'} ml-auto`} onClick={() => setViewing(viewing === row.id ? null : row.id)} type="button">
                      <ScrollText size={14} /> {viewing === row.id ? 'Ẩn nhật ký' : `Xem nhật ký${row.logLines ? ` (${row.logLines})` : ''}`}
                    </button>
                  </div>
                  {row.phase && <div className="mt-1 break-words text-slate-600">{row.phase}</div>}
                  {viewing === row.id && <RunnerJobLog jobId={row.id} onClose={() => setViewing(null)} />}
                </div>
              );
            })}
            {recentJobs.length > 5 && (
              <button className="link-button" onClick={() => setShowAllRecent(!showAllRecent)} type="button">{showAllRecent ? 'Thu gọn' : `Xem cả ${recentJobs.length} lượt`}</button>
            )}
          </div>
        )}

        {/* Lượt đang xem không còn trong danh sách (vừa hết hạn / chuyển nhóm giữa 2 lần làm mới) → vẫn hiện nhật ký riêng. */}
        {viewing && !serverJobs.some((row) => row.id === viewing) && !(showAllRecent ? recentJobs : recentJobs.slice(0, 5)).some((row) => row.id === viewing) && (
          <RunnerJobLog jobId={viewing} onClose={() => setViewing(null)} onGone={() => setViewing(null)} />
        )}

        {history.length > 0 && (
          <div className="mt-4 space-y-1 text-sm">
            <div className="font-semibold text-slate-700">Các lượt vừa chạy</div>
            {history.map((row, index) => <div key={index} className={row.ok ? 'text-green-700' : 'text-red-700'}>{row.at} — {row.text}</div>)}
          </div>
        )}
      </section>
    </div>
  );
}
