import type { CatalogObject, Company } from '../../types/transaction';
import { abbreviates, coreNameKey, nameKey, nameWords, normalizeText, stripDiacritics } from '../core/text.ts';

const SURNAMES = new Set([
  'NGUYEN', 'TRAN', 'LE', 'PHAM', 'HOANG', 'HUYNH', 'PHAN', 'VU', 'VO', 'DANG', 'BUI', 'DO', 'HO', 'NGO',
  'DUONG', 'LY', 'CAO', 'DINH', 'TRINH', 'LAM', 'MAI', 'TO', 'TA', 'HA', 'LUONG', 'LUU', 'DOAN', 'KIEU',
  'THAI', 'CHU', 'PHUNG', 'TONG', 'QUACH', 'LA', 'VUONG', 'TRUONG', 'TRIEU', 'KHUONG', 'NGHIEM', 'TANG',
  'THAN', 'DIEP', 'LUC', 'MAC', 'VIEN', 'HAN', 'KHUC', 'LO', 'HUA', 'TIEU', 'NONG', 'QUAN',
  // Không thêm DAO (đào tạo), NINH (Bắc Ninh), PHI (phí), CHAU (châu Á): dễ nhận nhầm từ thường thành họ.
  'DAM', 'BACH', 'THACH', 'KHUAT',
]);
/** Từ đánh dấu tên tổ chức trong cụm chữ IN HOA. */
const COMPANY_MARKERS = new Set(['CTY', 'CONG', 'CTCP', 'TNHH', 'DNTN', 'TCTY', 'NGAN', 'HTX', 'TRUONG', 'BENH']);
/** Từ vừa là dấu hiệu tổ chức vừa có thể là tên người (họ TRUONG, tên NGAN): chỉ tính khi đi kèm từ sau. */
const MARKER_NEXT_WORDS: Record<string, Set<string>> = {
  NGAN: new Set(['HANG']),
  TRUONG: new Set(['DAI', 'CAO', 'TRUNG', 'THPT', 'THCS', 'TIEU', 'MAM', 'MN', 'DH', 'CD']),
  BENH: new Set(['VIEN']),
};
/** Chữ đứng trước "chuyen tien" nhưng không phải tên người. */
const NOT_NAME = new Set(['ZALO', 'ZALOPAY', 'MOMO', 'BIDV', 'QR', 'KH', 'KHACH', 'HANG', 'TIEN', 'DON', 'HOA', 'COC', 'BANK', 'NHANH', 'QUA', 'KINH', 'DOANH']);

/**
 * Người chuyển đứng ngay trước "chuyen tien / chuyen khoan", ở đầu phần còn lại sau khi đã bỏ tên công ty chủ quản:
 * "| _Le Thi Thanh Nguyet chuyen tien", "| _BIDV: | ;TR AN XUAN HIEU chuyen tien", "| _QR - DANG VAN CONG chuyen tien". Nhận cả chữ thường.
 */
function payerBeforeTransfer(stripped: string): string | undefined {
  for (const match of stripped.matchAll(/([|;_]|QR\s*-)\s*(\p{L}+(?: \p{L}+){1,6}?)\s*[,_]?\s*(?:chuyen (?:tien|khoan)|ck(?!\p{L})|- *khach hang)/giu)) {
    // Chỉ tính phần nằm sau chỗ vừa bỏ tên chủ quản.
    if (!stripped.slice(0, match.index! + 1).includes('|')) continue;
    let words = match[2].split(' ');
    // Ngân hàng chèn dấu cách vào họ: "TR AN", "PH AM", "Ng Uyen", "HO ANG".
    if (SURNAMES.has(normalizeText(words[0] + words[1])) && (match[1] === ';' || !SURNAMES.has(normalizeText(words[0])))) words = [words[0] + words[1], ...words.slice(2)];
    // Đuôi tên chủ quản còn dính phía trước ("PLAZA NGUYEN VAN AN"): bắt đầu lại từ họ.
    const surname = words.findIndex((word) => SURNAMES.has(normalizeText(word)));
    if (surname > 0 && words.length - surname >= 3 && !['THI', 'VAN'].includes(normalizeText(words[0]))) words = words.slice(surname);
    const plain = words.map((word) => normalizeText(word));
    if (words.length < 2 || words.length > 6 || COMPANY_BREAKERS.has(plain[0]) || plain.some((word) => NOT_NAME.has(word) && !(word === 'HOA' || word === 'TIEN' || word === 'HANG'))) continue;
    // Phần đuôi còn sót của tên công ty ("… VIET NAM chuyen tien").
    if (plain.every((word) => GENERIC_WORDS.has(word))) continue;
    // Viết hoa chữ đầu ở mọi từ (hoặc IN HOA hết); "cu tich nam", "thuan dung" là nội dung, không phải tên.
    if (words.some((word) => word[0] !== word[0].toUpperCase()) || plain.some((word) => COMPANY_MARKERS.has(word) && word !== 'CONG' && word !== 'TRUONG' && word !== 'NGAN')) continue;
    return plain.join(' ');
  }
  return undefined;
}

/** Tiền ra: "TKThe 1234567890123_Cty TNHH Thuong Mai ABC| tai Agribank" → tên người nhận đứng ngay sau số tài khoản. */
const beneficiaryAfterAccount = (description: string) =>
  /TKThe\s*:?\s*[A-Z\d]{5,}_([\p{L}][^|_]{3,80}?)\s*(?:\||\btai\b)/iu.exec(description)?.[1].trim();

/** Tên là chính công ty (chủ tài khoản) — kể cả viết tắt / dính thêm chữ. */
export const isOwnCompanyName = (name: string, ownNames: string[]) => !!name.trim() && isOwnName(name, toOwnKeys(ownNames));

/**
 * Chuyển khoản quét QR: tên người chuyển đứng cuối sau "QR - " ("…220349.QR - DAO SY BAU"), không cần họ nằm trong danh sách.
 * Chỉ nhận cụm IN HOA từ hai chữ trở lên, để không ăn cả nội dung kiểu "… Chuyen tien".
 */
const qrPayerOf = (description: string) => {
  const name = /(?:^|[^A-Z0-9])QR\s*-\s*(.+?)\s*$/i.exec(description)?.[1].trim();
  return name && name === name.toUpperCase() && /^[A-Z]+( [A-Z]+)+$/.test(stripDiacritics(name)) ? name : undefined;
};

const isMarkerAt = (normalized: string[], index: number) =>
  COMPANY_MARKERS.has(normalized[index]) &&
  (!MARKER_NEXT_WORDS[normalized[index]] || MARKER_NEXT_WORDS[normalized[index]].has(normalized[index + 1]));
/** Từ nội dung giao dịch: tên dừng ở đây ("LE THI HUE CHUYEN TIEN" → "LE THI HUE"). */
const CONTENT_WORDS = ['CHUYEN', 'TT', 'CK', 'CT', 'NOP', 'GUI', 'MDL', 'GD', 'ND', 'FT', 'IBFT', 'HOAN', 'MUA', 'VE', 'DEN', 'CHO', 'NGAY', 'THANG'];
/** Tên công ty: chỉ dừng ở từ nội dung (không dừng ở "ANH", "BA"… vì có thể là một phần tên). */
const COMPANY_BREAKERS = new Set(CONTENT_WORDS);
const TITLE_WORDS = new Set(['ANH', 'CHI', 'ONG', 'BA', 'TU', 'TOI']);
/** Tên người: dừng thêm ở danh xưng. */
const PERSON_BREAKERS = new Set([...CONTENT_WORDS, 'MR', 'MS', 'MRS', 'ANH', 'CHI', 'ONG', 'BA', 'TU', 'TOI']);

/**
 * Chuyển khoản "CT tu <TK> <NGƯỜI CHUYỂN> toi <TK> <NGƯỜI NHẬN>". TK nhận có thể là tài khoản định danh
 * lẫn chữ ("toi 1234567ANBINHPLAZA CTY TNHH …"), nên chỉ cần bắt đầu bằng chữ số.
 */
const TRANSFER_PATTERN = /CT tu \d+ (.+?) toi \d\S* (.+?)\s*$/i;

/** Tách các cụm từ viết IN HOA liên tiếp (không chứa chữ số) trong diễn giải; "|" là ranh giới giữa hai cụm. */
function uppercaseRuns(description: string): string[][] {
  const runs: string[][] = [];
  let current: string[] = [];
  for (const token of description.replace(/\|/g, ' | ').split(/[\s.,;:/()#_-]+/)) {
    const plain = stripDiacritics(token);
    const isUpperWord = /^[A-Z&]{2,}$/.test(plain) && token === token.toUpperCase();
    if (isUpperWord) current.push(token);
    else {
      if (current.length) runs.push(current);
      current = [];
    }
  }
  if (current.length) runs.push(current);
  return runs;
}

const STARTS_COMPANY = new Set(['CTY', 'CT', 'CONG', 'CTCP', 'TNHH', 'TCTY', 'DNTN', 'HTX']);
/** Viết đủ các chữ tắt thông dụng để "TM TONG HOP", "THUONG MAI TONG HOP" và "TMTH" so được với nhau. */
const spellOut = (name: string) => normalizeText(name).replace(/\bTM\b/g, 'THUONG MAI').replace(/\bDV\b/g, 'DICH VU').replace(/\bXD\b/g, 'XAY DUNG');
/** Chữ chỉ ngành nghề / địa danh hay gặp trong tên công ty: không đủ để nhận ra riêng một công ty. */
const GENERIC_WORDS = new Set(['THUONG', 'MAI', 'TONG', 'HOP', 'DICH', 'VU', 'XAY', 'DUNG', 'SAN', 'XUAT', 'NHAP', 'KHAU', 'XNK', 'DAU', 'TU', 'PHAT', 'TRIEN', 'VA', 'VIET', 'NAM', 'HA', 'NOI', 'VAN', 'TAI', 'CONG', 'NGHE', 'KY', 'THUAT']);
const strippedCache = new Map<string, string>();

/**
 * Bỏ MỌI chỗ ghi tên công ty chủ quản (đầy đủ, viết tắt, viết liền trong số tài khoản định danh) khỏi diễn giải, thay bằng "|".
 * Phần còn lại mới dùng để tìm tên người / công ty bên kia → không phụ thuộc tên đó đứng sau ký tự nào.
 */
export function stripOwnNames(description: string, ownNames: string[]): string {
  const cacheKey = [...ownNames, description].join('\n');
  const cached = strippedCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const text = description.normalize('NFC')
    // Dính tiền tố tài khoản định danh: "@VANGUYEN THI …" → "NGUYEN THI …".
    .replace(/@VA(?=[A-Z]{2})/gi, '| ')
    .replace(/@/g, ' ')
    // Ngân hàng ngắt dòng giữa họ: "N GUYEN VAN AN" → "NGUYEN VAN AN".
    .replace(/(?<![A-Z])([A-Z]) ([A-Z]{3,})(?![A-Z])/g, (all, first: string, rest: string) => (SURNAMES.has(first + rest) ? first + rest : all));
  const owners = ownNames.map((name) => spellOut(name || '')).map((name) => ({ name, words: nameWords(name) })).filter((own) => own.words.join('').length >= 6);
  const tokens = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => ({ start: match.index!, end: match.index! + match[0].length, word: normalizeText(match[0]) }));
  /** Chữ thứ index nối tiếp chữ trước nó chỉ bằng dấu cách (cùng một cụm). */
  const joined = (index: number) => index > 0 && index < tokens.length && /^\s+$/.test(text.slice(tokens[index - 1].end, tokens[index].start));

  // Chữ cuối của tên chủ quản (hoặc chữ áp cuối khi bị cắt), hay chữ cái đầu của nó khi viết tắt — loại nhanh các cụm không thể khớp.
  const canEnd = (word: string) => owners.some((own) => own.words.slice(-2).some((last) => word.endsWith(last) || word.endsWith(last[0]) || last.endsWith(word[0])));
  const isOwnSpan = (from: number, to: number) => {
    if (!canEnd(tokens[to - 1].word)) return false;
    const words = tokens.slice(from, to).map((token) => token.word);
    const phrase = spellOut(words.join(' '));
    const company = STARTS_COMPANY.has(words[0]);
    // Không có "CTY…" ở đầu: phải là trọn một cụm ("NGUYEN AN BINH" là tên người, không phải công ty AN BÌNH).
    if (!company && ((joined(from) && !COMPANY_BREAKERS.has(tokens[from - 1].word)) || phrase.length < 4)) return false;
    // Không kết thúc ở chữ loại hình: "PHAN", "THANH" ngay sau tên công ty là họ / tên người, không phải "CỔ PHẦN", "THÀNH VIÊN".
    if (!nameWords(words[words.length - 1]).length || /\|/.test(text.slice(tokens[from].start, tokens[to - 1].end))) return false;
    const named = nameWords(phrase);
    return owners.some((own) => {
      if (abbreviates(phrase, own.name)) return true;
      if (!company) return false;
      // Phần mềm lưu tên viết tắt, sao kê ghi đầy đủ.
      if (abbreviates(own.name, phrase)) return true;
      // Tên lưu trong phần mềm ngắn hơn tên trên sao kê ("CTY TNHH TMTH AN BINH PLAZA" / "An Bình Plaza").
      const extra = named.length - own.words.length;
      if (extra > 0 && extra <= 4 && own.words.length >= 2 && own.words.every((word, index) => named[extra + index] === word)
        && !words.some((word, index) => COMPANY_BREAKERS.has(word) && !(index === 0 && word === 'CT'))
        && !words.some((word, index) => index > 1 && (word === 'CTY' || word === 'CTCP' || (word === 'CONG' && words[index + 1] === 'TY')))) return true;
      const core = own.words.filter((word) => !GENERIC_WORDS.has(word));
      // Phần riêng của tên chủ quản đứng sau các chữ chung chung / viết tắt của chính nó ("CTY TNHH TMTH TONG HOP AN BINH PLAZA").
      const initials = own.words.map((word) => word[0]).join('');
      const lead = named.slice(0, -core.length);
      if (core.length >= 2 && core.join('').length >= 8 && core.every((word, index) => named[lead.length + index] === word)
        && lead.every((word) => GENERIC_WORDS.has(word) || (word.length >= 2 && initials.includes(word)))) return true;
      // Sao kê cắt mất chữ cuối của tên; chữ đứng ngay sau không được là phần tiếp của tên công ty khác.
      const kept = own.words.slice(0, -1);
      const next = tokens[to]?.word;
      // Đã khớp cả phần chung lẫn từ hai chữ riêng trở lên ("TMTH AN BINH …") thì chắc là chủ quản, đứng trước chữ gì cũng được.
      const certain = kept.length >= 4 && kept.filter((word) => !GENERIC_WORDS.has(word)).length >= 2;
      const ended = certain || !joined(to) || SURNAMES.has(next) || COMPANY_BREAKERS.has(next);
      return ended && kept.length >= 2 && coreNameKey(kept.join(' ')).length >= 6 && abbreviates(phrase, kept.join(' '));
    });
  };

  let result = '';
  let position = 0;
  for (let index = 0; owners.length && index < tokens.length; index += 1) {
    const { word, start, end } = tokens[index];
    let last = -1;
    // Tên viết liền trong số tài khoản định danh ("1234567ANBINHPLAZA").
    if (/\d/.test(word) && owners.some((own) => word.includes(own.words.join('')) || word.includes(own.words.slice(-3).join('')) && own.words.slice(-3).join('').length >= 8)) last = index;
    else if (STARTS_COMPANY.has(word) || owners.some((own) => own.words[0][0] === word[0])) {
      for (let to = Math.min(tokens.length, index + 16); to > index; to -= 1) {
        if (isOwnSpan(index, to)) { last = to - 1; break; }
      }
    }
    if (last < 0) continue;
    result += `${text.slice(position, start)} | `;
    position = last === index ? end : tokens[last].end;
    index = last;
  }
  result += text.slice(position);
  if (strippedCache.size >= 20000) strippedCache.clear();
  strippedCache.set(cacheKey, result);
  return result;
}

function nameFromRun(run: string[]): string | null {
  const normalized = run.map((token) => normalizeText(token));
  const markerIndex = normalized.findIndex((_, index) => isMarkerAt(normalized, index));
  if (markerIndex >= 0) {
    const tokens: string[] = [];
    for (let index = markerIndex; index < run.length; index += 1) {
      if (tokens.length && COMPANY_BREAKERS.has(normalized[index])) break;
      if (tokens.length && normalized[index] === 'THANH' && normalized[index + 1] === 'TOAN') break;
      tokens.push(run[index]);
    }
    return tokens.length >= 2 ? tokens.join(' ') : null;
  }
  const surnameIndex = normalized.findIndex((token) => SURNAMES.has(token));
  if (surnameIndex < 0) return null;
  const tokens: string[] = [];
  for (let index = surnameIndex; index < run.length && tokens.length < 5; index += 1) {
    // Danh xưng (ANH, CHI, TU…) chỉ cắt tên khi sau nó còn chữ khác; đứng cuối cụm thì là một phần tên ("TRINH ANH DUC" chỉ bị cắt nếu có chữ sau "ANH" — "NGUYEN DUC TU" giữ nguyên).
    if (tokens.length && PERSON_BREAKERS.has(normalized[index]) && !(TITLE_WORDS.has(normalized[index]) && (index === run.length - 1 || tokens.length < 2))) break;
    tokens.push(run[index]);
  }
  return tokens.length >= 2 ? tokens.join(' ') : null;
}

/**
 * Trùng hoặc chứa tên chính chủ tài khoản (vd "TNHH HANG KHONG VINH" ⊂ "CTY TNHH HANG KHONG VINH"),
 * kể cả viết tắt khác loại hình ("CTY HK VINH" = "CTY TNHH HANG KHONG VINH").
 */
const isOwnName = (candidate: string, ownKeys: string[]) => {
  if (sameAsOwn(candidate, ownKeys)) return true;
  // Bắt đầu bằng tên chính chủ, có thể dính thêm chữ phía sau ("CTY TNHH TMTH AN BINH PLAZA tai BIDV…").
  return stripOwnNames(candidate, ownKeys.map((own) => ownFullNames.get(own) || '')).trimStart().startsWith('|');
};
const sameAsOwn = (candidate: string, ownKeys: string[]) => {
  const key = nameKey(candidate);
  const core = coreNameKey(candidate);
  return ownKeys.some((own) => {
    if (own.length >= 8 && key.length >= 8 && (key.includes(own) || own.includes(key))) return true;
    const ownName = ownFullNames.get(own);
    if (!ownName) return false;
    const ownCore = coreNameKey(ownName);
    // Cùng phần tên riêng, hoặc là cách viết tắt của tên chính chủ ("CTY XD MINH PHAT" = "CÔNG TY TNHH XÂY DỰNG MINH PHÁT").
    return (ownCore.length >= 6 && core === ownCore) || abbreviates(candidate, ownName);
  });
};
/** nameKey → tên chính chủ đầy đủ (ghi lại khi tính ownKeys). */
const ownFullNames = new Map<string, string>();
const toOwnKeys = (ownNames: string[]) =>
  ownNames.filter(Boolean).map((name) => {
    const key = nameKey(name);
    ownFullNames.set(key, name);
    return key;
  });


/**
 * Trung tâm / trường mầm non (vd Kid Smile): nội dung chuyển học phí ghi tên bé kèm tên lớp ngay sau
 * ("Nguyen Thanh Tung ton trong2", "Ngoc Nhi lop hoa binh2", "…HoaBinh1", "hoang my biet on 1"). Lấy tên bé đứng trước tên lớp.
 * Tên lớp theo các giá trị sống; thêm lớp mới vào đây.
 */
const CLASS_NAMES = ['hoabinh', 'tontrong', 'yeuthuong', 'hanhphuc', 'trungthuc', 'khiemton', 'hoptac', 'trachnhiem', 'giandi', 'khoandung', 'tudo', 'doanket', 'bieton'];
const CHILD_STOP_WORDS = new Set(['lop', 'chuyen', 'tien', 'hoc', 'phi', 'nop', 'cho', 'be', 'ck', 'tt', 'con', 'cua', 'ban', 'em', 'bao']);
export function extractChildName(description: string): string {
  const tokens = description.split(/[\s.,;:/()#_-]+/).filter(Boolean);
  const key = (index: number, count: number) =>
    tokens.slice(index, index + count).map((token) => stripDiacritics(token).toLowerCase().replace(/[^a-z]/g, '')).join('');
  for (let index = 1; index < tokens.length; index += 1) {
    const isClass = [1, 2].some((count) => CLASS_NAMES.includes(key(index, count)));
    if (!isClass) continue;
    const name: string[] = [];
    for (let back = index - 1; back >= 0 && name.length < 4; back -= 1) {
      const token = tokens[back];
      const plain = stripDiacritics(token).toLowerCase();
      if (!/^[a-z]+$/.test(plain)) break;
      if (CHILD_STOP_WORDS.has(plain)) {
        if (plain === 'lop') continue;
        break;
      }
      name.unshift(token);
    }
    if (name.length >= 2) return name.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
  }
  return '';
}

/**
 * Tên đối tượng trong diễn giải, ưu tiên:
 * 1. Mẫu chuyển khoản VCB "CT tu <TK> <NGƯỜI CHUYỂN> toi <TK> <NGƯỜI NHẬN>" (tiền vào lấy người chuyển, tiền ra lấy người nhận);
 * 2. Trường "BO:<tên>" (SHB/Napas); tên sau "QR - " ở cuối (chuyển khoản quét QR);
 * 3. Cụm chữ IN HOA là tên công ty hoặc tên người.
 * Loại bỏ tên chính chủ tài khoản.
 */
export function extractObjectName(description: string, direction: 'IN' | 'OUT', ownNames: string[]): string {
  const ownKeys = toOwnKeys(ownNames);
  // Tên bé kèm tên lớp (học phí) thắng mọi cách khác.
  const child = extractChildName(description);
  if (child) return child;
  const transfer = TRANSFER_PATTERN.exec(description);
  if (transfer) {
    const name = (direction === 'IN' ? transfer[1] : transfer[2]).trim();
    if (name && !isOwnName(name, ownKeys)) return name;
  }
  const beneficiary = /BO:\s*([^.]+?)\s*\.\s*Remark/i.exec(description);
  if (beneficiary && !isOwnName(beneficiary[1], ownKeys)) return beneficiary[1].trim();
  const qrPayer = qrPayerOf(description);
  if (qrPayer && !isOwnName(qrPayer, ownKeys)) return qrPayer;

  const named = direction === 'OUT' ? beneficiaryAfterAccount(description) : payerBeforeTransfer(stripOwnNames(description, ownNames));
  if (named && !isOwnName(named, ownKeys)) return named;

  for (const run of uppercaseRuns(stripOwnNames(description, ownNames))) {
    const name = nameFromRun(run);
    if (name && !isOwnName(name, ownKeys)) return name;
  }
  return '';
}

/**
 * Mọi tên người / công ty trong diễn giải (bỏ tên chính chủ tài khoản), theo thứ tự xuất hiện.
 * Cùng một tên viết hai kiểu ("CTCP X" và "CONG TY CP X") chỉ giữ lần đầu.
 */
export function extractAllNames(description: string, ownNames: string[]): string[] {
  const ownKeys = toOwnKeys(ownNames);
  const names: string[] = [];
  const childName = extractChildName(description);
  const add = (candidate: string | null | undefined) => {
    const name = candidate?.trim();
    if (!name || isOwnName(name, ownKeys)) return;
    const key = nameKey(name);
    if (key.length < 4) return;
    // Tên đã có hoặc là phần của tên khác ("LE NGOC" ⊂ "LE NGOC ANH"): giữ tên dài hơn.
    const overlap = names.findIndex((existing) => {
      const existingKey = nameKey(existing);
      const shorter = Math.min(existingKey.length, key.length);
      return existingKey === key || (shorter >= 5 && (existingKey.includes(key) || key.includes(existingKey)));
    });
    if (overlap < 0) names.push(name);
    else if (key.length > nameKey(names[overlap]).length) names[overlap] = name;
  };

  add(childName);
  const transfer = TRANSFER_PATTERN.exec(description);
  if (transfer) {
    add(transfer[1]);
    add(transfer[2]);
  }
  add(/BO:\s*([^.]+?)\s*\.\s*Remark/i.exec(description)?.[1]);
  add(qrPayerOf(description));
  add(beneficiaryAfterAccount(description));
  add(payerBeforeTransfer(stripOwnNames(description, ownNames)));
  for (const run of uppercaseRuns(stripOwnNames(description, ownNames))) {
    // Một cụm IN HOA có thể chứa cả tên người đứng trước tên công ty ("NGUYEN VAN A CONG TY X").
    const normalized = run.map((token) => normalizeText(token));
    const markerIndex = normalized.findIndex((_, index) => isMarkerAt(normalized, index));
    if (markerIndex > 0) add(nameFromRun(run.slice(0, markerIndex)));
    add(nameFromRun(run));
  }
  const text = normalizeText(description);
  const position = (name: string) => {
    const found = text.indexOf(normalizeText(name));
    return found < 0 ? text.length : found;
  };
  return names.sort((a, b) => position(a) - position(b));
}

interface IndexedObject {
  object: CatalogObject;
  nameKey: string;
  codeKey: string;
}

export interface CatalogIndex {
  customers: IndexedObject[];
  suppliers: IndexedObject[];
  employees: IndexedObject[];
  codes: Set<string>;
  byCode: Map<string, CatalogObject>;
}

export function buildCatalogIndex(company: Company | null): CatalogIndex {
  const index = (objects: CatalogObject[]) =>
    objects.map((object) => ({ object, nameKey: nameKey(object.name), codeKey: nameKey(object.code) }));
  const all = company ? [...company.customers, ...company.suppliers, ...(company.employees || [])] : [];
  return {
    customers: index(company?.customers || []),
    suppliers: index(company?.suppliers || []),
    employees: index(company?.employees || []),
    codes: new Set(all.map((object) => object.code.toUpperCase())),
    byCode: new Map(all.map((object) => [object.code.toUpperCase(), object])),
  };
}

const unique = (codes: string[]) => [...new Set(codes)];

/** Mã đối tượng là mã trong danh sách nhân viên. */
export const isEmployeeCode = (code: string | undefined, index: CatalogIndex) =>
  !!code && index.employees.some((item) => item.object.code.toUpperCase() === code.trim().toUpperCase());

/** Nhân viên có tên (khớp chính xác, bỏ dấu) trong các tên của diễn giải; nhiều nhân viên khác nhau → null. */
export function findEmployee(names: string[], index: CatalogIndex): CatalogObject | null {
  const found = new Map<string, CatalogObject>();
  for (const name of names) {
    const key = nameKey(name);
    for (const item of index.employees) if (item.nameKey === key) found.set(item.object.code, item.object);
  }
  return found.size === 1 ? [...found.values()][0] : null;
}

/** Khớp tên với danh mục: khớp chính xác trước, sau đó khớp một phần (tên dài ≥ 8 ký tự). */
export function matchObject(
  name: string,
  direction: 'IN' | 'OUT',
  index: CatalogIndex,
): { status: 'MATCHED' | 'AMBIGUOUS' | 'NONE'; codes: string[] } {
  const key = nameKey(name);
  if (key.length < 4) return { status: 'NONE', codes: [] };
  const lists = direction === 'IN' ? [index.customers, index.suppliers] : [index.suppliers, index.customers];

  for (const list of lists) {
    const exact = unique(list.filter((item) => item.nameKey === key || item.codeKey === key).map((item) => item.object.code));
    if (exact.length) return { status: exact.length === 1 ? 'MATCHED' : 'AMBIGUOUS', codes: exact };
  }
  // Nhân viên: chỉ khớp chính xác, xét sau khách hàng / nhà cung cấp.
  const employee = unique(index.employees.filter((item) => item.nameKey === key || item.codeKey === key).map((item) => item.object.code));
  if (employee.length) return { status: employee.length === 1 ? 'MATCHED' : 'AMBIGUOUS', codes: employee };
  if (key.length >= 8) {
    for (const list of lists) {
      const partial = unique(
        list
          .filter((item) => item.nameKey.length >= 8 && (item.nameKey.includes(key) || key.includes(item.nameKey)))
          .map((item) => item.object.code),
      );
      if (partial.length) return { status: 'AMBIGUOUS', codes: partial.slice(0, 8) };
    }
  }
  return { status: 'NONE', codes: [] };
}

const LEGAL_FORM_WORDS = /\b(CTY|CONG TY|TONG CONG TY|TCTY|TNHH|CP|CO PHAN|CTCP|MTV|DNTN|CHI NHANH)\b/g;

/** Sinh mã đối tượng mới: tên người → LENGOCANH; công ty → bỏ loại hình (CTY, TNHH…), tối đa 20 ký tự. */
export function generateObjectCode(name: string, taken: Set<string>): string {
  const normalized = normalizeText(name).replace(/[^A-Z0-9 ]/g, ' ');
  const stripped = normalized.replace(LEGAL_FORM_WORDS, ' ').replace(/[^A-Z0-9]/g, '');
  const base = (stripped.length >= 3 ? stripped : normalized.replace(/[^A-Z0-9]/g, '')).slice(0, 20) || 'DOITUONG';
  let code = base;
  for (let suffix = 1; taken.has(code); suffix += 1) code = `${base}${suffix}`;
  taken.add(code);
  return code;
}
