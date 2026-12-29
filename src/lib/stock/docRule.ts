import { docLines, safeRegex, type PdfDoc } from './stockIssue.ts';

/**
 * Mẫu đọc TỔNG QUÁT (kind = 'doc'): dùng cho giấy tờ không phải bảng hàng kiểu phiếu kho
 * (vd hóa đơn quảng cáo Meta: mỗi chiến dịch là một khối chữ). AI lập một lần từ PDF mẫu + Excel mẫu:
 * - fields: mỗi thông tin của giấy tờ = một biểu thức chính quy chạy trên toàn bộ chữ của file;
 * - items: một biểu thức có nhóm đặt tên, mỗi lần khớp = một dòng lặp lại (chiến dịch, mặt hàng…);
 * - sheets: bố cục Excel — mỗi sheet một dòng cho mỗi file (rows = 'doc') hoặc cho mỗi dòng lặp lại (rows = 'item').
 * Chữ của file: mỗi dòng in một hàng (nối bằng \n), các mẩu chữ trong cùng dòng nối bằng " | ".
 */

export type DocValueType = 'text' | 'number' | 'percent' | 'date';
export const DOC_VALUE_TYPES: DocValueType[] = ['text', 'number', 'percent', 'date'];
export interface DocField { key: string; label: string; regex: string; type: DocValueType }
export interface DocItemField { key: string; label: string; type: DocValueType }
/**
 * regex chạy toàn văn bản (cờ g, m), mỗi lần khớp đọc các nhóm đặt tên = key của fields.
 * emit: key đánh dấu "lần khớp này là một dòng". Có emit thì dữ liệu dạng cha–con: lần khớp không có nhóm emit
 * (vd dòng chiến dịch) chỉ ghi nhớ giá trị, các dòng con sau đó (vd từng nhóm quảng cáo) mang theo giá trị cha.
 */
export interface DocItems { regex: string; fields: DocItemField[]; emit?: string }
/** File có chữ khớp regex thì không đưa vào Excel, ghi lý do (vd giao dịch "Không thành công"). */
export interface DocSkip { regex: string; reason: string }
/** Đối chiếu: tổng cột "item" của các dòng chi tiết phải bằng thông tin "field" in trên giấy tờ (lệch quá tolerance → Cần xem). */
export interface DocCheck { item: string; field: string; tolerance: number }
/**
 * value: "stt" (số thứ tự chạy của sheet) · "file" (tên file) · "f.<key>" (thông tin giấy tờ) · "i.<key>" (thông tin dòng lặp)
 * · "text:<chữ cố định>" · "tpl:<chữ có {f.key} / {i.key}>" (ghép nhiều thông tin) · "=<công thức Excel>" với {row} là số dòng hiện tại (vd "=ROUND(J{row}*0.1,0)") · "" (để trống).
 */
export interface DocColumn { header: string; value: string; width?: number; numFmt?: string; sum?: boolean }
export interface DocSheet { name: string; title: string; subtitle: string; rows: 'doc' | 'item'; columns: DocColumn[] }
export interface DocRule {
  kind: 'doc';
  version: 1;
  /** Tên loại giấy tờ, vd "Hóa đơn quảng cáo Meta". */
  name: string;
  decimal: '.' | ',';
  ignore: string[];
  fields: DocField[];
  items: DocItems | null;
  skip: DocSkip[];
  checks: DocCheck[];
  sheets: DocSheet[];
  /** Thông tin bắt buộc: file thiếu thì báo "Cần xem". */
  required: string[];
  /** Tách Excel theo nhóm: "folder" (thư mục con), "f.<key>" (thông tin đọc từ giấy tờ), "none" (không tách); bỏ trống = theo thư mục con. */
  groupBy?: string;
}

/** Ngày giờ: giữ dạng ISO để gửi backend, backend ghi thành ngày thật trong Excel. */
export interface DocDate { date: string }
export type DocValue = string | number | null | DocDate;
export type DocCell = DocValue | { formula: string };

export interface DocResult {
  file: string;
  /** Thư mục con chứa file (nếu kéo cả thư mục). */
  folder?: string;
  fields: Record<string, DocValue>;
  /** Chữ gốc bắt được (để ghép vào dòng phụ đề). */
  raw: Record<string, string>;
  items: Record<string, DocValue>[];
  warnings: string[];
  /** Lý do bỏ qua (khớp một điều kiện skip) — không đưa vào Excel. */
  skipped?: string;
  /** Trang ảnh chụp do AI đọc (mã trang). */
  scan?: string;
}

export const isDocRule = (rule: unknown): rule is DocRule => !!rule && typeof rule === 'object' && (rule as { kind?: unknown }).kind === 'doc';

const KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;

/** "763.536 ₫" / "1,200.50 VND" → số theo dấu thập phân của mẫu. */
export function docNumber(raw: string, decimal: '.' | ','): number | null {
  const negative = /^\s*[-(]/.test(raw) || /-\s*$/.test(raw);
  let text = raw.replace(/[^\d.,]/g, '');
  if (!/\d/.test(text)) return null;
  const thousands = decimal === ',' ? '.' : ',';
  text = text.split(thousands).join('');
  if (decimal === ',') text = text.replace(',', '.');
  // Còn hơn 1 dấu thập phân (vd "1.2.3") → coi là số nguyên có dấu nghìn.
  if ((text.match(/\./g) || []).length > 1) text = text.replace(/\./g, '');
  const value = Number(text);
  return Number.isFinite(value) ? (negative ? -value : value) : null;
}

const pad = (value: number | string) => String(value).padStart(2, '0');

/** Đọc ngày (giờ) kiểu Việt / Anh: "07:23 29 tháng 12, 2025", "29/12/2025 07:23", "2025-12-29", "ngày 29 tháng 12 năm 2025". */
export function docDate(raw: string): DocDate | null {
  const time = raw.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/);
  const vn = raw.match(/(\d{1,2})\s*tháng\s*(\d{1,2})\s*(?:,|năm)?\s*(\d{4})/i);
  const dmy = raw.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  const ymd = raw.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  let day: number, month: number, year: number;
  if (vn) [day, month, year] = [Number(vn[1]), Number(vn[2]), Number(vn[3])];
  else if (ymd) [year, month, day] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
  else if (dmy) [day, month, year] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { date: `${year}-${pad(month)}-${pad(day)}${time ? `T${pad(time[1])}:${time[2]}` : ''}` };
}

function convert(raw: string, type: DocValueType, decimal: '.' | ','): DocValue {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (type === 'number') return docNumber(text, decimal);
  if (type === 'percent') {
    const value = docNumber(text, decimal);
    return value === null ? null : /%/.test(text) || value > 1 ? Math.round((value / 100) * 1e6) / 1e6 : value;
  }
  if (type === 'date') return docDate(text) ?? text;
  return text;
}

/** Nhóm bắt được của một lần khớp: nhóm đặt tên "v" → nhóm 1 → cả đoạn khớp. */
const captured = (match: RegExpMatchArray) => match.groups?.v ?? match[1] ?? match[0];

/** Chữ của file như mẫu tổng quát nhìn thấy. */
export const docText = (doc: PdfDoc, rule: Pick<DocRule, 'ignore'>) => docLines(doc, rule.ignore).join('\n');

export function readDoc(doc: PdfDoc, rule: DocRule): DocResult {
  const text = docText(doc, rule);
  const result: DocResult = { file: doc.name, ...(doc.folder ? { folder: doc.folder } : {}), fields: {}, raw: {}, items: [], warnings: [] };
  const skip = rule.skip.find((item) => safeRegex(item.regex, 'mu')?.test(text));
  if (skip) { result.skipped = skip.reason || 'Khớp điều kiện bỏ qua'; return result; }
  for (const field of rule.fields) {
    const re = safeRegex(field.regex, 'mu');
    const match = re ? text.match(re) : null;
    const raw = match ? captured(match).trim() : '';
    result.raw[field.key] = raw;
    result.fields[field.key] = convert(raw, field.type, rule.decimal);
  }
  if (rule.items) {
    const re = safeRegex(rule.items.regex, 'gmu');
    if (re) {
      const emit = rule.items.emit;
      const carried: Record<string, DocValue> = {};
      for (const match of text.matchAll(re)) {
        if (!match[0]) break; // biểu thức khớp chuỗi rỗng → dừng, tránh lặp vô hạn
        if (!emit) {
          const item: Record<string, DocValue> = {};
          for (const field of rule.items.fields) item[field.key] = convert(match.groups?.[field.key] ?? '', field.type, rule.decimal);
          result.items.push(item);
        } else {
          // Nhóm có mặt trong lần khớp thì cập nhật; dòng chỉ được tạo khi có nhóm emit.
          for (const field of rule.items.fields) {
            const raw = match.groups?.[field.key];
            if (raw !== undefined) carried[field.key] = convert(raw, field.type, rule.decimal);
          }
          if (match.groups?.[emit] !== undefined) result.items.push(Object.fromEntries(rule.items.fields.map((field) => [field.key, carried[field.key] ?? null])));
        }
        if (result.items.length >= 2000) break;
      }
    }
  }
  checkDoc(result, rule);
  return result;
}

/** Đối chiếu tổng, thiếu dòng, thiếu thông tin bắt buộc → ghi vào warnings (dùng chung cho chữ PDF và trang ảnh AI đọc). */
export function checkDoc(result: DocResult, rule: DocRule) {
  if (rule.items && !result.items.length) result.warnings.push('Không tìm thấy dòng chi tiết nào');
  const label = (key: string) => rule.fields.find((field) => field.key === key)?.label || key;
  for (const check of rule.checks) {
    const expected = result.fields[check.field];
    if (typeof expected !== 'number' || !result.items.length) continue;
    const total = result.items.reduce((sum, item) => sum + (typeof item[check.item] === 'number' ? (item[check.item] as number) : 0), 0);
    if (Math.abs(total - expected) > check.tolerance) {
      const itemLabel = rule.items?.fields.find((field) => field.key === check.item)?.label || check.item;
      result.warnings.push(`Cộng ${itemLabel} các dòng = ${total.toLocaleString('vi-VN')}, khác ${label(check.field)} in trên giấy tờ ${expected.toLocaleString('vi-VN')} (lệch ${Math.round((expected - total) * 100) / 100}) — có thể sót dòng`);
    }
  }
  const missing = rule.required.filter((key) => result.fields[key] === null || result.fields[key] === undefined || result.fields[key] === '');
  if (missing.length) result.warnings.push(`Thiếu: ${missing.map(label).join(', ')}`);
}

const sortKey = (value: DocValue) => (value && typeof value === 'object' ? value.date : String(value ?? ''));

/** Sắp file theo thông tin bắt buộc đầu tiên kiểu ngày (nếu có) rồi tên file; file trùng (cùng mọi thông tin bắt buộc) chỉ giữ 1. */
export function orderDocs(results: DocResult[], rule: DocRule) {
  const dateKey = rule.fields.find((field) => field.type === 'date')?.key;
  const skipped = results.filter((result) => result.skipped);
  const sorted = results.filter((result) => !result.skipped).sort((a, b) => (dateKey ? sortKey(a.fields[dateKey]).localeCompare(sortKey(b.fields[dateKey])) : 0) || a.file.localeCompare(b.file));
  const seen = new Map<string, DocResult>();
  const duplicates: { result: DocResult; first: DocResult }[] = [];
  const kept: DocResult[] = [];
  const scans = new Map<string, DocResult>();
  for (const result of sorted) {
    // Trang ảnh: nhiều bảng kê cùng công ty, cùng ngày là bình thường nên không tự bỏ; giống hệt nhau thì chỉ nhắc.
    if (result.scan) {
      const same = JSON.stringify([result.fields, result.items]);
      const first = result.items.length ? scans.get(same) : undefined;
      if (!first) scans.set(same, result);
      kept.push(first ? { ...result, warnings: [...result.warnings, `Giống hệt ${first.file} — có thể chụp trùng`] } : result);
      continue;
    }
    const id = rule.required.length ? rule.required.map((key) => JSON.stringify(result.fields[key])).join('|') : '';
    const first = id && !rule.required.some((key) => result.fields[key] === null) ? seen.get(id) : undefined;
    if (first) { duplicates.push({ result, first }); continue; }
    if (id) seen.set(id, result);
    kept.push(result);
  }
  return { results: kept, duplicates, skipped };
}

function cellValue(value: string, stt: number, result: DocResult, item: Record<string, DocValue> | null): DocCell {
  if (value === 'stt') return stt;
  if (value === 'file') return result.file;
  if (value.startsWith('f.')) return result.fields[value.slice(2)] ?? null;
  if (value.startsWith('i.')) return item ? item[value.slice(2)] ?? null : null;
  if (value.startsWith('text:')) return value.slice(5);
  // Ghép chữ: "tpl:{i.tu} - {i.den}" (ngày hiện dd/mm/yyyy hh:mm).
  if (value.startsWith('tpl:')) {
    return value.slice(4).replace(/\{(stt|file|[fi]\.[A-Za-z0-9_]+)\}/g, (_, ref: string) => {
      const inner = cellValue(ref, stt, result, item);
      return inner && typeof inner === 'object' && 'formula' in inner ? '' : showCell(inner);
    });
  }
  if (value.startsWith('=')) return { formula: value.slice(1) };
  return null;
}

/** Dòng phụ đề: thay {f.key} bằng chữ gốc của file đầu tiên có thông tin đó, {count} = số file. */
function fillSubtitle(template: string, results: DocResult[]) {
  return template
    .replace(/\{count\}/g, String(results.length))
    .replace(/\{f\.([A-Za-z0-9_]+)\}/g, (_, key: string) => results.find((result) => result.raw[key])?.raw[key] || '');
}

export interface DocSheetData { name: string; title: string; subtitle: string; columns: Omit<DocColumn, 'value'>[]; rows: DocCell[][] }

/** Dựng dữ liệu các sheet (gửi backend tạo file Excel). */
export function buildDocSheets(results: DocResult[], rule: DocRule): DocSheetData[] {
  return rule.sheets.map((sheet) => {
    const rows: DocCell[][] = [];
    for (const result of results) {
      const items = sheet.rows === 'item' ? result.items : [null];
      for (const item of items) rows.push(sheet.columns.map((column) => cellValue(column.value, rows.length + 1, result, item)));
    }
    return {
      name: sheet.name,
      title: sheet.title,
      subtitle: fillSubtitle(sheet.subtitle, results),
      columns: sheet.columns.map(({ value: _value, ...column }) => column),
      rows,
    };
  });
}

/** Hiện một ô trên web. */
export function showCell(cell: DocCell): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return cell.toLocaleString('vi-VN', { maximumFractionDigits: 6 });
  if (typeof cell === 'object' && 'formula' in cell) return `=${cell.formula}`;
  if (typeof cell === 'object') {
    const [date, time] = cell.date.split('T');
    const [year, month, day] = date.split('-');
    return `${day}/${month}/${year}${time ? ` ${time}` : ''}`;
  }
  return cell;
}

/** Làm sạch mẫu tổng quát nhận từ AI / người sửa: bỏ khóa sai, biểu thức hỏng, cắt độ dài. */
export function cleanDocRule(raw: unknown): DocRule {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (value: unknown, max = 300) => (typeof value === 'string' ? value.slice(0, max) : '');
  const type = (value: unknown): DocValueType => (DOC_VALUE_TYPES.includes(value as DocValueType) ? (value as DocValueType) : 'text');
  const list = (value: unknown) => (Array.isArray(value) ? value : []).map((item) => (item && typeof item === 'object' ? item : {}) as Record<string, unknown>);
  const seen = new Set<string>();
  const fields: DocField[] = list(source.fields)
    .map((field) => ({ key: text(field.key, 41).trim(), label: text(field.label, 100).trim(), regex: text(field.regex, 1000), type: type(field.type) }))
    .filter((field) => KEY.test(field.key) && field.regex && safeRegex(field.regex, 'mu') && !seen.has(field.key) && seen.add(field.key))
    .map((field) => ({ ...field, label: field.label || field.key }))
    .slice(0, 60);
  const rawItems = source.items && typeof source.items === 'object' ? (source.items as Record<string, unknown>) : null;
  const itemRegex = text(rawItems?.regex, 2000);
  const itemFields: DocItemField[] = list(rawItems?.fields)
    .map((field) => ({ key: text(field.key, 41).trim(), label: text(field.label, 100).trim(), type: type(field.type) }))
    .filter((field) => KEY.test(field.key))
    .map((field) => ({ ...field, label: field.label || field.key }))
    .slice(0, 40);
  const emit = text(rawItems?.emit, 41).trim();
  const items: DocItems | null = itemRegex && safeRegex(itemRegex, 'gmu') && itemFields.length
    ? { regex: itemRegex, fields: itemFields, ...(itemFields.some((field) => field.key === emit) ? { emit } : {}) }
    : null;
  const skip: DocSkip[] = list(source.skip)
    .map((item) => ({ regex: text(item.regex, 500), reason: text(item.reason, 200).trim() }))
    .filter((item) => item.regex && safeRegex(item.regex, 'mu'))
    .slice(0, 20);
  const sheets: DocSheet[] = list(source.sheets)
    .map((sheet) => ({
      name: text(sheet.name, 31).replace(/[\\/*?:[\]]/g, '-').trim() || 'Sheet',
      title: text(sheet.title, 200).trim(),
      subtitle: text(sheet.subtitle, 400).trim(),
      rows: sheet.rows === 'item' && items ? ('item' as const) : ('doc' as const),
      columns: list(sheet.columns)
        .map((column) => {
          const width = Number(column.width);
          const item: DocColumn = { header: text(column.header, 100).trim(), value: text(column.value, 300).trim() };
          if (Number.isFinite(width) && width >= 3 && width <= 120) item.width = Math.round(width);
          const numFmt = text(column.numFmt, 40).trim();
          if (numFmt) item.numFmt = numFmt;
          if (column.sum === true) item.sum = true;
          return item;
        })
        .filter((column) => column.header || column.value)
        .slice(0, 40),
    }))
    .filter((sheet) => sheet.columns.length)
    .slice(0, 10);
  const checks: DocCheck[] = list(source.checks)
    .map((check) => ({ item: text(check.item, 41), field: text(check.field, 41), tolerance: Math.max(0, Number(check.tolerance) || 0) }))
    .filter((check) => items?.fields.some((field) => field.key === check.item) && fields.some((field) => field.key === check.field))
    .slice(0, 10);
  const required = (Array.isArray(source.required) ? source.required : []).map((key) => text(key, 41)).filter((key) => fields.some((field) => field.key === key));
  return {
    kind: 'doc',
    version: 1,
    name: text(source.name, 100).trim(),
    decimal: source.decimal === '.' ? '.' : ',',
    ignore: (Array.isArray(source.ignore) ? source.ignore : []).map((item) => text(item, 200).trim()).filter(Boolean).slice(0, 20),
    fields,
    items,
    skip,
    checks,
    sheets,
    required,
    ...(groupByOk(source.groupBy, fields) ? { groupBy: source.groupBy as string } : {}),
  };
}

const groupByOk = (value: unknown, fields: DocField[]) =>
  value === 'folder' || value === 'none' || (typeof value === 'string' && value.startsWith('f.') && fields.some((field) => field.key === value.slice(2)));

// ---------- tách nhiều file Excel theo nhóm ----------

export interface DocGroup { key: string; label: string; results: DocResult[] }

/**
 * Chia các file đã đọc thành nhóm, mỗi nhóm một file Excel (vd mỗi tài khoản quảng cáo một file).
 * groupBy "f.<key>": theo thông tin đọc được (file không đọc được thông tin đó → nhóm theo thư mục);
 * "folder" / bỏ trống: theo thư mục con; "none": một nhóm.
 */
export function groupDocs(results: DocResult[], rule: Pick<DocRule, 'groupBy'>): DocGroup[] {
  const mode = rule.groupBy || 'folder';
  if (mode === 'none') return results.length ? [{ key: '', label: '', results }] : [];
  const groups = new Map<string, DocGroup>();
  for (const result of results) {
    let key = '';
    let label = '';
    if (mode.startsWith('f.')) {
      const value = result.fields[mode.slice(2)];
      label = value === null || value === undefined ? '' : showCell(value);
      key = label ? `f:${label}` : '';
    }
    if (!key) {
      label = result.folder ? result.folder.split('/').filter(Boolean).pop() || result.folder : '';
      key = `d:${result.folder || ''}`;
    }
    const group = groups.get(key) ?? { key, label: label || '(không rõ nhóm)', results: [] };
    group.results.push(result);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'vi', { numeric: true }));
}

// ---------- kiểm tra mẫu không cần PDF / Excel mẫu ----------

/** Các tham chiếu {f.x} / {i.x} trong một giá trị cột / phụ đề. */
const refsOf = (value: string) => {
  if (value.startsWith('f.') || value.startsWith('i.')) return [value];
  if (value.startsWith('tpl:') || value.startsWith('=') || !value.startsWith('text:')) return [...value.matchAll(/\{([fi]\.[A-Za-z0-9_]+)\}/g)].map((match) => match[1]);
  return [];
};

/**
 * Lỗi "tự mâu thuẫn" của mẫu: cột lấy thông tin không có, nhóm đặt tên thiếu trong items.regex…
 * (vd cột "i.thoiGian" nhưng items không có key thoiGian → cột luôn trống).
 */
export function ruleProblems(rule: DocRule): string[] {
  const problems: string[] = [];
  const fieldKeys = rule.fields.map((field) => field.key);
  const itemKeys = rule.items?.fields.map((field) => field.key) ?? [];
  const list = (keys: string[]) => (keys.length ? keys.join(', ') : '(không có)');
  if (rule.items) {
    for (const key of itemKeys) {
      if (!rule.items.regex.includes(`(?<${key}>`)) problems.push(`items.fields có key "${key}" nhưng items.regex không có nhóm (?<${key}>…) — giá trị này luôn trống.`);
    }
  }
  for (const sheet of rule.sheets) {
    for (const column of sheet.columns) {
      for (const ref of refsOf(column.value)) {
        const key = ref.slice(2);
        if (ref.startsWith('f.') && !fieldKeys.includes(key)) problems.push(`Sheet "${sheet.name}", cột "${column.header}" (value "${column.value}"): fields không có key "${key}" (các key có: ${list(fieldKeys)}) — cột này luôn trống. Sửa value hoặc thêm field.`);
        if (ref.startsWith('i.') && !itemKeys.includes(key)) problems.push(`Sheet "${sheet.name}", cột "${column.header}" (value "${column.value}"): items.fields không có key "${key}" (các key có: ${list(itemKeys)}) — cột này luôn trống. Dùng key có sẵn (vd "tpl:{i.a} - {i.b}" để ghép) hoặc thêm nhóm (?<${key}>…) vào items.regex.`);
        if (ref.startsWith('i.') && sheet.rows !== 'item') problems.push(`Sheet "${sheet.name}" mỗi file một dòng (rows "doc") nhưng cột "${column.header}" lấy "${ref}" của dòng chi tiết — luôn trống; đổi rows thành "item" hoặc dùng f.<key>.`);
      }
    }
    for (const match of sheet.subtitle.matchAll(/\{f\.([A-Za-z0-9_]+)\}/g)) {
      if (!fieldKeys.includes(match[1])) problems.push(`Sheet "${sheet.name}": subtitle dùng {f.${match[1]}} nhưng fields không có key này.`);
    }
  }
  return [...new Set(problems)];
}

// ---------- chạy thử mẫu trên PDF mẫu và so với Excel mẫu ----------

/** Dữ liệu Excel mẫu backend gửi về (giá trị đã tính của từng ô). */
export interface ExcelSample { name: string; rows: (string | number | null)[][] }

/** So chữ không phân biệt hoa / thường, dấu cách, dấu câu (người gõ tay Excel hay sửa những thứ này). */
const loose = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const digits = (text: string) => text.replace(/\D/g, '');

/** Số ngày Excel → "YYYYMMDDHHMM". */
function serialDigits(serial: number) {
  const ms = Math.round((serial - 25569) * 86400000);
  const date = new Date(ms);
  const base = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
  return serial % 1 ? `${base}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}` : base;
}

/** Ô Excel mẫu có giống giá trị mẫu đọc ra không. */
function sameCell(expected: string | number | null, got: DocCell): boolean {
  if (got && typeof got === 'object' && 'formula' in got) return true; // cột công thức: Excel tự tính
  const empty = (value: unknown) => value === null || value === undefined || value === '';
  if (empty(expected)) return empty(got);
  if (empty(got)) return false;
  if (got && typeof got === 'object') {
    // Ngày: so chữ số "YYYYMMDD[HHMM]" (Excel mẫu ghi chữ "2025-12-29 07:23" hoặc số ngày).
    const mine = digits(got.date);
    const theirs = typeof expected === 'number' ? serialDigits(expected) : digits(String(expected).replace(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/, (_, d, m, y) => `${y}${pad(m)}${pad(d)}`));
    // Mẫu đọc có thể chi tiết hơn (có giờ) nhưng không được thiếu giờ khi Excel mẫu có giờ.
    return theirs.length >= 8 && mine.startsWith(theirs);
  }
  if (typeof got === 'number') {
    const theirs = typeof expected === 'number' ? expected : docNumber(String(expected), ',');
    return theirs !== null && Math.abs(theirs - got) <= Math.max(0.5, Math.abs(got) * 1e-6);
  }
  if (typeof expected === 'number') return docNumber(got, ',') === expected || loose(got) === loose(String(expected));
  return loose(got) === loose(String(expected));
}

/** Tìm dòng tiêu đề cột của sheet mẫu tương ứng (khớp nhiều tiêu đề nhất). */
function headerRowOf(sample: ExcelSample, columns: DocColumn[]) {
  let best = { row: -1, score: 0 };
  sample.rows.slice(0, 30).forEach((row, index) => {
    const cells = row.map((cell) => loose(String(cell ?? '')));
    const score = columns.filter((column) => column.header && cells.includes(loose(column.header))).length;
    if (score > best.score) best = { row: index, score };
  });
  return best.score >= Math.min(2, columns.length) ? best.row : -1;
}

const showExpected = (value: string | number | null) => (value === null ? '(trống)' : String(value));

/** Giá trị nhận diện PDF mẫu: chữ của các thông tin dài (vd số hóa đơn, ID giao dịch) — dòng Excel mẫu chứa một trong số này là dòng của PDF mẫu. */
const sampleIds = (rule: DocRule, result: DocResult) => rule.fields
  .map((field) => result.raw[field.key])
  .filter((raw): raw is string => !!raw && loose(raw).length >= 6 && !/^\d{1,3}([.,]\d{3})*$/.test(raw))
  .map(loose);

/**
 * Chạy mẫu trên PDF mẫu và so với Excel mẫu: trả danh sách lỗi (gửi AI sửa / hiện cho người dùng).
 * Chỉ so những dòng Excel mẫu ứng với PDF mẫu (dòng có chứa một giá trị nhận diện của PDF mẫu, vd số hóa đơn).
 */
export function checkDocSample(doc: PdfDoc, rule: DocRule, excel: ExcelSample[]): string[] {
  return checkSample(doc, rule, excel);
}

function checkSample(doc: PdfDoc, rule: DocRule, excel: ExcelSample[]): string[] {
  const problems: string[] = [...ruleProblems(rule)];
  if (!rule.fields.length) problems.push('fields rỗng (hoặc mọi regex bị lỗi cú pháp).');
  if (!rule.sheets.length) problems.push('sheets rỗng.');
  const result = readDoc(doc, rule);
  if (result.skipped) {
    problems.push(`Điều kiện skip khớp ngay trên PDF mẫu (lý do "${result.skipped}") — PDF mẫu hợp lệ bị bỏ qua.`);
    return problems;
  }
  for (const field of rule.fields) {
    if (!result.raw[field.key]) {
      const numbered = LINE_NUMBER.test(field.regex) ? ' Regex có số dòng "Dn: " của lời nhắc — văn bản thật không có số dòng, hãy bỏ đi.' : '';
      problems.push(`fields.${field.key} (${field.label}): regex không khớp chữ nào trong PDF mẫu.${numbered}`);
    }
    // Dấu nghìn bị hiểu là dấu thập phân (vd "694.124" đọc thành 694,124).
    const raw = result.raw[field.key] || '';
    const value = result.fields[field.key];
    if (field.type === 'number' && typeof value === 'number' && !Number.isInteger(value) && /^\D*\d{1,3}([.,]\d{3})+\D*$/.test(raw)) {
      problems.push(`fields.${field.key}: "${raw}" bị đọc thành ${value} — có vẻ "${rule.decimal}" đang là dấu thập phân nhưng trên giấy tờ là dấu phân cách nghìn, hãy đổi decimal.`);
    }
  }
  problems.push(...result.warnings.map((warning) => `Chạy thử trên PDF mẫu: ${warning}.`));
  if (rule.items && !rule.checks.length && rule.items.fields.some((field) => field.type === 'number') && rule.fields.some((field) => field.type === 'number')) {
    problems.push('checks rỗng: giấy tờ có dòng chi tiết có số tiền và có tổng in trên giấy tờ — hãy thêm checks (tổng các dòng = tổng in trên giấy tờ) để phát hiện dòng bị sót ở PDF khác.');
  }

  const ids = sampleIds(rule, result);
  const sheets = buildDocSheets([result], rule);
  rule.sheets.forEach((sheet, index) => {
    const sample = excel.find((item) => loose(item.name) === loose(sheet.name)) ?? excel[index];
    if (!sample) return;
    const header = headerRowOf(sample, sheet.columns);
    if (header < 0) { problems.push(`Sheet "${sheet.name}": không tìm thấy dòng tiêu đề cột của Excel mẫu khớp với columns.header.`); return; }
    // Dòng phụ đề (vd "Đơn vị: … (MST: …)") nằm giữa tiêu đề và dòng tiêu đề cột.
    const subtitle = sheets[index].subtitle;
    const expectedSubtitle = sample.rows.slice(1, header).flat().find((cell) => typeof cell === 'string' && cell.trim() && loose(cell) !== loose(sheet.title));
    if (typeof expectedSubtitle === 'string' && sheet.subtitle && loose(expectedSubtitle) !== loose(subtitle)) {
      problems.push(`Sheet "${sheet.name}": dòng phụ đề Excel mẫu "${expectedSubtitle}", mẫu đọc ra "${subtitle}" — kiểm tra subtitle và các {f.key} trong đó.`);
    }
    const headerCells = sample.rows[header].map((cell) => loose(String(cell ?? '')));
    const matching = sample.rows.slice(header + 1).filter((row) => row.some((cell) => cell !== null && ids.includes(loose(String(cell)))));
    if (!matching.length) return; // Excel mẫu không có dòng của PDF mẫu → không so được
    const mine = sheets[index].rows;
    if (sheet.rows === 'item' && mine.length !== matching.length) {
      problems.push(`Sheet "${sheet.name}": Excel mẫu có ${matching.length} dòng cho PDF mẫu, mẫu đọc ra ${mine.length} dòng — kiểm tra items.regex / emit.`);
    }
    let reported = 0;
    matching.slice(0, mine.length).forEach((expectedRow, rowIndex) => {
      sheet.columns.forEach((column, columnIndex) => {
        if (reported >= 12 || column.value === 'stt') return;
        const at = headerCells.indexOf(loose(column.header));
        if (at < 0) return;
        const got = mine[rowIndex][columnIndex];
        if (!sameCell(expectedRow[at] ?? null, got)) {
          reported += 1;
          problems.push(`Sheet "${sheet.name}" dòng ${rowIndex + 1}, cột "${column.header}" (value "${column.value}"): Excel mẫu ghi "${showExpected(expectedRow[at] ?? null)}", mẫu đọc ra "${showCell(got)}".`);
        }
      });
    });
  });
  return problems;
}

// ---------- web tự sửa mẫu (không cần AI) ----------

/**
 * Lưới an toàn thời gian cho bước thử sửa cột (ms). Việc lọc ứng viên đã làm bước này nhanh (mẫu trần ~200 ms),
 * nên ngưỡng đặt cao để kết quả KHÔNG phụ thuộc tốc độ máy; chỉ chặn trường hợp bất thường làm đứng trang.
 */
export const AUTOFIX_BUDGET_MS = 2000;

/** Số dòng "D14: " mà lời nhắc đánh trước mỗi dòng chữ PDF (chỉ để tra cứu, không thuộc văn bản). */
const LINE_NUMBER = /(?<![A-Za-z0-9])D\d{1,4}: /;
const LINE_NUMBERS = /(?<![A-Za-z0-9])D\d{1,4}: /g;

/** Bỏ số dòng "Dn: " AI chép nhầm vào regex của fields / items / skip. */
function stripLineNumbers(rule: DocRule): { rule: DocRule; changed: string[] } {
  const changed: string[] = [];
  const fix = (regex: string, name: string) => {
    if (!LINE_NUMBER.test(regex)) return regex;
    changed.push(name);
    return regex.replace(LINE_NUMBERS, '');
  };
  const fields = rule.fields.map((field) => ({ ...field, regex: fix(field.regex, `fields.${field.key}`) }));
  const items = rule.items ? { ...rule.items, regex: fix(rule.items.regex, 'items') } : null;
  const skip = rule.skip.map((item, index) => ({ ...item, regex: fix(item.regex, `skip[${index}]`) }));
  return { rule: changed.length ? cleanDocRule({ ...rule, fields, items, skip }) : rule, changed };
}

/** Dòng Excel mẫu ứng với PDF mẫu của một sheet: ô tiêu đề cột (đã "loose") + các dòng (cắt bằng số dòng mẫu đọc ra). */
interface SheetSample { headerCells: string[]; rows: (string | number | null)[][]; items: (Record<string, DocValue> | null)[] }

function sheetSamples(rule: DocRule, result: DocResult, excel: ExcelSample[]): (SheetSample | null)[] {
  const ids = sampleIds(rule, result);
  return rule.sheets.map((sheet, index) => {
    const sample = excel.find((item) => loose(item.name) === loose(sheet.name)) ?? excel[index];
    if (!sample) return null;
    const header = headerRowOf(sample, sheet.columns);
    if (header < 0) return null;
    const matching = sample.rows.slice(header + 1).filter((row) => row.some((cell) => cell !== null && ids.includes(loose(String(cell)))));
    const items = sheet.rows === 'item' ? result.items : [null];
    const count = Math.min(matching.length, items.length);
    if (!count) return null;
    return { headerCells: sample.rows[header].map((cell) => loose(String(cell ?? ''))), rows: matching.slice(0, count), items: items.slice(0, count) };
  });
}

/** Các ô Excel mẫu của một cột (theo tiêu đề); null = không so được (Excel mẫu không có cột này). */
function expectedCells(sample: SheetSample, column: DocColumn) {
  const at = sample.headerCells.indexOf(loose(column.header));
  return at < 0 ? null : sample.rows.map((row) => row[at] ?? null);
}

/** Số ô lệch của một cột nếu cột lấy giá trị "value". */
function columnMismatches(value: string, sample: SheetSample, expected: (string | number | null)[], result: DocResult) {
  let bad = 0;
  expected.forEach((cell, row) => { if (!sameCell(cell, cellValue(value, row + 1, result, sample.items[row]))) bad += 1; });
  return bad;
}

/**
 * Lọc nhanh ứng viên: cột lấy "value" có khớp hẳn mọi ô Excel mẫu không — dừng ở ô lệch đầu tiên,
 * chữ của từng {f.x} / {i.x} theo dòng được nhớ trong texts (dùng chung cho mọi ứng viên của một sheet).
 */
type RefText = (ref: string, row: number) => string;

/** Chữ của một {f.x} / {i.x} ở một dòng, nhớ lại trong texts (dùng chung cho mọi ứng viên của một sheet). */
function refTexts(sample: SheetSample, result: DocResult, texts: Map<string, string>): RefText {
  return (ref, row) => {
    const id = `${row}|${ref}`;
    let text = texts.get(id);
    if (text === undefined) {
      const inner = cellValue(ref, row + 1, result, sample.items[row]);
      text = inner && typeof inner === 'object' && 'formula' in inner ? '' : showCell(inner);
      texts.set(id, text);
    }
    return text;
  };
}

/** Ô cột "value" ở một dòng (tpl ghép bằng chữ đã nhớ). */
function candidateCell(value: string, row: number, sample: SheetSample, result: DocResult, refText: RefText): DocCell {
  return value.startsWith('tpl:')
    ? value.slice(4).replace(/\{(stt|file|[fi]\.[A-Za-z0-9_]+)\}/g, (_, ref: string) => refText(ref, row))
    : cellValue(value, row + 1, result, sample.items[row]);
}

function columnMatches(value: string, sample: SheetSample, expected: (string | number | null)[], result: DocResult, refText: RefText) {
  for (let row = 0; row < expected.length; row += 1) {
    if (!sameCell(expected[row], candidateCell(value, row, sample, result, refText))) return false;
  }
  return true;
}

/** Số ô mà chữ ghép ra trùng ĐÚNG ô Excel mẫu (giữ dấu câu, chỉ bỏ qua dấu cách thừa) — để chọn " ~ " thay vì " - " khi ô ghi "A-1 ~ B-2". */
function exactCells(value: string, sample: SheetSample, expected: (string | number | null)[], result: DocResult, refText: RefText) {
  const tidy = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
  let count = 0;
  expected.forEach((cell, row) => {
    if (typeof cell !== 'string' || !cell.trim()) return;
    const got = candidateCell(value, row, sample, result, refText);
    if (typeof got === 'string' && tidy(got) === tidy(cell)) count += 1;
  });
  return count;
}

/** Tổng số ô lệch (không giới hạn 12 ô như danh sách lỗi) của mọi cột so được. */
function totalMismatches(rule: DocRule, result: DocResult, samples: (SheetSample | null)[]) {
  let bad = 0;
  rule.sheets.forEach((sheet, index) => {
    const sample = samples[index];
    if (!sample) return;
    for (const column of sheet.columns) {
      if (column.value === 'stt') continue;
      const expected = expectedCells(sample, column);
      if (expected) bad += columnMismatches(column.value, sample, expected, result);
    }
  });
  return bad;
}

const SEPARATORS = [' - ', ' – ', ' ~ ', ' đến ', ' / ', ' | ', ', ', ' '];
/** Tối đa bao nhiêu key được đem ghép đôi cho một cột (đủ cho mọi ô thật, chặn trường hợp xấu). */
const MAX_PARTS = 12;

/**
 * Các giá trị thử cho một cột: f.<key>, i.<key> (sheet theo dòng chi tiết), rồi "tpl:" ghép 2 key.
 * Chỉ ghép những key mà chữ của nó NẰM TRONG ô Excel mẫu ở mọi dòng (không thì ghép ra không thể khớp) —
 * trước đây thử mọi cặp key × 5 dấu nối nên mẫu nhiều key đứng trang vài giây.
 * Dấu nối: lấy đúng chữ nằm giữa 2 giá trị trong ô Excel mẫu trước, rồi mới tới các dấu hay gặp.
 */
function columnCandidates(rule: DocRule, sheet: DocSheet, current: string, expected: (string | number | null)[], refText: RefText): string[] {
  const fieldRefs = rule.fields.map((field) => `f.${field.key}`);
  const itemRefs = sheet.rows === 'item' ? (rule.items?.fields.map((field) => `i.${field.key}`) ?? []) : [];
  // Cột đang lấy i.* thì thử i.* trước (và ngược lại) — trùng giá trị thì giữ đúng loại AI định lấy.
  const singles = current.startsWith('i.') ? [...itemRefs, ...fieldRefs] : [...fieldRefs, ...itemRefs];
  const rows = expected.map((cell, row) => ({ cell, row })).filter((item): item is { cell: string; row: number } => typeof item.cell === 'string' && !!item.cell.trim());
  // Ô số / ngày / trống: ghép chữ không thể ra đúng → chỉ thử key đơn.
  if (!rows.length || rows.length < expected.filter((cell) => cell !== null && cell !== '').length) return singles.filter((value) => value !== current);
  const inside = (ref: string) => rows.every(({ cell, row }) => {
    const text = loose(refText(ref, row));
    return !!text && loose(cell).includes(text);
  });
  const parts = new Set([...itemRefs, ...fieldRefs].filter(inside).slice(0, MAX_PARTS));
  const keep = (refs: string[]) => refs.filter((ref) => parts.has(ref));
  const groups = sheet.rows === 'item'
    ? [[keep(itemRefs), keep(itemRefs)], [keep(fieldRefs), keep(fieldRefs)], [keep(itemRefs), keep(fieldRefs)], [keep(fieldRefs), keep(itemRefs)]]
    : [[keep(fieldRefs), keep(fieldRefs)]];
  const first = rows[0];
  const templates: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => { if (!seen.has(value)) { seen.add(value); templates.push(value); } };
  for (const [left, right] of groups) {
    for (const a of left) {
      for (const b of right) {
        if (a === b) continue;
        // Chữ nằm giữa 2 giá trị trong ô Excel mẫu (vd "A-1 ~ B-2" → " ~ "); a phải đứng trước b.
        const textA = refText(a, first.row);
        const textB = refText(b, first.row);
        const at = first.cell.indexOf(textA);
        const bt = at >= 0 ? first.cell.indexOf(textB, at + textA.length) : -1;
        if (at < 0 && loose(first.cell).indexOf(loose(textA)) > loose(first.cell).lastIndexOf(loose(textB))) continue;
        const between = bt >= 0 ? first.cell.slice(at + textA.length, bt) : '';
        const separators = [...(between && between.length <= 8 && !/[{}]/.test(between) ? [between] : []), ...SEPARATORS.filter((sep) => first.cell.includes(sep)), ...SEPARATORS];
        for (const sep of separators) push(`tpl:{${a}}${sep}{${b}}`);
      }
    }
  }
  return [...singles, ...templates].filter((value) => value !== current);
}

/**
 * Web tự sửa những lỗi AI hay mắc, không tốn lượt AI:
 * a. quên checks → thêm đối chiếu "cộng cột số của dòng chi tiết = số in trên giấy tờ" nếu PDF mẫu khớp đúng như vậy;
 * b. cột lệch Excel mẫu / lấy key không có → thử f.<key>, i.<key>, "tpl:{x} - {y}"… (chỉ ghép key có chữ nằm trong ô Excel mẫu,
 *    dấu nối trùng đúng ô Excel mẫu được ưu tiên), nhận giá trị làm cột khớp hẳn Excel mẫu; tối đa AUTOFIX_BUDGET_MS cho bước này.
 * Trước đó (0) bỏ số dòng "Dn: " của lời nhắc nếu AI chép nhầm vào regex.
 * Không bao giờ làm mẫu tệ hơn: chỉ nhận khi số lỗi checkDocSample giảm (tính cả các ô bị giới hạn không liệt kê).
 */
/** Khối lượng việc của một lần autoFix (không phụ thuộc tốc độ máy): số lần chạy thử cả mẫu, số lần so một cột với Excel mẫu. */
export interface AutoFixWork { checks: number; columnTries: number }

export function autoFixDocRule(doc: PdfDoc, rule: DocRule, excel: ExcelSample[]): { rule: DocRule; fixes: string[]; work: AutoFixWork } {
  const work: AutoFixWork = { checks: 0, columnTries: 0 };
  const checkDocSample = (...args: Parameters<typeof checkSample>) => { work.checks += 1; return checkSample(...args); };
  const original = checkDocSample(doc, rule, excel).length;
  let current = rule;
  let problems = original;
  const fixes: string[] = [];

  // 0. AI chép số dòng "D14: " của lời nhắc vào regex → bỏ đi (văn bản thật không có số dòng).
  const stripped = stripLineNumbers(current);
  if (stripped.changed.length) {
    const count = checkDocSample(doc, stripped.rule, excel).length;
    if (count < problems) {
      current = stripped.rule; problems = count;
      fixes.push(`bỏ số dòng "Dn: " chép nhầm vào regex của ${stripped.changed.join(', ')}`);
    }
  }

  const result = readDoc(doc, current);
  if (result.skipped) return fixes.length ? { rule: cleanDocRule(current), fixes, work } : { rule, fixes, work };

  // a. Thêm checks.
  const numberItems = rule.items?.fields.filter((field) => field.type === 'number') ?? [];
  const numberFields = rule.fields.filter((field) => field.type === 'number');
  if (rule.items && !rule.checks.length && numberItems.length && numberFields.length && result.items.length) {
    let best: { item: DocItemField; field: DocField; total: number; diff: number } | null = null;
    for (const item of numberItems) {
      const total = result.items.reduce((sum, row) => sum + (typeof row[item.key] === 'number' ? (row[item.key] as number) : 0), 0);
      for (const field of numberFields) {
        const value = result.fields[field.key];
        if (typeof value !== 'number' || value === 0) continue;
        const diff = Math.abs(total - value);
        if (diff <= Math.max(5, Math.abs(value) * 1e-6) && (!best || diff < best.diff)) best = { item, field, total, diff };
      }
    }
    if (best) {
      const next = cleanDocRule({ ...current, checks: [{ item: best.item.key, field: best.field.key, tolerance: 5 }] });
      const count = checkDocSample(doc, next, excel).length;
      if (count < problems) {
        current = next; problems = count;
        fixes.push(`thêm đối chiếu: cộng "${best.item.label}" các dòng (${best.total.toLocaleString('vi-VN')}) = "${best.field.label}" in trên giấy tờ`);
      }
    }
  }

  // b. Sửa cột lệch Excel mẫu (có ngân sách thời gian: hết giờ thì giữ các chỗ đã sửa, không thử thêm).
  const deadline = Date.now() + AUTOFIX_BUDGET_MS;
  const samples = sheetSamples(current, result, excel);
  let mismatches = totalMismatches(current, result, samples);
  current.sheets.forEach((sheet, sheetIndex) => {
    const sample = samples[sheetIndex];
    if (!sample) return;
    const refText = refTexts(sample, result, new Map<string, string>());
    sheet.columns.forEach((column, columnIndex) => {
      if (Date.now() > deadline) return;
      const value = current.sheets[sheetIndex].columns[columnIndex].value;
      if (value === 'stt' || value.startsWith('=') || value.startsWith('text:')) return;
      const expected = expectedCells(sample, column);
      if (!expected || !expected.some((cell) => cell !== null && cell !== '')) return;
      if (!columnMismatches(value, sample, expected, result)) return;
      // Lọc nhanh: chỉ giữ giá trị làm cột khớp hẳn Excel mẫu, rồi mới chạy so đầy đủ.
      const matching: string[] = [];
      const candidates = columnCandidates(current, sheet, value, expected, refText);
      for (let index = 0; index < candidates.length; index += 1) {
        work.columnTries += 1;
        if (columnMatches(candidates[index], sample, expected, result, refText)) matching.push(candidates[index]);
        if (matching.length >= 5 || (index % 200 === 199 && Date.now() > deadline)) break;
      }
      // Mọi ứng viên ở đây đều làm cột khớp hẳn Excel mẫu (so lỏng); ưu tiên chữ ghép ra trùng ĐÚNG ô Excel mẫu (giữ dấu câu),
      // rồi theo thứ tự thử. Chỉ chạy so đầy đủ (tốn thời gian) tới ứng viên đầu tiên làm mẫu tốt hơn.
      const ranked = matching
        .map((candidate, order) => ({ candidate, order, exact: exactCells(candidate, sample, expected, result, refText) }))
        .sort((a, b) => b.exact - a.exact || a.order - b.order);
      let chosen: { rule: DocRule; value: string; problems: number; mismatches: number } | null = null;
      for (const { candidate } of ranked) {
        const next = cleanDocRule({
          ...current,
          sheets: current.sheets.map((item, i) => (i !== sheetIndex ? item : { ...item, columns: item.columns.map((col, j) => (j === columnIndex ? { ...col, value: candidate } : col)) })),
        });
        const count = checkDocSample(doc, next, excel).length;
        const cells = totalMismatches(next, result, samples);
        if (count < problems || (count === problems && cells < mismatches)) { chosen = { rule: next, value: candidate, problems: count, mismatches: cells }; break; }
      }
      if (chosen) {
        current = chosen.rule; problems = chosen.problems; mismatches = chosen.mismatches;
        fixes.push(`cột "${column.header}" (sheet "${sheet.name}") đổi "${value || '(trống)'}" → "${chosen.value}"`);
      }
    });
  });

  // Tổng số lỗi phải giảm thật; không thì giữ nguyên mẫu.
  if (!fixes.length || problems >= original) return { rule, fixes: [], work };
  return { rule: cleanDocRule(current), fixes, work };
}
