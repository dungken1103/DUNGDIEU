export const formatMoney = (value: number | null | undefined) =>
  new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value || 0);

export function stripDiacritics(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

/** Bỏ dấu, viết hoa, gộp khoảng trắng. */
export function normalizeText(value: string) {
  return stripDiacritics(value || '').toUpperCase().replace(/\s+/g, ' ').trim();
}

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
  'HUU', 'HAN', 'TONG', 'DNTN', 'HTX', 'LTD', 'JSC', 'CORP', 'COMPANY',
]);

/** Các từ của phần tên riêng, theo thứ tự ("CÔNG TY TNHH XÂY DỰNG MINH PHÁT" → XAY DUNG MINH PHAT). */
export const nameWords = (value: string) =>
  normalizeText(value).replace(/\(.*?\)/g, ' ').split(/[^A-Z0-9]+/).filter((word) => word && !LEGAL_TOKENS.has(word));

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
export function coreNameKey(value: string) {
  let text = normalizeText(value).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  return text.split(' ').filter((word) => word && !LEGAL_FORM_WORDS.has(word)).join('');
}

/** Khóa so khớp tên: bỏ dấu, rút gọn loại hình doanh nghiệp, bỏ ký tự không phải chữ/số. */
export function nameKey(value: string) {
  let text = normalizeText(value).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  return text.replace(/[^A-Z0-9]/g, '');
}

export function parseVnDate(value: string | null | undefined): Date | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value || '');
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])));
  return date.getUTCDate() === Number(match[1]) ? date : null;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
