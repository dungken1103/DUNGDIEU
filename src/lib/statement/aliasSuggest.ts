import type { Company, LedgerEntry, Transaction } from '../../types/transaction';
import { directionOf, amountOf } from './accounting';
import { DAY_MS, abbreviates, coreNameKey, nameKey, nameWords, normalizeText, parseVnDate } from '../core/text';

/**
 * Gợi ý bảng viết tắt từ chính sao kê: gom các từ viết tắt lặp lại trong giao dịch chưa có đối tượng
 * ("TT BGT", "GENVJT", "nop vj"…) và đoán mỗi từ là khách hàng / NCC nào trong sổ bán, mua hàng và danh mục.
 * Chỉ gợi ý — người dùng bấm xác nhận mới thêm vào bảng viết tắt.
 */

/** Từ thông dụng trong diễn giải, không phải viết tắt tên đơn vị. */
const COMMON_WORDS = new Set([
  'CHUYEN', 'TIEN', 'TT', 'THANH', 'TOAN', 'NOP', 'NOO', 'TAM', 'UNG', 'CTY', 'CONG', 'TY', 'TNHH', 'CP', 'HANG', 'KHONG',
  'VE', 'MAY', 'BAY', 'MB', 'CK', 'CT', 'TU', 'TOI', 'CHO', 'EM', 'ANH', 'CHI', 'MUON', 'LUONG', 'TRA', 'LAI', 'HOAN', 'THU',
  'PHI', 'DV', 'DICH', 'VU', 'MUA', 'BAN', 'NGAY', 'THANG', 'NAM', 'KY', 'BAO', 'CAO', 'SO', 'HD', 'DON', 'HOA', 'VA', 'CUA',
  'BO', 'SUNG', 'NGOAI', 'WEB', 'XUAT', 'DI', 'DEN', 'VAO', 'RA', 'LE', 'QR', 'FT', 'IBFT', 'REF', 'REMARK', 'SHGD', 'DD',
  'MBBIZ', 'MBVCB', 'IBVCB', 'SME', 'TKP', 'VCB', 'VIETCOMBANK', 'INTEREST', 'PAYMENT', 'TRANSFER', 'GD', 'ND', 'MA', 'SDT',
  'HN', 'HCM', 'SG', 'DN', 'NA', 'TP', 'QUY', 'DAT', 'COC', 'KHACH', 'DL', 'DAI', 'LY', 'NGUOI', 'NHAN', 'GUI', 'CHUYENR',
  'VIETNAM', 'VND', 'USD', 'LTD', 'JSC', 'CORP', 'HDQT', 'KHACHS', 'VEMB', 'TIENR', 'CHUYN',
]);

const LOCATION_WORDS = new Set(['VIET', 'NAM', 'NGHE', 'AN', 'HA', 'NOI', 'TINH', 'TP', 'HCM', 'VINH', 'CHI', 'NHANH']);

export interface AliasCandidate {
  name: string;
  /** Lý do đoán (hiển thị cho người dùng). */
  reasons: string[];
  score: number;
}

export interface AliasSuggestion {
  token: string;
  count: number;
  direction: 'IN' | 'OUT' | 'BOTH';
  examples: string[];
  candidates: AliasCandidate[];
  /** Ứng viên đầu chắc chắn hơn hẳn các ứng viên còn lại. */
  confident: boolean;
}

/** Từ có trong tên của công ty: loại hình doanh nghiệp bị bỏ, còn lại theo thứ tự. */
const coreWordsOf = (name: string) =>
  normalizeText(name)
    .replace(/\(.*?\)/g, ' ')
    .split(/[^A-Z0-9]+/)
    .filter((word) => word && !['CONG', 'TY', 'CTY', 'CO', 'PHAN', 'CP', 'TNHH', 'MTV', 'MOT', 'THANH', 'VIEN', 'TRACH', 'NHIEM', 'HUU', 'HAN', 'TONG', 'CTCP', 'TM', 'DV', 'THUONG', 'MAI', 'DICH', 'VU', 'LTD', 'JSC'].includes(word));

/** "BGT" = chữ cái đầu của "BẢO GIA TRẦN" (có thể bỏ địa danh / từ chung ở hai đầu). */
function initialsMatch(token: string, words: string[]) {
  const variants = new Set<string>();
  const significant = words.filter((word) => !LOCATION_WORDS.has(word));
  for (const list of [words, significant]) {
    for (let start = 0; start < list.length; start += 1) {
      for (let end = start + 2; end <= list.length; end += 1) variants.add(list.slice(start, end).map((word) => word[0]).join(''));
    }
  }
  return variants.has(token);
}

/**
 * "VJT" nằm theo thứ tự trong "VIETJET", chữ đầu trùng chữ đầu một từ của tên.
 * Thử cả phần đuôi của từ ("GENVJT" → "VJT") vì diễn giải hay gắn tiền tố cổng thanh toán.
 */
function subsequenceMatch(token: string, words: string[]): boolean {
  if (token.length < 3) return false;
  if (token.length > 4 && subsequenceMatch(token.slice(-3), words)) return true;
  return words.some((word, index) => {
    if (word[0] !== token[0]) return false;
    const rest = words.slice(index).join('');
    let position = 0;
    for (const char of token) {
      position = rest.indexOf(char, position);
      if (position < 0) return false;
      position += 1;
    }
    return true;
  });
}

/**
 * Âm tiết tiếng Việt (không dấu): "THI", "NGUYEN", "DUNG"… là chữ trong tên người / nội dung, không phải viết tắt.
 * Viết tắt thật thường không đọc thành một âm tiết: BGT, HNH, FCVN, MDL, VJT, GENVJT.
 */
const VIETNAMESE_SYLLABLE = /^(NGH|NG|NH|CH|GH|GI|KH|PH|QU|TH|TR|[BCDGHKLMNPQRSTVX])?(UYE|UYA|IEU|YEU|UOI|OAI|OAY|OEO|UAY|UYU|IE|YE|UO|UA|UE|UY|OA|OE|AI|AO|AU|AY|EO|EU|IA|IU|OI|UI|UU|ƯU|[AEIOUY])(NG|NH|CH|[CMNPTIUOY])?$/;

const tokensOf = (description: string, isOwnToken: (token: string) => boolean) =>
  [...new Set(
    normalizeText(description)
      .split(/[^A-Z0-9]+/)
      // Viết tắt 2 chữ (DC, TM, PV…) khớp quá nhiều tên: bỏ qua.
      .filter((word) => /^[A-Z]{3,10}$/.test(word) && !COMMON_WORDS.has(word) && !isOwnToken(word) && !VIETNAMESE_SYLLABLE.test(word)),
  )];

const knownKeywords = (company: Company) =>
  new Set(company.aliases.flatMap((alias) => alias.keyword.split('|').map((keyword) => normalizeText(keyword))));

/**
 * `unresolved`: giao dịch chưa xác định được đối tượng qua sổ / danh mục (tool chỉ phân tích các dòng này).
 */
export function suggestAliases(transactions: Transaction[], company: Company, ownNames: string[], unresolved: (transaction: Transaction) => boolean): AliasSuggestion[] {
  // Từ / viết tắt của chính chủ tài khoản: "HANG", "KHONG", "VINH", "HKV" (chữ cái đầu), "HKVINH" (chữ cái đầu + từ cuối).
  // Áp dụng cho mọi công ty: lấy từ tên chính chủ (đầu sao kê + tên công ty), không viết cứng.
  const ownWords = new Set<string>();
  const ownInitials: string[] = [];
  for (const own of ownNames.filter(Boolean)) {
    const words = nameWords(own);
    words.forEach((word) => ownWords.add(word));
    if (words.length > 1) ownInitials.push(words.map((word) => word[0]).join(''));
  }
  /** Viết tắt của chính chủ: "HK" / "XD" (một phần chữ cái đầu), "HKVINH" (viết tắt cả tên), "HKVII" (bắt đầu bằng chữ cái đầu). */
  const isOwnToken = (token: string) =>
    ownWords.has(token) ||
    ownNames.some((own) => abbreviates(token, own)) ||
    ownInitials.some((initials) => (token.length >= 2 && initials.includes(token)) || (initials.length >= 3 && token.startsWith(initials)));
  const known = knownKeywords(company);

  // Ứng viên: tên trong sổ bán / mua hàng (ưu tiên, vì đó là tên ghi ra phiếu) và danh mục.
  const ledgerEntries: (LedgerEntry & { direction: 'IN' | 'OUT' })[] = [
    ...company.sales.map((entry) => ({ ...entry, direction: 'IN' as const })),
    ...company.purchases.map((entry) => ({ ...entry, direction: 'OUT' as const })),
  ];
  // Mỗi tên ghi nhận có trong sổ / danh mục nào, để ưu tiên đúng phía (tiền ra → NCC / sổ mua; tiền vào → KH / sổ bán).
  const names = new Map<string, { name: string; words: string[]; core: string; sides: Set<'IN' | 'OUT'>; inLedger: Set<'IN' | 'OUT'> }>();
  const register = (name: string, side: 'IN' | 'OUT', fromLedger: boolean) => {
    if (/KHACH (KHONG LAY HOA DON|LE)/.test(normalizeText(name))) return;
    const key = nameKey(name);
    if (!names.has(key)) names.set(key, { name, words: coreWordsOf(name), core: coreNameKey(name), sides: new Set(), inLedger: new Set() });
    names.get(key)!.sides.add(side);
    if (fromLedger) names.get(key)!.inLedger.add(side);
  };
  ledgerEntries.forEach((entry) => register(entry.name, entry.direction, true));
  company.suppliers.forEach((item) => register(item.name, 'OUT', false));
  company.customers.forEach((item) => register(item.name, 'IN', false));

  const groups = new Map<string, Transaction[]>();
  for (const transaction of transactions.filter(unresolved)) {
    for (const token of tokensOf(transaction.description, isOwnToken)) {
      if (known.has(token)) continue;
      if (!groups.has(token)) groups.set(token, []);
      groups.get(token)!.push(transaction);
    }
  }

  // Tra nhanh hóa đơn theo (chiều tiền, số tiền) để đếm giao dịch trùng tiền + ngày (±3 ngày) cho từng tên.
  const byAmount = new Map<string, (LedgerEntry & { direction: 'IN' | 'OUT'; key: string; time: number })[]>();
  for (const entry of ledgerEntries) {
    const time = parseVnDate(entry.date)?.getTime();
    if (time === undefined) continue;
    const slot = `${entry.direction}|${entry.total}`;
    if (!byAmount.has(slot)) byAmount.set(slot, []);
    byAmount.get(slot)!.push({ ...entry, key: nameKey(entry.name), time });
  }
  const amountHits = (items: Transaction[]) => {
    const hits = new Map<string, number>();
    for (const transaction of items) {
      const time = parseVnDate(transaction.transactionDate)?.getTime();
      if (time === undefined) continue;
      const keys = new Set(
        (byAmount.get(`${directionOf(transaction)}|${amountOf(transaction)}`) || [])
          .filter((entry) => Math.abs(time - entry.time) / DAY_MS <= 3)
          .map((entry) => entry.key),
      );
      for (const key of keys) hits.set(key, (hits.get(key) || 0) + 1);
    }
    return hits;
  };

  const suggestions: AliasSuggestion[] = [];
  for (const [token, items] of groups) {
    const candidates: AliasCandidate[] = [];
    const hitsByName = amountHits(items);
    const tokenSides = new Set(items.map(directionOf));
    for (const [key, { name, words, core, sides, inLedger }] of names) {
      const reasons: string[] = [];
      let score = 0;
      if (core.includes(token) && token.length >= 4) {
        reasons.push(`tên có chứa "${token}"`);
        score += 3;
      } else if (initialsMatch(token, words)) {
        reasons.push(`chữ cái đầu ${words.filter((word) => token.includes(word[0])).join(' ')}`);
        score += 3;
      } else if (subsequenceMatch(token, words)) {
        // Căn cứ yếu: chỉ thành gợi ý khi có thêm khớp tiền / ngày.
        reasons.push(`các chữ ${token.split('').join('-')} có trong tên`);
        score += 1;
      }
      if (score && [...tokenSides].some((side) => inLedger.has(side))) {
        reasons.push(tokenSides.has('OUT') ? 'có trong sổ mua hàng' : 'có trong sổ bán hàng');
        score += 1;
      } else if (score && ![...tokenSides].some((side) => sides.has(side))) {
        score -= 1;
      }
      // Khớp tiền + ngày hạch toán (±3 ngày) với hóa đơn của công ty này.
      const hits = hitsByName.get(key) || 0;
      if (hits) {
        reasons.push(`${hits}/${items.length} giao dịch trùng tiền và ngày với hóa đơn`);
        score += Math.min(hits, 3);
      }
      if (score >= 2) candidates.push({ name, reasons, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    const confident = candidates.length > 0 && candidates[0].score >= 3 && (candidates.length === 1 || candidates[0].score >= candidates[1].score + 2);
    // Từ chỉ gặp 1 lần mà căn cứ không chắc thì bỏ (nhiễu); từ lặp nhiều lần mà chưa đoán được vẫn liệt kê để người dùng tự chọn.
    if (!confident && items.length < 2) continue;
    if (!candidates.length && items.length < 3) continue;
    const directions = new Set(items.map(directionOf));
    suggestions.push({
      token,
      count: items.length,
      direction: directions.size > 1 ? 'BOTH' : [...directions][0],
      examples: items.slice(0, 3).map((item) => item.description),
      candidates: candidates.slice(0, 5),
      confident,
    });
  }
  return suggestions.sort((a, b) => Number(b.confident) - Number(a.confident) || b.count - a.count);
}
