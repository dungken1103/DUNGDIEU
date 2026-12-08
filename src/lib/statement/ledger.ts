import type { Company, LedgerEntry, Transaction } from '../../types/transaction';
import { extractAllNames, extractObjectName } from './objects';
import { DAY_MS, formatMoney, nameKey, normalizeText, parseVnDate, memoize } from '../core/text';

/** Khách lẻ trong sổ bán hàng không cho biết ai trả tiền. */
const ANONYMOUS = /KHACH (HANG )?(KHONG LAY HOA DON|LE)\b/;

/** Hóa đơn được thanh toán trong khoảng này quanh ngày giao dịch (trả trước tối đa 15 ngày, trả sau tối đa 90 ngày). */
const PAID_BEFORE_DAYS = 15;
const PAID_AFTER_DAYS = 90;
/** Chỉ trùng số tiền (không có tên): ngày hạch toán trong sổ phải gần ngày giao dịch mới tính. */
const AMOUNT_ONLY_DAYS = 3;
/** Ghép theo số hóa đơn ghi trong diễn giải: hóa đơn lập trong khoảng này. */
const INVOICE_NO_DAYS = 366;

export interface LedgerMatch {
  /** Tên khách hàng / nhà cung cấp như trong sổ. */
  name: string;
  /** INVOICE: diễn giải ghi số hóa đơn có trong sổ; NAME: tên khớp sổ; ALIAS: theo bảng viết tắt; AMOUNT: chỉ khớp số tiền. */
  via: 'INVOICE' | 'NAME' | 'ALIAS' | 'AMOUNT';
  /** Các tên khác cũng khớp (AMOUNT, hoặc NAME khi sổ có nhiều tên chi tiết khác nhau). */
  alternatives: string[];
  /** Sổ có từ 2 tên chi tiết khác nhau cùng khớp mà không phân biệt được bằng hóa đơn → người dùng chọn. */
  ambiguous?: boolean;
  /** Hóa đơn khớp số tiền (một hoặc nhiều hóa đơn cộng lại). */
  entries: LedgerEntry[];
}

/** Từ chỉ loại hình doanh nghiệp, bỏ đi để lấy phần tên riêng. */
const LEGAL_WORDS = new Set([
  'CONG', 'TY', 'CTY', 'CT', 'CTCP', 'TNHH', 'CO', 'PHAN', 'CP', 'MTV', 'MOT', 'THANH', 'VIEN', 'TRACH', 'NHIEM', 'HUU', 'HAN',
  'TM', 'DV', 'XD', 'THUONG', 'MAI', 'DICH', 'VU', 'VA', 'TONG', 'TCTY', 'CHI', 'NHANH', 'CN', 'LTD', 'JSC', 'CO.,LTD',
]);
/** Địa danh hay đứng cuối tên ("… VIỆT NAM", "… NGHỆ AN"): không đủ đặc trưng để nhận ra một khách. */
const LOCATION_WORDS = new Set(['VIET', 'NAM', 'NGHE', 'AN', 'HA', 'NOI', 'TINH', 'TP', 'HCM', 'VINH', 'MIEN', 'BAC', 'TRUNG']);
/** Từ chỉ ngành nghề chung chung ("HÀNG KHÔNG", "DU LỊCH"…): không tính là tên riêng. */
const GENERIC_WORDS = new Set([
  'HANG', 'KHONG', 'DU', 'LICH', 'VAN', 'TAI', 'XAY', 'DUNG', 'DAU', 'TU', 'KY', 'THUAT', 'TAP', 'DOAN', 'DIEN', 'LUC',
  'BAO', 'HIEM', 'NGAN', 'GROUP', 'SAN', 'XUAT', 'KINH', 'DOANH', 'PHAT', 'TRIEN', 'GIAO', 'DUC', 'TRUONG', 'BENH',
]);
const coreWords = memoize((name: string): readonly string[] => normalizeText(name).replace(/\(.*?\)/g, ' ').split(/[^A-Z0-9]+/).filter((word) => word && !LEGAL_WORDS.has(word)));

/**
 * Các cụm tên riêng của một tên trong sổ (dạng " A B C " để tìm nguyên cụm trong diễn giải), tính sẵn một lần cho mỗi tên:
 * tên đầy đủ, rồi bỏ dần địa danh ở cuối ("… VIỆT NAM", "… NGHỆ AN"); chỉ giữ cụm có phần đặc trưng ≥ 4 ký tự.
 */
const coreVariants = memoize((name: string): readonly string[] => {
  const words = coreWords(name);
  const variants = [words];
  for (let end = words.length - 1; end > 0 && LOCATION_WORDS.has(words[end]); end -= 1) variants.push(words.slice(0, end));
  return variants
    .filter((variant) => variant.filter((word) => !LOCATION_WORDS.has(word) && !GENERIC_WORDS.has(word)).join('').length >= 4)
    .map((variant) => ` ${variant.join(' ')} `);
});

const stripZeros = (value: string) => (value || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');

/** Số ngày từ ngày hạch toán trong sổ tới ngày giao dịch (dương: giao dịch sau ngày hạch toán). */
const daysBetween = (entry: LedgerEntry, date: Date | null) => {
  const entryDate = parseVnDate(entry.date);
  return date && entryDate ? (date.getTime() - entryDate.getTime()) / DAY_MS : Number.POSITIVE_INFINITY;
};

/** Số hóa đơn ghi trong diễn giải: "HD 917,918,919", "HĐ số 00000417", "hoa don 123 va 124". */
function invoiceNumbersIn(description: string) {
  const text = normalizeText(description);
  const numbers = new Set<string>();
  for (const match of text.matchAll(/(?:^|[^A-Z])(?:HD|HDON|HOA DON)\s*(?:SO)?\s*[:.#]?\s*((?:\d{1,8}(?:\s*(?:,|;|&|\/|-|VA)\s*)?)+)/g)) {
    for (const number of match[1].split(/[^0-9]+/)) if (number) numbers.add(stripZeros(number));
  }
  return numbers;
}

const sameName = (a: string, b: string) => a.length >= 6 && b.length >= 6 && (a === b || a.includes(b) || b.includes(a));

function inWindow(entry: LedgerEntry, date: Date | null) {
  const entryDate = parseVnDate(entry.date);
  if (!date || !entryDate) return false;
  const days = (date.getTime() - entryDate.getTime()) / DAY_MS;
  return days >= -PAID_BEFORE_DAYS && days <= PAID_AFTER_DAYS;
}

/** Hóa đơn của một đối tượng khớp số tiền: một hóa đơn đúng số tiền, hoặc các hóa đơn gần nhất cộng lại đúng số tiền. */
function invoicesFor(entries: LedgerEntry[], amount: number, date: Date | null): LedgerEntry[] {
  const near = entries.filter((entry) => inWindow(entry, date));
  const exact = near.find((entry) => entry.total === amount);
  if (exact) return [exact];
  const before = near
    .filter((entry) => (parseVnDate(entry.date)?.getTime() || 0) <= (date?.getTime() || 0))
    .sort((a, b) => (parseVnDate(b.date)?.getTime() || 0) - (parseVnDate(a.date)?.getTime() || 0));
  const picked: LedgerEntry[] = [];
  let sum = 0;
  for (const entry of before) {
    picked.push(entry);
    sum += entry.total;
    if (sum === amount) return picked.length > 1 ? picked : [];
    if (sum > amount) break;
  }
  return [];
}

/**
 * Tìm tiền thu của ai (sổ Bán hàng) / tiền chi cho ai (sổ Mua hàng):
 * tên trong diễn giải → bảng viết tắt → (nếu diễn giải không có tên nào) chỉ theo số tiền.
 */
export function matchLedger(transaction: Transaction, company: Company, ownNames: string[]): LedgerMatch | null {
  const incoming = (transaction.creditAmount || 0) > 0;
  const ledger = (incoming ? company.sales : company.purchases).filter((entry) => !ANONYMOUS.test(normalizeText(entry.name)));
  if (!ledger.length) return null;
  const amount = incoming ? transaction.creditAmount || 0 : transaction.debitAmount || 0;
  const date = parseVnDate(transaction.transactionDate);
  const entriesOf = (name: string) => ledger.filter((entry) => entry.name === name);

  // 1. Diễn giải ghi số hóa đơn ("HD 917,918,919", "HĐ số 00000417"): căn cứ mạnh nhất.
  const invoiceNos = invoiceNumbersIn(transaction.description);
  if (invoiceNos.size) {
    const byInvoice = ledger.filter(
      (entry) => invoiceNos.has(stripZeros(entry.invoiceNo)) && Math.abs(daysBetween(entry, date)) <= INVOICE_NO_DAYS,
    );
    const keys = [...new Set(byInvoice.map((entry) => nameKey(entry.name)))];
    if (keys.length === 1) return { name: byInvoice[0].name, via: 'INVOICE', alternatives: [], entries: byInvoice };
  }

  const names = extractAllNames(transaction.description, ownNames);
  const nameKeys = names.map(nameKey);
  const byName = [...new Set(ledger.filter((entry) => nameKeys.some((key) => sameName(key, nameKey(entry.name)))).map((entry) => entry.name))];
  if (byName.length) {
    // Các tên chỉ khác hoa/thường, dấu cách ("Golden sun" / "Golden Sun") là cùng một khách: gộp lại theo nameKey.
    const keys = [...new Set(byName.map(nameKey))];
    const entriesOfKey = (key: string) => ledger.filter((entry) => nameKey(entry.name) === key);
    const groups = keys.map((key) => {
      const entries = invoicesFor(entriesOfKey(key), amount, date);
      // Tên ghi ra lấy đúng cách viết trên hóa đơn khớp tiền; không có hóa đơn khớp thì lấy cách viết gặp đầu tiên.
      return { name: entries[0]?.name || byName.find((name) => nameKey(name) === key)!, entries };
    });
    const withInvoice = groups.filter((group) => group.entries.length);
    // Nhiều tên chi tiết khác nhau: chỉ tự chọn khi đúng một tên có hóa đơn khớp số tiền, còn lại để người dùng chọn.
    const picked = groups.length === 1 ? groups[0] : withInvoice.length === 1 ? withInvoice[0] : null;
    if (!picked) return { name: groups[0].name, via: 'NAME', alternatives: groups.slice(1).map((group) => group.name), entries: [], ambiguous: true };
    return { name: picked.name, via: 'NAME', alternatives: [], entries: picked.entries };
  }

  const description = normalizeText(transaction.description);

  // Diễn giải ghi tên riêng không kèm "CÔNG TY…" ("VSIP NGHE AN TT CP VE MAY BAY", "OHNOSEIKO TT TIEN VE"):
  // tên riêng của một khách / NCC trong sổ xuất hiện nguyên cụm trong diễn giải thì ghép.
  let padded = ` ${description.replace(/[^A-Z0-9]+/g, ' ')} `;
  // Bỏ tên chính chủ tài khoản (vd "CTY TNHH HANG KHONG VINH") để không khớp nhầm phần "HANG KHONG".
  for (const own of ownNames) {
    const ownText = normalizeText(own).replace(/[^A-Z0-9]+/g, ' ').trim();
    if (ownText) padded = padded.split(` ${ownText} `).join('  ');
  }
  const byCore = new Map<string, string>();
  for (const entry of ledger) {
    const key = nameKey(entry.name);
    if (byCore.has(key)) continue;
    if (coreVariants(entry.name).some((variant) => padded.includes(variant))) byCore.set(key, entry.name);
  }
  if (byCore.size) {
    const groups = [...byCore.entries()].map(([key, name]) => {
      const entries = invoicesFor(ledger.filter((entry) => nameKey(entry.name) === key), amount, date);
      return { name: entries[0]?.name || name, entries };
    });
    const withInvoice = groups.filter((group) => group.entries.length);
    const picked = groups.length === 1 ? groups[0] : withInvoice.length === 1 ? withInvoice[0] : null;
    if (!picked) return { name: groups[0].name, via: 'NAME', alternatives: groups.slice(1).map((group) => group.name), entries: [], ambiguous: true };
    return { name: picked.name, via: 'NAME', alternatives: [], entries: picked.entries };
  }

  // Dòng viết tắt có chiều tiền chỉ dùng cho đúng chiều đó.
  const alias = company.aliases.find((item) => (!item.direction || item.direction === (incoming ? 'IN' : 'OUT')) &&
    item.keyword.split('|').map(normalizeText).some((keyword) => keyword && new RegExp(`(^|[^A-Z0-9])${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Z0-9])`).test(description)),
  );
  if (alias) return { name: alias.name, via: 'ALIAS', alternatives: [], entries: invoicesFor(entriesOf(alias.name), amount, date) };

  // Diễn giải có tên người/công ty mà sổ không có: không ghép theo số tiền (tránh gán nhầm cho khách khác trùng tiền).
  if (names.length || !amount) return null;
  // Nhiều hóa đơn trùng tiền: hóa đơn có ngày gần ngày giao dịch nhất đứng đầu.
  const distance = (entry: LedgerEntry) => Math.abs((date?.getTime() || 0) - (parseVnDate(entry.date)?.getTime() || 0));
  // Chỉ trùng tiền là căn cứ yếu: ngày hạch toán trong sổ phải cách ngày giao dịch không quá AMOUNT_ONLY_DAYS ngày.
  const sameAmount = ledger
    .filter((entry) => entry.total === amount && Math.abs(daysBetween(entry, date)) <= AMOUNT_ONLY_DAYS)
    .sort((a, b) => distance(a) - distance(b));
  const candidates = [...new Set(sameAmount.map((entry) => entry.name))];
  if (!candidates.length) return null;
  return {
    name: candidates[0],
    via: 'AMOUNT',
    alternatives: candidates.slice(1, 6),
    entries: sameAmount.filter((entry) => entry.name === candidates[0]),
  };
}

export function describeLedgerMatch(match: LedgerMatch, incoming: boolean) {
  const book = incoming ? 'sổ bán hàng' : 'sổ mua hàng';
  const how =
    match.via === 'INVOICE' ? 'khớp số hóa đơn' : match.via === 'NAME' ? 'khớp tên' : match.via === 'ALIAS' ? 'theo bảng viết tắt' : 'chỉ khớp số tiền';
  const invoices = match.entries.length
    ? match.entries
        .map((entry) => `HĐ ${entry.invoiceNo || '?'}${entry.voucherNo ? ` · ${entry.voucherNo}` : ''} · ngày hạch toán ${entry.date} (${formatMoney(entry.total)})`)
        .join(', ')
    : 'chưa thấy hóa đơn cùng số tiền';
  const others = match.alternatives.length ? ` · cũng trùng tiền: ${match.alternatives.join('; ')}` : '';
  return `Theo ${book} (${how}): ${match.name} — ${invoices}${others}`;
}

export const DEFAULT_TOLERANCE_DAYS = 5;

/** Học "người chuyển → khách hàng trong sổ": cần ít nhất ngần này khoản đã khớp, chiếm ít nhất ngần này tỷ lệ số khoản thu của người đó. */
export const LEARN_MIN_MATCHES = 2;
export const LEARN_MIN_SHARE = 0.5;

export interface DayAmountCandidate {
  name: string;
  /** Số ngày lệch giữa ngày nhận tiền và ngày hạch toán hóa đơn. */
  gap: number;
  /** Ngày hóa đơn so với ngày nhận tiền: âm = hóa đơn TRƯỚC, dương = hóa đơn SAU (không có ở dữ liệu cũ). */
  offset?: number;
}

/** Mã đại lý (DL001, DL068…) trong diễn giải chuyển khoản, viết hoa; không có thì undefined. */
export function agentCodeOf(description: string): string | undefined {
  return /(^|[^A-Z0-9])(DL\d{2,4})(?![0-9])/i.exec(description)?.[2].toUpperCase();
}

export interface DayAmountResult {
  /** Một khách (đã ghép) hoặc nhiều khách cùng trùng ở mức lệch gần nhất (chưa ghép, để người dùng chọn). */
  candidates: DayAmountCandidate[];
  /** Hóa đơn đã ghép với khoản thu này; chỉ có khi `candidates` có đúng một khách. */
  entry?: LedgerEntry;
}

/**
 * Ghép khoản thu với hóa đơn trong sổ bán hàng cùng đúng số tiền, mỗi hóa đơn chỉ ghép một khoản.
 * Ưu tiên trùng ngày (lệch 0), không có thì nới dần 1, 2, … ngày cho đến hạn cài đặt của công ty (mặc định 5).
 * Mã đại lý khác mã đã biết của khách thì không ghép (xem codesByCustomer).
 * Ở mỗi mức lệch, khoản thu đứng trước trong sao kê được chọn hóa đơn trước. Nhiều khách cùng trùng ở một mức thì không ghép (trả về
 * danh sách khách để chọn). Khoản không có hóa đơn nào (hoặc hóa đơn đã bị khoản khác lấy) không có trong kết quả.
 */
export function assignDayAmount(transactions: Transaction[], company: Company, ownNames: string[] = []): Map<string, DayAmountResult> {
  const result = new Map<string, DayAmountResult>();
  const tolerance = company.settings.sameDayAmountToleranceDays ?? DEFAULT_TOLERANCE_DAYS;
  const byTotal = new Map<number, { entry: LedgerEntry; time: number }[]>();
  for (const entry of company.sales) {
    const time = parseVnDate(entry.date)?.getTime();
    if (time === undefined || ANONYMOUS.test(normalizeText(entry.name))) continue;
    byTotal.set(entry.total, [...(byTotal.get(entry.total) || []), { entry, time }]);
  }

  // Mã đại lý của từng khách: lấy từ khoản khách tự chuyển (tên người chuyển trùng tên khách), rồi từ khoản đầu tiên ghép được.
  // Khoản mang mã khác mã đã biết của khách đó thì không được ghép hóa đơn của khách ấy.
  const codesByCustomer = new Map<string, Set<string>>();
  const customerKeys = [...new Set(company.sales.map((entry) => nameKey(entry.name)))];
  for (const transaction of transactions) {
    const code = (transaction.creditAmount || 0) > 0 ? agentCodeOf(transaction.description) : undefined;
    const payer = code ? nameKey(extractObjectName(transaction.description, 'IN', ownNames)) : '';
    if (!code || !payer) continue;
    for (const key of customerKeys) {
      if (sameName(payer, key)) codesByCustomer.set(key, (codesByCustomer.get(key) || new Set<string>()).add(code));
    }
  }
  const blocked = (customerName: string, code?: string) => {
    const known = codesByCustomer.get(nameKey(customerName));
    return !!code && !!known?.size && !known.has(code);
  };

  let pending = transactions
    .map((transaction) => ({
      id: transaction.id,
      amount: transaction.creditAmount || 0,
      time: parseVnDate(transaction.transactionDate)?.getTime(),
      code: agentCodeOf(transaction.description),
    }))
    .filter((item): item is { id: string; amount: number; time: number; code: string | undefined } => item.amount > 0 && item.time !== undefined && byTotal.has(item.amount));
  const used = new Set<LedgerEntry>();

  for (let gap = 0; gap <= tolerance && pending.length; gap += 1) {
    const stillPending: typeof pending = [];
    for (const item of pending) {
      const options = (byTotal.get(item.amount) || []).filter(
        (option) =>
          !used.has(option.entry) &&
          !blocked(option.entry.name, item.code) &&
          Math.round(Math.abs(option.time - item.time) / DAY_MS) === gap,
      );
      if (!options.length) {
        stillPending.push(item);
        continue;
      }
      const names = [...new Set(options.map((option) => option.entry.name))];
      if (names.length === 1) {
        used.add(options[0].entry);
        if (item.code) {
          const key = nameKey(names[0]);
          codesByCustomer.set(key, (codesByCustomer.get(key) || new Set<string>()).add(item.code));
        }
        result.set(item.id, { candidates: [{ name: names[0], gap, offset: Math.round((options[0].time - item.time) / DAY_MS) }], entry: options[0].entry });
      } else {
        result.set(item.id, {
          candidates: names.map((name) => ({ name, gap, offset: Math.round((options.find((option) => option.entry.name === name)!.time - item.time) / DAY_MS) })),
        });
      }
    }
    pending = stillPending;
  }
  return result;
}

/** "2 ngày trước" = hóa đơn lập trước ngày nhận tiền 2 ngày; "2 ngày sau" = hóa đơn lập sau ngày nhận tiền. */
const offsetWords = (offset: number) => `${Math.abs(offset)} ngày ${offset < 0 ? 'trước' : 'sau'}`;
const gapText = (gap: number, offset?: number) => (!gap ? '' : offset === undefined ? ` (lệch ${gap} ngày)` : ` (${offsetWords(offset)})`);

/** Chuỗi hiển thị cho cột "Khớp sổ bán hàng": tên khách kèm "(n ngày trước / sau)" nếu không cùng ngày, nhiều khách cách nhau "; ". */
export function formatDayAmount(candidates: DayAmountCandidate[]): string {
  return candidates.map((candidate) => `${candidate.name}${gapText(candidate.gap, candidate.offset)}`).join('; ');
}

export interface IncomingMatch {
  /** Tên khách hàng nguyên văn trong sổ bán hàng. */
  name: string;
  /** DAY_AMOUNT: hóa đơn cùng số tiền trong khoảng ngày; LEARNED: học từ các khoản thu khác của cùng người chuyển. */
  via: 'DAY_AMOUNT' | 'LEARNED';
  note: string;
}

/**
 * Ghép khoản thu với khách hàng trong sổ bán hàng:
 * 1. đã ghép được một hóa đơn cùng số tiền (assignDayAmount) → ghép luôn;
 * 2. chưa ghép được mà người chuyển đã nhiều lần khớp (cách 1) đều với cùng một khách, chiếm đa số số khoản thu của người đó → theo khách ấy.
 * Nhiều khách trùng tiền thì bỏ qua (để người dùng chọn). Trả về theo id giao dịch.
 */
export function matchIncoming(
  transactions: Transaction[],
  company: Company,
  ownNames: string[],
  dayAmount: Map<string, DayAmountResult> = assignDayAmount(transactions, company, ownNames),
): Map<string, IncomingMatch> {
  const result = new Map<string, IncomingMatch>();
  if (!company.sales.length) return result;
  const incoming = transactions.filter((transaction) => (transaction.creditAmount || 0) > 0);
  const personById = new Map<string, string>();
  const people = new Map<string, { label: string; total: number; byCompany: Map<string, number> }>();

  for (const transaction of incoming) {
    const person = extractObjectName(transaction.description, 'IN', ownNames);
    const key = person ? nameKey(person) : '';
    if (!key) continue;
    personById.set(transaction.id, key);
    const entry = people.get(key) ?? { label: person, total: 0, byCompany: new Map<string, number>() };
    entry.total += 1;
    const assigned = dayAmount.get(transaction.id);
    if (assigned?.entry) entry.byCompany.set(assigned.entry.name, (entry.byCompany.get(assigned.entry.name) || 0) + 1);
    people.set(key, entry);
  }

  for (const transaction of incoming) {
    const assigned = dayAmount.get(transaction.id);
    if (assigned?.entry) {
      const [only] = assigned.candidates;
      const invoice = assigned.entry.invoiceNo ? `HĐ ${assigned.entry.invoiceNo}, ` : '';
      result.set(transaction.id, { name: only.name, via: 'DAY_AMOUNT', note: `Theo sổ bán hàng (${invoice}cùng số tiền${gapText(only.gap)}): ${only.name}` });
      continue;
    }
    if (assigned) continue; // nhiều khách trùng: để người dùng chọn
    const person = people.get(personById.get(transaction.id) || '');
    if (!person || person.byCompany.size !== 1) continue;
    const [[name, matched]] = [...person.byCompany];
    if (matched >= LEARN_MIN_MATCHES && matched / person.total >= LEARN_MIN_SHARE) {
      result.set(transaction.id, { name, via: 'LEARNED', note: `Theo lịch sử: ${person.label} đã khớp sổ bán hàng ${matched}/${person.total} khoản thu với ${name}` });
    }
  }
  return result;
}

/**
 * Chế độ "Tất cả" của cột "Khớp sổ bán hàng" (không lọc đúng sai, chỉ để kế toán tự đối chiếu), mỗi phần tử là một gạch đầu dòng:
 * mọi hóa đơn cùng số tiền với khoản thu, ngày lệch trong hạn — kể cả hóa đơn đã ghép khoản khác, không xét mã đại lý.
 * Chỉ xét số tiền và ngày: hóa đơn khác số tiền không bao giờ được liệt kê.
 */
export function allDayAmountMatches(transaction: Transaction, company: Company): string[] {
  const amount = transaction.creditAmount || 0;
  const date = parseVnDate(transaction.transactionDate);
  if (!amount || !date) return [];
  const tolerance = company.settings.sameDayAmountToleranceDays ?? DEFAULT_TOLERANCE_DAYS;
  const gapOf = (entry: LedgerEntry) =>
    Math.round(Math.abs((parseVnDate(entry.date)?.getTime() ?? Number.NaN) - date.getTime()) / DAY_MS);
  const byGap = (a: LedgerEntry, b: LedgerEntry) => gapOf(a) - gapOf(b);
  const invoiceText = (entry: LedgerEntry) => (entry.invoiceNo ? `HĐ ${entry.invoiceNo}, ` : '');

  const sameAmount = company.sales
    .filter((entry) => entry.total === amount && gapOf(entry) <= tolerance && !ANONYMOUS.test(normalizeText(entry.name)))
    .sort(byGap);
  return sameAmount.map(
    (entry) => {
      const offset = Math.round(((parseVnDate(entry.date)?.getTime() ?? Number.NaN) - date.getTime()) / DAY_MS);
      return `${entry.name} (${invoiceText(entry)}ngày ${entry.date}, ${offset ? offsetWords(offset) : 'cùng ngày'})`;
    },
  );
}
