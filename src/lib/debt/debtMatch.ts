/**
 * Đối soát công nợ: ghép từng khoản tiền vào (sao kê / file thu tiền) với hóa đơn bán ra theo số tiền, ngày, tên khách
 * và thứ tự, để biết hóa đơn nào đã thu, chưa thu. Hàm thuần, chạy trên trình duyệt, không gọi AI.
 * Không chắc thì để "Cần xem lại" cho người dùng chọn, không tự quyết.
 */
import { abbreviates, coreNameKey, DAY_MS, nameWords, normalizeText, parseVnDate } from '../core/text.ts';

export interface Receipt {
  key: string;
  /** dd/mm/yyyy */
  date: string;
  voucher: string;
  amount: number;
  description: string;
  /** Tên người / công ty trả tiền; '' = không biết (khách lẻ). */
  party: string;
  code: string;
  /** Không phải tiền bán hàng (lãi tiền gửi, chuyển nội bộ…): lý do. */
  skip?: string;
}
export interface Sale {
  key: string;
  date: string;
  voucher: string;
  series: string;
  number: string;
  amount: number;
  code: string;
  name: string;
  taxCode: string;
  /** Mã dùng chung cho nhiều người (mã "khách lẻ"): không dùng để nhận ra khách. */
  sharedCode?: boolean;
  /** Đã thu bằng tiền mặt theo file bán hàng. */
  cash?: boolean;
}
export type LinkLevel = 'sure' | 'review' | 'manual';
export interface Link { receipt: string; sales: string[]; level: LinkLevel; why: string }
/** Người dùng tự quyết cho một khoản thu: chọn hóa đơn, bỏ ghép (sales rỗng), hoặc bỏ qua (không phải tiền bán hàng). */
export interface Decision { sales: string[]; ignore?: boolean }
export interface MatchOptions {
  /** Hóa đơn lập TRƯỚC ngày thu tối đa bao nhiêu ngày (bán chịu). */
  before: number;
  /** Hóa đơn lập SAU ngày thu tối đa bao nhiêu ngày (thu trước, xuất hóa đơn sau). */
  after: number;
}
export const DEFAULT_OPTIONS: MatchOptions = { before: 60, after: 12 };
/** Lệch không quá số này: đưa vào "Cần xem lại" (phí chuyển khoản, làm tròn). */
export const NEAR = 1000;

const dayNo = (date: string) => { const value = parseVnDate(date); return value ? value.getTime() / DAY_MS : NaN; };
const RETAIL = /KHACH LE|NGUOI TIEU DUNG|KHACH VANG LAI|KHONG LAY HOA DON|KHONG CUNG CAP|NGUOI MUA KHONG|^KL$/;
export const isRetail = (name: string, taxCode = '') => !taxCode && (!name.trim() || RETAIL.test(normalizeText(name)));
const INTEREST = /\bLAI (TIEN GUI|NHAP GOC|KHONG KY HAN|SO DU|TAI KHOAN|TKTT|TK)\b|\b(TRA|NHAP) LAI\b|\bTHANH TOAN LAI THANG \d|\bINTEREST\b|\bLAI NGAN HANG\b/;
export const interestReason = (description: string) => (INTEREST.test(normalizeText(description)) ? 'Lãi tiền gửi' : undefined);
const INTERNAL = /\b(?:CHUYEN(?: KHOAN| TIEN)?|CK) NOI BO\b/;
/**
 * Công ty tự chuyển giữa các tài khoản của mình: diễn giải ghi "chuyển khoản nội bộ", hoặc người chuyển mang đúng tên chủ tài
 * khoản ("CONG TY A chuyen tien", "CT tu 123 CONG TY A toi…"). Tên công ty ở phía người NHẬN thì không tính. Hộ kinh doanh / cá
 * nhân trùng tên người khác được nên chỉ xét chủ tài khoản là công ty.
 */
export function internalReason(description: string, owner = ''): string | undefined {
  const text = normalizeText(description);
  const mine = /\b(CONG TY|CTY|DNTN|DOANH NGHIEP|HTX|HOP TAC XA)\b/.test(normalizeText(owner)) ? coreNameKey(owner) : '';
  const isOwner = (name: string) => mine.length >= 5 && coreNameKey(name) === mine;
  const from = /\bCT TU \d+ (.+?) TOI \d+/.exec(text)?.[1];
  if (from !== undefined) return isOwner(from) ? 'Công ty tự chuyển giữa các tài khoản' : undefined;
  if (INTERNAL.test(text)) return 'Chuyển khoản nội bộ';
  return text.split(/[.#|]/).some((part) => { const payer = /^(.+?) (?:CHUYEN|CK)\b/.exec(part.trim()); return !!payer && isOwner(payer[1]); }) ? 'Công ty tự chuyển giữa các tài khoản' : undefined;
}

/**
 * Khách (số thứ tự trong `parties`) trùng với từng khoản thu: trùng mã, MST ghi trong diễn giải, hoặc trùng tên (kể cả viết tắt,
 * tên nằm trong diễn giải). Cả năm có hàng chục nghìn khoản thu và hàng nghìn khách, so từng cặp mất hàng phút → tra theo bảng:
 * mã, MST, tên, 8 chữ đầu của tên.
 */
const PREFIX = 8;
const TAX_PREFIX = 10;
function indexParties(parties: Sale[]) {
  const put = <K,>(map: Map<K, number[]>, key: K, id: number) => { const list = map.get(key); if (list) list.push(id); else map.set(key, [id]); };
  const byCode = new Map<string, number[]>();
  const byTax = new Map<string, number[]>();
  const byName = new Map<string, number[]>();
  const byStart = new Map<string, number[]>();
  /** Viết tắt luôn giữ chữ cái đầu của tên → chỉ so với khách có cùng chữ cái đầu. */
  const byLetter = new Map<string, number[]>();
  const names = parties.map((sale, id) => {
    if (isRetail(sale.name, sale.taxCode)) return '';
    if (sale.code && !sale.sharedCode) put(byCode, sale.code.toUpperCase(), id);
    if (sale.taxCode.length >= TAX_PREFIX) put(byTax, sale.taxCode.slice(0, TAX_PREFIX), id);
    const name = coreNameKey(sale.name);
    if (name.length < 5) return '';
    put(byName, name, id);
    const first = nameWords(sale.name)[0];
    if (first) put(byLetter, first[0], id);
    if (name.length >= PREFIX) put(byStart, name.slice(0, PREFIX), id);
    return name;
  });
  /** Người trả tiền → các khách trùng tên / viết tắt. */
  const byPayer = new Map<string, number[]>();
  const payerMatches = (payer: string) => {
    let found = byPayer.get(payer);
    if (!found) {
      const first = nameWords(payer)[0];
      found = [...(byName.get(coreNameKey(payer)) || []), ...(first ? byLetter.get(first[0]) || [] : []).filter((id) => abbreviates(payer, parties[id].name))];
      byPayer.set(payer, found);
    }
    return found;
  };
  /** Các khách có chuỗi (MST / tên) nằm trong `text`: mỗi vị trí tra đoạn đầu rồi mới so trọn chuỗi. */
  const inside = (text: string, map: Map<string, number[]>, size: number, whole: (id: number) => string, found: number[]) => {
    if (!map.size) return;
    for (let at = 0; at + size <= text.length; at += 1) {
      for (const id of map.get(text.slice(at, at + size)) || []) if (text.startsWith(whole(id), at)) found.push(id);
    }
  };
  return (receipt: Receipt): Set<number> => {
    const found = receipt.code ? [...(byCode.get(receipt.code.toUpperCase()) || [])] : [];
    inside(receipt.description, byTax, TAX_PREFIX, (id) => parties[id].taxCode, found);
    if (receipt.party) found.push(...payerMatches(receipt.party));
    inside(coreNameKey(receipt.description), byStart, PREFIX, (id) => names[id], found);
    return new Set(found.sort((x, y) => x - y));
  };
}

/** Kết quả chỉ phụ thuộc chữ trên khoản thu và danh sách khách → nhớ lại cho lần tính sau (bấm chọn tay, đánh dấu tiền mặt). */
let partyCache = { parties: '', look: (_receipt: Receipt) => new Set<number>(), found: new Map<string, Set<number>>() };
function partyFinder(ids: string[], parties: Sale[]): (receipt: Receipt) => Set<number> {
  const signature = ids.join('\n');
  if (partyCache.parties !== signature) partyCache = { parties: signature, look: indexParties(parties), found: new Map() };
  const { found, look } = partyCache;
  return (receipt) => {
    const key = [receipt.code, receipt.party, receipt.description].join('\u0000');
    let result = found.get(key);
    if (!result) {
      if (found.size >= 200_000) found.clear();
      result = look(receipt);
      found.set(key, result);
    }
    return result;
  };
}

/** Số hóa đơn ghi trong diễn giải ("TT HD 1181, 1182"). */
function mentionedNumbers(description: string): Set<string> {
  const found = new Set<string>();
  const text = normalizeText(description);
  for (const match of text.matchAll(/\b(?:HOA DON|HDGTGT|HDON|HD)(?: SO)?[ :.]*((?:\d{1,8}(?:\s*[,;+&]\s*|\s+VA\s+)?)+)/g)) {
    for (const number of match[1].match(/\d+/g) || []) found.add(number.replace(/^0+/, ''));
  }
  found.delete('');
  return found;
}

interface R { item: Receipt; day: number; order: number }
interface S { item: Sale; day: number; order: number; party: number }

/** Xếp theo ngày; cùng ngày thì theo số chứng từ / số hóa đơn, không có thì theo thứ tự trong danh sách. */
function chronological<T extends { date: string }>(items: T[], id: (item: T) => string) {
  const list = items.map((item, index) => ({ item, index, day: dayNo(item.date), id: id(item) })).filter((entry) => Number.isFinite(entry.day));
  // Danh sách mới nhất trước (MISA, một số sao kê) thì cùng ngày cũng phải đảo lại.
  const reversed = list.length > 1 && list[0].day > list[list.length - 1].day;
  const compare = new Intl.Collator('vi', { numeric: true }).compare;
  return list.sort((a, b) => a.day - b.day || (a.id && b.id ? compare(a.id, b.id) : 0) || (reversed ? b.index - a.index : a.index - b.index))
    .map((entry, order) => ({ item: entry.item, day: entry.day, order }));
}

/** Dãy ghép dài nhất giữ nguyên thứ tự hai bên (Hunt–Szymanski): cặp (i, j) tăng dần cả hai phía. */
function longestInOrder(candidates: number[][]): [number, number][] {
  const tails: number[] = [];
  const pairs: { i: number; j: number; prev: number }[] = [];
  const tailPair: number[] = [];
  candidates.forEach((columns, i) => {
    for (const j of [...columns].sort((a, b) => b - a)) {
      let low = 0;
      let high = tails.length;
      while (low < high) { const mid = (low + high) >> 1; if (tails[mid] < j) low = mid + 1; else high = mid; }
      if (tails[low] === j) continue;
      pairs.push({ i, j, prev: low ? tailPair[low - 1] : -1 });
      tails[low] = j;
      tailPair[low] = pairs.length - 1;
    }
  });
  const result: [number, number][] = [];
  for (let at = tailPair.length ? tailPair[tailPair.length - 1] : -1; at >= 0; at = pairs[at].prev) result.push([pairs[at].i, pairs[at].j]);
  return result.reverse();
}

/** Số bước dò tổ hợp còn được dùng. `unsearched`: ghi lại khoản thu chưa dò hết cách cộng (trang báo cho người dùng chọn tay). */
export interface SearchBudget { left: number; unsearched?: Set<string> }
/** Trần số bước dò tổ hợp của MỘT lần ghép: khách có hàng nghìn khoản cũng không làm đứng trang (khoảng 1 giây). */
export const SEARCH_STEPS = 30_000_000;
/** Chỉ dò trong ngần này hóa đơn / khoản gần nhất, cộng tối đa ngần này phần tử. */
const SEARCH_WIDTH = 24;
const PICK_AT_MOST = 12;
/** Đủ cho một lần dò trọn SEARCH_WIDTH phần tử (lập bảng + tra). */
const TURN_AT_LEAST = 5 * 2 ** (SEARCH_WIDTH / 2);
/** Một bước dò lần lượt (`subsets`) tốn bằng khoảng ngần này bước tra bảng. */
const WALK_COST = 20;
/** Từ ngần này phần tử trở xuống dò rất nhẹ (chưa tới 2.000 bước): luôn dò, kể cả khi đã hết phần. */
const EASY = 16;

/** Tập con (≥ 2 phần tử) có tổng đúng bằng `target`, dò lần lượt; trả tối đa 2 cách để biết có duy nhất không. Trừ dần vào `budget`, hết thì thôi. */
export function subsets(amounts: number[], target: number, budget: SearchBudget): number[][] {
  const found: number[][] = [];
  // Tổng của phần còn lại từ mỗi vị trí: cộng hết vẫn thiếu thì khỏi dò tiếp nhánh đó.
  const rest = new Array<number>(amounts.length + 1).fill(0);
  for (let i = amounts.length - 1; i >= 0; i -= 1) rest[i] = rest[i + 1] + amounts[i];
  const walk = (at: number, left: number, picked: number[]) => {
    if (left === 0) { if (picked.length >= 2) found.push(picked); return; }
    if (picked.length >= PICK_AT_MOST) return;
    for (let i = at; i < amounts.length && rest[i] >= left; i += 1) {
      if (found.length >= 2 || budget.left <= 0) return;
      budget.left -= 1;
      if (amounts[i] <= left) walk(i + 1, left - amounts[i], [...picked, i]);
    }
  };
  walk(0, target, []);
  return found;
}

/** Thứ tự các tập con (mỗi bit một phần tử) đúng như dò lần lượt trong `subsets`: phần tử đứng trước được ưu tiên. */
const walkOrders = new Map<number, Uint16Array>();
function walkOrder(size: number): Uint16Array {
  let order = walkOrders.get(size);
  if (!order) {
    order = new Uint16Array(2 ** size);
    let at = 0;
    const walk = (from: number, mask: number) => { for (let i = from; i < size; i += 1) walk(i + 1, mask | (1 << i)); order![at] = mask; at += 1; };
    walk(0, 0);
    walkOrders.set(size, order);
  }
  return order;
}
/** Tổng của mọi tập con, chỉ số = tập con dạng bit. */
function allSums(amounts: number[]): Float64Array {
  const sums = new Float64Array(2 ** amounts.length);
  for (let i = 0; i < amounts.length; i += 1) for (let mask = 0; mask < 1 << i; mask += 1) sums[(1 << i) | mask] = sums[mask] + amounts[i];
  return sums;
}
const bitsOf = (mask: number, from = 0) => { const bits: number[] = []; for (let i = 0; mask >> i; i += 1) if ((mask >> i) & 1) bits.push(from + i); return bits; };

/** Bảng tra tổng của nửa sau: `first` (theo ô băm) và `next` nối các tập con cùng ô, lưu tập con + 1 (0 = hết). */
interface SumTable { cut: number; heads: Float64Array; tails: Float64Array; first: Uint16Array; next: Uint16Array }
const SLOTS = 2 ** 15;
const slotOf = (sum: number) => Math.imul(sum | 0, -1640531535) >>> 17;
function sumTable(amounts: number[], cut: number): SumTable {
  const order = walkOrder(cut);
  const headSums = allSums(amounts.slice(0, cut));
  const heads = new Float64Array(order.length);
  for (let at = 0; at < order.length; at += 1) heads[at] = headSums[order[at]];
  const tails = allSums(amounts.slice(cut));
  const first = new Uint16Array(SLOTS);
  const next = new Uint16Array(tails.length);
  for (let mask = 0; mask < tails.length; mask += 1) { const slot = slotOf(tails[mask]); next[mask] = first[slot]; first[slot] = mask + 1; }
  return { cut, heads, tails, first, next };
}
/** Vị trí đầu tiên (từ `at`, theo thứ tự dò) mà nửa sau có tổng bù đúng `target`; không có → độ dài bảng. */
function nextHit({ heads, tails, first, next }: SumTable, target: number, at: number): number {
  for (; at < heads.length; at += 1) {
    const need = target - heads[at];
    if (need < 0) continue;
    for (let entry = first[slotOf(need)]; entry; entry = next[entry - 1]) if (tails[entry - 1] === need) return at;
  }
  return at;
}

/**
 * Dò tổ hợp bằng cách chia đôi danh sách: tổng của nửa sau xếp vào bảng tra, mỗi tổng của nửa trước tra phần còn thiếu. 24 phần
 * tử: vài nghìn bước thay vì hàng triệu, kết quả giống hệt `subsets` không trần. Bảng của cùng một danh sách được dùng lại.
 */
export function createSubsetFinder() {
  const cache = new Map<string, SumTable>();
  /** Lần dò gần nhất: cùng một mảng thì khỏi so lại từng số. */
  let last: { amounts: number[]; many: boolean; total: number; table: SumTable | null } | null = null;
  /** `many`: cùng danh sách sẽ dò nhiều số tiền (nhiều hóa đơn giảm) → bảng lớn hơn, mỗi lần tra ngắn hơn. */
  const cutOf = (size: number, many: boolean) => Math.max(0, (size >> 1) - (many ? 2 : 0));
  /** Lập một dòng của bảng tốn bằng khoảng 4 lần tra. */
  const buildCost = (size: number, cut: number) => 4 * 2 ** (size - cut);
  return {
    /** Đủ bước để lập bảng rồi dò trọn một lần không. */
    affordable: (amounts: number[], purse: SearchBudget, many = false) => {
      const cut = cutOf(amounts.length, many);
      return purse.left >= (last?.amounts === amounts && last.many === many && last.table ? 0 : buildCost(amounts.length, cut)) + 2 ** cut;
    },
    /** `complete` = đã xét hết (false: không cách cộng nào tới PICK_AT_MOST phần tử, nhưng cộng nhiều hơn thì ra). */
    find(amounts: number[], target: number, purse: SearchBudget, many = false): { ways: number[][]; complete: boolean } {
      const ways: number[][] = [];
      if (last?.amounts !== amounts || last.many !== many) last = { amounts, many, total: amounts.reduce((sum, amount) => sum + amount, 0), table: null };
      if (target <= 0 || last.total < target) return { ways, complete: true };
      if (!last.table) {
        const wanted = cutOf(amounts.length, many);
        const key = `${wanted}:${amounts.join()}`;
        let made = cache.get(key);
        if (!made) {
          made = sumTable(amounts, wanted);
          purse.left -= buildCost(amounts.length, wanted);
          if (cache.size >= 30) cache.clear();
          cache.set(key, made);
        }
        last.table = made;
      }
      const table = last.table;
      const { cut, heads, tails, first, next } = table;
      const order = walkOrder(cut);
      let longer = false;
      let at = nextHit(table, target, 0);
      for (; at < heads.length && ways.length < 2; at = nextHit(table, target, at + 1)) {
        const need = target - heads[at];
        const head = bitsOf(order[at]);
        const found: number[][] = [];
        for (let entry = first[slotOf(need)]; entry; entry = next[entry - 1]) {
          if (tails[entry - 1] !== need) continue;
          const way = [...head, ...bitsOf(entry - 1, cut)];
          if (way.length > PICK_AT_MOST) longer = true;
          else if (way.length >= 2) found.push(way);
        }
        // Cùng phần đầu: xếp phần sau như dò lần lượt (tổng bằng nhau nên không cách nào nằm trọn ở đầu cách kia).
        found.sort((x, y) => { let i = 0; while (i < x.length && x[i] === y[i]) i += 1; return x[i] - y[i]; });
        ways.push(...found.slice(0, 2 - ways.length));
      }
      purse.left -= Math.min(at + 1, heads.length);
      return { ways, complete: ways.length > 0 || !longer };
    },
  };
}

const gapText = (gap: number) => (gap === 0 ? 'cùng ngày thu' : gap > 0 ? `lập sau ngày thu ${gap} ngày` : `lập trước ngày thu ${-gap} ngày`);
const numberOf = (sale: Sale) => sale.number || sale.voucher || '(không số)';
const total = (list: S[]) => list.reduce((sum, s) => sum + s.item.amount, 0);

export function matchDebts(receipts: Receipt[], sales: Sale[], options: MatchOptions = DEFAULT_OPTIONS, decisions: Record<string, Decision> = {}, budget: SearchBudget = { left: SEARCH_STEPS }): Link[] {
  const links: Link[] = [];
  const usedR = new Set<string>();
  const usedS = new Set<string>();
  /** Hóa đơn người dùng đã nhận mới thu được một phần: số tiền còn thiếu. */
  const partLeft = new Map<string, number>();
  const known = new Set(sales.map((sale) => sale.key));
  const add = (receipt: Receipt, picked: Sale[], level: LinkLevel, why: string) => {
    links.push({ receipt: receipt.key, sales: picked.map((sale) => sale.key), level, why });
    usedR.add(receipt.key);
    picked.forEach((sale) => usedS.add(sale.key));
  };

  // 0. Người dùng đã quyết: giữ nguyên, các bước sau không đụng tới.
  for (const receipt of receipts) {
    const decision = decisions[receipt.key];
    if (!decision) continue;
    const picked = decision.sales.filter((key) => known.has(key));
    // Hóa đơn đã chọn không còn trong danh sách (đổi file) → coi như chưa quyết.
    if (!decision.ignore && !picked.length && decision.sales.length) continue;
    usedR.add(receipt.key);
    if (decision.ignore || !picked.length) continue;
    picked.forEach((key) => usedS.add(key));
    links.push({ receipt: receipt.key, sales: picked, level: 'manual', why: 'Người dùng chọn' });
  }
  if (links.length) {
    const settled = saleStatuses(receipts, sales, links).sales;
    for (const sale of sales) {
      const status = usedS.has(sale.key) ? settled.get(sale.key)! : null;
      if (status?.state === 'partial') partLeft.set(sale.key, sale.amount - status.paid - status.reduced);
    }
  }

  const R: R[] = chronological(receipts.filter((receipt) => !receipt.skip && receipt.amount > 0), (receipt) => receipt.voucher);
  const partyIds = new Map<string, number>();
  const partySample: Sale[] = [];
  const partyId = (sale: Sale) => [sale.code, sale.name, sale.taxCode, sale.sharedCode ? 1 : 0].join('|');
  // Gồm cả hóa đơn tiền mặt: đánh dấu tiền mặt không làm đổi danh sách khách (giữ được kết quả đã nhớ).
  for (const sale of sales) {
    const id = partyId(sale);
    if (!partyIds.has(id)) { partyIds.set(id, partySample.length); partySample.push(sale); }
  }
  const inOrder = (list: Sale[]): S[] => chronological(list, (sale) => sale.voucher || sale.number).map((entry) => ({ ...entry, party: partyIds.get(partyId(entry.item))! }));
  const S = inOrder(sales.filter((sale) => !sale.cash && sale.amount > 0));
  const salesOf = new Map<number, S[]>();
  for (const s of S) { const list = salesOf.get(s.party); if (list) list.push(s); else salesOf.set(s.party, [s]); }
  /** Hóa đơn điều chỉnh giảm. */
  const minus = inOrder(sales.filter((sale) => sale.amount < 0));
  const partiesOf = partyFinder([...partyIds.keys()], partySample);
  /** Các khách (trong danh sách bán) trùng với người trả tiền. */
  const parties = new Map(R.map((r) => [r.item.key, partiesOf(r.item)]));
  const inWindow = (r: R, s: S) => s.day - r.day >= -options.before && s.day - r.day <= options.after;
  /** Phần của danh sách (đang xếp theo ngày) nằm trong hạn ngày của khoản thu. */
  const within = (r: R, list: S[]) => {
    const firstFrom = (day: number) => { let low = 0; let high = list.length; while (low < high) { const mid = (low + high) >> 1; if (list[mid].day < day) low = mid + 1; else high = mid; } return low; };
    return list.length ? list.slice(firstFrom(r.day - options.before), firstFrom(r.day + options.after + 1)) : list;
  };
  const freeR = () => R.filter((r) => !usedR.has(r.item.key));
  const freeS = () => S.filter((s) => !usedS.has(s.item.key));
  const byAmount = (list: S[]) => {
    const map = new Map<number, S[]>();
    for (const s of list) { const same = map.get(s.item.amount); if (same) same.push(s); else map.set(s.item.amount, [s]); }
    return map;
  };
  const mine = (r: R, s: S) => parties.get(r.item.key)!.has(s.party);
  const partyKey = (r: R) => [...parties.get(r.item.key)!].join();
  const ownLists = new Map<string, { list: S[]; used: number }>();
  /** Hóa đơn chưa ghép của đúng người trả tiền, trong hạn ngày. */
  const ownFree = (r: R) => {
    const key = partyKey(r);
    let own = ownLists.get(key);
    if (!own) ownLists.set(key, own = { list: [...parties.get(r.item.key)!].flatMap((party) => salesOf.get(party) || []).sort((a, b) => a.order - b.order), used: -1 });
    // Đã ghép thì không bao giờ trở lại → bỏ hẳn khỏi danh sách, chỉ khi vừa có thêm hóa đơn được ghép.
    if (own.used !== usedS.size) { own.list = own.list.filter((s) => !usedS.has(s.item.key)); own.used = usedS.size; }
    return within(r, own.list);
  };
  /** Biết rõ cả người trả lẫn khách trên hóa đơn mà khác nhau. */
  const conflict = (r: R, s: S) => !mine(r, s) && !isRetail(s.item.name, s.item.taxCode) && !!r.item.party && !isRetail(r.item.party);
  const nearest = (r: R, list: S[]) => [...list].sort((a, b) => Math.abs(a.day - r.day) - Math.abs(b.day - r.day) || a.order - b.order);

  /** Tối đa SEARCH_WIDTH hóa đơn lập gần ngày thu nhất, xếp lại theo thứ tự (`list` đang xếp theo ngày). */
  const closest = (r: R, list: S[]) => {
    if (list.length <= SEARCH_WIDTH) return list;
    // Mở rộng dần từ ngày thu ra hai phía: chỉ phải xếp lại một đoạn ngắn thay vì cả danh sách.
    let to = list.findIndex((s) => s.day >= r.day);
    if (to < 0) to = list.length;
    let from = to;
    const gap = (index: number) => (index >= 0 && index < list.length ? Math.abs(list[index].day - r.day) : Infinity);
    let reach = 0;
    while (to - from < SEARCH_WIDTH) { reach = Math.min(gap(from - 1), gap(to)); if (gap(from - 1) === reach) from -= 1; else to += 1; }
    while (gap(from - 1) <= reach) from -= 1;
    while (gap(to) <= reach) to += 1;
    const found = list.slice(from, to);
    // Các hóa đơn xa nhất cùng lệch `reach` ngày: thừa thì lấy hóa đơn đứng trước.
    const isEdge = (s: S) => Math.abs(s.day - r.day) === reach;
    let edge = SEARCH_WIDTH - found.filter((s) => !isEdge(s)).length;
    return found.filter((s) => { if (!isEdge(s)) return true; edge -= 1; return edge >= 0; });
  };
  const finder = createSubsetFinder();
  /** Các khoản thu chưa xét hết cách cộng. */
  const unsearched = budget.unsearched || new Set<string>();
  /**
   * Chia số bước của một bước dò: đều cho các KHÁCH phải dò nặng, trong mỗi khách đều cho từng lượt (lượt không dùng hết để lại
   * cho lượt sau) → khách lớn không ăn hết phần của khách khác. Danh sách ngắn (EASY) luôn được dò, không cần chia.
   */
  const shareOut = (share: number, keys: string[]) => {
    const turns = new Map<string, number>();
    for (const key of keys) turns.set(key, (turns.get(key) || 0) + 1);
    const left = new Map([...turns.keys()].map((key) => [key, Math.floor(share / turns.size)]));
    return <T,>(key: string, work: (purse: SearchBudget) => T): T => {
      if (!turns.has(key)) return work({ left: Infinity }); // khách ít hóa đơn: dò rất nhẹ, không cần trần
      // Chia quá nhỏ thì không lượt nào đủ dò trọn: ít nhất một lần dò, tới khi hết phần của khách.
      const own = Math.min(left.get(key)!, Math.max(TURN_AT_LEAST, Math.floor(left.get(key)! / Math.max(1, turns.get(key)!))));
      const purse = { left: own };
      const result = work(purse);
      const spent = Math.min(own, own - purse.left);
      left.set(key, left.get(key)! - spent);
      turns.set(key, turns.get(key)! - 1);
      budget.left -= spent;
      return result;
    };
  };
  const search = (amounts: number[], target: number, purse: SearchBudget, many = false): { ways: number[][]; complete: boolean } => {
    if (amounts.length <= EASY || finder.affordable(amounts, purse, many)) return finder.find(amounts, target, purse, many);
    // Không đủ bước dò trọn: dùng nốt phần còn lại dò lần lượt.
    const ways = subsets(amounts, target, { left: Math.floor(purse.left / WALK_COST) });
    purse.left = 0; // lượt này đã dùng hết phần của mình
    return { ways, complete: ways.length > 0 };
  };
  const partySize = new Map<number, number>();
  for (const s of S) partySize.set(s.party, (partySize.get(s.party) || 0) + 1);
  const hardKeys = (list: R[]) => list.filter((r) => [...parties.get(r.item.key)!].reduce((sum, party) => sum + (partySize.get(party) || 0), 0) > EASY).map(partyKey);
  const withParty = () => freeR().filter((r) => parties.get(r.item.key)!.size);

  // 1. Diễn giải ghi rõ số hóa đơn, tổng tiền đúng bằng.
  {
    const free = freeS();
    for (const r of freeR()) {
      const numbers = mentionedNumbers(r.item.description);
      if (!numbers.size) continue;
      const hits = within(r, free).filter((s) => !usedS.has(s.item.key) && numbers.has(s.item.number.replace(/^0+/, '')));
      if (hits.length === numbers.size && hits.reduce((sum, s) => sum + s.item.amount, 0) === r.item.amount) add(r.item, hits.map((s) => s.item), 'sure', 'Diễn giải ghi đúng số hóa đơn, đúng số tiền');
    }
  }

  // 2. Cùng khách, đúng số tiền. Nhiều hóa đơn giống hệt nhau của một khách: trừ hóa đơn cũ trước.
  {
    const amounts = byAmount(freeS());
    for (const r of freeR()) {
      if (!parties.get(r.item.key)!.size) continue;
      const hits = within(r, amounts.get(r.item.amount) || []).filter((s) => !usedS.has(s.item.key) && mine(r, s));
      if (!hits.length) continue;
      const several = new Set(hits.map((s) => s.party)).size > 1;
      add(r.item, [hits[0].item], several ? 'review' : 'sure', several ? 'Đúng tiền nhưng tên trùng với nhiều khách' : `Đúng tên khách và số tiền, ${gapText(hits[0].day - r.day)}`);
    }
  }

  // 3. Một lần trả cho nhiều hóa đơn của cùng khách.
  const turn3 = shareOut(Math.floor(budget.left / 3), hardKeys(withParty()));
  for (const r of withParty()) {
    const own = ownFree(r).filter((s) => s.item.amount < r.item.amount);
    if (own.length < 2) continue;
    // Dãy hóa đơn liền nhau của khách cộng đúng → chắc; phải nhặt cách quãng mới đủ → cần xem.
    let run: S[] | null = null;
    let runs = 0;
    for (let from = 0, to = 0, sum = 0; from < own.length; from += 1) {
      while (to < own.length && sum < r.item.amount) { sum += own[to].item.amount; to += 1; }
      if (sum === r.item.amount) { runs += 1; run ||= own.slice(from, to); }
      sum -= own[from].item.amount;
    }
    if (run) { add(r.item, run.map((s) => s.item), runs === 1 ? 'sure' : 'review', `Trả gộp ${run.length} hóa đơn liền nhau của khách, tổng đúng bằng`); continue; }
    const near = closest(r, own);
    const { ways, complete } = turn3(partyKey(r), (purse) => search(near.map((s) => s.item.amount), r.item.amount, purse));
    if (!complete || (!ways.length && own.length > near.length && total(own) >= r.item.amount)) unsearched.add(r.item.key);
    if (ways.length) add(r.item, ways[0].map((at) => near[at].item), 'review', `Cộng ${ways[0].length} hóa đơn của khách thì đúng số tiền${ways.length > 1 ? ' (có nhiều cách cộng)' : ''}`);
  }

  // 3b. Khách trả phần còn lại sau khi trừ hóa đơn điều chỉnh giảm (10 triệu − 2 triệu = 8 triệu). Chỉ gợi ý, không tự coi là chắc.
  if (minus.length) {
    const turn = shareOut(Math.floor(budget.left / 2), hardKeys(withParty()));
    for (const r of withParty()) {
      const cuts = within(r, minus).filter((s) => !usedS.has(s.item.key) && mine(r, s));
      if (!cuts.length) continue;
      const mineAll = ownFree(r);
      const own = closest(r, mineAll);
      const ownAmounts = own.map((s) => s.item.amount);
      const many = cuts.length > 4;
      const tries = (cuts.length > 1 ? [...cuts.map((s) => [s]), cuts] : [cuts]).map((cut) => ({
        cut, target: r.item.amount - total(cut),
        // Điều chỉnh giảm lập sau (hoặc cùng ngày) hóa đơn gốc.
        before: own.filter((s) => s.day <= cut[0].day),
      }));
      // Một hóa đơn trừ điều chỉnh giảm (hay gặp nhất, không phải dò) xét hết trước, rồi mới dò cộng nhiều hóa đơn.
      turn(partyKey(r), (purse) => {
        const accept = (picked: S[], cut: S[]) => add(r.item, [...picked, ...cut].map((s) => s.item), 'review', `${picked.length > 1 ? `${picked.length} hóa đơn` : `Hóa đơn ${numberOf(picked[0].item)}`} trừ điều chỉnh giảm ${Math.abs(total(cut)).toLocaleString('vi-VN')} đ thì đúng số tiền`);
        for (const { cut, target, before } of tries) {
          const single = before.find((s) => s.item.amount === target);
          if (single) { accept([single], cut); return; }
        }
        for (const [index, { cut, target, before }] of tries.entries()) {
          if (purse.left <= 0 && index > 3) { unsearched.add(r.item.key); return; }
          // Cả danh sách còn không cộng ra được thì khỏi dò riêng phần lập trước hóa đơn giảm.
          if (before.length < own.length) { const whole = search(ownAmounts, target, purse, many); if (whole.complete && !whole.ways.length) continue; }
          const { ways, complete } = search(before.length < own.length ? before.map((s) => s.item.amount) : ownAmounts, target, purse, many);
          if (ways.length) { accept(ways[0].map((at) => before[at]), cut); return; }
          if (!complete) unsearched.add(r.item.key);
        }
        if (mineAll.length > own.length && tries.some(({ target }) => total(mineAll) >= target)) unsearched.add(r.item.key);
      });
    }
  }

  /** Khoảng lệch ngày thường gặp của công ty này (đủ nhiều cặp mới kết luận). */
  let usual: [number, number] | null = null;

  // 4. Đúng số tiền, đúng thứ tự: tiền vào và hóa đơn cùng xếp theo thời gian nên khách lẻ trùng tiền vẫn phân biệt được.
  {
    const rs = freeR();
    const ss = freeS();
    const amounts = byAmount(ss);
    const at = new Map(ss.map((s, index) => [s.item.key, index]));
    const all = rs.map((r) => within(r, amounts.get(r.item.amount) || []).filter((s) => !conflict(r, s)));
    const claims = new Map<string, number>();
    for (const list of all) for (const s of list) claims.set(s.item.key, (claims.get(s.item.key) || 0) + 1);
    // Thứ tự chỉ có nghĩa khi hóa đơn lập sát ngày thu; hóa đơn cũ hơn để bước sau.
    const pairs = longestInOrder(all.map((list, index) => list.filter((s) => s.day - rs[index].day >= -2).map((s) => at.get(s.item.key)!)))
      .map(([i, j]) => ({ r: rs[i], s: ss[j], gap: ss[j].day - rs[i].day, only: all[i].length === 1 && claims.get(ss[j].item.key) === 1 }));
    // Trùng tiền: chỉ chắc khi các cặp duy nhất ngay trước / sau cũng lệch ngày tương tự.
    const anchors = pairs.map((pair, index) => (pair.only ? index : -1)).filter((index) => index >= 0);
    if (anchors.length >= 20) {
      const gaps = anchors.map((anchor) => pairs[anchor].gap).sort((a, b) => a - b);
      usual = [gaps[0] - 1, gaps[gaps.length - 1] + 1];
    }
    let cursor = 0;
    pairs.forEach((pair, index) => {
      while (cursor < anchors.length && anchors[cursor] < index) cursor += 1;
      const around = anchors.slice(Math.max(0, cursor - 3), cursor + 3).filter((anchor) => Math.abs(anchor - index) <= 25);
      const gaps = around.map((anchor) => pairs[anchor].gap);
      const steady = gaps.length >= 3 && pair.gap >= Math.min(...gaps) - 1 && pair.gap <= Math.max(...gaps) + 1;
      if (pair.only) add(pair.r.item, [pair.s.item], 'sure', `Số tiền chỉ có một hóa đơn trùng, ${gapText(pair.gap)}`);
      else if (steady) add(pair.r.item, [pair.s.item], 'sure', `Trùng số tiền và đúng thứ tự, ${gapText(pair.gap)}`);
    });
  }

  // 5. Còn lại: đúng số tiền nhưng chưa đủ chắc.
  {
    const amounts = byAmount(freeS());
    const rs = freeR();
    const claims = new Map<number, number>();
    for (const r of rs) claims.set(r.item.amount, (claims.get(r.item.amount) || 0) + 1);
    for (const r of rs) {
      const hits = within(r, amounts.get(r.item.amount) || []).filter((s) => !usedS.has(s.item.key));
      if (!hits.length) continue;
      const best = nearest(r, hits.some((s) => !conflict(r, s)) ? hits.filter((s) => !conflict(r, s)) : hits)[0];
      const when = gapText(best.day - r.day);
      if (conflict(r, best)) add(r.item, [best.item], 'review', `Đúng số tiền nhưng khác tên khách, ${when}`);
      else if (usual && !mine(r, best) && (best.day - r.day < usual[0] || best.day - r.day > usual[1])) add(r.item, [best.item], 'review', `Đúng số tiền nhưng lệch ngày khác thường, ${when}`);
      else if (hits.length === 1 && claims.get(r.item.amount) === 1) add(r.item, [best.item], 'sure', `Số tiền chỉ có một hóa đơn trùng, ${when}`);
      else add(r.item, [best.item], 'review', `Nhiều khoản / hóa đơn cùng số tiền, ${when}`);
    }
  }

  // 6. Lệch rất ít.
  {
    const list = freeS().sort((a, b) => a.item.amount - b.item.amount);
    for (const r of freeR()) {
      let low = 0;
      let high = list.length;
      while (low < high) { const mid = (low + high) >> 1; if (list[mid].item.amount < r.item.amount - NEAR) low = mid + 1; else high = mid; }
      const hits: S[] = [];
      for (let i = low; i < list.length && list[i].item.amount <= r.item.amount + NEAR; i += 1) {
        const s = list[i];
        // Số tiền nhỏ thì 1.000 đ là khác hẳn: chỉ nhận lệch dưới 0,1%.
        if (usedS.has(s.item.key) || !inWindow(r, s) || conflict(r, s) || Math.abs(s.item.amount - r.item.amount) > r.item.amount / 1000) continue;
        hits.push(s);
      }
      if (!hits.length) continue;
      const best = hits.sort((a, b) => Number(mine(r, b)) - Number(mine(r, a)) || Math.abs(a.item.amount - r.item.amount) - Math.abs(b.item.amount - r.item.amount) || Math.abs(a.day - r.day) - Math.abs(b.day - r.day))[0];
      const diff = r.item.amount - best.item.amount;
      add(r.item, [best.item], 'review', `Thu ${diff > 0 ? 'thừa' : 'thiếu'} ${Math.abs(diff).toLocaleString('vi-VN')} đ so với hóa đơn, ${gapText(best.day - r.day)}`);
    }
  }

  // 7. Biết khách nhưng không ghép được số tiền: nhiều lần trả cộng lại bằng một hóa đơn
  //    (người dùng đã nhận vài lần trả rồi thì cộng lại bằng phần còn thiếu của hóa đơn đó).
  {
    const groups = new Map<number, R[]>();
    for (const r of freeR()) { const own = parties.get(r.item.key)!; if (own.size === 1) { const id = [...own][0]; groups.set(id, [...(groups.get(id) || []), r]); } }
    const waiting = (party: number) => (salesOf.get(party) || []).filter((item) => (partLeft.has(item.item.key) || !usedS.has(item.item.key)));
    const turn = shareOut(budget.left, [...groups].flatMap(([party, list]) => (list.length > EASY ? waiting(party).map(() => String(party)) : [])));
    for (const [party, members] of groups) {
      let list = members;
      for (const s of waiting(party)) {
        const rest = partLeft.get(s.item.key);
        const fits = list.filter((r) => (rest === undefined ? r.item.amount < s.item.amount : r.item.amount <= rest) && inWindow(r, s));
        const own = fits.slice(0, SEARCH_WIDTH);
        const last = rest === undefined ? undefined : own.find((r) => r.item.amount === rest);
        if (last) { add(last.item, [s.item], 'review', `Đúng bằng phần còn thiếu của hóa đơn ${numberOf(s.item)}`); list = list.filter((r) => r !== last); continue; }
        const goal = rest ?? s.item.amount;
        const { ways, complete } = turn(String(party), (purse) => search(own.map((r) => r.item.amount), goal, purse));
        if (!complete || (!ways.length && fits.length > own.length && fits.reduce((sum, r) => sum + r.item.amount, 0) >= goal)) for (const r of fits) unsearched.add(r.item.key);
        if (!ways.length) continue;
        for (const index of ways[0]) add(own[index].item, [s.item], 'review', `${ways[0].length} lần trả của khách cộng lại đúng bằng ${rest === undefined ? '' : 'phần còn thiếu của '}hóa đơn ${numberOf(s.item)}`);
        list = list.filter((r) => !usedR.has(r.item.key));
      }
    }
  }
  return links;
}

export interface MatchRequest { options: MatchOptions; decisions: Record<string, Decision>; cash: Record<string, boolean> }
export interface MatchResult { links: Link[]; /** Khoản thu của khách quá nhiều hóa đơn: chưa dò hết cách cộng. */ unsearched: Set<string> }

/** Đánh dấu tiền mặt của người dùng đè lên điều file bán hàng ghi. */
export const markCash = (sales: Sale[], cash: Record<string, boolean>) => (
  sales.some((sale) => sale.key in cash) ? sales.map((sale) => (sale.key in cash ? { ...sale, cash: cash[sale.key] } : sale)) : sales
);

/**
 * Áp lựa chọn tay vừa bấm lên kết quả ghép cũ để hiện ngay trong lúc chờ ghép lại: dòng đã quyết theo người dùng, dòng tự ghép
 * đang dùng hóa đơn vừa bị lấy (hoặc vừa đánh dấu tiền mặt) thì tạm bỏ ghép.
 */
export function settleLinks(links: Link[], sales: Sale[], decisions: Record<string, Decision>, cash: Record<string, boolean>): Link[] {
  const known = new Set(sales.map((sale) => sale.key));
  const manual = new Map<string, Link>();
  /** Khoản thu người dùng bỏ ghép / bỏ qua. */
  const dropped = new Set<string>();
  const taken = new Set<string>();
  for (const [receipt, decision] of Object.entries(decisions)) {
    const picked = decision.sales.filter((key) => known.has(key));
    if (!decision.ignore && !picked.length && decision.sales.length) continue;
    if (decision.ignore || !picked.length) { dropped.add(receipt); continue; }
    manual.set(receipt, { receipt, sales: picked, level: 'manual', why: 'Người dùng chọn' });
    picked.forEach((key) => taken.add(key));
  }
  const kept = links.filter((link) => link.level !== 'manual' && !manual.has(link.receipt) && !dropped.has(link.receipt) && !link.sales.some((key) => taken.has(key) || cash[key]));
  return [...manual.values(), ...kept];
}

export type SaleState = 'paid' | 'cash' | 'partial' | 'review' | 'unpaid' | 'adjust';
export interface SaleStatus {
  state: SaleState;
  paid: number;
  /** Số tiền đã trừ bằng hóa đơn điều chỉnh giảm ghép cùng; trên chính hóa đơn điều chỉnh giảm: phần đã đem trừ. */
  reduced: number;
  receipts: string[];
}

/** Đã thu được bao nhiêu trên từng hóa đơn. Ghép "Cần xem lại" chưa tính là đã thu. */
export function saleStatuses(receipts: Receipt[], sales: Sale[], links: Link[], cashMarks: Record<string, boolean> = {}): { sales: Map<string, SaleStatus>; surplus: Map<string, number> } {
  const receiptByKey = new Map(receipts.map((receipt) => [receipt.key, receipt]));
  const saleByKey = new Map(sales.map((sale) => [sale.key, sale]));
  const result = new Map<string, SaleStatus>(sales.map((sale) => [sale.key, { state: 'unpaid', paid: 0, reduced: 0, receipts: [] }]));
  /** Tiền thu còn dư sau khi trừ hết hóa đơn đã ghép (âm = còn thiếu). */
  const surplus = new Map<string, number>();
  for (const link of links) {
    let left = receiptByKey.get(link.receipt)?.amount ?? 0;
    const cuts = link.sales.filter((key) => (saleByKey.get(key)?.amount ?? 0) < 0);
    for (const key of link.sales) {
      const status = result.get(key);
      const sale = saleByKey.get(key);
      if (!status || !sale) continue;
      status.receipts.push(link.receipt);
      if (link.level === 'review') { if (status.state === 'unpaid') status.state = 'review'; continue; }
      if (sale.amount < 0) continue;
      const take = Math.min(left, sale.amount - status.paid - status.reduced);
      status.paid += take;
      left -= take;
      // Tiền thu không đủ thì phần thiếu trừ vào hóa đơn điều chỉnh giảm ghép cùng (mỗi hóa đơn giảm chỉ trừ một lần).
      for (const cut of cuts) {
        const used = result.get(cut)!;
        const off = Math.min(-saleByKey.get(cut)!.amount - used.reduced, sale.amount - status.paid - status.reduced);
        status.reduced += off;
        used.reduced += off;
      }
    }
    if (link.level !== 'review') surplus.set(link.receipt, left);
  }
  for (const sale of sales) {
    const status = result.get(sale.key)!;
    // Hóa đơn điều chỉnh giảm (tiền ≤ 0): không phải khoản phải thu.
    if (sale.amount <= 0) status.state = 'adjust';
    else if (cashMarks[sale.key] ?? sale.cash) status.state = 'cash';
    // Người dùng đã nhận khoản lệch rất ít thì coi là thu đủ.
    else if (status.paid + status.reduced > 0) status.state = sale.amount - status.paid - status.reduced <= Math.min(NEAR, sale.amount / 1000) ? 'paid' : 'partial';
  }
  return { sales: result, surplus };
}

/** Hóa đơn nên hiện trước khi chọn tay cho một khoản thu: cùng khách, gần số tiền, gần ngày. */
export function rankSales(receipt: Receipt, sales: Sale[]): Sale[] {
  const day = dayNo(receipt.date);
  const own = indexParties(sales)(receipt);
  const score = new Map(sales.map((sale, index) => {
    const diff = Math.abs(sale.amount - receipt.amount);
    return [sale.key, (diff === 0 ? 0 : diff <= NEAR ? 1 : 3) - (own.has(index) ? 2 : 0)];
  }));
  return [...sales].sort((a, b) => score.get(a.key)! - score.get(b.key)! || Math.abs(dayNo(a.date) - day) - Math.abs(dayNo(b.date) - day));
}

/** Khóa bền qua các lần nạp lại cùng file (để nhớ lựa chọn của người dùng); trùng hệt thì thêm số thứ tự. */
export function uniqueKeys<T extends { key: string }>(items: T[]): T[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const count = (seen.get(item.key) || 0) + 1;
    seen.set(item.key, count);
    return count > 1 ? { ...item, key: `${item.key}#${count}` } : item;
  });
}
export const receiptKey = (receipt: Pick<Receipt, 'voucher' | 'date' | 'amount' | 'description'>) => [receipt.voucher, receipt.date, receipt.amount, receipt.description.slice(0, 60)].join('|');
export const saleKey = (sale: Pick<Sale, 'series' | 'number' | 'voucher'>) => [sale.series, sale.number.replace(/^0+(?=.)/, ''), sale.voucher].join('|');

/** Mã ghi cho "Khách lẻ" là mã dùng chung: người khác mang cùng mã không phải là cùng một khách. */
export function markSharedCodes(sales: Sale[]): Sale[] {
  const shared = new Set(sales.filter((sale) => sale.code && isRetail(sale.name, sale.taxCode)).map((sale) => sale.code.toUpperCase()));
  return shared.size ? sales.map((sale) => (shared.has(sale.code.toUpperCase()) ? { ...sale, sharedCode: true } : sale)) : sales;
}
