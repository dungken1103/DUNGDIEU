import type { CatalogObject, Company } from '../../types/transaction';
import { abbreviates, coreNameKey, nameKey, normalizeText, stripDiacritics } from '../core/text';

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

/** Tách các cụm từ viết IN HOA liên tiếp (không chứa chữ số) trong diễn giải. */
function uppercaseRuns(description: string): string[][] {
  const runs: string[][] = [];
  let current: string[] = [];
  for (const token of description.split(/[\s.,;:/()#_-]+/)) {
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
  const transfer = /CT tu \d+ (.+?) toi \d+ (.+?)\s*$/i.exec(description);
  if (transfer) {
    const name = (direction === 'IN' ? transfer[1] : transfer[2]).trim();
    if (name && !isOwnName(name, ownKeys)) return name;
  }
  const beneficiary = /BO:\s*([^.]+?)\s*\.\s*Remark/i.exec(description);
  if (beneficiary && !isOwnName(beneficiary[1], ownKeys)) return beneficiary[1].trim();
  const qrPayer = qrPayerOf(description);
  if (qrPayer && !isOwnName(qrPayer, ownKeys)) return qrPayer;

  for (const run of uppercaseRuns(description)) {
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
  const transfer = /CT tu \d+ (.+?) toi \d+ (.+?)\s*$/i.exec(description);
  if (transfer) {
    add(transfer[1]);
    add(transfer[2]);
  }
  add(/BO:\s*([^.]+?)\s*\.\s*Remark/i.exec(description)?.[1]);
  add(qrPayerOf(description));
  for (const run of uppercaseRuns(description)) {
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
