/**
 * Canh chừng đồng bộ hóa đơn qua tiện ích (PortalSyncBar): giới hạn chờ, canh tiến triển, phân loại lỗi không chạy lại,
 * nghỉ giãn dần có trần. Hàm thuần (thời gian truyền vào) để thử tự động được.
 *
 * Mọi giới hạn để ở đây, kèm lý do chọn giá trị. KHÔNG có giá trị nào ở đây rút ngắn khoảng nghỉ chống cổng chặn
 * (các khoảng nghỉ đó nằm trong tiện ích: xml-export.mjs GAP_MS / COOLDOWNS / RETRY_*_MS, portal.mjs nghỉ 60 giây…).
 */
export const SYNC_LIMITS = {
  /** Gửi lệnh mà tiện ích không nhận (không "accepted", không tiến độ) trong 15 giây → tiện ích hỏng / chưa nạp. */
  ACCEPT_MS: 15_000,
  /**
   * Tiện ích im lặng hẳn (không 1 tin nào) 2 phút. Chỗ im lâu nhất có chủ ý trong tiện ích: nghỉ 60 giây khi cổng chặn
   * (portal.mjs) + 1 lần gọi 20 giây; nghỉ dài của bộ xuất XML thì báo "còn N giây" mỗi 15 giây → 2 phút là dư.
   */
  SILENT_MS: 120_000,
  /**
   * Vẫn có tin nhưng KHÔNG tiến triển 10 phút → kẹt (lặp ở 1 bước). Tiến triển = có dòng hóa đơn mới, có XML mới, hoặc
   * sang một bước CHƯA từng gặp trong lượt (xem stepKey). Đoạn không tiến triển dài nhất có chủ ý: chế độ thử "xem chi
   * tiết" bị chặn 5 lần liền ở 1 hóa đơn (5 × (60 giây nghỉ + 20 giây chờ) ≈ 6,7 phút) → 10 phút là dư.
   */
  STALL_MS: 10 * 60_000,
  /**
   * Một lần chạy 1 lượt (1 tháng × 1 loại) tối đa 2 giờ dù vẫn tiến triển. Số liệu thật (17/12/2026): vài trăm hóa đơn mua vào
   * cả năm ≈ 1 giờ → 1 lượt 1 tháng thường vài phút đến vài chục phút. 2 giờ ≈ 800 hóa đơn ở tốc độ chậm (~9 giây/hóa đơn).
   * Lượt lớn hơn bị cắt giữa chừng KHÔNG mất gì: hóa đơn đã lấy đã vào bảng, lần chạy lại bỏ qua chúng và làm tiếp.
   * Việc cắt kẹt thật do STALL_MS (10 phút không tiến triển) làm; trần này chỉ chặn khi số bước "mới" tăng mãi.
   */
  RUN_MAX_MS: 2 * 60 * 60_000,
  /**
   * Trần số lần chạy 1 lượt KHI LẦN VỪA RỒI KHÔNG LẤY THÊM ĐƯỢC GÌ: 8 lần (lần đầu + 7 lần chạy lại). Lượt vẫn đang
   * tiến triển (mỗi lần lấy thêm được XML) thì không bị cắt vì số lần — chỉ bị chặn bởi trần thời gian RUN_TOTAL_MAX_MS
   * và trần cứng MAX_ATTEMPTS_HARD.
   */
  MAX_ATTEMPTS_PER_RUN: 8,
  /** Trần cứng số lần chạy 1 lượt dù vẫn tiến triển (phòng hờ; tháng lớn bị cắt mỗi lần cũng hiếm khi quá 20 lần). */
  MAX_ATTEMPTS_HARD: 20,
  /**
   * Tổng thời gian 1 lượt qua mọi lần chạy lại (kể cả nghỉ giãn dần, tối đa 15 phút/lần): 4 giờ — dư cho tháng lớn bị cắt vài
   * lần mà vẫn tiến triển (mỗi lần tối đa RUN_MAX_MS). Quá thì bỏ qua lượt, ghi vào danh sách chạy lại; nút "Chạy lại từ chỗ lỗi" làm tiếp.
   */
  RUN_TOTAL_MAX_MS: 4 * 60 * 60_000,
  /**
   * Điểm dừng chung CẢ ĐỢT: lỗi đăng nhập không tự hết ngay (cổng không trả lời lúc đăng nhập, sai captcha 3 lần liền)
   * 3 lần LIỀN (qua mọi lượt / tháng), hoặc 6 lần trong cả đợt → dừng cả đợt. Không thì 12 tháng × 4 lượt sẽ đăng nhập
   * hàng trăm lần trong hơn 1 ngày, dễ bị cổng khóa tài khoản. Có nghỉ giãn dần giữa các lần (30 giây, 1 phút…).
   */
  LOGIN_FAIL_STREAK: 3,
  LOGIN_FAIL_TOTAL: 6,
  /** Lượt bị cắt vì kẹt: chạy lại ngay 1 lần (cửa sổ mới, đăng nhập lại); kẹt lần nữa → bỏ qua lượt, đi tiếp, để cuối. */
  STALL_RETRIES_PER_RUN: 1,
  /** Hỏi danh sách hóa đơn đã có (getSkip — gọi máy chủ) tối đa 2 phút; quá thì coi là lỗi của lượt (chạy lại sau). */
  SKIP_TIMEOUT_MS: 120_000,
  /**
   * Cổng đã đăng xuất giữa chừng (tiện ích báo "Mất đăng nhập: cổng đã đăng xuất…"): đăng nhập lại NGAY (nghỉ 3 giây cho cửa sổ cũ
   * đóng) rồi làm tiếp, không chờ 30 giây → 15 phút như lỗi thường. Tối đa 2 lần mỗi lượt: nếu có người cùng đăng nhập tài khoản đó
   * trên cổng thì hai bên đá nhau, từ lần thứ 3 quay về nghỉ giãn dần (và các trần của nextRunStep vẫn áp dụng).
   */
  QUICK_RELOGINS_PER_RUN: 2,
  QUICK_RELOGIN_WAIT_S: 3,
} as const;

/**
 * Nghỉ trước lần tự chạy lại (đăng nhập lại), giãn dần theo số lần liền không lấy thêm được gì: 3 → 5 → 10 giây (trần).
 * 19/12/2026: user chốt "các cái đăng nhập lại thì 10 giây thôi, 1–2 phút lâu quá" → không lần nào quá 10 giây.
 * Số lần chạy lại vẫn có trần (MAX_IDLE_RETRIES, nextRunStep) nên không đăng nhập mãi.
 */
export const RETRY_WAITS_S = [3, 5, 10] as const;
/** Số lần liền không lấy thêm được hóa đơn nào thì thôi chạy lại lượt đó. */
export const MAX_IDLE_RETRIES = 6;
/** Nghỉ (giây) trước lần chạy lại thứ idle (0 = vừa lấy thêm được): giãn dần, có trần. */
export function backoffSeconds(idle: number): number {
  const i = Math.min(Math.max(Math.floor(Number(idle) || 0), 0), RETRY_WAITS_S.length - 1);
  return RETRY_WAITS_S[i];
}

/**
 * Lỗi mà chạy lại cũng vô ích (không tự hết) → dừng ngay, không thử lại theo vòng:
 * sai mật khẩu / tài khoản bị khóa (cổng từ chối đăng nhập), cổng báo bảo trì, tiện ích hỏng / chưa nạp / thiếu tệp,
 * người dùng bấm Dừng. Cổng KHÔNG trả lời lúc đăng nhập (mạng, 5xx, 429) là lỗi tạm → tiện ích báo câu khác, được chạy lại.
 */
export const NO_RETRY = /Đăng nhập cổng thuế không thành công|Cổng thuế đang bảo trì|Tiện ích không nhận lệnh|Tiện ích vừa được cập nhật|Không gọi được tiện ích|Không mở được cửa sổ cổng thuế|Thiếu bộ xuất XML|^Đã dừng|^Dừng cả đợt/;
export const isNoRetry = (message: string) => NO_RETRY.test(String(message || ''));
/** Lượt bị cắt vì kẹt / im lặng / quá giờ (canh chừng tiến triển). */
export const isStall = (message: string) => /^Kẹt|Tiện ích không báo tiến độ/.test(String(message || ''));
/** Lỗi đăng nhập tạm nhưng không tự hết ngay: cổng không trả lời lúc đăng nhập / sai captcha nhiều lần liền. */
export const isLoginTrouble = (message: string) => /Cổng thuế không trả lời khi đăng nhập|Sai captcha \d+ lần liền/.test(String(message || ''));
/** Tiện ích báo cổng đã đăng xuất giữa chừng (hết phiên / có nơi khác đăng nhập cùng tài khoản). */
export const isLoginLost = (message: string) => /Mất đăng nhập: cổng đã đăng xuất/.test(String(message || ''));
/**
 * Nghỉ bao lâu trước lần chạy lại: mất đăng nhập (và còn trong hạn quickUsed < QUICK_RELOGINS_PER_RUN) → đăng nhập lại ngay;
 * còn lại nghỉ giãn dần theo số lần liền không lấy thêm được gì.
 */
export function retryPlan(problem: string, idle: number, quickUsed: number, limits: { QUICK_RELOGINS_PER_RUN: number; QUICK_RELOGIN_WAIT_S: number } = SYNC_LIMITS): { waitS: number; quick: boolean } {
  if (isLoginLost(problem) && quickUsed < limits.QUICK_RELOGINS_PER_RUN) return { waitS: limits.QUICK_RELOGIN_WAIT_S, quick: true };
  return { waitS: backoffSeconds(idle), quick: false };
}
/** Cảnh báo của tiện ích cho biết lượt bị cắt dở (chưa lấy đủ) → phải chạy lại, không được tính là xong. */
export const isCutWarning = (warning: string) => /Bộ xuất XML dừng giữa chừng|chỉ lấy được|CHƯA lấy được/.test(String(warning || ''));

type BatchLimits = { LOGIN_FAIL_STREAK: number; LOGIN_FAIL_TOTAL: number };
/**
 * Điểm dừng chung cho CẢ ĐỢT (mọi tháng, mọi lượt, cả vòng tải lại cuối): đếm lỗi đăng nhập kiểu isLoginTrouble.
 * fail(message) → câu "Dừng cả đợt: …" (thuộc NO_RETRY) khi quá LOGIN_FAIL_STREAK lần liền hoặc LOGIN_FAIL_TOTAL lần cả đợt,
 * không thì null. ok() khi 1 lần chạy có kết quả (đã đăng nhập được) → đếm liền về 0 (tổng cả đợt giữ nguyên).
 */
export function createBatchBreaker(limits: BatchLimits = SYNC_LIMITS) {
  let streak = 0;
  let total = 0;
  return {
    fail(message: string): string | null {
      if (!isLoginTrouble(message)) return null;
      streak += 1;
      total += 1;
      if (streak < limits.LOGIN_FAIL_STREAK && total < limits.LOGIN_FAIL_TOTAL) return null;
      const count = streak >= limits.LOGIN_FAIL_STREAK ? `${streak} lần liền` : `${total} lần trong đợt này`;
      return `Dừng cả đợt: ${count} không đăng nhập được cổng thuế (lần cuối: ${String(message).split('\n')[0].slice(0, 160)}). Đăng nhập liên tục dễ bị cổng khóa tài khoản — để lúc khác bấm "Chạy lại từ chỗ lỗi".`;
    },
    ok() { streak = 0; },
  };
}

export interface RunState {
  /** Lần chạy vừa rồi có trả kết quả (kể cả kết quả bị cắt dở). */
  hasResult: boolean;
  /** Kết quả bị cắt dở (isCutWarning) — chưa lấy đủ. */
  cut: boolean;
  /** Số thứ tự lần chạy vừa rồi (0 = lần đầu). */
  attempt: number;
  /** Số lần liền không lấy thêm được XML (0 = lần vừa rồi có lấy thêm). */
  idle: number;
  /** Số lần lượt này bị cắt vì kẹt / im lặng / quá giờ. */
  stalls: number;
  /** Thời gian từ lúc bắt đầu lượt (mọi lần chạy + nghỉ). */
  elapsedMs: number;
}
export type RunStep = { action: 'done' | 'retry' | 'skip'; why: string };
type RunLimits = { MAX_ATTEMPTS_PER_RUN: number; MAX_ATTEMPTS_HARD: number; RUN_TOTAL_MAX_MS: number; STALL_RETRIES_PER_RUN: number };
/**
 * Sau mỗi lần chạy 1 lượt: xong / chạy lại / thôi (bỏ qua lượt, ghi vào danh sách lỗi để chạy lại sau).
 * Chỉ "xong" khi có kết quả KHÔNG bị cắt dở. Kết quả cắt dở mà hết trần → "skip" (KHÔNG được tính là xong).
 */
export function nextRunStep(s: RunState, limits: RunLimits = SYNC_LIMITS): RunStep {
  if (s.hasResult && !s.cut) return { action: 'done', why: '' };
  if (s.stalls > limits.STALL_RETRIES_PER_RUN) return { action: 'skip', why: `Kẹt ${s.stalls} lần ở lượt này` };
  if (s.idle >= MAX_IDLE_RETRIES) return { action: 'skip', why: `Đã chạy lại ${MAX_IDLE_RETRIES} lần liền không lấy thêm được hóa đơn nào` };
  if (s.idle > 0 && s.attempt + 1 >= limits.MAX_ATTEMPTS_PER_RUN) return { action: 'skip', why: `Đã chạy lượt này ${s.attempt + 1} lần, lần cuối không lấy thêm được gì (tối đa ${limits.MAX_ATTEMPTS_PER_RUN})` };
  if (s.attempt + 1 >= limits.MAX_ATTEMPTS_HARD) return { action: 'skip', why: `Đã chạy lượt này ${s.attempt + 1} lần (trần cứng ${limits.MAX_ATTEMPTS_HARD})` };
  if (s.elapsedMs > limits.RUN_TOTAL_MAX_MS) return { action: 'skip', why: `Lượt này đã chạy ${Math.round(s.elapsedMs / 3_600_000)} giờ qua các lần chạy lại (tối đa ${limits.RUN_TOTAL_MAX_MS / 3_600_000} giờ)` };
  return { action: 'retry', why: '' };
}

/**
 * Khóa "bước" của 1 dòng tiến độ: bỏ đếm ngược "(còn N giây)", mọi con số thành #, TRỪ vị trí "trang p/P" và
 * "hóa đơn i/n" (đi tới hóa đơn khác là tiến triển). Vòng lặp quay lại đúng các bước cũ → không có khóa mới → kẹt.
 */
export function stepKey(text: string): string {
  return String(text || '')
    .replace(/\(còn \d+ giây\)/g, '')
    .replace(/(trang|hóa đơn)\s+\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?/gi, (match) => (/^\d/.test(match) ? '#' : match.toLowerCase().replace(/\s+/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export interface WatchEvent { type: string; text?: string; rows?: Record<string, unknown>[]; xmls?: unknown[] }
export interface WatchVerdict { reason: 'accept' | 'silent' | 'stall' | 'overtime'; message: string }
type Limits = { ACCEPT_MS: number; SILENT_MS: number; STALL_MS: number; RUN_MAX_MS: number };

const minutesText = (ms: number) => {
  const min = ms / 60_000;
  return min >= 1 ? `${Math.round(min)} phút` : `${Math.round(ms / 1000)} giây`;
};
const defaultRowKey = (row: Record<string, unknown>) => `${row.nbmst}|${row.khhdon}|${row.shdon}`;

/**
 * Canh chừng 1 lượt (1 lần runOne): note() mỗi tin tiện ích gửi về, check() đều đặn.
 * check() trả lý do phải cắt lượt (kèm câu báo nói rõ bước + đã chờ bao lâu), hoặc null.
 */
export function createProgressWatch(start: number, limits: Limits = SYNC_LIMITS, rowKey = defaultRowKey) {
  const steps = new Set<string>();
  const rows = new Set<string>();
  let accepted = false;
  let lastEvent = start;
  let lastProgress = start;
  let lastStep = '';
  let lastStepAt = start;
  const step = () => (lastStep ? `"${lastStep.replace(/\s+/g, ' ').slice(0, 140)}"` : '"chờ tiện ích bắt đầu"');
  return {
    note(event: WatchEvent, now: number) {
      lastEvent = now;
      if (event.type === 'accepted' || event.type === 'progress' || event.type === 'partial') accepted = true;
      if (event.type === 'progress' && event.text) {
        const key = stepKey(event.text);
        if (stepKey(lastStep) !== key) lastStepAt = now;
        lastStep = event.text;
        if (key && !steps.has(key)) { steps.add(key); lastProgress = now; }
      }
      if (event.type === 'partial') {
        if ((event.xmls || []).length) lastProgress = now;
        for (const row of event.rows || []) {
          const key = rowKey(row);
          if (!rows.has(key)) { rows.add(key); lastProgress = now; }
        }
      }
    },
    check(now: number): WatchVerdict | null {
      if (!accepted && now - start > limits.ACCEPT_MS) {
        return { reason: 'accept', message: 'Tiện ích không nhận lệnh. Vào chrome://extensions bấm ↻ ở "Sổ Sách – Đồng bộ HĐĐT", rồi bấm F5 tải lại trang web này và Đồng bộ lại.' };
      }
      if (now - lastEvent > limits.SILENT_MS) {
        return { reason: 'silent', message: `Tiện ích không báo tiến độ ${minutesText(now - lastEvent)} (bước cuối: ${step()}). Đã cắt lượt này — ghi vào danh sách lỗi để chạy lại sau.` };
      }
      if (now - lastProgress > limits.STALL_MS) {
        return { reason: 'stall', message: `Kẹt ở bước ${step()} (đứng ở bước này ${minutesText(now - lastStepAt)}): ${minutesText(now - lastProgress)} không có tiến triển (không có hóa đơn / XML mới, không sang bước mới); lượt đã chạy ${minutesText(now - start)}. Đã cắt lượt này — ghi vào danh sách lỗi để chạy lại sau.` };
      }
      if (now - start > limits.RUN_MAX_MS) {
        return { reason: 'overtime', message: `Kẹt: lượt chạy quá ${minutesText(limits.RUN_MAX_MS)} (tối đa cho 1 lượt), bước cuối: ${step()}. Đã cắt lượt này — ghi vào danh sách lỗi để chạy lại sau.` };
      }
      return null;
    },
  };
}

/**
 * Chờ 1 lời hứa nhưng bấm Dừng là thôi chờ ngay (xét isStopped mỗi `every` ms) → báo lỗi "Đã dừng.".
 * Dùng cho các chỗ chờ máy chủ / tiện ích mà bản thân lời hứa không biết tới nút Dừng.
 */
export function raceStop<T>(promise: Promise<T>, isStopped: () => boolean, every = 500): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (isStopped()) { reject(new Error('Đã dừng.')); return; }
    const timer = setInterval(() => { if (isStopped()) { clearInterval(timer); reject(new Error('Đã dừng.')); } }, every);
    promise.then((value) => { clearInterval(timer); resolve(value); }, (error) => { clearInterval(timer); reject(error); });
  });
}

/** Nghỉ trước khi gửi lại lệnh bị "nuốt": đủ cho tiện ích xử lý xong lệnh đóng gửi trước đó. */
export const RESEND_WAIT_MS = 1500;
/**
 * Tiện ích trả đúng câu "Đã dừng." khi lệnh chạy tới sát ngay sau một lệnh đóng (máy chậm, tiện ích vừa thức dậy xử lý hai lệnh
 * cùng lúc). Người dùng không bấm Dừng mà lệnh vừa gửi đứng ngay sau một lệnh đóng → lệnh đó bị nuốt, không phải bị dừng.
 */
export const isSwallowed = (s: { message: string; afterCancel: boolean; stopped: boolean }) => s.afterCancel && !s.stopped && /^Đã dừng\.?$/.test(String(s.message || '').trim());
/**
 * Gửi lệnh chạy (`send` báo lỗi khi lượt hỏng). Lệnh bị nuốt (isSwallowed) → đóng việc cũ cho chắc (không bao giờ hai lệnh cùng
 * chạy), nghỉ một chút rồi gửi lại ĐÚNG MỘT LẦN. Bấm Dừng lúc nào, kể cả trong lúc nghỉ, là thôi ngay.
 */
export async function sendWithResend<T>(send: () => Promise<T>, o: { afterCancel: boolean; isStopped: () => boolean; closeOld: () => void; onResend?: () => void; waitMs?: number }): Promise<T> {
  const swallowed = (error: unknown) => isSwallowed({ message: error instanceof Error ? error.message : String(error), afterCancel: o.afterCancel, stopped: o.isStopped() });
  try {
    return await send();
  } catch (error) {
    if (!swallowed(error)) throw error;
  }
  o.closeOld();
  o.onResend?.();
  await raceStop(new Promise((resolve) => setTimeout(resolve, o.waitMs ?? RESEND_WAIT_MS)), o.isStopped, 100);
  if (o.isStopped()) throw new Error('Đã dừng.');
  try {
    return await send();
  } catch (error) {
    if (!swallowed(error)) throw error;
    o.closeOld();
    throw new Error('Đã dừng vì tiện ích đồng bộ chưa nhận được lệnh chạy (máy đang chậm). Chờ vài giây rồi bấm chạy lại.');
  }
}

/** Chờ 1 lời hứa tối đa ms; quá thì báo lỗi `message` (lời hứa gốc vẫn chạy nhưng không ai chờ nữa). */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}
