/**
 * Đọc phiếu xuất kho từ CHỮ trong file PDF (không gọi AI) theo "mẫu đọc" riêng của từng công ty.
 * Mẫu đọc (FormRule) chỉ ghi nhãn chữ (vd "Số:", "Họ và tên:") và tiêu đề cột bảng — không ghi tọa độ —
 * nên phiếu dài / ngắn, nhiều trang, tên hàng xuống dòng đều đọc được.
 * File này không phụ thuộc pdf.js (bài thử chạy bằng Node): xem pdfText.ts cho phần lấy chữ trên trình duyệt.
 */

/** Một mẩu chữ trong PDF. y = khoảng cách từ mép TRÊN trang tới chân chữ; page tính từ 0. */
export interface PdfItem { text: string; x: number; y: number; w: number; h: number; page: number }
/** items giữ đúng thứ tự vẽ trong file. */
/** folder: thư mục con chứa file (khi kéo cả thư mục vào), vd "Tháng 1/Cửa hàng 1". */
export interface PdfDoc { name: string; pages: { width: number; height: number }[]; items: PdfItem[]; folder?: string }

export const FIELD_KEYS = ['soPhieu', 'ngay', 'maKhach', 'tenKhach', 'noiDung', 'kho', 'donVi', 'diaChi', 'dienThoai', 'tongTienChu', 'chungTuGoc'] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
export const FIELD_NAMES: Record<FieldKey, string> = {
  soPhieu: 'Số phiếu',
  ngay: 'Ngày phiếu',
  maKhach: 'Mã khách hàng',
  tenKhach: 'Khách hàng / người nhận',
  noiDung: 'Nội dung / lý do xuất',
  kho: 'Xuất tại kho',
  donVi: 'Đơn vị (tên công ty)',
  diaChi: 'Địa chỉ',
  dienThoai: 'Điện thoại',
  tongTienChu: 'Tổng tiền bằng chữ',
  chungTuGoc: 'Số chứng từ gốc kèm theo',
};

export const COLUMN_KEYS = ['stt', 'ten', 'ma', 'dvt', 'donGia', 'soLuong', 'chietKhau', 'thanhTien', 'bo'] as const;
export type ColumnKey = (typeof COLUMN_KEYS)[number];
export const COLUMN_NAMES: Record<ColumnKey, string> = {
  stt: 'TT',
  ten: 'Tên vật tư, hàng hóa',
  ma: 'Mã hiệu',
  dvt: 'ĐVT',
  donGia: 'Đơn giá',
  soLuong: 'Số lượng',
  chietKhau: 'K.Mại / chiết khấu',
  thanhTien: 'Thành tiền',
  bo: '(bỏ qua cột này)',
};
const NUMERIC: ColumnKey[] = ['stt', 'donGia', 'soLuong', 'chietKhau', 'thanhTien'];

/** Cách lấy một thông tin đầu phiếu: chữ đứng sau `label` (tới hết dòng, hoặc tới chữ `until`). */
export interface FieldRule {
  label: string;
  /** Giá trị dừng trước chữ này (cùng dòng hoặc tối đa 2 dòng dưới — tên dài xuống dòng). */
  until?: string;
  /** Chỉ tìm nhãn nằm sau chữ này (vd ngày phiếu nằm sau "PHIẾU XUẤT KHO", tránh "Ngày in"). */
  after?: string;
  /** Biểu thức chính quy lọc giá trị (nhóm 1 nếu có); không khớp thì tìm chỗ khác. */
  pattern?: string;
}
export interface ColumnRule { header: string; field: ColumnKey }
export interface FormRule {
  version: 1;
  /** Tiêu đề in trên mỗi phiếu (vd "PHIẾU XUẤT KHO"): một file có nhiều phiếu thì tách tại trang có chữ này. */
  title: string;
  fields: Partial<Record<FieldKey, FieldRule>>;
  /** Tiêu đề các cột bảng hàng, trái → phải, chép đúng chữ in trên phiếu. */
  columns: ColumnRule[];
  /** Chữ ở dòng cộng cuối bảng (vd "Cộng"): bảng dừng tại đây, số ở dòng này dùng để đối chiếu. */
  tableEnd: string[];
  /** Dấu thập phân trong số in trên phiếu. */
  decimal: '.' | ',';
  /** Chữ / biểu thức chính quy cần bỏ qua (đầu trang, chân trang…). */
  ignore: string[];
  /** Bố cục file Excel xuất ra của công ty này. Không có thì dùng bố cục mặc định. */
  excel?: ExcelLayout;
}

/** Giá trị một cột của sheet tổng hợp (khớp backend stock-issue.types.ts EXCEL_VALUES). */
export const EXCEL_VALUES = ['stt', ...FIELD_KEYS, 'sttDong', 'ten', 'ma', 'dvt', 'donGia', 'soLuong', 'chietKhau', 'thanhTien', 'tinhTien', 'trong'] as const;
export type ExcelValue = (typeof EXCEL_VALUES)[number];
export const EXCEL_VALUE_NAMES: Record<ExcelValue, string> = {
  stt: 'STT chạy 1, 2, 3…',
  ...Object.fromEntries(FIELD_KEYS.map((key) => [key, FIELD_NAMES[key]])) as Record<FieldKey, string>,
  sttDong: 'STT in trên phiếu',
  ten: 'Tên vật tư, hàng hóa',
  ma: 'Mã hiệu',
  dvt: 'ĐVT',
  donGia: 'Đơn giá',
  soLuong: 'Số lượng',
  chietKhau: 'K.Mại / chiết khấu',
  thanhTien: 'Thành tiền in trên phiếu',
  tinhTien: 'Thành tiền = Đơn giá × SL − CK (công thức)',
  trong: '(để trống)',
};
export interface ExcelColumn { header: string; value: ExcelValue; width?: number }
export interface ExcelLayout { title: string; sheetName: string; perSlipSheets: boolean; columns: ExcelColumn[] }

/** Bố cục mặc định = file mẫu Phieu_Xuat_Kho_Nha_Khoa_Truong_Son.xlsx. */
export const DEFAULT_EXCEL: ExcelLayout = {
  title: 'BẢNG TỔNG HỢP CHI TIẾT PHIẾU XUẤT KHO',
  sheetName: 'Tong_hop_xuat_kho',
  perSlipSheets: true,
  columns: [
    { header: 'STT', value: 'stt', width: 6 },
    { header: 'Số phiếu', value: 'soPhieu', width: 16 },
    { header: 'Ngày phiếu', value: 'ngay', width: 13 },
    { header: 'Mã KH', value: 'maKhach', width: 11 },
    { header: 'Khách hàng', value: 'tenKhach', width: 20 },
    { header: 'Mã hiệu', value: 'ma', width: 15 },
    { header: 'Tên vật tư, hàng hóa', value: 'ten', width: 50 },
    { header: 'ĐVT', value: 'dvt', width: 9 },
    { header: 'Đơn giá', value: 'donGia', width: 12 },
    { header: 'Số lượng', value: 'soLuong', width: 12 },
    { header: 'Thành tiền', value: 'tinhTien', width: 14 },
  ],
};

/** Làm sạch bố cục Excel (từ Gemini / người sửa). Không có cột hợp lệ nào → undefined (dùng mặc định). */
export function cleanLayout(raw: unknown): ExcelLayout | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max).trim() : '');
  const columns = (Array.isArray(source.columns) ? source.columns : [])
    .map((column) => (column && typeof column === 'object' ? column : {}) as Record<string, unknown>)
    .filter((column) => (EXCEL_VALUES as readonly string[]).includes(String(column.value)))
    .map((column) => {
      const width = Number(column.width);
      const item: ExcelColumn = { header: text(column.header, 100) || EXCEL_VALUE_NAMES[column.value as ExcelValue], value: column.value as ExcelValue };
      if (Number.isFinite(width) && width >= 3 && width <= 120) item.width = Math.round(width);
      return item;
    })
    .slice(0, 40);
  if (!columns.length) return undefined;
  return { title: text(source.title, 200), sheetName: text(source.sheetName, 31) || DEFAULT_EXCEL.sheetName, perSlipSheets: source.perSlipSheets !== false, columns };
}

export interface IssueLine {
  stt: number | null;
  ten: string;
  ma: string;
  dvt: string;
  donGia: number | null;
  soLuong: number | null;
  chietKhau: number | null;
  thanhTien: number | null;
}
export interface FoundField { label: string; value: string }
export interface IssueSlip {
  file: string;
  /** Trang bắt đầu của phiếu trong file (tính từ 1). */
  page: number;
  soPhieu: string;
  /** dd/mm/yyyy */
  ngay: string;
  fields: Partial<Record<FieldKey, FoundField>>;
  mauSo: string;
  banHanh: string;
  ngayIn: string;
  /** Dòng nơi ký, vd "Nghệ An, ngày 14 tháng 11 năm 2026". */
  noiKy: string;
  lines: IssueLine[];
  /** Số in ở dòng cộng cuối bảng (để đối chiếu). */
  total: { soLuong: number | null; chietKhau: number | null; thanhTien: number | null } | null;
  warnings: string[];
}

// ---------------------------------------------------------------- chữ

const squash = (text: string) => text.normalize('NFC').replace(/[   ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Một số phần mềm in chữ Đ bằng chữ Ð (Ai-xơ-len, U+00D0) trông y hệt: đổi về Đ để mã hàng khớp danh mục. */
const fixChars = (text: string) => text.replace(/Ð/g, 'Đ').replace(/ð/g, 'đ');
const fold = (text: string) => squash(text).toLowerCase();
const pad2 = (value: number) => String(value).padStart(2, '0');

/** Biểu thức chính quy do người / AI nhập: sai cú pháp thì coi như chữ thường. */
export function safeRegex(source: string, flags = 'iu'): RegExp | null {
  const text = (source || '').trim();
  if (!text) return null;
  try {
    return new RegExp(text, flags);
  } catch {
    return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  }
}

/** "14 tháng 11 năm 2026", "14/11/2026", "2026-11-14" ở ĐẦU chuỗi → "14/11/2026". */
export function parseDate(value: string): string | null {
  const text = squash(value);
  let match = text.match(/^(?:ngày\s*)?(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/iu) || text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (!match) {
    const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) match = [iso[0], iso[3], iso[2], iso[1]] as unknown as RegExpMatchArray;
  }
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (day < 1 || day > 31 || month < 1 || month > 12 || year < 1990 || year > 2100) return null;
  return `${pad2(day)}/${pad2(month)}/${year}`;
}

/**
 * Số in trên phiếu → number. `decimal` là dấu thập phân của mẫu; số chỉ có MỘT dấu mà sau dấu không đúng 3 chữ số
 * (vd 0.1, 648.33, 1,5) thì dấu đó chắc chắn là thập phân, bất kể mẫu ghi gì. "x", "-" → null.
 */
export function parseNumber(raw: string, decimal: '.' | ','): number | null {
  let text = (raw || '').replace(/\s/g, '');
  if (!text || /^[x\-–—]$/i.test(text)) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
  if (text.startsWith('-')) { negative = true; text = text.slice(1); }
  if (text.endsWith('-')) { negative = true; text = text.slice(0, -1); }
  if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return null;
  const dots = (text.match(/\./g) || []).length;
  const commas = (text.match(/,/g) || []).length;
  let dec: '.' | ',' | '' = '';
  if (dots && commas) dec = text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ',';
  else if (dots === 1 || commas === 1) {
    const sep = dots ? '.' : ',';
    const after = text.length - text.indexOf(sep) - 1;
    dec = after === 3 ? (decimal === sep ? sep : '') : sep;
  }
  const thousands = dec === '.' ? ',' : dec === ',' ? '.' : /[.,]/;
  let plain = text.split(thousands).join('');
  if (dec) plain = plain.replace(dec, '.');
  if (!/^\d+(\.\d+)?$/.test(plain)) return null;
  const value = Number(plain);
  return negative ? -value : value;
}

// ---------------------------------------------------------------- chuẩn bị mẩu chữ

/** Đầu / chân trang trình duyệt tự in khi "In → Lưu PDF" (about:blank, giờ in, số trang). */
const BROWSER_MARGIN = [
  /^about:blank$/i,
  /^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM|SA|CH)?\s+\d{1,2}\/\d{1,2}\/\d{2,4}$/i,
  /^\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM|SA|CH)?$/i,
  /^(trang\s*)?\d+\s*\/\s*\d+$/i,
  /^(https?|file|blob):\/\//i,
];

/** Mẩu chữ đã làm sạch; order = vị trí trong thứ tự vẽ của file. */
type Item = PdfItem & { order: number };

/** Hai mẩu cùng hàng sát nhau (vd "Model A3" + ";") thì ghép liền, cách xa mới chèn dấu cách. */
const joiner = (prev: PdfItem, next: PdfItem) => (next.x - (prev.x + prev.w) > Math.max(1, Math.min(prev.h || 9, next.h || 9) * 0.15) ? ' ' : '');

function prepare(doc: PdfDoc, rule: Pick<FormRule, 'ignore'>): Item[] {
  const ignore = (rule.ignore || []).map((source) => safeRegex(source)).filter((re): re is RegExp => !!re);
  return doc.items
    .map((item, order) => ({ ...item, text: fixChars(squash(item.text)), order }))
    .filter((item) => {
      if (!item.text) return false;
      const height = doc.pages[item.page]?.height || 842;
      const edge = Math.max(36, height * 0.05);
      if ((item.y < edge || item.y > height - edge) && BROWSER_MARGIN.some((re) => re.test(item.text))) return false;
      return !ignore.some((re) => re.test(item.text));
    });
}

interface Line { text: string; items: PdfItem[]; page: number; y: number }

/** Ghép các mẩu chữ liền nhau trong thứ tự vẽ, cùng hàng, thành dòng (giống đọc thường). */
function toLines(items: PdfItem[]): Line[] {
  const lines: (Line & { right: number; h: number })[] = [];
  let current: (Line & { right: number; h: number }) | null = null;
  for (const item of items) {
    const tolerance = Math.max(2, Math.min(item.h || 9, current?.h || 9) * 0.5);
    if (current && current.page === item.page && Math.abs(item.y - current.y) <= tolerance && item.x >= current.right - 2) {
      current.text += joiner(current.items[current.items.length - 1], item) + item.text;
      current.items.push(item);
      current.right = item.x + item.w;
    } else {
      current = { text: item.text, items: [item], page: item.page, y: item.y, right: item.x + item.w, h: item.h };
      lines.push(current);
    }
  }
  return lines;
}

// ---------------------------------------------------------------- thông tin đầu phiếu

function findField(lines: Line[], key: FieldKey, rule: FieldRule | undefined): FoundField | null {
  const label = squash(rule?.label || '');
  if (!rule || !label) return null;
  const text = lines.map((line) => line.text).join('\n');
  const lower = text.toLowerCase();
  const lowerLabel = label.toLowerCase();
  let from = 0;
  if (rule.after?.trim()) {
    const after = fold(rule.after);
    const at = lower.indexOf(after);
    if (at >= 0) from = at + after.length;
  }
  const hits: number[] = [];
  for (let at = lower.indexOf(lowerLabel, from); at >= 0; at = lower.indexOf(lowerLabel, at + 1)) hits.push(at);
  // Ưu tiên nhãn đứng đầu dòng và đúng chữ hoa / thường ("Số:" chứ không phải "TT số:").
  const rank = (at: number) => (at === 0 || text[at - 1] === '\n' ? 0 : 2) + (text.startsWith(label, at) ? 0 : 1);
  hits.sort((a, b) => rank(a) - rank(b) || a - b);
  const pattern = rule.pattern?.trim() ? safeRegex(rule.pattern) : null;
  const until = rule.until?.trim() ? fold(rule.until) : '';
  for (const at of hits) {
    const rest = text.slice(at + label.length);
    let value = rest.split('\n')[0];
    if (until) {
      const window = rest.split('\n').slice(0, 3).join('\n');
      const stop = window.toLowerCase().indexOf(until);
      if (stop >= 0) value = window.slice(0, stop);
    }
    value = squash(value).replace(/^[:：\-–]\s*/, '').trim();
    if (pattern) {
      const match = value.match(pattern);
      if (!match) continue;
      value = (match[1] ?? match[0]).trim();
    }
    if (key === 'ngay' && !parseDate(value)) continue;
    if (!value && key !== 'chungTuGoc' && key !== 'tongTienChu') continue;
    return { label: text.slice(at, at + label.length), value };
  }
  return null;
}

const DATE_WORDS = /ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/iu;

function extras(lines: Line[]) {
  const text = lines.map((line) => line.text).join('\n');
  // Không dùng \b: với chữ có dấu ("số") \b của JavaScript không nhận ra ranh giới từ.
  const mauSo = lines.find((line) => /^Mẫu số(?=\s|$)/iu.test(line.text))?.text || '';
  let banHanh = '';
  const ban = text.search(/\(\s*Ban hành/iu);
  if (ban >= 0) {
    const window = text.slice(ban).split('\n').slice(0, 3).join('\n');
    const close = window.indexOf(')');
    banHanh = squash(close >= 0 ? window.slice(0, close + 1) : window.split('\n')[0]);
  }
  const ngayIn = text.match(/Ngày in:?\s*(\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:\d{2})?)/iu)?.[1] || '';
  const noiKy = lines.find((line) => /^[^,\n]{2,40},\s*ngày\s*\d{1,2}\s*tháng\s*\d{1,2}\s*năm\s*\d{4}/iu.test(line.text))?.text || '';
  return { mauSo, banHanh, ngayIn, noiKy: noiKy ? squash(noiKy.match(/^[^,\n]{2,40},\s*ngày\s*\d{1,2}\s*tháng\s*\d{1,2}\s*năm\s*\d{4}/iu)?.[0] || noiKy) : '' };
}

// ---------------------------------------------------------------- bảng hàng

interface Span { key: ColumnKey; left: number; right: number; top: number; bottom: number; page: number; items: PdfItem[] }

const center = (item: { x: number; w: number }) => item.x + item.w / 2;

/** Các cách đọc tiêu đề cột: một mẩu chữ, hoặc 2–3 mẩu chồng nhau (tiêu đề xuống dòng: "Thành" / "tiền"). */
function headerCandidates(items: PdfItem[]) {
  const list: { text: string; items: PdfItem[] }[] = [];
  for (const item of items) {
    const stack = [item];
    list.push({ text: fold(item.text), items: [item] });
    for (let depth = 0; depth < 2; depth += 1) {
      const last = stack[stack.length - 1];
      const below = items
        .filter((other) => other.page === last.page && other.y > last.y + 0.5 && other.y - last.y <= Math.max(last.h, 6) * 1.8 && Math.abs(center(other) - center(last)) <= Math.max(15, last.w / 2))
        .sort((a, b) => a.y - b.y)[0];
      if (!below) break;
      stack.push(below);
      list.push({ text: fold(stack.map((part) => part.text).join(' ')), items: [...stack] });
    }
  }
  return list;
}

function findHeader(items: PdfItem[], columns: ColumnRule[]): Span[] | null {
  const wanted = columns.map((column) => fold(column.header));
  if (!wanted.some(Boolean)) return null;
  const candidates = headerCandidates(items);
  const matches = wanted.map((header) => (header ? candidates.filter((candidate) => candidate.text === header || (candidate.text.startsWith(header) && candidate.text.length <= header.length + 25)) : []));
  let best: { spans: Span[]; score: number } | null = null;
  for (const seeds of matches) {
    for (const seed of seeds) {
      const page = seed.items[0].page;
      const y = seed.items[0].y;
      const spans: Span[] = [];
      let lastLeft = -Infinity;
      columns.forEach((column, index) => {
        const options = matches[index]
          .filter((option) => option.items[0].page === page && Math.abs(option.items[0].y - y) <= 30)
          .sort((a, b) => Math.abs(a.items[0].y - y) - Math.abs(b.items[0].y - y));
        const chosen = options.find((option) => Math.min(...option.items.map((part) => part.x)) > lastLeft);
        if (!chosen) return;
        const left = Math.min(...chosen.items.map((part) => part.x));
        lastLeft = left;
        spans.push({
          key: column.field,
          left,
          right: Math.max(...chosen.items.map((part) => part.x + part.w)),
          top: Math.min(...chosen.items.map((part) => part.y)),
          bottom: Math.max(...chosen.items.map((part) => part.y)),
          page,
          items: chosen.items,
        });
      });
      const spread = Math.max(...spans.map((span) => span.top)) - Math.min(...spans.map((span) => span.top));
      const score = spans.length * 1000 - spread;
      if (!best || score > best.score) best = { spans, score };
    }
  }
  const need = Math.max(2, Math.ceil(columns.filter((column) => column.header.trim()).length * 0.5));
  return best && best.spans.length >= need ? best.spans : null;
}

const gap = (a: { left: number; right: number }, b: { left: number; right: number }) => Math.max(0, b.left - a.right, a.left - b.right);
const overlap = (a: { left: number; right: number }, b: { left: number; right: number }) => Math.min(a.right, b.right) - Math.max(a.left, b.left);
const boxOf = (item: PdfItem) => ({ left: item.x, right: item.x + item.w });

function nearestSpan(item: PdfItem, spans: Span[]) {
  let best = spans[0];
  for (const span of spans) {
    const d = gap(boxOf(item), span);
    const bestD = gap(boxOf(item), best);
    if (d < bestD || (d === bestD && overlap(boxOf(item), span) > overlap(boxOf(item), best))) best = span;
  }
  return best;
}

const isInteger = (text: string) => /^\d{1,4}\.?$/.test(text);
const isNumberLike = (text: string) => /^[(\-]?[\d.,\s]+[)\-]?$/.test(text) && /\d/.test(text);
const isPlaceholder = (text: string) => /^[x\-–—]$/i.test(text);

interface Cell { items: PdfItem[]; left: number; right: number; text: string }

function cellOf(items: PdfItem[]): Cell {
  // Ô bị ngắt sang trang sau: phần ở trang sau đứng sau.
  const sorted = [...items].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const rows: PdfItem[][] = [];
  for (const item of sorted) {
    const last = rows[rows.length - 1];
    if (last && last[0].page === item.page && Math.abs(last[0].y - item.y) <= 2) last.push(item);
    else rows.push([item]);
  }
  const joinRow = (row: PdfItem[]) => row.sort((a, b) => a.x - b.x).reduce((text, item, index) => text + (index ? joiner(row[index - 1], item) : '') + item.text, '');
  return {
    items,
    left: Math.min(...items.map((item) => item.x)),
    right: Math.max(...items.map((item) => item.x + item.w)),
    text: squash(rows.map(joinRow).join(' ')),
  };
}

/** Xếp các ô của một dòng vào cột theo thứ tự trái → phải, ô nào gần tiêu đề cột nào nhất (cho phép thiếu ô). */
function assignCells(cells: Cell[], spans: Span[]): Map<ColumnKey, string[]> {
  const sorted = [...cells].sort((a, b) => a.left - b.left);
  const n = sorted.length;
  const m = spans.length;
  const cost = (cell: Cell, span: Span) => {
    let value = gap(cell, span);
    if (NUMERIC.includes(span.key) && !isNumberLike(cell.text) && !isPlaceholder(cell.text)) value += 40;
    if (span.key === 'stt' && !isInteger(cell.text)) value += 40;
    return value;
  };
  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = Array.from({ length: n }, () => new Array(m).fill(INF));
  const from: number[][] = Array.from({ length: n }, () => new Array(m).fill(-1));
  for (let j = 0; j < m; j += 1) dp[0][j] = cost(sorted[0], spans[j]);
  for (let i = 1; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      const own = cost(sorted[i], spans[j]);
      for (let k = 0; k <= j; k += 1) {
        if (dp[i - 1][k] === INF) continue;
        const repeat = k === j ? (spans[j].key === 'ten' ? 0 : 15) : 0;
        const total = dp[i - 1][k] + own + repeat;
        if (total < dp[i][j]) { dp[i][j] = total; from[i][j] = k; }
      }
    }
  }
  const result = new Map<ColumnKey, string[]>();
  if (!n) return result;
  let j = dp[n - 1].indexOf(Math.min(...dp[n - 1]));
  for (let i = n - 1; i >= 0; i -= 1) {
    const key = spans[j].key;
    result.set(key, [sorted[i].text, ...(result.get(key) || [])]);
    j = from[i][j];
  }
  return result;
}

interface TableResult {
  lines: IssueLine[];
  total: IssueSlip['total'];
  foundHeader: boolean;
  foundEnd: boolean;
  missingHeaders: string[];
}

function readTable(items: Item[], rule: FormRule): TableResult {
  const empty: TableResult = { lines: [], total: null, foundHeader: false, foundEnd: false, missingHeaders: [] };
  const columns = rule.columns.filter((column) => column.header.trim());
  if (!columns.length) return empty;
  const spans = findHeader(items, columns);
  if (!spans) return empty;
  const missingHeaders = columns.filter((column) => !spans.some((span) => span.key === column.field && fold(span.items.map((i) => i.text).join(' ')).startsWith(fold(column.header)))).map((column) => column.header);
  const headerPage = spans[0].page;
  const headerBottom = Math.max(...spans.map((span) => span.bottom));
  const headerItems = new Set(spans.flatMap((span) => span.items));

  // Trang sau có in lại dòng tiêu đề thì bỏ phần tiêu đề đó.
  const pageTop = new Map<number, number>();
  for (const page of [...new Set(items.map((item) => item.page))].filter((page) => page > headerPage)) {
    const again = findHeader(items.filter((item) => item.page === page), columns);
    if (again && again.length >= spans.length - 1) {
      pageTop.set(page, Math.max(...again.map((span) => span.bottom)));
      again.forEach((span) => span.items.forEach((item) => headerItems.add(item)));
    }
  }

  const body = items
    .filter((item) => !headerItems.has(item) && (item.page > headerPage || (item.page === headerPage && item.y > headerBottom + 0.5)) && item.y > (pageTop.get(item.page) ?? -1))
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);

  const ends = (rule.tableEnd || []).map(fold).filter(Boolean);
  const stopLabels = [rule.fields.tongTienChu?.label, rule.fields.chungTuGoc?.label].map((label) => fold(label || '')).filter(Boolean);
  let endItem: Item | null = null;
  let stopAt = body.length;
  for (let index = 0; index < body.length; index += 1) {
    const text = fold(body[index].text);
    if (ends.some((end) => text === end || text === `${end}:`)) { endItem = body[index]; stopAt = index; break; }
    if (stopLabels.some((label) => text.startsWith(label))) { stopAt = index; break; }
  }
  const sameRowAsEnd = (item: PdfItem) => !!endItem && item.page === endItem.page && Math.abs(item.y - endItem.y) <= Math.max(3, endItem.h * 0.6);
  const data = body.slice(0, stopAt).filter((item) => !sameRowAsEnd(item));

  // Dòng của bảng: neo theo số TT (không có cột TT thì theo cột số lượng).
  const anchorKey: ColumnKey = spans.some((span) => span.key === 'stt') ? 'stt' : 'soLuong';
  const anchorSpan = spans.find((span) => span.key === anchorKey);
  const anchors: Item[] = [];
  if (anchorSpan) {
    for (const item of data) {
      if (nearestSpan(item, spans) !== anchorSpan) continue;
      if (anchorKey === 'stt' ? !isInteger(item.text) : parseNumber(item.text, rule.decimal) === null) continue;
      if (anchors.some((anchor) => anchor.page === item.page && Math.abs(anchor.y - item.y) <= 2)) continue;
      anchors.push(item);
    }
  }
  anchors.sort((a, b) => a.page - b.page || a.y - b.y);
  if (!anchors.length) return { ...empty, foundHeader: true, foundEnd: !!endItem, missingHeaders };

  const rowCells = (rowItems: PdfItem[]) => {
    // Trong một dòng: gom các mẩu chồng nhau cùng cột thành một ô.
    const groups: PdfItem[][] = [];
    for (const item of [...rowItems].sort((a, b) => a.x - b.x)) {
      const target = groups.find((group) => nearestSpan(group[0], spans) === nearestSpan(item, spans) && group.some((other) => overlap(boxOf(other), boxOf(item)) >= -1));
      if (target) target.push(item);
      else groups.push([item]);
    }
    return groups.map(cellOf);
  };
  const rowsItems = chooseRows(data, anchors, spans, rowCells);

  const toLine = (values: Map<ColumnKey, string[]>): IssueLine => {
    const text = (key: ColumnKey) => squash((values.get(key) || []).join(' '));
    const number = (key: ColumnKey) => parseNumber(text(key), rule.decimal);
    const stt = text('stt');
    return {
      stt: isInteger(stt) ? Number.parseInt(stt, 10) : null,
      ten: text('ten'),
      ma: text('ma'),
      dvt: text('dvt'),
      donGia: number('donGia'),
      soLuong: number('soLuong'),
      chietKhau: number('chietKhau'),
      thanhTien: number('thanhTien'),
    };
  };
  const lines = rowsItems
    .filter((rowItems) => rowItems.length)
    .map((rowItems) => toLine(assignCells(rowCells(rowItems), spans)))
    .filter((line) => line.ten || line.ma || line.soLuong !== null);

  let total: IssueSlip['total'] = null;
  if (endItem) {
    const totalItems = body.filter((item) => sameRowAsEnd(item) && item !== endItem);
    if (totalItems.length) {
      const line = toLine(assignCells(rowCells(totalItems), spans));
      total = { soLuong: line.soLuong, chietKhau: line.chietKhau, thanhTien: line.thanhTien };
    }
  }
  return { lines, total, foundHeader: true, foundEnd: !!endItem, missingHeaders };
}

/**
 * Chia mẩu chữ của bảng vào từng dòng (mỗi dòng neo theo một số TT). Thử 2 cách rồi chọn cách khớp hơn:
 * - theo thứ tự vẽ: mẩu nằm giữa số TT này và số TT kế tiếp thuộc dòng này (đúng với PDF in từ trình duyệt,
 *   kể cả tên dài nhiều dòng sát dòng dưới, dòng bị ngắt sang trang sau);
 * - theo vị trí: khối chữ chồng nhau gần số TT nào thì thuộc dòng đó (PDF vẽ chữ không theo thứ tự dòng).
 * Cách khớp hơn = các ô trong dòng thẳng hàng với số TT hơn (căn trên, giữa hoặc dưới).
 */
function chooseRows(data: Item[], anchors: Item[], spans: Span[], rowCells: (items: PdfItem[]) => Cell[]): Item[][] {
  const misfit = (rows: Item[][]) => rows.reduce((total, rowItems, index) => {
    const anchor = anchors[index];
    if (!rowItems.some((item) => item !== anchor)) return total + 100;
    return total + rowCells(rowItems.filter((item) => item.page === anchor.page)).reduce((sum, cell) => {
      const ys = cell.items.map((item) => item.y);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      return sum + Math.min(Math.abs(top - anchor.y), Math.abs((top + bottom) / 2 - anchor.y), Math.abs(bottom - anchor.y));
    }, 0);
  }, 0);
  const stream = rowsByStream(data, anchors);
  const position = rowsByPosition(data, anchors, spans);
  if (!stream) return position;
  return misfit(stream) <= misfit(position) + 0.5 ? stream : position;
}

function rowsByStream(data: Item[], anchors: Item[]): Item[][] | null {
  // Số TT phải được vẽ theo đúng thứ tự từ trên xuống thì cách này mới dùng được.
  if (anchors.some((anchor, index) => index && anchor.order < anchors[index - 1].order)) return null;
  const rows: Item[][] = anchors.map(() => []);
  for (const item of data) {
    let index = 0;
    while (index + 1 < anchors.length && item.order >= anchors[index + 1].order) index += 1;
    rows[index].push(item);
  }
  return rows;
}

function rowsByPosition(data: Item[], anchors: Item[], spans: Span[]): Item[][] {
  // Ô nhiều dòng (tên hàng dài): các mẩu chồng nhau, cùng cột, sát nhau theo chiều dọc → một khối.
  const parent = data.map((_, index) => index);
  const root = (index: number): number => (parent[index] === index ? index : (parent[index] = root(parent[index])));
  const spanOf = data.map((item) => nearestSpan(item, spans));
  for (let i = 0; i < data.length; i += 1) {
    for (let j = i + 1; j < data.length; j += 1) {
      const a = data[i];
      const b = data[j];
      if (a.page !== b.page) continue;
      const dy = Math.abs(b.y - a.y);
      if (dy < 0.5 || dy > Math.max(a.h, b.h, 6) * 1.45) continue;
      if (spanOf[i] !== spanOf[j] || overlap(boxOf(a), boxOf(b)) < -1) continue;
      parent[root(j)] = root(i);
    }
  }
  const blocks = new Map<number, Item[]>();
  data.forEach((item, index) => blocks.set(root(index), [...(blocks.get(root(index)) || []), item]));

  const rows: Item[][] = anchors.map(() => []);
  const indexed = anchors.map((anchor, index) => ({ anchor, index }));
  const nearestAnchor = (item: Item) => {
    const onPage = indexed.filter(({ anchor }) => anchor.page === item.page);
    if (!onPage.length) {
      const before = indexed.filter(({ anchor }) => anchor.page < item.page);
      return before.length ? before[before.length - 1].index : 0;
    }
    return onPage.sort((a, b) => Math.abs(a.anchor.y - item.y) - Math.abs(b.anchor.y - item.y))[0].index;
  };
  for (const block of blocks.values()) {
    const page = block[0].page;
    const minY = Math.min(...block.map((item) => item.y));
    const maxY = Math.max(...block.map((item) => item.y));
    const slack = Math.max(...block.map((item) => item.h), 6) * 0.5;
    const inside = indexed.filter(({ anchor }) => anchor.page === page && anchor.y >= minY - slack && anchor.y <= maxY + slack);
    const onPage = indexed.filter(({ anchor }) => anchor.page === page);
    if (inside.length === 1) rows[inside[0].index].push(...block);
    else if (inside.length > 1) block.forEach((item) => rows[nearestAnchor(item)].push(item));
    else if (!onPage.length) rows[nearestAnchor(block[0])].push(...block);
    else if (page > anchors[0].page && maxY < onPage[0].anchor.y && onPage[0].index > 0) {
      // Đầu trang sau, trên số TT đầu tiên của trang: phần còn lại của dòng bị ngắt trang.
      rows[onPage[0].index - 1].push(...block);
    } else {
      const distance = (y: number) => (y < minY ? minY - y : y > maxY ? y - maxY : 0);
      rows[onPage.sort((a, b) => distance(a.anchor.y) - distance(b.anchor.y))[0].index].push(...block);
    }
  }
  return rows;
}

// ---------------------------------------------------------------- phiếu

const round = (value: number) => Math.round(value * 10000) / 10000;
const sum = (values: (number | null)[]) => round(values.reduce<number>((acc, value) => acc + (value || 0), 0));
const formatQty = (value: number) => String(round(value)).replace('.', ',');

function readSlip(file: string, page: number, items: Item[], rule: FormRule): IssueSlip {
  const lines = toLines(items);
  const fields: IssueSlip['fields'] = {};
  for (const key of FIELD_KEYS) {
    const found = findField(lines, key, rule.fields[key]);
    if (found) fields[key] = found;
  }
  let ngay = fields.ngay ? parseDate(fields.ngay.value) || '' : '';
  if (!ngay) {
    // Không có nhãn ngày trong mẫu: lấy "ngày … tháng … năm …" đầu tiên sau tiêu đề phiếu.
    const titleIndex = rule.title ? lines.findIndex((line) => fold(line.text).includes(fold(rule.title))) : -1;
    for (const line of lines.slice(Math.max(0, titleIndex))) {
      const match = line.text.match(DATE_WORDS);
      if (match) { ngay = parseDate(match[0]) || ''; break; }
    }
  }
  const table = readTable(items, rule);
  const soPhieu = fields.soPhieu?.value || '';
  const warnings: string[] = [];
  if (!soPhieu) warnings.push('Không tìm thấy số phiếu.');
  if (!ngay) warnings.push('Không tìm thấy ngày phiếu.');
  if (!table.foundHeader) warnings.push('Không tìm thấy dòng tiêu đề cột của bảng hàng.');
  else {
    if (table.missingHeaders.length) warnings.push(`Không thấy tiêu đề cột: ${table.missingHeaders.join(', ')}.`);
    if (!table.lines.length) warnings.push('Bảng hàng không có dòng nào.');
    if (!table.foundEnd && table.lines.length) warnings.push(`Không thấy dòng "${rule.tableEnd[0] || 'Cộng'}" cuối bảng — kiểm tra đã đủ dòng chưa.`);
  }
  const numbered = table.lines.map((line) => line.stt).filter((stt): stt is number => stt !== null);
  if (numbered.length && numbered.some((stt, index) => stt !== index + 1)) warnings.push(`Số TT không liền mạch (${numbered.join(', ')}).`);
  const noQty = table.lines.map((line, index) => (line.soLuong === null ? line.stt ?? index + 1 : null)).filter((value) => value !== null);
  if (noQty.length) warnings.push(`Dòng thiếu số lượng: ${noQty.join(', ')}.`);
  if (table.total?.soLuong != null && Math.abs(sum(table.lines.map((line) => line.soLuong)) - table.total.soLuong) > 0.001) {
    warnings.push(`Cộng số lượng các dòng (${formatQty(sum(table.lines.map((line) => line.soLuong)))}) khác dòng cộng in trên phiếu (${formatQty(table.total.soLuong)}).`);
  }
  if (table.total?.thanhTien != null && Math.abs(sum(table.lines.map((line) => line.thanhTien)) - table.total.thanhTien) > 1) {
    warnings.push(`Cộng thành tiền các dòng khác dòng cộng in trên phiếu (${table.total.thanhTien}).`);
  }
  return { file, page: page + 1, soPhieu, ngay, fields, ...extras(lines), lines: table.lines, total: table.total, warnings };
}

/** Đọc mọi phiếu trong một file PDF theo mẫu đọc. File có nhiều phiếu: tách tại các trang có tiêu đề phiếu. */
export function readSlips(doc: PdfDoc, rule: FormRule): IssueSlip[] {
  const items = prepare(doc, rule);
  if (!items.length) return [];
  const title = fold(rule.title || '');
  let starts = title ? [...new Set(items.filter((item) => fold(item.text) === title || fold(item.text).startsWith(title)).map((item) => item.page))].sort((a, b) => a - b) : [];
  if (!starts.length) starts = [0];
  if (starts[0] !== 0) starts[0] = 0;
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? Number.POSITIVE_INFINITY;
    return readSlip(doc.name, start, items.filter((item) => item.page >= start && item.page < end), rule);
  });
}

/** File không có chữ (ảnh scan) → không đọc theo mẫu được. */
export const hasText = (doc: PdfDoc) => doc.items.filter((item) => item.text.trim()).length >= 10;

// ---------------------------------------------------------------- tự đoán mẫu (không AI)

const HEADER_GUESS: [RegExp, ColumnKey][] = [
  [/^(stt|tt|số tt|số thứ tự)\.?$/u, 'stt'],
  [/^(mã|mã hiệu|mã số|mã hàng|mã vt|mã vật tư|mã hàng hóa|mã hàng hoá|mã sp|mã sản phẩm)\b/u, 'ma'],
  [/^(đvt|đơn vị tính|đơn vị|dvt)\.?$/u, 'dvt'],
  [/^đơn giá/u, 'donGia'],
  [/^(thực xuất|số lượng thực xuất)/u, 'soLuong'],
  [/^(yêu cầu|theo chứng từ|số lượng yêu cầu)/u, 'bo'],
  [/^(số lượng|sl|số lg)\b/u, 'soLuong'],
  [/^(k\.?\s?mại|khuyến mại|khuyến mãi|chiết khấu|ck|giảm giá)/u, 'chietKhau'],
  [/^thành tiền/u, 'thanhTien'],
  [/^(tên|nhãn hiệu|diễn giải)/u, 'ten'],
];
const FIELD_GUESS: [FieldKey, RegExp][] = [
  ['soPhieu', /^Số(\s*phiếu)?\s*:/iu],
  ['maKhach', /(Mã số|Mã KH|Mã khách hàng|Mã đối tượng)[^:\n]{0,30}:/iu],
  ['tenKhach', /(Họ và tên|Họ tên người nhận( hàng)?|Người nhận hàng|Tên khách hàng|Khách hàng)[^:\n]{0,30}:/iu],
  ['noiDung', /(Nội dung|Lý do xuất( kho)?|Diễn giải)[^:\n]{0,30}:/iu],
  ['kho', /(Xuất tại kho|Xuất kho tại|Tại kho)[^:\n]{0,30}:/iu],
  ['donVi', /^Đơn vị\s*:/iu],
  ['diaChi', /^Địa chỉ[^:\n]{0,30}:/iu],
  ['dienThoai', /^(Điện thoại|ĐT|Tel)[^:\n]{0,20}:/iu],
  ['tongTienChu', /^Tổng số tiền[^:\n]{0,40}:/iu],
  ['chungTuGoc', /^Số chứng từ gốc[^:\n]{0,30}:/iu],
];

/** Các nhãn quen thuộc trong một dòng, trái → phải (nhãn nằm lọt trong nhãn khác thì bỏ). */
function labelsIn(text: string) {
  const hits: { key: FieldKey; label: string; index: number }[] = [];
  for (const [key, re] of FIELD_GUESS) {
    if (re.source.startsWith('^')) {
      const match = text.match(re);
      if (match) hits.push({ key, label: match[0], index: 0 });
    } else {
      for (const match of text.matchAll(new RegExp(re.source, 'giu'))) hits.push({ key, label: match[0], index: match.index || 0 });
    }
  }
  hits.sort((a, b) => a.index - b.index || b.label.length - a.label.length);
  const result: typeof hits = [];
  let end = -1;
  for (const hit of hits) {
    if (hit.index < end) continue;
    result.push(hit);
    end = hit.index + hit.label.length;
  }
  return result;
}

/** Đoán mẫu đọc từ một phiếu mẫu bằng các nhãn thường gặp — không tốn AI. null = không đoán được bảng hàng. */
export function guessRule(doc: PdfDoc): FormRule | null {
  const items = prepare(doc, { ignore: [] });
  const titleItem = items.find((item) => /^phiếu\s+xuất\s+kho/iu.test(item.text))
    || [...items].filter((item) => item.page === 0 && item.y < (doc.pages[0]?.height || 842) * 0.4).sort((a, b) => b.h - a.h)[0];
  const title = titleItem?.text || '';

  // Dòng tiêu đề bảng: hàng có nhiều tiêu đề cột quen thuộc nhất.
  const keyOf = (text: string) => HEADER_GUESS.find(([re]) => re.test(fold(text)))?.[1];
  let bestBand: PdfItem[] = [];
  for (const item of items) {
    const band = items.filter((other) => other.page === item.page && Math.abs(other.y - item.y) <= 3).sort((a, b) => a.x - b.x);
    const keys = band.map((other) => keyOf(other.text)).filter(Boolean);
    if (keys.length >= 3 && (keys.includes('ten') || keys.includes('soLuong')) && keys.length > bestBand.map((other) => keyOf(other.text)).filter(Boolean).length) bestBand = band;
  }
  if (!bestBand.length) return null;
  const columns: ColumnRule[] = bestBand.map((item) => {
    // Tiêu đề xuống dòng: ghép với mẩu ngay dưới nếu ghép xong mới nhận ra (vd "Đơn" / "giá").
    const below = items.find((other) => other.page === item.page && other.y > item.y + 0.5 && other.y - item.y <= item.h * 1.8 && Math.abs(center(other) - center(item)) <= Math.max(15, item.w / 2));
    const own = keyOf(item.text);
    const joined = below ? `${item.text} ${below.text}` : '';
    if (!own && joined && keyOf(joined)) return { header: joined, field: keyOf(joined)! };
    return { header: item.text, field: own || 'bo' };
  });

  const lines = toLines(items);
  const fields: FormRule['fields'] = {};
  lines.forEach((line, index) => {
    const hits = labelsIn(line.text);
    hits.forEach((hit, order) => {
      if (fields[hit.key]) return;
      const rule: FieldRule = { label: hit.label };
      const next = hits[order + 1];
      if (next) rule.until = next.label;
      else {
        // Giá trị dài xuống dòng (vd tên công ty): dòng dưới thẳng mép trái, sát dòng này, không có nhãn
        // → lấy tới trước nhãn của dòng sau nữa.
        const below = lines[index + 1];
        const height = line.items[0].h || 9;
        const continues = below && below.page === line.page && below.y > line.y && below.y - line.y <= height * 1.6
          && Math.abs(below.items[0].x - line.items[0].x) <= 3 && labelsIn(below.text)[0]?.index !== 0;
        const stop = continues ? labelsIn(lines[index + 2]?.text || '')[0] : undefined;
        if (stop && stop.index === 0) rule.until = stop.label;
      }
      if (hit.key === 'soPhieu' && title) rule.after = title;
      fields[hit.key] = rule;
    });
  });
  if (title) fields.ngay = { label: 'Ngày', after: title };

  let dot = 0;
  let comma = 0;
  for (const item of items) {
    if (/^\d+\.\d{1,2}$/.test(item.text) || /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(item.text)) dot += 1;
    if (/^\d+,\d{1,2}$/.test(item.text) || /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(item.text)) comma += 1;
  }
  return { version: 1, title, fields, columns, tableEnd: ['Cộng', 'Tổng cộng'], decimal: dot > comma ? '.' : ',', ignore: [] };
}

/** Chữ của phiếu mẫu gửi AI (mỗi dòng: các mẩu chữ cách nhau " | "), tối đa 2 trang. */
/** Toàn bộ chữ của file theo dòng (mọi trang), các mẩu trong một dòng cách nhau " | " — văn bản mà mẫu đọc tổng quát (docRule) chạy biểu thức trên đó. */
export function docLines(doc: PdfDoc, ignore: string[] = []): string[] {
  return toLines(prepare(doc, { ignore })).map((line) => line.items.map((item) => item.text).join(' | '));
}

export function textForAi(doc: PdfDoc): string[] {
  const items = prepare(doc, { ignore: [] }).filter((item) => item.page < 2);
  return toLines(items).slice(0, 400).map((line) => `[trang ${line.page + 1}] ${line.items.map((item) => item.text).join(' | ')}`.slice(0, 400));
}

/** Làm sạch mẫu đọc (từ AI / người sửa / máy chủ): bỏ trường lạ, cắt chữ quá dài. */
export function cleanRule(raw: unknown): FormRule {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
  const fields: FormRule['fields'] = {};
  const rawFields = (source.fields && typeof source.fields === 'object' ? source.fields : {}) as Record<string, unknown>;
  for (const key of FIELD_KEYS) {
    const field = rawFields[key] as Record<string, unknown> | undefined;
    const label = str(field?.label).trim();
    if (!label) continue;
    const rule: FieldRule = { label };
    for (const extra of ['until', 'after', 'pattern'] as const) {
      const value = str(field?.[extra]).trim();
      if (value) rule[extra] = value;
    }
    fields[key] = rule;
  }
  const columns = (Array.isArray(source.columns) ? source.columns : [])
    .map((column) => column as Record<string, unknown>)
    .map((column) => ({ header: str(column.header).trim(), field: (COLUMN_KEYS as readonly string[]).includes(String(column.field)) ? (column.field as ColumnKey) : 'bo' }))
    .filter((column) => column.header)
    .slice(0, 30);
  const list = (value: unknown) => (Array.isArray(value) ? value.map((item) => str(item).trim()).filter(Boolean).slice(0, 20) : []);
  return {
    version: 1,
    title: str(source.title).trim(),
    fields,
    columns,
    tableEnd: list(source.tableEnd),
    decimal: source.decimal === '.' ? '.' : ',',
    ignore: list(source.ignore),
    ...(cleanLayout(source.excel) ? { excel: cleanLayout(source.excel) } : {}),
  };
}

/** Sắp phiếu theo ngày rồi số phiếu; phiếu trùng số (in 2 lần) chỉ giữ bản đầu. */
export function orderSlips(slips: IssueSlip[]) {
  const key = (slip: IssueSlip) => {
    const [day, month, year] = slip.ngay.split('/');
    return `${year || '9999'}${month || '99'}${day || '99'}|${slip.soPhieu}`;
  };
  const seen = new Map<string, IssueSlip>();
  const duplicates: { slip: IssueSlip; first: IssueSlip }[] = [];
  for (const slip of slips) {
    const first = slip.soPhieu ? seen.get(slip.soPhieu) : undefined;
    if (first) duplicates.push({ slip, first });
    else if (slip.soPhieu) seen.set(slip.soPhieu, slip);
  }
  const kept = slips.filter((slip) => !duplicates.some((duplicate) => duplicate.slip === slip));
  return { slips: kept.sort((a, b) => key(a).localeCompare(key(b))), duplicates };
}
