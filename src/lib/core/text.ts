export const formatMoney = (value: number | null | undefined) =>
  new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value || 0);

/**
 * Nhớ kết quả của hàm thuần (cùng chuỗi vào → cùng kết quả). Gợi ý hạch toán so mỗi giao dịch với hàng trăm tên trong
 * sổ bán / mua hàng: không nhớ thì mỗi tên bị bỏ dấu, chuẩn hóa lại hàng nghìn lần (2.500 dòng mất gần 1 phút).
 */
export function memoize<T>(fn: (value: string) => T, limit = 20000): (value: string) => T {
  const cache = new Map<string, T>();
  return (value: string) => {
    const hit = cache.get(value);
    if (hit !== undefined || cache.has(value)) return hit as T;
    if (cache.size >= limit) cache.clear();
    const result = fn(value);
    cache.set(value, result);
    return result;
  };
}

export function stripDiacritics(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

/** Bỏ dấu, viết hoa, gộp khoảng trắng. */
export const normalizeText = memoize((value: string) => stripDiacritics(value || '').toUpperCase().replace(/\s+/g, ' ').trim());

const ABBREVIATIONS: [RegExp, string][] = [
  [/\bTONG CONG TY\b/g, 'TCTY'],
  [/^CT\b/g, 'CTY'],
  [/\bCONG TY\b/g, 'CTY'],
  [/\bTRACH NHIEM HUU HAN\b/g, 'TNHH'],
  [/\bCO PHAN\b/g, 'CP'],
  [/\bCTCP\b/g, 'CTY CP'],
  [/\bTHUONG MAI\b/g, 'TM'],
  [/\bDICH VU\b/g, 'DV'],
  [/\bMOT THANH VIEN\b/g, 'MTV'],
  // "CTY HK VINH" = "CÔNG TY HÀNG KHÔNG VINH".
  [/\bHK\b/g, 'HANG KHONG'],
];

/** Từ chỉ loại hình doanh nghiệp (sau khi rút gọn), bỏ đi khi so phần tên riêng. */
const LEGAL_FORM_WORDS = new Set(['CTY', 'TCTY', 'TNHH', 'CP', 'MTV', 'TM', 'DV', 'DNTN', 'HTX', 'CN', 'CHI', 'NHANH']);

/** Từ loại hình doanh nghiệp ở dạng đầy đủ / viết tắt (bỏ khi so phần tên riêng). */
const LEGAL_TOKENS = new Set([
  'CONG', 'TY', 'CTY', 'CT', 'CTCP', 'TCTY', 'TNHH', 'CO', 'PHAN', 'CP', 'MTV', 'MOT', 'THANH', 'VIEN', 'TRACH', 'NHIEM',
  'HUU', 'HAN', 'DNTN', 'HTX', 'LTD', 'JSC', 'CORP', 'COMPANY',
]);

/**
 * Các từ của phần tên riêng, theo thứ tự ("CÔNG TY TNHH XÂY DỰNG MINH PHÁT" → XAY DUNG MINH PHAT).
 * "TỔNG" chỉ bỏ trong "TỔNG CÔNG TY"; "THƯƠNG MẠI TỔNG HỢP" giữ đủ để viết tắt "TMTH" khớp.
 */
export const nameWords = (value: string) =>
  normalizeText(value).replace(/\(.*?\)/g, ' ').replace(/\bTONG (CONG TY|CTY)\b/g, 'TCTY')
    .split(/[^A-Z0-9]+/).filter((word) => word && !LEGAL_TOKENS.has(word));

/**
 * `short` là cách viết tắt của `full`: mỗi từ của `short` bằng đúng một từ của `full`, hoặc là chữ cái đầu của
 * vài từ liền nhau ("XD" = XÂY DỰNG), hoặc chữ cái đầu + từ cuối viết liền ("HKVINH" = HÀNG KHÔNG VINH); phủ hết `full`.
 * Dùng chung cho mọi công ty, không phụ thuộc ngành.
 */
export function abbreviates(shortName: string, fullName: string) {
  const short = nameWords(shortName);
  const full = nameWords(fullName);
  if (!short.length || full.join('').length < 6) return false;
  const memo = new Map<string, boolean>();
  const match = (i: number, j: number): boolean => {
    if (i === short.length) return j === full.length;
    if (j === full.length) return false;
    const key = `${i}:${j}`;
    if (memo.has(key)) return memo.get(key)!;
    const word = short[i];
    let ok = word === full[j] && match(i + 1, j + 1);
    for (let end = j + 1; !ok && end <= full.length; end += 1) {
      const initials = full.slice(j, end).map((item) => item[0]).join('');
      if (end - j >= 2 && word === initials) ok = match(i + 1, end);
      // Chữ cái đầu các từ trước + nguyên từ cuối: "HK" + "VINH".
      if (!ok && end - j >= 2 && word === initials.slice(0, -1) + full[end - 1]) ok = match(i + 1, end);
    }
    memo.set(key, ok);
    return ok;
  };
  return match(0, 0);
}

/** Phần tên riêng: "CTY HK VINH" và "CÔNG TY TNHH HÀNG KHÔNG VINH" cùng ra "HANGKHONGVINH". */
export const coreNameKey = memoize((value: string) => {
  let text = normalizeText(value).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  return text.split(' ').filter((word) => word && !LEGAL_FORM_WORDS.has(word)).join('');
});

/** Khóa so khớp tên: bỏ dấu, rút gọn loại hình doanh nghiệp, bỏ ký tự không phải chữ/số. */
export const nameKey = memoize((value: string) => {
  let text = normalizeText(value).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  return text.replace(/[^A-Z0-9]/g, '');
});

export function parseVnDate(value: string | null | undefined): Date | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value || '');
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])));
  return date.getUTCDate() === Number(match[1]) ? date : null;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Biểu thức tìm cụm chữ (đã bỏ dấu, viết hoa): bắt đầu ở ĐẦU một chữ, các chữ đứng liền nhau theo thứ tự. */
const phrasePattern = memoize((normalizedQuery: string) => {
  const exact = /^".*"$/.test(normalizedQuery);
  const words = normalizedQuery.replace(/^"|"$/g, '').split(/[^A-Z0-9]+/).filter(Boolean);
  if (!words.length) return null;
  // Chữ cách nhau bởi khoảng trắng / dấu câu bất kỳ; trong ngoặc kép thì cả chữ cuối cũng phải trọn chữ.
  return new RegExp(`(^|[^A-Z0-9])${words.map(escapeRegex).join('[^A-Z0-9]+')}${exact ? '($|[^A-Z0-9])' : ''}`);
});

/**
 * Tìm kiếm chung cho các ô "Tìm…" và ô lọc cột: không phân biệt hoa thường / dấu, KHỚP CHÍNH XÁC THEO CHỮ:
 *  - "viet au"   → có chữ bắt đầu bằng "viet" và ngay sau là chữ bắt đầu bằng "au" ("cty Viet Au"; KHÔNG khớp "DAU THI").
 *  - "\"viet au\"" (trong ngoặc kép) → đúng trọn cụm (không khớp "Viet Auto").
 *  - Số tiền: "1.500.000" hay "1500000" đều khớp (tìm trong chữ số).
 */
export function matchesSearch(query: string, ...values: unknown[]): boolean {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery.replace(/"/g, '').trim()) return true;
  const haystack = normalizeText(
    values
      .flat()
      .filter((value) => value !== null && value !== undefined && value !== '')
      .map((value) => (typeof value === 'number' ? `${value} ${value.toLocaleString('vi-VN')}` : String(value)))
      .join(' | '),
  );
  if (/^[\d.,\s]+$/.test(normalizedQuery)) {
    return haystack.replace(/[.,\s]/g, '').includes(normalizedQuery.replace(/[.,\s]/g, ''));
  }
  const pattern = phrasePattern(normalizedQuery);
  return !pattern || pattern.test(haystack);
}

/**
 * Gợi ý cụm chữ khi gõ lọc: lấy các cụm cùng số chữ trong dữ liệu mà (bỏ dấu) bắt đầu bằng chữ đã gõ,
 * gom các cách viết khác nhau của cùng một cụm ("Việt Âu", "VIET AU"…), xếp theo số dòng xuất hiện.
 */
export function phraseSuggestions(entries: { value: string; count: number }[], typed: string, limit = 8) {
  const target = normalizeText(typed.replace(/"/g, ''));
  const typedWords = target.split(/[^A-Z0-9]+/).filter(Boolean);
  if (!typedWords.length || /^[\d.,\s]+$/.test(target)) return [];
  const prefix = typedWords.join(' ');
  const groups = new Map<string, { forms: Map<string, number>; count: number }>();
  for (const { value, count } of entries) {
    const tokens = value.split(/[\s.,;:()/\\|_\-–—]+/).filter(Boolean);
    const seen = new Set<string>();
    for (let i = 0; i + typedWords.length <= tokens.length; i += 1) {
      const phrase = tokens.slice(i, i + typedWords.length).join(' ');
      const key = normalizeText(phrase);
      if (!key.startsWith(prefix) || seen.has(key)) continue;
      seen.add(key);
      const group = groups.get(key) || { forms: new Map<string, number>(), count: 0 };
      group.count += count;
      group.forms.set(phrase, (group.forms.get(phrase) || 0) + count);
      groups.set(key, group);
    }
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, limit)
    .map(([key, group]) => ({
      key,
      // Cách viết hay gặp nhất làm nhãn, kèm các cách viết khác (cùng âm, khác dấu / hoa thường).
      label: [...group.forms.entries()].sort((a, b) => b[1] - a[1])[0][0],
      variants: [...group.forms.keys()],
      count: group.count,
    }));
}
