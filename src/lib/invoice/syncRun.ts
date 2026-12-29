/**
 * Lượt đồng bộ hóa đơn thuộc phiên (công ty + năm) nào. Chốt MỘT lần lúc bấm chạy: lượt kéo dài hàng giờ, trong lúc đó công ty đang
 * chọn trên trang có thể đã đổi (hoặc trang được tải lại) → mọi lần gộp / lưu bản / nhật ký phải theo cặp đã chốt, không đọc
 * lựa chọn hiện tại.
 */
export interface RunTarget { /** '' = không lưu phiên. */ companyId: string; year: number }
/** 'runner' = lượt của máy chạy hóa đơn (máy chủ tự biết công ty theo mã lượt), không thuộc màn Đồng bộ. */
export type RunOwner = RunTarget | 'runner';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'soSach.syncRun';
const tabStore = (): Store => window.sessionStorage;

/** Nhớ theo TAB: F5 giữa lượt thì tiện ích vẫn chạy tiếp và gửi hóa đơn về trang mới. */
export function saveRunOwner(owner: RunOwner, store: () => Store = tabStore): void {
  try { store().setItem(KEY, JSON.stringify(owner)); } catch { /* trình duyệt chặn lưu → sau F5 không biết lượt cũ của ai, trang sẽ không nhận hóa đơn của lượt đó */ }
}
export function readRunOwner(store: () => Store = tabStore): RunOwner | null {
  try {
    const saved = JSON.parse(store().getItem(KEY) || 'null') as RunOwner | null;
    if (saved === 'runner') return saved;
    return saved && typeof saved.companyId === 'string' && Number.isInteger(saved.year) ? { companyId: saved.companyId, year: saved.year } : null;
  } catch { return null; }
}

/**
 * Phần nhớ thêm của lượt đang chạy ở màn Đồng bộ (cùng chỗ với công ty + năm, KHÔNG có mật khẩu): trang bị tải lại giữa lượt thì
 * trang mới vẫn lưu được phần đã lấy thành một bản của phiên.
 */
export interface RunDetail {
  id: string;
  /** Lần tải trang đã chạy lượt này; khác lần tải hiện tại = trang đã được tải lại. */
  page: string;
  fresh: boolean;
  range: string;
  fetchMode?: 'xml' | 'detail' | 'list';
  /** Loại hóa đơn tiện ích đang lấy (tin của tiện ích không ghi loại). */
  kind?: 'purchase' | 'sold';
  /** Đã gộp hóa đơn vào phiên mà chưa lưu bản. */
  posted: boolean;
  /** Đã lưu bản (hoặc không có gì để lưu): không lưu lần nữa. */
  ended: boolean;
}
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const PAGE_ID = newId();
export const newRunDetail = (more: Pick<RunDetail, 'fresh' | 'range' | 'fetchMode'>, page = PAGE_ID): RunDetail => ({ ...more, id: newId(), page, posted: false, ended: false });

const readSaved = (store: () => Store): (RunTarget & { detail?: RunDetail }) | null => {
  const owner = readRunOwner(store);
  if (!owner || owner === 'runner') return null;
  const { detail } = JSON.parse(store().getItem(KEY)!) as { detail?: RunDetail };
  return { ...owner, detail: detail && typeof detail.id === 'string' ? detail : undefined };
};
export function saveRun(target: RunTarget, detail: RunDetail, store: () => Store = tabStore): void {
  saveRunOwner({ companyId: target.companyId, year: target.year, detail } as RunTarget, store);
}
/** Ghi thêm vào đúng lượt `id`; chỗ nhớ đã sang lượt khác (hoặc máy chạy) thì thôi. */
export function patchRun(id: string, patch: Partial<RunDetail>, store: () => Store = tabStore): void {
  const saved = readSaved(store);
  if (saved?.detail?.id === id) saveRun(saved, { ...saved.detail, ...patch }, store);
}
/** Loại hóa đơn của lượt gần nhất trong tab: cần cả khi lượt đó không lưu phiên hoặc đã lưu bản (tiện ích vẫn có thể gửi tiếp). */
export const readRunKind = (store: () => Store = tabStore) => readSaved(store)?.detail?.kind;
/** Trang này mở bằng tải lại (F5 / tự cập nhật). */
export const pageReloaded = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
/** Lượt của lần tải trang TRƯỚC còn dở (F5 giữa lượt), chưa lưu bản. Không lưu phiên / lượt máy chạy → null. */
export function readLeftover(store: () => Store = tabStore, page = PAGE_ID): { target: RunTarget; detail: RunDetail } | null {
  const saved = readSaved(store);
  if (!saved?.detail || !saved.companyId || saved.detail.ended || saved.detail.page === page) return null;
  return { target: { companyId: saved.companyId, year: saved.year }, detail: saved.detail };
}
/**
 * Lượt cũ mà trang này phải lưu bản hộ. Trang mở KHÔNG phải do tải lại mà đã có lượt dở = tab nhân đôi (Chrome chép cả chỗ nhớ, tab
 * gốc vẫn đang chạy và tự lưu) → đánh dấu trong chỗ nhớ của riêng tab này, để F5 tab nhân đôi về sau cũng không lưu.
 */
export function claimLeftover(reloaded: boolean, store: () => Store = tabStore, page = PAGE_ID) {
  const left = readLeftover(store, page);
  if (!left || reloaded) return left;
  patchRun(left.detail.id, { ended: true }, store);
  return null;
}
const MODE_TEXT = { xml: 'tải XML', detail: 'chỉ xem chi tiết', list: 'chỉ tải tổng hợp' };
/** Nhãn kiểu lấy của một lượt; bản cũ không ghi kiểu → ''. */
export const runModeText = (mode?: string) => ({ list: 'Tải tổng hợp', xml: 'Tải XML', detail: 'Chỉ xem chi tiết, không có XML' } as Record<string, string>)[mode || ''] || '';
export const kindsText = (kinds: Iterable<'purchase' | 'sold'>) => { const has = new Set(kinds); return [has.has('purchase') && 'mua vào', has.has('sold') && 'bán ra'].filter(Boolean).join(' + '); };
/** "mua vào + bán ra 01/12/2026 – 29/12/2026" ở đầu câu tóm tắt (trang Đồng bộ và máy chạy ghi cùng dạng); không có thì ''. */
export function runRange(summary: string): string {
  const range = /^((?:(?:mua vào|bán ra)(?: \+ )?)*) ?(\d{2}\/\d{2}\/\d{4}) – (\d{2}\/\d{2}\/\d{4})(?= · |$)/.exec(summary);
  if (!range) return '';
  const kinds = range[1] && range[1][0].toUpperCase() + range[1].slice(1);
  return [kinds, `${range[2]} – ${range[3]}`].filter(Boolean).join(' ');
}
/** Câu tóm tắt của một bản trong "Các bản đã lấy". */
export const runSummary = (run: { range?: string; fetchMode?: RunDetail['fetchMode']; fresh: boolean }, outcome: string) =>
  [run.range, run.fetchMode && MODE_TEXT[run.fetchMode], run.fresh ? 'tải mới' : 'gộp phiên cũ', outcome].filter(Boolean).join(' · ');
/** Trang tải lại giữa lượt: không biết lượt còn bao nhiêu phần chưa chạy → không bao giờ nói là lấy đủ. */
export const LEFTOVER_TEXT = 'Chưa trọn: trang được tải lại giữa lượt, chỉ gồm phần đã lấy đến lúc đó';

export const sameTarget = (a: RunTarget, b: RunTarget) => a.companyId === b.companyId && a.year === b.year;

/** Lấy ra các đợt liền nhau ở đầu hàng của CÙNG một lượt (gửi một lần); đợt của lượt khác để lần sau, không trộn. */
export function takeSameRun<Run, Item>(queue: { run: Run; item: Item }[]): { run: Run; items: Item[] } | null {
  if (!queue.length) return null;
  const { run } = queue[0];
  const end = queue.findIndex((entry) => entry.run !== run);
  return { run, items: queue.splice(0, end < 0 ? queue.length : end).map((entry) => entry.item) };
}
