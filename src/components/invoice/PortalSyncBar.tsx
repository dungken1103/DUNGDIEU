import { useEffect, useRef, useState } from 'react';
import { KeyRound, RefreshCw, Square } from 'lucide-react';
import { PasswordInput } from '../account/PasswordInput';
import { useAuth } from '../../lib/core/auth';
import { ExtensionInstall } from './ExtensionInstall';
import { isNewer } from '../../lib/core/extensions';
import { rowTallyKey, skipTallyKey, tallySync, tallyText } from '../../lib/invoice/syncTally';
import { SYNC_LIMITS, createBatchBreaker, createProgressWatch, isCutWarning, isNoRetry, isStall, nextRunStep, raceStop, retryPlan, sendWithResend, withTimeout } from '../../lib/invoice/syncGuard';

/** Bản tiện ích đồng bộ đầu tiên biết tự cập nhật theo web: máy còn bản cũ hơn phải cài lại 1 lần. */
const SELF_UPDATING_SINCE = '0.14.0';
import { DateInput } from '../common/DateInput';
import type { MissingRange, RunMissing } from '../../lib/invoice/missing';
import { FetchChoice, RunButtons, type DetailMode } from './FetchChoice';
import { PeriodButtons } from './PeriodButtons';
import { copyText } from '../../lib/ui/copyText';
import { isoDay as isoDate, monthEndOf } from '../../lib/invoice/periods';
import { kindsText } from '../../lib/invoice/syncRun';
import { useLoginTaxCode } from '../../lib/invoice/useLoginTaxCode';
import { saveRunOwner } from '../../lib/invoice/syncRun';

/** Bản tiện ích đầu tiên biết chế độ chỉ tải danh sách tổng hợp (bản cũ hơn sẽ tải XML từng hóa đơn). */
const LIST_MODE_SINCE = '0.20.24';
export type FetchMode = DetailMode | 'list';

type Kind = 'purchase' | 'sold';
export type Mode = Kind | 'both';
/** Lệnh tự chạy (máy chạy trên máy chủ): đổi key là chạy lượt mới với các thông số này. */
/** fetchMode: tải XML / chỉ xem chi tiết / chỉ tải tổng hợp — người đẩy chọn cho từng lượt. */
export type AutoJob = { key: string; username: string; password: string; from: string; to: string; mode: Mode; check: string; fetchMode?: FetchMode };
export interface SyncedXml { name: string; base64: string }
export interface SyncedList {
  kind: Kind; rows: Record<string, unknown>[]; xmls: SyncedXml[]; failed: string[]; /** Hóa đơn cổng báo rõ là không có XML (không phải lỗi). */ noXml?: string[]; details?: Record<string, unknown>; warnings?: string[];
  /** Dòng danh sách cổng của hóa đơn bị bỏ qua (phiên đã có XML): chỉ để cập nhật trạng thái… và ghi lịch sử thay đổi, không ghi đè bản đầy đủ. */
  listOnly?: Record<string, unknown>[];
}
type SyncEvent = { type: string; text?: string; rows?: Record<string, unknown>[]; xmls?: SyncedXml[]; failed?: string[]; noXml?: string[]; details?: Record<string, unknown>; warnings?: string[]; listOnly?: Record<string, unknown>[] };

const USER_KEY = 'soSach.hddtUser';
/** Ô "Kết quả kiểm tra" của hóa đơn mua vào trên cổng (mã ttxly cổng gửi đi). Cổng mặc định "Đã cấp mã hóa đơn". */
const CHECKS = [
  ['5', 'Đã cấp mã hóa đơn'],
  ['6', 'Cục Thuế đã nhận không mã'],
  ['8', 'Cục Thuế đã nhận hóa đơn có mã khởi tạo từ máy tính tiền'],
] as const;
export const SHOW_KEY = 'soSach.showPortalWindow';
const dmy = (iso: string) => iso.split('-').reverse().join('/');
/** 2026-01-31 → "ngày 31 tháng 1 năm 2026" (không phụ thuộc ngôn ngữ máy). */
const longDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `ngày ${d} tháng ${m} năm ${y}`; };
/**
 * Tiến độ 1 lượt (mua vào hoặc bán ra) đoán từ dòng tiến độ tiện ích gửi về: [0..1, chữ ngắn cho người dùng].
 * Tải XML chiếm phần lớn thời gian → tính theo "Trang p/P · hóa đơn i/n" của bộ xuất XML.
 */
function stageOf(text: string): [number, string] | null {
  const xml = /Trang (\d+)(?:\/(\d+))? · hóa đơn (\d+)\/(\d+)/.exec(text);
  if (xml) {
    // Dòng không ghi tổng số trang (vd. "cổng chưa trả file, thử lại") thì KHÔNG tính thanh tiến trình:
    // trước đây coi tổng = trang hiện tại nên thanh nhảy theo "hóa đơn 43/50" của riêng trang đó.
    if (!xml[2]) return [0, `Đang tải hóa đơn ${xml[3]}/${xml[4]} (trang ${xml[1]}), cổng chậm — đang thử lại…`];
    const [page, pages, i, n] = [Number(xml[1]), Number(xml[2]), Number(xml[3]), Number(xml[4])];
    const done = (page - 1 + (i - 1) / Math.max(n, 1)) / Math.max(pages, 1);
    return [0.25 + 0.7 * done, `Đang tải hóa đơn ${i}/${n}${pages > 1 ? ` (trang ${page}/${pages})` : ''}…`];
  }
  const listing = /Danh sách: trang (\d+)\/(\d+) — ([\d/]+) hóa đơn/.exec(text);
  if (listing) return [0.25 + 0.7 * Math.min(1, Number(listing[1]) / Math.max(1, Number(listing[2]))), `Đang tải danh sách: ${listing[3]} hóa đơn (trang ${listing[1]}/${listing[2]})…`];
  const retry = /Thử lại lượt (\d+)[^\d]*(?:còn )?(\d+) hóa đơn/.exec(text);
  if (retry) return [0.95, `Đang chạy lại ${retry[2]} hóa đơn bị lỗi (lượt ${retry[1]}) — bấm Dừng nếu không muốn chờ…`];
  const steps: [RegExp, number, string][] = [
    [/Đã mở tab cổng thuế/, 0.03, 'Đang mở cổng thuế…'],
    [/Đang đăng nhập/, 0.08, 'Đang đăng nhập cổng thuế…'],
    [/Đăng nhập thành công|đã đăng nhập cổng sẵn/, 0.13, 'Đã đăng nhập.'],
    [/Dùng lại (cửa sổ cổng thuế|phiên đăng nhập)/, 0.13, 'Dùng lại cửa sổ cổng đã đăng nhập.'],
    [/mở menu Tra cứu|mở trang tra cứu/i, 0.16, 'Đang mở trang tra cứu…'],
    [/Chọn ngày/, 0.19, 'Đang tra cứu…'],
    [/Tìm thấy/, 0.22, 'Đã tìm thấy hóa đơn.'],
    [/50 hóa đơn/, 0.24, 'Đang tra cứu…'],
    [/Bắt đầu tải XML/, 0.25, 'Đang tải hóa đơn…'],
    [/Tải được \d+ file XML/, 0.96, 'Đã tải xong hóa đơn.'],
    [/Lấy xong/, 0.98, 'Đang gửi về web…'],
  ];
  const hit = steps.find(([re]) => re.test(text));
  return hit ? [hit[1], hit[2]] : null;
}
/** Còn khoảng bao lâu: chỉ nói sau khi đã tải ≥5 hóa đơn (đủ số đo), dựa trên tốc độ thực tế của lượt này. */
function etaText(start: { t: number; pct: number; n: number } | null, pct: number, segments: number): string {
  if (!start || start.n < 5 || pct <= start.pct) return '';
  const rate = (pct - start.pct) / (Date.now() - start.t); // phần trăm trên mili-giây
  const target = (segments - 1 + 0.96) / segments; // cuối phần cuối cùng của thanh này
  const left = Math.max(0, (target - pct) / rate / 1000);
  if (!isFinite(left)) return '';
  const fmt = (sec: number) => sec >= 3600 ? `${Math.floor(sec / 3600)} giờ ${Math.round((sec % 3600) / 60)} phút` : sec >= 90 ? `${Math.round(sec / 60)} phút` : `${Math.round(sec)} giây`;
  return ` · còn khoảng ${fmt(left)}`;
}
type Tab = 'e' | 'mtt';
type Run = { kind: Kind; result?: string };
/**
 * Một cửa sổ cổng: đoạn ngày của nó + lượt đang dở (failedAt = số lượt đã đi qua) + các lượt đã đi qua nhưng bị bỏ qua
 * vì kẹt / lỗi mãi (skipped — chạy lại ở vòng tháng lỗi cuối đợt hoặc khi bấm "Chạy lại từ chỗ lỗi").
 */
type LanePlan = { from: string; to: string; failedAt: number; skipped?: { run: number; message: string }[] };
type Plan = { runs: Run[]; lanes: LanePlan[]; multi: boolean; watch: boolean };
type ProgressWatch = ReturnType<typeof createProgressWatch>;
type LaneRuntime = { runIndex: number; tab: Tab; kind: Kind; accepted: boolean; lastEvent: number; waiter: ((event: SyncEvent) => void) | null; watch: ProgressWatch | null; xmlStart: Record<string, { t: number; pct: number; n: number } | undefined> };
type BarState = { key: string; title: string; pct: number; label: string; tone?: 'err' };
const newLane = (): LaneRuntime => ({ runIndex: 0, tab: 'e', kind: 'purchase', accepted: false, lastEvent: Date.now(), waiter: null, watch: null, xmlStart: {} });
/**
 * Lỗi giữa chừng / còn hóa đơn chưa tải được XML: tự đăng nhập lại + chạy tiếp.
 * Nghỉ giãn dần theo số lần liền không lấy thêm được gì (backoffSeconds: 3 → 5 → 10 giây, trần 10 giây);
 * khi nào thôi do nextRunStep quyết (kẹt lặp lại, 6 lần liền không thêm được gì, 8 lần mà lần cuối không tiến triển, trần cứng
 * 20 lần, 4 giờ) → bỏ qua lượt đó (kể cả khi có kết quả cắt dở), đi tiếp, để cuối chạy lại. Lỗi đăng nhập lặp lại qua nhiều
 * lượt → createBatchBreaker dừng CẢ ĐỢT. Xem lib/invoice/syncGuard.ts.
 */
const DEFER_WAITS_S = [10]; // hết danh sách: quay lại tải các hóa đơn còn lỗi đúng 1 lần, nghỉ 10 giây (user chốt 19/12/2026: 2 phút lâu quá) — mỗi hóa đơn tối đa 3 lần bấm
/** Lượt bị bỏ qua (kẹt): nghỉ chừng này cho tiện ích đóng hẳn cửa sổ cũ rồi mới gửi lượt sau (lệnh Dừng không "nuốt" lệnh mới). */
const AFTER_CUT_S = 3;
const LANE_STAGGER_MS = 8000; // mở cửa sổ sau lệch 8 giây: đăng nhập + captcha không dồn cùng lúc
// Lượt nào có phần nào: mua vào "máy tính tiền" (mã 8) chỉ có tab máy tính tiền; bán ra có cả hai tab.
const hasE = (run: Run) => !(run.kind === 'purchase' && run.result === '8');
const hasM = (run: Run) => run.kind === 'sold' || run.result === '8';
/** Tên ngắn của 1 lượt (để báo lượt nào bị bỏ qua). */
const runName = (run: Run) => `${run.kind === 'purchase' ? 'Mua vào' : 'Bán ra'}${run.result ? ` · ${CHECKS.find(([value]) => value === run.result)?.[1] || run.result}` : ''}`;
/** Thứ tự các phần mà 1 cửa sổ đi qua: mỗi lượt có phần điện tử rồi phần máy tính tiền (nếu có). */
const sequence = (runs: Run[]) => runs.flatMap((run, i) => [...(hasE(run) ? [{ run: i, tab: 'e' as Tab }] : []), ...(hasM(run) ? [{ run: i, tab: 'mtt' as Tab }] : [])]);
/** Phần (lượt runIndex, tab) của cửa sổ lane nằm ở thanh nào, vị trí thứ mấy / tổng số phần của thanh đó. */
function segOf(plan: Plan | null, lane: number, runIndex: number, tab: Tab): { bar: string; pos: number; count: number; prefix: string } | null {
  if (!plan) return null;
  const prefix = tab === 'e' ? 'Điện tử: ' : 'Máy tính tiền: ';
  if (plan.watch) return { bar: `L${lane}`, pos: 0, count: 1, prefix };
  const run = plan.runs[runIndex];
  if (!run || !(tab === 'e' ? hasE(run) : hasM(run))) return null;
  if (plan.multi) {
    const seq = sequence(plan.runs);
    return { bar: `L${lane}`, pos: seq.findIndex((s) => s.run === runIndex && s.tab === tab), count: seq.length, prefix };
  }
  // 1 cửa sổ, chạy lần lượt từng tháng (lane = tháng thứ mấy): thanh đi hết các tháng × các lượt.
  const has = tab === 'e' ? hasE : hasM;
  const perMonth = plan.runs.filter(has).length;
  const months = Math.max(1, plan.lanes.length);
  const month = plan.lanes.length > 1 && plan.lanes[lane] ? `${monthName(plan.lanes[lane].from)}: ` : '';
  return { bar: tab, pos: lane * perMonth + plan.runs.slice(0, runIndex).filter(has).length, count: months * perMonth, prefix: month };
}
/** Chia khoảng ngày (ISO) theo tháng dương lịch: 15/01 – 10/03 → [15/01–31/01], [01/02–28/02], [01/03–10/03]. */
function splitMonths(from: string, to: string): [string, string][] {
  const out: [string, string][] = [];
  // Cổng không cho chọn ngày sau hôm nay (tự đổi về hôm nay) → khoảng ngày tối đa đến hôm nay, tháng chưa tới thì bỏ.
  const today = isoDate(new Date());
  if (to > today) to = today;
  let [year, month] = from.split('-').map(Number);
  let start = from;
  while (start <= to && out.length < 60) {
    const end = isoDate(new Date(year, month, 0)); // ngày cuối tháng
    out.push([start, end < to ? end : to]);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
    start = `${year}-${String(month).padStart(2, '0')}-01`;
  }
  return out;
}
const monthName = (iso: string) => { const [y, m] = iso.split('-').map(Number); return `Tháng ${m}/${y}`; };
/** Tối đa 12 tháng mỗi lần đồng bộ; nghỉ giữa 2 tháng; tháng lỗi được chạy lại 1 vòng sau khi xong các tháng khác. */
const MAX_MONTHS = 12;
const MONTH_REST_S = 8;
const FAILED_MONTH_WAIT_S = 10; // hết các tháng: nghỉ 10 giây rồi chạy lại các tháng lỗi (user chốt 19/12/2026, trước 2 phút)
/** Chia khoảng ngày (ISO) thành tối đa n đoạn liền nhau, số ngày gần bằng nhau. */
function splitRange(from: string, to: string, n: number): [string, string][] {
  const day = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86_400_000; };
  const iso = (days: number) => new Date(days * 86_400_000).toISOString().slice(0, 10);
  const a = day(from);
  const total = day(to) - a + 1;
  const parts = Math.max(1, Math.min(n, total));
  const out: [string, string][] = [];
  for (let i = 0, start = a; i < parts; i += 1) {
    const size = Math.floor(total / parts) + (i < total % parts ? 1 : 0);
    out.push([iso(start), iso(start + size - 1)]);
    start += size;
  }
  return out;
}
const BAR_COLORS = ['bg-teal-600', 'bg-sky-600', 'bg-amber-500'];
const shortDate = (iso: string) => iso.split('-').slice(1).reverse().join('/');
/**
 * Chờ theo GIỜ THẬT (mốc kết thúc), không đếm từng giây: tab web bị ẩn lâu thì Chrome làm chậm hẹn giờ (1 lần / phút),
 * đếm 30 lần × 1 giây có thể thành 30 phút. Bấm Dừng thì thôi chờ (chậm nhất ~1 nhịp).
 */
async function waitSeconds(seconds: number, stopped: { current: boolean }) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end && !stopped.current) await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(0, end - Date.now()))));
}
const readUser = () => { try { return localStorage.getItem(USER_KEY) || ''; } catch { return ''; } };
/**
 * Thanh đồng bộ đang chạy trên trang này (null = không có). Cả trang chỉ 1 lượt một lúc: tiện ích nhận lệnh / báo tin theo TAB
 * web (không theo từng thanh) → máy chạy hóa đơn (sống ngầm toàn trang) và thanh ở màn Đồng bộ hóa đơn cùng chạy sẽ lẫn kết quả
 * của nhau, lệnh Dừng / release của thanh này đóng cửa sổ cổng của thanh kia.
 */
let activeBar: object | null = null;
/** Lượt gần nhất trên trang là của ai: tin đến muộn (lượt vừa hết / vừa Dừng) không được rơi sang thanh loại kia. */
let lastOwner: 'runner' | 'page' | null = null;
/** Có thanh đồng bộ nào trên trang đang chạy (kể cả đang chuẩn bị chạy) không. */
export const isSyncBusy = () => activeBar !== null;

/**
 * Đồng bộ hóa đơn từ hoadondientu.gdt.gov.vn qua tiện ích "Sổ Sách – Đồng bộ HĐĐT" (extension-sync).
 * Web gửi lệnh qua window.postMessage → bridge.js của tiện ích → tiện ích tự đăng nhập cổng (tự điền captcha), tra cứu,
 * gửi danh sách về. Mật khẩu KHÔNG lưu: gõ mỗi lần, chuyển cho tiện ích rồi xóa khỏi ô.
 */
/** Kết quả một lượt đồng bộ: range / fetchMode có khi lượt đã thật sự chạy (để ghi vào bản của phiên). */
export interface SyncOutcome { ok: boolean; message: string; range?: string; /** Ngày ISO của lượt. */ from?: string; to?: string; fetchMode?: FetchMode; /** Khoảng ngày / hóa đơn chưa lấy được. */ missing?: RunMissing }

export function PortalSyncBar({ onSynced, onStart, onPartial, beforeStart, inspect, inspectKey, getSkip, auto, onFinished, onLine, onLogLine, stopKey, tab = 'detail', onRunning, mergeBlocked, preferMerge, companyId, companyTaxCode, sessionKey = '', loading = false, onSend, onResume, leftoverKind, onLeftoverEnd }: { /** Sắp gửi lệnh lấy loại hóa đơn này. */ onSend?: (kind: Kind) => void; /** Bấm "Chạy lại từ chỗ lỗi" (không gọi onStart). */ onResume?: () => void; /** Lượt cũ bị cắt ngang vì tải lại trang đang lấy loại nào. */ leftoverKind?: Kind; /** Tiện ích báo lượt cũ đó xong / lỗi; list = kết quả gửi kèm. */ onLeftoverEnd?: (text: string, list: SyncedList | null) => void; /** Phiên đang chọn (công ty + năm): "Chạy lại từ chỗ lỗi" chỉ dùng được ở đúng phiên của lượt đó. */ sessionKey?: string; /** Trang đang mở phiên / đọc hóa đơn → chờ xong mới cho chạy. */ loading?: boolean; /** Công ty đang chọn trên trang + MST → điền sẵn tài khoản cổng (máy chạy không truyền). */ companyId?: string; companyTaxCode?: string; /** Phiên đã có hóa đơn → nút gộp là nút chính. */ preferMerge?: boolean; /** 'list' = tab Tải tổng hợp (chỉ danh sách); 'detail' = tab Tải chi tiết. */ tab?: 'list' | 'detail'; /** Bắt đầu / hết chạy (để khóa chuyển tab). */ onRunning?: (running: boolean) => void; /** Lý do chưa gộp được vào phiên cũ (chưa chọn công ty…); rỗng = được. */ mergeBlocked?: string; /** Máy chạy: tự điền + tự bấm Đồng bộ. */ auto?: AutoJob | null; /** Máy chạy: đổi số này = bấm Dừng. */ stopKey?: number; /** Lượt chạy xong (được / lỗi). */ onFinished?: (result: SyncOutcome) => void; /** Mỗi dòng tiến độ của tiện ích. */ onLine?: (text: string) => void; /** Mỗi dòng nhật ký thanh này hiện (tiến độ, lỗi, kết quả — có số cửa sổ) — để lưu nhật ký lượt. */ onLogLine?: (text: string) => void; onSynced: (lists: SyncedList[], range: string) => Promise<void>; onStart?: (/** true = Tải mới, false = Chạy gộp phiên cũ. */ fresh: boolean, info: { range: string; fetchMode: FetchMode }) => void; onPartial?: (list: SyncedList) => void; /** Kiểm tra trước khi chạy (vd. MST có khớp công ty): trả về lời báo lỗi, hoặc null nếu cho chạy. */ beforeStart?: (username: string) => Promise<string | null>; /** Kiểm tra MST đang gõ có khớp công ty đang chọn không (hiện dưới ô nhập); null = không báo gì. */ inspect?: (username: string) => Promise<{ state: 'ok' | 'bad' | 'unknown'; text: string } | null>; /** Đổi giá trị này (vd. đổi công ty) thì kiểm tra lại. */ inspectKey?: string; /** Hóa đơn đã có XML trong bảng (khóa MST|ký hiệu|số) của loại này — chạy lại từ chỗ lỗi sẽ bỏ qua. */ getSkip?: (kind: Kind, range?: { from: string; to: string }, /** Cách lấy của đợt: 'detail' thì hóa đơn đã xem chi tiết cũng tính là đã có. */ mode?: 'xml' | 'detail') => Promise<string[]> }) {
  const now = new Date();
  const [mode, setMode] = useState<Mode>(tab === 'list' ? 'both' : 'purchase');
  const [check, setCheck] = useState<string>(tab === 'list' ? 'all' : '5'); // 'all' = chạy lần lượt cả 3 loại
  // Cửa sổ cổng thuế: thu nhỏ chạy ngầm (mặc định) hay nổi lên để xem thao tác — nhớ theo máy.
  const [showWindow, setShowWindow] = useState(() => { try { return localStorage.getItem(SHOW_KEY) === '1'; } catch { return false; } });
  const [optionsOpen, setOptionsOpen] = useState(false); // lựa chọn ẩn: bấm vào ô "Đã bật extension" mới hiện
  const changeShow = (value: boolean) => { setShowWindow(value); try { localStorage.setItem(SHOW_KEY, value ? '1' : '0'); } catch { /* bỏ qua */ } };
  // Cách lấy ở tab Tải chi tiết: người dùng chọn cho từng phiên (tải XML hoặc chỉ xem chi tiết). Máy chạy nhận theo lượt (auto).
  const [detailChoice, setDetailChoice] = useState<DetailMode>('xml');
  const [autoMode, setAutoMode] = useState<FetchMode>('xml');
  const isRunner = auto !== undefined;
  const fetchMode: FetchMode = isRunner ? autoMode : tab === 'list' ? 'list' : detailChoice;
  const fetchModeRef = useRef(fetchMode);
  fetchModeRef.current = fetchMode;
  const [username, setUsername] = useState(readUser);
  const [password, setPassword] = useState('');
  useLoginTaxCode(companyId, companyTaxCode, username, setUsername);
  // Tự kiểm tra MST đang gõ có khớp công ty đang chọn không (chưa chọn công ty thì không hiện gì).
  const [mstNote, setMstNote] = useState<{ state: 'ok' | 'bad' | 'unknown'; text: string } | null>(null);
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      if (!inspectRef.current) { setMstNote(null); return; }
      inspectRef.current(username).then((note) => { if (live) setMstNote(note); }).catch(() => { if (live) setMstNote(null); });
    }, 600);
    return () => { live = false; clearTimeout(timer); };
  }, [username, inspectKey]);
  const [from, setFrom] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(isoDate(now));
  /** Đổi ngày bắt đầu → ngày kết thúc là cuối tháng đó (28/29/30/31); tháng chưa hết thì lấy hôm nay. */
  const changeFrom = (value: string) => {
    setFrom(value);
    if (value) setTo(monthEndOf(value));
  };
  const [extension, setExtension] = useState<string | null>(null);
  // Tiện ích tự cập nhật theo web (bridge.mjs báo): updating / updated / current / misplaced / manual / busy / error.
  const [update, setUpdate] = useState<{ status: string; version?: string; text?: string } | null>(null);
  const [running, setRunning] = useState(false);
  const needReinstall = (!!extension && extension !== '?' && isNewer(SELF_UPDATING_SINCE, extension)) || update?.status === 'misplaced' || update?.status === 'manual';
  const [log, setLog] = useState<{ text: string; tone?: 'ok' | 'err' }[]>([]);
  const [diagnostic, setDiagnostic] = useState('');
  const { isAdmin } = useAuth(); // chỉ admin thấy dòng tiến độ chi tiết + thông tin kỹ thuật
  // Thanh tiến trình: chạy 1 cửa sổ cổng → 2 thanh (hóa đơn điện tử / máy tính tiền);
  // chạy nhiều cửa sổ cùng lúc (chia khoảng ngày) → mỗi cửa sổ 1 thanh.
  const [bars, setBars] = useState<BarState[]>([]);
  const [summary, setSummary] = useState(''); // dòng chung: bóc tách / Xong
  const plan = useRef<Plan | null>(null);
  const stopped = useRef(false); // bấm Dừng: các cửa sổ còn chờ lượt sau thì thôi
  const lanes = useRef<LaneRuntime[]>([]);
  /** Dấu của RIÊNG thanh này (khóa activeBar: cả trang chỉ 1 thanh chạy một lúc). */
  const self = useRef({});
  const setBar = (key: string, pct: number, label: string, tone?: BarState['tone']) =>
    setBars((old) => old.map((bar) => (bar.key === key ? { ...bar, pct: Math.max(bar.pct, pct), label, tone: tone ?? bar.tone } : bar)));
  // Lượt bị lỗi / bị dừng: nhớ thông số + chỗ dừng của từng cửa sổ để "Chạy lại từ chỗ lỗi" làm tiếp, không làm lại từ đầu.
  const [canResume, setCanResume] = useState(false);
  const lastRun = useRef<{ username: string; from: string; to: string; runs: Run[]; lanes: LanePlan[]; sessionKey: string } | null>(null);
  /** Lần chạy đầu của thanh này đã dọn việc cũ của tiện ích chưa (xem startRun). */
  const cleaned = useRef(false);
  /** Vừa gửi lệnh đóng việc cũ: lệnh chạy ngay sau đó có thể bị tiện ích nuốt (xem sendWithResend). */
  const justCancelled = useRef(false);
  const postCancel = () => { justCancelled.current = true; window.postMessage({ __soSachSyncCmd: 'cancel' }, location.origin); };
  const partialCount = useRef(0);
  /** Hóa đơn gửi về giữa chừng (partial) trong lượt này — để câu tổng kết đếm đủ, không trùng. */
  const partialKeys = useRef(new Set<string>());
  /**
   * Chế độ "chỉ xem chi tiết": hóa đơn đã xem được chi tiết trong đợt này (khóa MST|ký hiệu|số) — gồm cả hóa đơn tiện ích gửi về
   * NGAY từng cái (partial, liveDetails). Lần chạy lại bỏ qua các hóa đơn này; không tính là "chưa xem".
   */
  const detailKeysRef = useRef<Record<Kind, Set<string>>>({ purchase: new Set(), sold: new Set() });
  const xmlTotal = useRef(0); // tổng file XML đã nhận trong lượt chạy (đo xem lần chạy lại có lấy thêm được gì không)
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const onPartialRef = useRef(onPartial);
  onPartialRef.current = onPartial;
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  const leftoverRef = useRef({ kind: leftoverKind, onEnd: onLeftoverEnd });
  leftoverRef.current = { kind: leftoverKind, onEnd: onLeftoverEnd };
  const onLineRef = useRef(onLine);
  onLineRef.current = onLine;
  const onLogLineRef = useRef(onLogLine);
  onLogLineRef.current = onLogLine;
  // Phát từng dòng nhật ký mới ra ngoài (máy chạy gửi lên máy chủ / trang Đồng bộ lưu kèm bản của phiên).
  // Nhật ký chỉ được nối thêm (giữ nguyên dòng đầu); dòng đầu đổi = bị đặt lại (lượt mới, báo lỗi 1 dòng) → phát lại từ đầu.
  const emittedLog = useRef<{ first: unknown; count: number }>({ first: undefined, count: 0 });
  useEffect(() => {
    const seen = emittedLog.current;
    const from = log[0] === seen.first && log.length >= seen.count ? seen.count : 0;
    for (const line of log.slice(from)) onLogLineRef.current?.(line.text);
    emittedLog.current = { first: log[0], count: log.length };
  }, [log]);
  const outcome = useRef<SyncOutcome | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [, tick] = useState(0);
  // Trang tải lại giữa chừng mà tiện ích vẫn chạy và báo tiến độ → vẫn đếm giờ + ước tính (tính từ lúc nhận lại tin).
  const [watching, setWatching] = useState(false);
  const runningRef = useRef(false);
  runningRef.current = running;
  const onRunningRef = useRef(onRunning);
  onRunningRef.current = onRunning;
  useEffect(() => { onRunningRef.current?.(running); }, [running]);
  const live = running || watching;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [live]);
  const laneOf = (lane: number): LaneRuntime => {
    while (lanes.current.length <= lane) lanes.current.push(newLane());
    return lanes.current[lane];
  };

  // Nhận tin từ tiện ích (bridge.js). Tin có số cửa sổ (lane); tiện ích bản cũ không gửi → cửa sổ 0.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || !event.data || typeof event.data !== 'object') return;
      const data = event.data as SyncEvent & { __soSachSyncEvt?: string; version?: string; lane?: number };
      if (!data.__soSachSyncEvt) return;
      const type = data.__soSachSyncEvt;
      if (type === 'ready') { setExtension(data.version || '?'); return; }
      if (type === 'gone') { setExtension(null); return; }
      if (type === 'updateStatus') { const u = data as { status?: string; version?: string; text?: string }; setUpdate({ status: u.status || '', version: u.version, text: u.text }); return; }
      // Tin của lượt do THANH KHÁC trên trang đang chạy (tiện ích báo theo tab web) → không phải của thanh này, bỏ qua.
      if (activeBar && activeBar !== self.current) return;
      if (!activeBar && lastOwner && lastOwner !== (isRunner ? 'runner' : 'page')) return;
      const laneNo = Number(data.lane) || 0;
      const rt = laneOf(laneNo);
      rt.lastEvent = Date.now();
      // Trang vừa tải lại, thanh này chưa gửi lệnh nào → mọi tin là của lượt cũ.
      if (!cleaned.current && leftoverRef.current.kind) rt.kind = leftoverRef.current.kind;
      // Canh chừng tiến triển của lượt đang chạy: dòng hóa đơn mới / XML mới / bước mới.
      rt.watch?.note({ type, text: data.text, rows: data.rows, xmls: data.xmls }, Date.now());
      if (type === 'accepted') { rt.accepted = true; return; }
      // Có tiến độ báo về = tiện ích đã nhận lệnh (kể cả bản cũ chưa gửi tín hiệu "accepted").
      if (type === 'progress') rt.accepted = true;
      if (type === 'progress' && !runningRef.current) {
        // Trang vừa tải lại mà tiện ích còn chạy: dựng tạm thanh cho cửa sổ này.
        if (!plan.current || !plan.current.watch) { plan.current = { runs: [{ kind: 'sold' }], lanes: [], multi: true, watch: true }; setBars([]); }
        const key = `L${laneNo}`;
        setBars((old) => (old.some((bar) => bar.key === key) ? old : [...old.filter((bar) => bar.key.startsWith('L')), { key, title: `Cửa sổ ${laneNo + 1}`, pct: 0, label: '' }]));
        setWatching(true);
        setStartedAt((old) => old || Date.now());
      }
      if (['result', 'failed'].includes(type) && !runningRef.current) setWatching(false);
      if (type === 'progress') {
        const text = data.text || '';
        onLineRef.current?.(text);
        // Tiện ích chuyển sang tab máy tính tiền → khép phần hóa đơn điện tử, chạy phần máy tính tiền.
        if (rt.tab === 'e' && /Chuyển sang tab .*máy tính tiền|Hóa đơn máy tính tiền: trang đầu/.test(text)) {
          const done = segOf(plan.current, laneNo, rt.runIndex, 'e');
          if (done) setBar(done.bar, (done.pos + 1) / done.count, `${done.prefix}Xong.`);
          rt.tab = 'mtt';
          const next = segOf(plan.current, laneNo, rt.runIndex, 'mtt');
          if (next) setBar(next.bar, (next.pos + 0.2) / next.count, `${next.prefix}Đang mở tab…`);
        }
        const seg = segOf(plan.current, laneNo, rt.runIndex, rt.tab);
        const stage = stageOf(text);
        if (seg && stage) {
          const overall = (seg.pos + stage[0]) / seg.count;
          if (stage[0] >= 0.25 && stage[0] < 0.95 && stage[1].startsWith('Đang tải hóa đơn')) {
            const cur = rt.xmlStart[seg.bar];
            if (!cur || overall < cur.pct) rt.xmlStart[seg.bar] = { t: Date.now(), pct: overall, n: 0 };
            else cur.n += 1;
          }
          setBar(seg.bar, overall, seg.prefix + stage[1]);
        }
        setLog((list) => [...list, { text: plan.current?.multi ? `[${laneNo + 1}] ${text}` : text }]);
      }
      if (type === 'diagnostic') setDiagnostic(data.text || '');
      // Tiện ích báo từng hóa đơn vừa lấy xong → đưa vào bảng ngay, không chờ hết lượt.
      if (type === 'partial') {
        // Máy chạy chưa bắt đầu lượt mà có hóa đơn gửi về = của lượt cũ → không gửi vào lượt (công ty) vừa nhận.
        if (isRunner && !runningRef.current) return;
        rt.accepted = true;
        partialCount.current += (data.xmls || []).length;
        for (const row of data.rows || []) partialKeys.current.add(rowTallyKey(rt.kind, row));
        // Chế độ chi tiết: tiện ích gửi từng hóa đơn vừa xem xong kèm chi tiết → ghi nhận ngay (đếm tiến triển, bỏ qua khi chạy lại).
        const detailKeys = Object.keys(data.details || {});
        for (const key of detailKeys) detailKeysRef.current[rt.kind].add(key);
        xmlTotal.current += (data.xmls || []).length + detailKeys.length;
        onPartialRef.current?.({ kind: rt.kind, rows: data.rows || [], xmls: data.xmls || [], details: data.details, failed: [] });
      }
      if (['result', 'failed'].includes(type) && !cleaned.current) {
        leftoverRef.current.onEnd?.(type === 'failed' ? data.text || '' : '', type === 'result'
          ? { kind: rt.kind, rows: data.rows || [], xmls: data.xmls || [], failed: data.failed || [], details: data.details, listOnly: data.listOnly || [] } : null);
      }
      if (['result', 'failed'].includes(type)) rt.waiter?.({ type, text: data.text, rows: data.rows, xmls: data.xmls, failed: data.failed, noXml: data.noXml, details: data.details, warnings: data.warnings, listOnly: data.listOnly });
    };
    window.addEventListener('message', onMessage);
    const ping = () => window.postMessage({ __soSachSyncCmd: 'ping' }, location.origin);
    ping();
    const timer = setInterval(() => { const version = document.documentElement.dataset.soSachSync; if (!version) { setExtension(null); ping(); } else setExtension(version); }, 2000);
    return () => { window.removeEventListener('message', onMessage); clearInterval(timer); };
  }, []);

  /** Một lượt tra cứu + tải trên 1 cửa sổ cổng (cửa sổ số laneNo). Lệnh đứng ngay sau lệnh đóng mà bị tiện ích nuốt thì gửi lại một lần. */
  const runOne = (...args: Parameters<typeof sendOne>) => {
    const afterCancel = justCancelled.current;
    justCancelled.current = false;
    onSend?.(args[1].kind);
    return sendWithResend(() => sendOne(...args), {
      afterCancel,
      isStopped: () => stopped.current,
      closeOld: () => window.postMessage({ __soSachSyncCmd: 'cancel' }, location.origin),
      onResend: () => setLog((list) => [...list, { text: 'Tiện ích đang đóng lượt cũ, gửi lại lệnh sau giây lát…' }]),
    });
  };
  const sendOne = (laneNo: number, run: Run, pass: string, range: { from: string; to: string }, skip?: string[]) => new Promise<SyncedList>((resolve, reject) => {
    const rt = laneOf(laneNo);
    const sentAt = Date.now();
    rt.lastEvent = sentAt;
    rt.accepted = false;
    // Canh chừng (SYNC_LIMITS): tiện ích không nhận lệnh 15 giây / im lặng 2 phút / có tin mà không tiến triển 10 phút /
    // lượt quá 2 giờ → cắt lượt, câu báo nói rõ bước + đã chờ bao lâu; đóng cửa sổ cổng (không để chạy mồ côi).
    const watch = createProgressWatch(sentAt);
    rt.watch = watch;
    const watchdog = setInterval(() => {
      const verdict = watch.check(Date.now());
      if (!verdict) return;
      finish({ type: 'failed', text: verdict.message });
      postCancel();
    }, 2000);
    const finish = (event: SyncEvent) => {
      clearInterval(watchdog);
      rt.waiter = null;
      if (rt.watch === watch) rt.watch = null;
      if (event.type === 'result') resolve({ kind: run.kind, rows: event.rows || [], xmls: event.xmls || [], failed: event.failed || [], noXml: event.noXml || [], details: event.details, warnings: event.warnings, listOnly: event.listOnly || [] });
      else reject(new Error(event.text || 'Đồng bộ không thành công.'));
    };
    rt.waiter = finish;
    rt.kind = run.kind;
    // keepOpen: các mục CÙNG THÁNG (mua vào từng loại, bán ra) dùng chung cửa sổ cổng đã đăng nhập. Sang tháng mới thì tiện ích
    // (0.20.11+) tải lại trang cổng (F5) trong cùng cửa sổ rồi đăng nhập lại → ô ngày mới tinh, lịch không khóa xám ngày tháng sau.
    window.postMessage({ __soSachSyncCmd: 'start', username: username.trim(), password: pass, from: dmy(range.from), to: dmy(range.to), kind: run.kind, show: showWindow, check: run.result, skip, lane: laneNo, window: plan.current?.multi ? laneNo : 0, fetchMode: fetchModeRef.current, keepOpen: true, liveDetails: true }, location.origin); // liveDetails: web nhận được chi tiết gửi về từng hóa đơn (partial)
  });

  // Chặn bấm 2 lần (nhấp đúp / Enter + bấm): lúc còn chờ kiểm tra MST nút vẫn là "Đồng bộ" → 2 lượt chạy song song,
  // mỗi cửa sổ mở 2 tab cổng, log in đôi; cú bấm sau còn có thể rơi trúng nút "Dừng".
  const starting = useRef(false);
  /** Chỗ dừng đang nhớ là của phiên đang chọn. Phiên khác thì không chạy tiếp (sẽ gộp hóa đơn công ty này vào phiên công ty kia). */
  const resumable = canResume && lastRun.current?.sessionKey === sessionKey;
  const start = async (resume = false, fresh = false) => {
    if (starting.current || runningRef.current || loading || (resume && !resumable)) return;
    if (activeBar && activeBar !== self.current) {
      // Thanh khác trên trang (vd máy chạy hóa đơn chạy ngầm) đang chạy → không chạy chồng (lẫn kết quả, đóng cửa sổ của nhau).
      const message = 'Trang này đang có một lượt đồng bộ khác chạy (máy chạy hóa đơn hoặc màn Đồng bộ hóa đơn) — chờ lượt đó xong rồi bấm lại.';
      setLog([{ text: message, tone: 'err' }]);
      onFinishedRef.current?.({ ok: false, message });
      return;
    }
    activeBar = self.current;
    starting.current = true;
    stopped.current = false;
    outcome.current = null;
    // Khóa công ty / năm / ô nhập NGAY khi bấm: phần chuẩn bị (tra MST qua mạng, hỏi lại) có thể mất vài giây.
    // Mở khóa ở finally → mọi nhánh dừng sớm (thiếu ô nhập, MST sai, bấm Hủy, lỗi mạng) đều mở.
    setRunning(true);
    onRunningRef.current?.(true); // báo trang trong cùng lần vẽ, không chờ effect
    try {
      await startRun(resume, fresh);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      outcome.current = outcome.current || { ok: false, message };
      setSummary('');
      setLog((list) => [...list, { text: message, tone: 'err' }]);
    } finally {
      setRunning(false);
      onRunningRef.current?.(false);
      starting.current = false;
      // Thanh khác đã nhận khóa (thanh này bị gỡ giữa chừng, đã nhả khóa lúc gỡ) → KHÔNG gửi release: lệnh theo tab web sẽ đóng
      // cửa sổ cổng đang giữ của thanh kia.
      const otherRunning = !!activeBar && activeBar !== self.current;
      if (activeBar === self.current) activeBar = null;
      // Hết đợt đồng bộ (xong / lỗi / Dừng, kể cả lỗi bất ngờ): đóng cửa sổ cổng tiện ích còn giữ chờ lượt sau.
      if (!otherRunning) window.postMessage({ __soSachSyncCmd: 'release' }, location.origin);
    }
    onFinishedRef.current?.(outcome.current || { ok: false, message: 'Không bắt đầu được (thiếu thông tin, tiện ích chưa bật hoặc khoảng ngày sai).' });
  };
  // Đổi tab: mặc định của tab đó; chỗ dừng của tab kia không dùng tiếp được (khác cách lấy).
  const tabRef = useRef(tab);
  useEffect(() => {
    if (tabRef.current === tab) return;
    tabRef.current = tab;
    setMode(tab === 'list' ? 'both' : 'purchase');
    setCheck(tab === 'list' ? 'all' : '5');
    lastRun.current = null;
    setCanResume(false);
  }, [tab]);
  // Máy chạy: nhận lệnh mới → điền sẵn các ô, render xong (đủ thông số) thì tự bấm Đồng bộ.
  const [autoPending, setAutoPending] = useState<string | null>(null);
  useEffect(() => {
    if (!auto) return;
    setUsername(auto.username);
    setPassword(auto.password);
    setFrom(auto.from);
    setTo(auto.to);
    setMode(auto.mode);
    setCheck(auto.check);
    setAutoMode(auto.fetchMode || 'xml');
    setAutoPending(auto.key);
  }, [auto?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!autoPending || !auto || autoPending !== auto.key || !extension || running) return;
    if (username !== auto.username || password !== auto.password || from !== auto.from || to !== auto.to || mode !== auto.mode || check !== auto.check || fetchMode !== (auto.fetchMode || 'xml')) return;
    setAutoPending(null);
    void start();
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const startRun = async (resume = false, fresh = false) => {
    if (!extension) return setLog([{ text: 'Chưa bật tiện ích Sổ Sách – Đồng bộ HĐĐT trên trình duyệt này.', tone: 'err' }]);
    if (fetchModeRef.current === 'list' && extension !== '?' && isNewer(LIST_MODE_SINCE, extension)) {
      const message = `Tải tổng hợp cần tiện ích đồng bộ bản ${LIST_MODE_SINCE} trở lên (máy này đang ${extension}). Tiện ích tự cập nhật theo web: chờ một phút, bấm F5 rồi chạy lại.`;
      outcome.current = { ok: false, message, fetchMode: 'list' };
      return setLog([{ text: message, tone: 'err' }]);
    }
    const saved = resume ? lastRun.current : null;
    if (resume && !saved) return;
    if (resume && !password) return setLog((list) => [...list, { text: 'Nhập lại mật khẩu cổng thuế ở ô bên trên (mật khẩu không được lưu) rồi bấm "Chạy lại từ chỗ lỗi".', tone: 'err' }]);
    if (!resume && (!username.trim() || !password)) return setLog([{ text: 'Nhập tên đăng nhập (MST) và mật khẩu cổng thuế.', tone: 'err' }]);
    if (!resume && !/^\d{10}(-\d{3})?$/.test(username.trim())) return setLog([{ text: 'Tài khoản HĐĐT phải là MST (10 số, chi nhánh thêm -3 số). Nếu ô đang là email thì do trình duyệt tự điền — xóa đi, nhập MST và mật khẩu cổng thuế.', tone: 'err' }]);
    if (!resume && (!from || !to || from > to)) return setLog([{ text: 'Khoảng ngày không hợp lệ.', tone: 'err' }]);
    if (!resume && !splitMonths(from, to).length) return setLog([{ text: 'Khoảng ngày chưa tới (sau hôm nay) — cổng chưa có hóa đơn.', tone: 'err' }]);
    if (!resume && splitMonths(from, to).length > MAX_MONTHS) return setLog([{ text: `Mỗi lần đồng bộ tối đa ${MAX_MONTHS} tháng — chọn lại khoảng ngày.`, tone: 'err' }]);
    if (!resume && beforeStart) {
      setBars([]);
      setLog([]);
      setSummary('Đang kiểm tra MST với công ty đã chọn…');
      setStartedAt(Date.now());
      const problem = await raceStop(beforeStart(username.trim()), () => stopped.current, 200);
      setSummary('');
      if (problem) return setLog([{ text: problem, tone: 'err' }]);
    }
    // F5 / rời trang giữa lượt: tiện ích có thể còn chạy lượt CŨ (tài khoản khác) cho tab này, hóa đơn của nó sẽ lẫn vào lượt mới
    // → lần chạy đầu của thanh, hoặc đang thấy lượt cũ báo tin, thì đóng việc cũ trước rồi mới gửi lệnh.
    if (!cleaned.current || watching) {
      postCancel();
      await waitSeconds(0.5, stopped);
      cleaned.current = true;
    }
    // Bấm Dừng / rời trang trong lúc chuẩn bị → không chạy nữa.
    if (stopped.current) throw new Error('Đã dừng.');
    const user = saved ? saved.username : username.trim();
    const [rangeFrom, rangeTo] = saved ? [saved.from, saved.to] : [from, to];
    try { localStorage.setItem(USER_KEY, user); } catch { /* bỏ qua */ }
    const pass = password;
    setPassword(''); // không giữ mật khẩu trên trang
    setWatching(false);
    setCanResume(false);
    lastOwner = isRunner ? 'runner' : 'page';
    if (isRunner) saveRunOwner('runner'); // màn Đồng bộ tự ghi công ty + năm của nó trong onStart
    if (resume) onResume?.();
    else onStart?.(fresh, { range: `${kindsText(mode === 'both' ? ['purchase', 'sold'] : [mode])} ${dmy(rangeFrom)} – ${dmy(rangeTo)}`, fetchMode: fetchModeRef.current }); // xoá kết quả lượt trước ngay → không nhầm bảng cũ là kết quả lượt mới (chạy lại từ chỗ lỗi thì giữ bảng)
    setStartedAt(Date.now());
    if (!resume) setLog([]);
    setDiagnostic('');
    partialCount.current = 0;
    partialKeys.current = new Set();
    // Hóa đơn ĐÃ CÓ TỪ TRƯỚC lượt này: khóa bỏ qua ở lần chạy đầu của từng đợt. Lần chạy lại / vòng tải lại hóa đơn lỗi còn bỏ qua
    // cả hóa đơn lượt này vừa lấy — không đưa vào đây (không được đếm là "đã có từ trước").
    const baseline = new Set<string>();
    const baselineTaken = new Set<string>(); // "cửa sổ|lượt" đã lấy baseline
    const kinds: Kind[] = mode === 'both' ? ['purchase', 'sold'] : [mode];
    // Mua vào: mỗi "Kết quả kiểm tra" là một lượt tra cứu riêng trên cổng.
    const results = check === 'all' ? CHECKS.map(([value]) => value as string) : [check];
    const runs: Run[] = saved ? saved.runs : kinds.flatMap((kind): Run[] => (kind === 'purchase' ? results.map((result) => ({ kind, result })) : [{ kind }]));
    // Luôn 1 cửa sổ cổng: cổng chỉ cho mỗi MST 1 phiên đăng nhập — cửa sổ đăng nhập sau đá văng cửa sổ trước (đã thử 14/12/2026).
    // Phần chia nhiều cửa sổ (lane) vẫn giữ trong code, đặt laneCount > 1 là chạy lại được nếu cổng đổi cách.
    const laneCount = 1;
    // 1 cửa sổ: chia khoảng ngày theo tháng, chạy lần lượt từng tháng — các mục cùng tháng dùng chung 1 cửa sổ cổng
    // đã đăng nhập; sang tháng mới thì tiện ích tải lại trang (F5) trong cùng cửa sổ, đăng nhập lại.
    // Nhiều tháng chạy qua đêm: tháng lỗi không làm hỏng các tháng khác, cuối cùng chạy lại riêng tháng lỗi.
    const lanePlans: LanePlan[] = saved
      ? saved.lanes.map((lane) => ({ ...lane, to: splitMonths(lane.from, lane.to).slice(-1)[0]?.[1] ?? lane.to }))
      : (laneCount > 1 ? splitRange(rangeFrom, rangeTo, laneCount) : splitMonths(rangeFrom, rangeTo)).map(([a, b]) => ({ from: a, to: b, failedAt: 0 }));
    const multi = laneCount > 1 && lanePlans.length > 1;
    const monthly = !multi && lanePlans.length > 1;
    plan.current = { runs, lanes: lanePlans, multi, watch: false };
    lanes.current = lanePlans.map(() => newLane());
    setSummary('');
    const startLabel = resume ? 'Đang chạy lại từ chỗ lỗi…' : 'Đang bắt đầu…';
    if (multi) {
      setBars(lanePlans.map((lane, i) => {
        const seq = sequence(runs);
        const done = seq.filter((s) => s.run < lane.failedAt).length;
        return { key: `L${i}`, title: `Cửa sổ ${i + 1} (${shortDate(lane.from)} – ${shortDate(lane.to)})`, pct: lane.failedAt >= runs.length ? 1 : Math.max(0.01, done / seq.length), label: lane.failedAt >= runs.length ? 'Đã xong từ lần trước.' : startLabel };
      }));
    } else {
      // Phần đã xong (chạy lại từ chỗ lỗi): các tháng trước + các lượt đã xong của tháng đang dở.
      const countE = runs.filter(hasE).length;
      const countM = runs.filter(hasM).length;
      const doneOf = (has: (run: Run) => boolean) => lanePlans.reduce((sum, lane) => sum + runs.slice(0, lane.failedAt).filter(has).length, 0);
      const firstLane = lanePlans.find((lane) => lane.failedAt < runs.length);
      const firstHasE = !!firstLane && hasE(runs[firstLane.failedAt]);
      const months = lanePlans.length;
      setBars([
        ...(countE ? [{ key: 'e', title: 'Hóa đơn điện tử', pct: Math.max(0.01, doneOf(hasE) / (countE * months)), label: firstHasE ? startLabel : 'Chờ…' }] : []),
        ...(countM ? [{ key: 'mtt', title: 'Hóa đơn máy tính tiền', pct: doneOf(hasM) / (countM * months), label: firstHasE ? 'Chờ phần hóa đơn điện tử xong…' : startLabel }] : []),
      ]);
    }
    if (monthly && !resume) setLog((list) => [...list, { text: `Chia ${lanePlans.length} đợt theo tháng, chạy lần lượt: ${lanePlans.map((lane) => `${monthName(lane.from)} (${dmy(lane.from)} – ${dmy(lane.to)})`).join('; ')}.` }]);
    if (resume) setLog((list) => [...list, { text: `=== Chạy lại từ chỗ lỗi (bỏ qua các hóa đơn đã có trong bảng) ===` }]);
    if (multi) setLog((list) => [...list, { text: `Chạy ${lanePlans.length} cửa sổ cổng cùng lúc: ${lanePlans.map((lane, i) => `cửa sổ ${i + 1} lấy ${dmy(lane.from)} – ${dmy(lane.to)}`).join('; ')}.` }]);
    const lists: SyncedList[] = [];
    // Hóa đơn cổng báo rõ là KHÔNG có XML: không phải lỗi → các lần chạy lại bỏ qua luôn, không tải lại.
    const noXmlKeys = new Set<string>();
    // Cách lấy CHỈ XEM CHI TIẾT: không có XML → máy chủ / phiên không coi hóa đơn đã xem chi tiết là "đã có". Lần chạy lại (bị cắt,
    // mất đăng nhập, vòng tải lại cuối) phải bỏ qua các hóa đơn lượt này đã xem được chi tiết, không xem lại từ đầu.
    const detailMode = fetchModeRef.current === 'detail';
    const listMode = fetchModeRef.current === 'list';
    /** Không tải XML → đưa kết quả từng lượt vào bảng ngay. */
    const noXmlMode = detailMode || listMode;
    const listedKeys = new Set<string>(); // tổng hợp: dòng danh sách đã nhận (đo lần chạy lại có thêm được gì không)
    /** Chữ báo theo cách lấy: chế độ "chỉ xem chi tiết" không tải XML → không được báo "chưa tải được XML" (user hỏi 19/12/2026). */
    const notGot = detailMode ? 'chưa xem được chi tiết' : 'chưa tải được XML';
    /** Câu cắt dở của tiện ích luôn mở đầu "Bộ xuất XML dừng giữa chừng" (isCutWarning dựa vào chữ này, đừng đổi ở tiện ích) — chế độ chi tiết chỉ đổi chữ HIỆN RA. */
    const say = (text: string) => (noXmlMode ? text.replace(/Bộ xuất XML dừng giữa chừng: (Xem chi tiết: )?/g, listMode ? 'Tải tổng hợp dừng giữa chừng: ' : 'Xem chi tiết dừng giữa chừng: ') : text);
    detailKeysRef.current = { purchase: new Set(), sold: new Set() };
    const detailKeys = detailKeysRef.current;
    /** Phần lấy thêm được của 1 lần chạy: file XML; chế độ chi tiết thì đếm cả hóa đơn đã xem được chi tiết. */
    const gained = (got: SyncedList) => {
      if (listMode) {
        const before = listedKeys.size;
        for (const row of got.rows) listedKeys.add(rowTallyKey(got.kind, row));
        return listedKeys.size - before;
      }
      if (!detailMode) return got.xmls.length;
      const keys = Object.keys(got.details || {});
      for (const key of keys) detailKeys[got.kind].add(key);
      return got.xmls.length + keys.length;
    };
    /** Danh sách bỏ qua gửi tiện ích: hóa đơn đã có XML + không có XML + (chế độ chi tiết) đã xem được chi tiết trong lượt này. */
    const skipOf = (kind: Kind, have?: string[]) => [...(have || []), ...noXmlKeys, ...(detailMode ? detailKeys[kind] : [])];
    /**
     * Hóa đơn lỗi THẬT còn lại: chế độ chi tiết bỏ các hóa đơn đã xem được chi tiết ở bất kỳ lần chạy nào của đợt này
     * (nhãn "stt · MST · mẫu số · ký hiệu · số (lý do)" ↔ khóa chi tiết "MST|ký hiệu|số") — không báo "chưa xem" oan.
     */
    const stillFailed = (kind: Kind, labels: string[]) => (detailMode ? labels.filter((label) => {
      const p = label.split(' (')[0].split(' · ').map((x) => x.trim());
      return !(p.length >= 5 && detailKeys[kind].has(`${p[1]}|${p[3]}|${p[4]}`));
    }) : labels);
    // Lượt xong mà còn vài hóa đơn chưa tải được XML: ghi lại, đi tiếp; hết danh sách mới quay lại tải riêng các hóa đơn đó.
    const deferred: { lane: number; run: number }[] = [];
    const latestFailed = new Map<string, string[]>(); // "tháng|lượt" → hóa đơn còn lỗi sau lần chạy gần nhất

    /** Khoảng ngày có lượt chưa xong (bị bỏ qua, hoặc dừng trước khi tới) + từng hóa đơn còn lỗi. */
    const missingOf = (message: string): RunMissing => ({
      ranges: lanePlans.flatMap((lane) => runs.flatMap((run, i): MissingRange[] => {
        const skipped = (lane.skipped || []).find((s) => s.run === i);
        if (!skipped && i < lane.failedAt) return [];
        return [{ kind: run.kind, check: run.result, from: lane.from, to: lane.to, reason: say(skipped?.message || message || 'Chưa chạy tới.') }];
      })),
      invoices: [...latestFailed].flatMap(([key, labels]) => labels.map((label) => ({ kind: runs[Number(key.split('|')[1])].kind, label }))),
    });

    /** Một cửa sổ: chạy lần lượt các lượt trên đoạn ngày của nó, từ chỗ dừng lần trước. */
    const addNoXml = (got: SyncedList) => {
      for (const label of got.noXml || []) {
        const parts = label.split(' · ');
        if (parts.length >= 5) noXmlKeys.add(`${parts[1]}|${parts[3]}|${parts[4].split(' ')[0]}`);
      }
    };
    /** Điểm dừng chung cả đợt (mọi tháng / lượt / vòng tải lại): lỗi đăng nhập lặp lại → dừng hẳn, không đăng nhập mãi. */
    const breaker = createBatchBreaker();
    /** Cửa sổ / tháng đã xong hẳn: đi hết các lượt và không còn lượt nào bị bỏ qua. */
    const laneDone = (lane: LanePlan) => lane.failedAt >= runs.length && !(lane.skipped || []).length;
    const runLane = async (laneNo: number) => {
      const lane = lanePlans[laneNo];
      const rt = lanes.current[laneNo];
      const tag = multi ? `[${laneNo + 1}] ` : '';
      // Nhiều cửa sổ: mở lệch nhau vài giây để các lần đăng nhập + captcha không dồn cùng lúc (bấm Dừng thì thôi chờ).
      if (multi && laneNo > 0 && !laneDone(lane)) await waitSeconds((laneNo * LANE_STAGGER_MS) / 1000, stopped);
      // Lượt bị bỏ qua lần trước (kẹt / lỗi mãi) chạy lại TRƯỚC, rồi tiếp từ chỗ dở.
      const redo = (lane.skipped || []).map((s) => s.run).filter((i) => i < lane.failedAt);
      const order = [...redo, ...runs.map((_, i) => i).filter((i) => i >= lane.failedAt)];
      for (const runIndex of order) {
        if (stopped.current) throw new Error('Đã dừng.');
        const isRedo = runIndex < lane.failedAt;
        const run = runs[runIndex];
        rt.runIndex = runIndex;
        rt.tab = hasE(run) ? 'e' : 'mtt';
        rt.xmlStart = {};
        const label = run.result ? ` · ${CHECKS.find(([value]) => value === run.result)![1]}` : '';
        setLog((list) => [...list, { text: `${tag}— ${monthly ? `${monthName(lane.from)} · ` : ''}${run.kind === 'purchase' ? 'Hóa đơn mua vào' : 'Hóa đơn bán ra'}${label}${multi || monthly ? ` (${dmy(lane.from)} – ${dmy(lane.to)})` : ''} —` }]);
        // Chạy lại: bỏ qua hóa đơn đã có XML trong bảng.
        // Đồng bộ thường: hóa đơn trong khoảng ngày này mà phiên của công ty đã có XML thì cũng bỏ qua (chỉ lấy phần thiếu).
        // Lỗi giữa chừng (mất đăng nhập, bảng biến mất, cổng im lặng…) → tự mở cửa sổ mới, đăng nhập lại, chạy tiếp
        // và bỏ qua hóa đơn đã lấy được. Mật khẩu vốn đã nằm trong bộ nhớ trang suốt lượt chạy (biến pass), không lưu đi đâu.
        let got: SyncedList | null = null;
        let idle = 0; // số lần chạy lại liền mà không lấy thêm được file XML nào
        let stalls = 0; // số lần lượt này bị cắt vì kẹt / im lặng / quá giờ
        let quickRelogins = 0; // số lần đã đăng nhập lại NGAY vì cổng đăng xuất giữa chừng (tối đa QUICK_RELOGINS_PER_RUN)
        let gaveUp = ''; // bỏ qua lượt này (lỗi cuối cùng) → đi tiếp lượt sau, để cuối chạy lại
        const runStartedAt = Date.now();
        // Vòng chạy lại có trần (nextRunStep: kẹt / không tiến triển / số lần / thời gian) — điều kiện thoát nằm trong vòng.
        for (let attempt = 0; ; attempt += 1) {
          if (stopped.current) throw new Error('Đã dừng.');
          const again = attempt > 0;
          // Hỏi máy chủ danh sách hóa đơn đã có: có hạn chờ (máy chủ treo thì không đứng mãi ở đây).
          const have = getSkip && !listMode ? await raceStop(withTimeout(getSkip(run.kind, resume || again ? undefined : { from: lane.from, to: lane.to }, detailMode ? 'detail' : 'xml'), SYNC_LIMITS.SKIP_TIMEOUT_MS, `Hỏi danh sách hóa đơn đã có quá ${SYNC_LIMITS.SKIP_TIMEOUT_MS / 1000} giây không xong (máy chủ chậm / mất mạng).`), () => stopped.current) : undefined;
          // Chỉ lần chạy ĐẦU TIÊN của đợt này (tháng lỗi được chạy lại ở vòng sau cũng không tính lại).
          if (!again && !baselineTaken.has(`${laneNo}|${runIndex}`)) {
            baselineTaken.add(`${laneNo}|${runIndex}`);
            for (const key of have || []) baseline.add(skipTallyKey(run.kind, key));
          }
          const skip = have || noXmlKeys.size || (detailMode && detailKeys[run.kind].size) ? skipOf(run.kind, have) : undefined;
          if (have && have.length) setLog((list) => [...list, { text: `${tag}Đã có sẵn ${have.length} hóa đơn ${resume || again ? 'từ lần chạy trước' : 'trong khoảng ngày này'} → bỏ qua, chỉ lấy phần còn thiếu.`, tone: 'ok' }]);
          if (noXmlKeys.size) setLog((list) => [...list, { text: `${tag}${noXmlKeys.size} hóa đơn cổng báo không có XML → không tải lại (không tính là lỗi).` }]);
          if (stopped.current) throw new Error('Đã dừng.');
          // Lượt đầu mở cửa sổ cổng mới + đăng nhập; lượt sau dùng lại cửa sổ đó nếu còn (tiện ích tự mở cửa sổ mới nếu không).
          // Lần chạy lại sau lỗi: 'cancel' bên dưới đã đóng cửa sổ cũ → mở cửa sổ mới, đăng nhập lại.
          let problem = '';
          const xmlBefore = xmlTotal.current;
          try {
            got = await runOne(laneNo, run, pass, lane, skip);
            breaker.ok(); // có kết quả = đã đăng nhập được → đếm lỗi đăng nhập liền về 0
            xmlTotal.current += gained(got);
            addNoXml(got);
            got.failed = stillFailed(got.kind, got.failed); // chế độ chi tiết: bỏ hóa đơn đã có chi tiết trong đợt
            latestFailed.set(`${laneNo}|${runIndex}`, got.failed);
            // Xong lượt nhưng còn lỗi → chạy lại phần còn thiếu: bộ xuất XML dừng giữa chừng / thiếu danh sách / thiếu tab
            // máy tính tiền / còn hóa đơn chưa tải được XML. (Hóa đơn không có XML thật không tính.)
            // Chế độ "chỉ xem chi tiết" cũng vậy: dừng sớm (mất đăng nhập / cổng không trả liền nhiều hóa đơn / thiếu danh sách) là
            // bị cắt → chạy lại / đăng nhập lại; hóa đơn chưa xem được chi tiết → vòng tải lại cuối. Không báo XONG khi còn thiếu.
            const cut = (got.warnings || []).find(isCutWarning);
            const missing = got.failed.length;
            if (!cut) {
              // Chỉ còn vài hóa đơn chưa tải được: không đứng chạy lại ở đây (chặn các tháng / lượt sau) → để cuối.
              if (missing) deferred.push({ lane: laneNo, run: runIndex });
              break;
            }
            problem = cut;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (stopped.current || isNoRetry(message)) throw error; // sai mật khẩu / bảo trì / tiện ích hỏng / Dừng → thôi hẳn
            problem = message;
            if (isStall(message)) stalls += 1;
            // Điểm dừng chung cả đợt: cổng không trả lời lúc đăng nhập / sai captcha liên tục qua nhiều lượt → dừng hẳn.
            const stopAll = breaker.fail(message);
            if (stopAll) throw new Error(stopAll);
          }
          // Chạy lại tới khi hết lỗi, nhưng có trần (nextRunStep): kẹt lặp lại, nhiều lần liền không lấy thêm được gì,
          // hết số lần khi không tiến triển, trần cứng / trần thời gian → thôi lượt này (bỏ qua, ghi lỗi, chạy lại sau).
          idle = xmlTotal.current > xmlBefore ? 0 : idle + 1;
          const step = nextRunStep({ hasResult: !!got, cut: true, attempt, idle, stalls, elapsedMs: Date.now() - runStartedAt });
          if (step.action !== 'retry') {
            setLog((list) => [...list, { text: `${tag}${say(problem.split('\n')[0])}`, tone: 'err' }, { text: `${tag}${step.why} → thôi chạy lại, ghi lại phần còn thiếu.`, tone: 'err' }]);
            gaveUp = problem; // kể cả khi có kết quả bị cắt dở: lượt CHƯA xong (không được tính là xong)
            break;
          }
          // Lần này còn thiếu: phần đã lấy được giữ lại (hóa đơn có XML đã vào bảng; dòng danh sách + chi tiết gửi kèm cũng giữ).
          if (got) {
            const kept: SyncedList = { ...got, failed: [], warnings: [] };
            lists.push(kept);
            if (monthly || noXmlMode) { onPartialRef.current?.(kept); posted.add(kept); }
          }
          got = null;
          // Cổng đăng xuất giữa chừng → đăng nhập lại ngay (không nghỉ dài), làm tiếp từ chỗ dừng: hóa đơn đã lấy được nằm trong
          // danh sách bỏ qua của lần chạy sau. Lỗi khác (cổng chặn, im lặng…) vẫn nghỉ giãn dần để cổng hồi.
          const wait = retryPlan(problem, idle, quickRelogins);
          if (wait.quick) quickRelogins += 1;
          const waitS = wait.waitS;
          const waitText = waitS >= 60 ? `${Math.round(waitS / 60)} phút` : `${waitS} giây`;
          const gotNow = xmlTotal.current - xmlBefore;
          setLog((list) => [...list, { text: `${tag}${say(problem.split('\n')[0])}`, tone: 'err' }, {
            text: wait.quick
              ? `${tag}Cổng đã đăng xuất giữa chừng → đăng nhập lại ngay và làm tiếp từ chỗ dừng (lần này đã lấy ${gotNow} ${noXmlMode ? 'hóa đơn' : 'XML'}, các hóa đơn đã lấy sẽ bỏ qua) — lần ${quickRelogins}/${SYNC_LIMITS.QUICK_RELOGINS_PER_RUN}…`
              : `${tag}Tự đăng nhập lại và chạy tiếp sau ${waitText} (lần chạy lại ${attempt + 1}${idle ? `, ${idle} lần liền chưa lấy thêm được` : ''})…`,
          }]);
          const seg = segOf(plan.current, laneNo, runIndex, rt.tab);
          if (seg) setBar(seg.bar, 0, `${seg.prefix}Còn lỗi — tự chạy lại sau ${waitText} (lần ${attempt + 1})…`);
          postCancel(); // đóng cửa sổ cổng cũ (nếu còn) trước khi mở cửa sổ mới
          await waitSeconds(waitS, stopped);
          rt.tab = hasE(run) ? 'e' : 'mtt';
          rt.xmlStart = {};
        }
        if (stopped.current) throw new Error('Đã dừng.');
        if (gaveUp || !got) {
          // Bỏ qua lượt này (ghi vào danh sách lỗi của cửa sổ / tháng), đi tiếp lượt sau; cuối đợt / "Chạy lại từ chỗ lỗi" làm lại.
          // Phần đã lấy được của lần cuối (bị cắt dở) vẫn giữ — hóa đơn có XML đã vào bảng; lượt thì vẫn tính là CHƯA xong.
          if (got) {
            const kept: SyncedList = { ...got, failed: [], warnings: [] };
            lists.push(kept);
            if (monthly || noXmlMode) { onPartialRef.current?.(kept); posted.add(kept); }
          }
          const message = (gaveUp || 'Không lấy được kết quả.').split('\n')[0];
          lane.skipped = [...(lane.skipped || []).filter((s) => s.run !== runIndex), { run: runIndex, message }];
          if (!isRedo) lane.failedAt = runIndex + 1;
          setLog((list) => [...list, { text: `${tag}Bỏ qua lượt này, đi tiếp — ghi vào danh sách lỗi để chạy lại sau.`, tone: 'err' }]);
          const seg = segOf(plan.current, laneNo, runIndex, rt.tab);
          if (seg) setBar(seg.bar, seg.pos / seg.count, `${seg.prefix}Bỏ qua (lỗi) — chạy lại sau: ${message.slice(0, 80)}`, 'err');
          postCancel(); // đóng cửa sổ cổng của lượt này (nếu còn)
          await waitSeconds(AFTER_CUT_S, stopped);
          continue;
        }
        lane.skipped = (lane.skipped || []).filter((s) => s.run !== runIndex);
        if (!isRedo) lane.failedAt = runIndex + 1;
        lists.push(got);
        // Nhiều tháng: đưa kết quả lượt này vào bảng ngay (tháng sau có lỗi thì tháng này vẫn đã lưu).
        if (monthly || noXmlMode) { onPartialRef.current?.(got); posted.add(got); }
        // Xong lượt: khép các phần của lượt này trên thanh.
        const mttMissing = (got.warnings || []).some((w) => /máy tính tiền/.test(w));
        for (const tab of ['e', 'mtt'] as Tab[]) {
          const seg = segOf(plan.current, laneNo, runIndex, tab);
          if (!seg) continue;
          const last = seg.pos + 1 === seg.count;
          const text = tab === 'mtt' && mttMissing ? `${seg.prefix}Chưa lấy được — xem thông báo.` : last ? (multi ? 'Xong.' : `${seg.prefix}Xong.`) : `${seg.prefix}Xong lượt này.`;
          setBar(seg.bar, (seg.pos + 1) / seg.count, text, tab === 'mtt' && mttMissing ? 'err' : undefined);
        }
      }
      // Đi hết các lượt mà còn lượt bị bỏ qua → cửa sổ / tháng này chưa xong (vòng tháng lỗi cuối đợt chạy lại các lượt đó).
      const left = lane.skipped || [];
      if (left.length) throw new Error(`Còn ${left.length} lượt chưa xong (đã bỏ qua để chạy lại sau): ${left.map((s) => `${runName(runs[s.run])} — ${s.message}`).join('; ')}`);
    };

    const posted = new Set<SyncedList>(); // lượt đã đưa vào bảng ngay khi xong (chạy nhiều tháng)
    const wait = (seconds: number) => waitSeconds(seconds, stopped);
    let errors: { lane: number; message: string }[];
    if (monthly) {
      // Lần lượt từng tháng; tháng lỗi (sau khi đã tự chạy lại) thì ghi lại, sang tháng sau.
      // Hết các tháng → nghỉ rồi chạy lại riêng các tháng lỗi 1 vòng (tiếp từ chỗ dở, bỏ qua hóa đơn đã có).
      const failedMonths = new Map<number, string>();
      const runMonths = async (indexes: number[]) => {
        for (const [k, i] of indexes.entries()) {
          if (stopped.current) break;
          if (laneDone(lanePlans[i])) continue;
          try {
            await runLane(i);
            failedMonths.delete(i);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            failedMonths.set(i, message);
            if (stopped.current || isNoRetry(message)) break; // sai mật khẩu / bấm Dừng → không chạy tháng khác
            setLog((list) => [...list, { text: `${monthName(lanePlans[i].from)} chưa xong: ${message.split('\n')[0]} — để cuối chạy lại, sang tháng sau.`, tone: 'err' }]);
          }
          if (k < indexes.length - 1 && !stopped.current) {
            setLog((list) => [...list, { text: `Nghỉ ${MONTH_REST_S} giây trước tháng sau…` }]);
            await wait(MONTH_REST_S);
          }
        }
      };
      await runMonths(lanePlans.map((_, i) => i));
      const retryable = [...failedMonths].filter(([, message]) => !isNoRetry(message)).map(([i]) => i);
      if (retryable.length && retryable.length === failedMonths.size && !stopped.current) {
        setLog((list) => [...list, { text: `Hết các tháng — còn ${retryable.length} tháng chưa xong (${retryable.map((i) => monthName(lanePlans[i].from)).join(', ')}). Nghỉ ${FAILED_MONTH_WAIT_S} giây rồi chạy lại các tháng này…` }]);
        await wait(FAILED_MONTH_WAIT_S);
        await runMonths(retryable);
      }
      errors = [...failedMonths].map(([lane, message]) => ({ lane, message: `${monthName(lanePlans[lane].from)}: ${message}` }));
    } else {
      const outcome = await Promise.allSettled(lanePlans.map((_, i) => runLane(i)));
      errors = outcome.flatMap((o, i) => (o.status === 'rejected' ? [{ lane: i, message: o.reason instanceof Error ? o.reason.message : String(o.reason) }] : []));
    }
    // Hết danh sách: quay lại tải riêng các hóa đơn còn lỗi, tối đa DEFER_WAITS_S.length vòng (nghỉ dài cho cổng hồi trước mỗi vòng).
    for (const [pass2, waitS] of DEFER_WAITS_S.entries()) {
      const todo = deferred.splice(0).filter((d) => (latestFailed.get(`${d.lane}|${d.run}`) || []).length);
      // Đợt đã dừng hẳn (sai mật khẩu / bảo trì / "Dừng cả đợt" vì không đăng nhập được) → không tải lại gì thêm.
      if (!todo.length || stopped.current || errors.some((error) => isNoRetry(error.message))) break;
      const count = todo.reduce((sum, d) => sum + (latestFailed.get(`${d.lane}|${d.run}`) || []).length, 0);
      // Kèm lý do vài hóa đơn đầu (phần trong ngoặc của nhãn) — biết ngay vì sao còn thiếu, không phải chờ hết đợt.
      const sample = todo.flatMap((d) => latestFailed.get(`${d.lane}|${d.run}`) || []).slice(0, 5);
      setLog((list) => [...list, { text: `Hết danh sách — còn ${count} hóa đơn ${notGot}. Nghỉ ${waitS >= 60 ? `${Math.round(waitS / 60)} phút` : `${waitS} giây`} rồi ${detailMode ? 'xem lại chi tiết' : 'tải lại'} riêng các hóa đơn này (vòng ${pass2 + 1}/${DEFER_WAITS_S.length})…` },
        ...sample.map((text) => ({ text: `  · ${text}`, tone: 'err' as const }))]);
      postCancel();
      await wait(waitS);
      for (const d of todo) {
        if (stopped.current) break;
        const run = runs[d.run];
        const rt = lanes.current[d.lane];
        rt.runIndex = d.run;
        rt.tab = hasE(run) ? 'e' : 'mtt';
        rt.xmlStart = {};
        const lp = lanePlans[d.lane];
        setLog((list) => [...list, { text: `— ${detailMode ? 'Xem lại chi tiết' : 'Tải lại'} hóa đơn còn lỗi: ${monthly ? `${monthName(lp.from)} · ` : ''}${run.kind === 'purchase' ? 'Hóa đơn mua vào' : 'Hóa đơn bán ra'} —` }]);
        try {
          const have = getSkip ? await raceStop(withTimeout(getSkip(run.kind, undefined, detailMode ? 'detail' : 'xml'), SYNC_LIMITS.SKIP_TIMEOUT_MS, `Hỏi danh sách hóa đơn đã có quá ${SYNC_LIMITS.SKIP_TIMEOUT_MS / 1000} giây không xong (máy chủ chậm / mất mạng).`), () => stopped.current) : undefined;
          const skip = skipOf(run.kind, have);
          const got = await runOne(d.lane, run, pass, lp, skip);
          breaker.ok();
          xmlTotal.current += gained(got);
          addNoXml(got);
          got.failed = stillFailed(got.kind, got.failed);
          latestFailed.set(`${d.lane}|${d.run}`, got.failed);
          const kept: SyncedList = { ...got, failed: [], warnings: [] };
          lists.push(kept);
          if (monthly || noXmlMode) { onPartialRef.current?.(kept); posted.add(kept); }
          if (got.failed.length) deferred.push(d);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          setLog((list) => [...list, { text: message.split('\n')[0], tone: 'err' }]);
          if (stopped.current || isNoRetry(message)) break;
          const stopAll = breaker.fail(message);
          if (stopAll) { errors.push({ lane: d.lane, message: stopAll }); break; } // dừng cả đợt → báo lỗi, cho "Chạy lại từ chỗ lỗi"
          deferred.push(d);
        }
      }
    }
    try {
      if (errors.length) {
        for (const error of errors) {
          const seg = segOf(plan.current, error.lane, lanes.current[error.lane].runIndex, lanes.current[error.lane].tab);
          if (seg) setBar(seg.bar, (seg.pos) / seg.count, `${seg.prefix}Lỗi — ${error.message.split('\n')[0]}`, 'err');
        }
        throw new Error(errors.map((error) => (multi ? `Cửa sổ ${error.lane + 1}: ${error.message}` : error.message)).join('\n'));
      }
      // total: hóa đơn lượt này lấy được (kể cả phần gửi về giữa chừng), không trùng (lần chạy lại gửi lại dòng của hóa đơn còn lỗi).
      // skipped: hóa đơn đã có từ trước lượt này, tiện ích bỏ qua, chỉ gửi dòng danh sách để cập nhật trạng thái — không trùng với total.
      const { fetched: total, skipped } = tallySync(lists, partialKeys.current, baseline);
      const xmlCount = lists.reduce((sum, list) => sum + list.xmls.length, 0) + partialCount.current;
      // Không dùng chữ "trong phiên": không chọn phiên mà "Chạy lại từ chỗ lỗi" thì hóa đơn đã có là của lần chạy trước.
      // Chỉ đếm hóa đơn VẪN còn lỗi sau lần tải cuối cùng (đã tải lại được thì thôi).
      const failed = [...latestFailed.values()].flat().map((text) => (detailMode ? `${text} — không xem được chi tiết sau nhiều lần` : `${text} — không lấy được XML sau nhiều lần, có thể hóa đơn không có XML`));
      const warnings = lists.flatMap((list) => list.warnings || []).map(say);
      const gotText = listMode ? ' (chỉ danh sách tổng hợp)' : detailMode ? ' (chỉ xem chi tiết, không tải XML)' : `, ${xmlCount} file XML`;
      // Còn lỗi / bị cắt mà không lấy được hóa đơn nào thì không được nói "cổng thuế không có hóa đơn".
      const countText = !total && !skipped && (failed.length || warnings.length) ? 'chưa lấy được hóa đơn nào' : tallyText(total, skipped, gotText);
      setLog((list) => [...list, { text: `Xong: ${countText} — đang bóc tách như thẻ Hóa đơn điện tử…`, tone: 'ok' },
        ...failed.slice(0, 10).map((text) => ({ text: `${detailMode ? 'Không xem được chi tiết' : 'Không tải được XML'}: ${text}`, tone: 'err' as const })),
        ...warnings.map((text) => ({ text, tone: 'err' as const }))]);
      setSummary('Đang bóc tách hóa đơn…');
      setLastSync(new Date());
      await onSynced(lists.filter((list) => !posted.has(list)), `${dmy(rangeFrom)} – ${dmy(rangeTo)}`);
      setSummary(`Xong: ${countText}${failed.length ? `, ${failed.length} hóa đơn ${notGot}` : ''}${warnings.length ? ' — còn thiếu, xem thông báo' : ''}.`);
      outcome.current = { range: `${kindsText(runs.map((run) => run.kind))} ${dmy(rangeFrom)} – ${dmy(rangeTo)}`, fetchMode: fetchModeRef.current, ok: true, message: `Xong: ${countText}${failed.length ? `, ${failed.length} hóa đơn ${notGot}` : ''}${warnings.length ? ` — ${warnings[0]}` : ''}.` };
    } catch (error) {
      // Nhớ chỗ dừng của từng cửa sổ để bấm "Chạy lại từ chỗ lỗi" (mật khẩu thì phải nhập lại).
      lastRun.current = { username: user, from: rangeFrom, to: rangeTo, runs, lanes: lanePlans, sessionKey };
      outcome.current = { range: `${kindsText(runs.map((run) => run.kind))} ${dmy(rangeFrom)} – ${dmy(rangeTo)}`, fetchMode: fetchModeRef.current, ok: false, message: error instanceof Error ? error.message : String(error) };
      setCanResume(true);
      setLog((list) => [...list, { text: error instanceof Error ? error.message : String(error), tone: 'err' },
        ...(partialCount.current || partialKeys.current.size ? [{ text: `Các hóa đơn đã lấy xong trước đó (${partialCount.current ? `${partialCount.current} file` : `${partialKeys.current.size} hóa đơn`}) vẫn nằm trong bảng bên dưới.`, tone: 'ok' as const }] : [])]);
    } finally {
      if (outcome.current) {
        const o = outcome.current as SyncOutcome;
        outcome.current = { ...o, from: rangeFrom, to: rangeTo, missing: missingOf(o.ok ? '' : o.message.split('\n')[0]) };
      }
    }
  };
  // Máy chạy bấm Dừng thay người (người đẩy lượt đã hủy).
  useEffect(() => { if (stopKey) cancel(); }, [stopKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = () => {
    stopped.current = true;
    postCancel(); // tiện ích đóng mọi cửa sổ cổng của trang này
    for (const rt of lanes.current) rt.waiter?.({ type: 'failed', text: 'Đã dừng.' });
  };
  // Thanh bị gỡ khỏi trang khi đang chạy (rời màn Đồng bộ, đăng xuất…): không còn nút Dừng / chỗ hiện tiến độ → dừng lượt
  // (đóng cửa sổ cổng) và nhả khóa ngay để thanh khác trên trang chạy được. Chỉ khi CHÍNH thanh này đang giữ khóa (lệnh cancel
  // đóng cửa sổ cổng theo tab web — không được đóng của thanh khác).
  useEffect(() => () => {
    if (activeBar !== self.current) return;
    cancel();
    activeBar = null;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const errorLine = [...log].reverse().find((line) => line.tone === 'err')?.text || '';

  const kindButton = (value: Mode, label: string) => (
    <button key={value} type="button" disabled={running} onClick={() => setMode(value)}
      className={`rounded-full px-5 py-2.5 text-base font-semibold transition ${mode === value ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>
      {label}
    </button>
  );

  const installed = !!extension && !needReinstall;
  // Tải + tự cài tiện ích đồng bộ: chưa cài / phải cài lại → đặt trên đầu, mở sẵn; đã cài → thu gọn ở cuối.
  const install = (
    <details className="rounded-lg border border-slate-200 p-3" open={!installed}>
      <summary className="cursor-pointer text-base font-semibold text-slate-700">{installed ? 'Cài lại tiện ích đồng bộ' : 'Cài tiện ích đồng bộ (bắt buộc, làm 1 lần trên mỗi máy)'}</summary>
      <div className="mt-3">
        <ExtensionInstall file="SoSach-DongBo.zip" name="đồng bộ" autoUpdate note="Đã cài tiện ích đồng bộ thì có thể tắt tiện ích “Sổ Sách – Tải hóa đơn điện tử” bản gốc (bản đồng bộ đã có tự điền captcha + nút tải hóa đơn)." />
      </div>
    </details>
  );

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-full border border-slate-200 p-1">
          {kindButton('purchase', 'Mua vào')}{kindButton('sold', 'Bán ra')}{kindButton('both', 'Cả hai')}
        </div>
        {/* Ô trạng thái tiện ích: trông như nhãn thường; BẤM vào mới hiện lựa chọn ẩn (người dùng không biết là đổi được). */}
        <span role="button" tabIndex={-1} onClick={() => setOptionsOpen((o) => !o)}
          className={`inline-flex cursor-default select-none items-center gap-2 rounded-lg px-4 py-2.5 text-base ${extension ? 'bg-green-50 text-green-800' : 'bg-slate-100 text-slate-600'}`}>
          <span className={`h-2.5 w-2.5 rounded-full ${extension ? 'bg-green-500' : 'bg-slate-400'}`} />
          {extension ? `Đã bật extension ${extension}` : 'Chưa bật extension'}
        </span>
        {optionsOpen && (<>
          <div className="flex rounded-full border border-slate-200 p-1">
            <button type="button" disabled={running} onClick={() => changeShow(false)}
              className={`rounded-full px-4 py-2.5 text-base font-semibold transition ${!showWindow ? 'bg-slate-200 text-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>Thu nhỏ (chạy ngầm)</button>
            <button type="button" disabled={running} onClick={() => changeShow(true)}
              className={`rounded-full px-4 py-2.5 text-base font-semibold transition ${showWindow ? 'bg-slate-200 text-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>Phóng to (xem thao tác)</button>
          </div>
        </>)}
      </div>
      {update?.status === 'updating' && (
        <p className="rounded-lg bg-brand-50 px-4 py-2.5 text-base text-brand-800">Đang tự cập nhật tiện ích lên bản {update.version}… trang sẽ tự tải lại sau vài giây.</p>
      )}
      {needReinstall && (
        <p className="rounded-lg border border-brand-red-200 bg-brand-red-50 px-4 py-2.5 text-base text-brand-red-700">
          Máy này cần <b>cài lại tiện ích đồng bộ 1 lần</b> theo hướng dẫn ngay dưới đây (gỡ bản cũ trước). Từ đó tiện ích tự cập nhật mỗi khi mở web.
          {isAdmin && update?.text ? <span className="mt-1 block text-sm text-slate-600">{update.text}</span> : null}
        </p>
      )}
      {isAdmin && update?.status === 'error' && update.text && <p className="text-sm text-slate-500">Tự cập nhật tiện ích: {update.text}</p>}
      {!installed && install}
      {!isRunner && tab === 'detail' && <FetchChoice value={detailChoice} disabled={running} onChange={setDetailChoice} />}
      {mode !== 'sold' && (
        <label className="flex flex-wrap items-center gap-2 text-base text-slate-700">
          <span className="font-medium text-slate-600">Kết quả kiểm tra (hóa đơn mua vào)</span>
          <select className="text-input h-12 w-full max-w-xl text-base" value={check} disabled={running} onChange={(e) => setCheck(e.target.value)}>
            {CHECKS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            <option value="all">Cả 3 loại (chạy lần lượt)</option>
          </select>
        </label>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_auto_auto]">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Tài khoản HĐĐT (MST)</span>
          <input className="text-input h-12 w-full text-base" value={username} disabled={running} onChange={(e) => setUsername(e.target.value)} placeholder="VD: 2902194847" name="hddt-mst" autoComplete="off" data-lpignore="true" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600"><KeyRound size={13} className="mr-1 inline" />Mật khẩu cổng thuế (không lưu)</span>
          <PasswordInput className="text-input h-12 w-full text-base" value={password} disabled={running} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !running) void start(false, !isRunner && (!!mergeBlocked || !preferMerge)); }} name="hddt-password" autoComplete="new-password" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Ngày lập từ</span>
          <DateInput className="text-input h-12 w-44 text-base" value={from} disabled={running} onChange={changeFrom} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">đến</span>
          <DateInput className="text-input h-12 w-44 text-base" value={to} disabled={running} onChange={setTo} />
        </label>
      </div>

      {mstNote && (
        <div className={`text-sm font-medium ${mstNote.state === 'ok' ? 'text-green-700' : mstNote.state === 'bad' ? 'text-red-700' : 'text-slate-500'}`} role={mstNote.state === 'bad' ? 'alert' : undefined}>
          {mstNote.state === 'ok' ? '✓ ' : mstNote.state === 'bad' ? '✗ ' : ''}{mstNote.text}
        </div>
      )}
      {!running && <PeriodButtons from={from} to={to} onPick={(start, end) => { setFrom(start); setTo(end); }} />}
      {/* Ghi rõ ngày bằng chữ để kiểm tra lại trước khi đồng bộ. */}
      {from && to && (() => {
        const months = from <= to ? splitMonths(from, to).length : 0;
        const tooLong = months > MAX_MONTHS;
        return (
          <div className={`text-base ${from > to || tooLong ? 'text-red-700' : 'text-slate-700'}`}>
            Sẽ lấy hóa đơn lập từ <b>{longDate(from)}</b> đến <b>{longDate(to)}</b> <span className="text-slate-500">({dmy(from)} – {dmy(to)}, ngày/tháng/năm)</span>
            {from > to && ' — ngày bắt đầu đang sau ngày kết thúc'}
            {months > 1 && !tooLong && <span className="text-slate-500"> — chia <b>{months} đợt</b>, mỗi tháng một đợt</span>}
            {tooLong && ` — quá ${MAX_MONTHS} tháng (đang ${months} tháng), chọn lại`}
          </div>
        );
      })()}
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <button className="button button-secondary h-12 px-6 text-base" onClick={cancel} type="button"><Square size={16} /> Dừng</button>
        ) : (
          <>
            {resumable && <button className="button button-secondary h-12 px-4 text-base" disabled={loading} onClick={() => void start(true)} title="Làm tiếp từ chỗ bị lỗi / bị dừng, bỏ qua hóa đơn đã có trong bảng. Cần nhập lại mật khẩu." type="button"><RefreshCw size={18} /> Chạy lại từ chỗ lỗi</button>}
            {isRunner
              ? <button className="button button-primary h-12 px-6 text-base" onClick={() => void start()} type="button"><RefreshCw size={18} /> Đồng bộ</button>
              : <RunButtons list={tab === 'list'} disabled={loading} blocked={mergeBlocked} preferMerge={preferMerge} onRun={(fresh) => void start(false, fresh)} />}
          </>
        )}
      </div>
      {(running || bars.some((bar) => bar.pct > 0)) && (
        <div className="space-y-3">
          {(summary || (live && startedAt)) && (
            <div className="flex items-center justify-between gap-3 text-base">
              <span className="font-medium text-slate-700">{summary}</span>
              {live && startedAt ? <span className="tabular-nums text-slate-500">Đã chạy {Math.floor((Date.now() - startedAt) / 1000)} giây</span> : null}
            </div>
          )}
          {bars.map((bar, i) => {
            // Ước tính riêng cho thanh này: theo cửa sổ đang chạy phần của thanh.
            let eta = '';
            if (live && bar.pct < 1) {
              lanes.current.forEach((rt, laneNo) => {
                const seg = segOf(plan.current, laneNo, rt.runIndex, rt.tab);
                if (!eta && seg && seg.bar === bar.key) eta = etaText(rt.xmlStart[bar.key] || null, bar.pct, seg.count);
              });
            }
            const color = bar.tone === 'err' ? 'bg-red-500' : bar.key === 'mtt' ? 'bg-indigo-500' : BAR_COLORS[i % BAR_COLORS.length];
            return (
              <div key={bar.key} className="space-y-1">
                <div className="flex items-center justify-between gap-3 text-base">
                  <span className="text-slate-700"><b>{bar.title}</b>{bar.label ? <span className={bar.tone === 'err' ? 'text-red-700' : 'text-slate-600'}> — {bar.label}</span> : null}</span>
                  <span className="shrink-0 tabular-nums text-slate-500">{Math.round(bar.pct * 100)}%{eta}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-slate-200">
                  <div className={`h-full rounded-full transition-all duration-500 ${color}`} style={{ width: `${Math.round(bar.pct * 100)}%` }} />
                </div>
              </div>
            );
          })}
          {running && bars.length > 0 && <div className="text-sm text-slate-500">{showWindow ? 'Cửa sổ cổng thuế đang mở (tự đóng khi xong) — đừng bấm gì trong đó, đừng đóng nó.' : 'Đang chạy ngầm (cửa sổ cổng thuế thu nhỏ dưới thanh tác vụ, tự đóng khi xong) — đừng đóng nó.'}</div>}
          {!running && lastSync && !errorLine && <div className="text-sm text-slate-500">Đồng bộ lúc: <b>{lastSync.toLocaleTimeString('vi-VN')}</b></div>}
        </div>
      )}
      {/* Người dùng thường: chỉ 1 câu báo lỗi ngắn (dòng đầu, bỏ phần kỹ thuật). */}
      {!isAdmin && errorLine && !running && <div className="error-banner">{errorLine.split('\n')[0]}</div>}
      {isAdmin && log.length > 0 && (
        <div className="max-h-48 overflow-auto rounded-lg bg-slate-50 p-3 text-sm">
          {log.map((line, index) => <div key={index} className={line.tone === 'ok' ? 'text-green-700' : line.tone === 'err' ? 'whitespace-pre-wrap text-red-700' : 'text-slate-700'}>{line.text}</div>)}
        </div>
      )}
      {isAdmin && diagnostic && (
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
            Thông tin kỹ thuật (gửi cho người làm tool nếu đồng bộ lỗi)
            <button className="button button-secondary text-sm" type="button" onClick={() => void copyText(diagnostic)}>Chép</button>
          </div>
          <textarea className="text-input h-40 w-full font-mono text-xs" readOnly value={diagnostic} onFocus={(e) => e.target.select()} />
        </div>
      )}
      {installed && install}
    </section>
  );
}
