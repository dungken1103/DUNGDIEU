import { FIELD_KEYS, FIELD_NAMES, COLUMN_NAMES, type FieldKey, type FormRule, type IssueSlip } from './stockIssue.ts';
import { checkDoc, docDate, isDocRule, type DocResult, type DocRule, type DocValue, type DocValueType } from './docRule.ts';

/**
 * Trang ảnh chụp do AI đọc → cùng kiểu kết quả với trang đọc theo mẫu (DocResult / IssueSlip), nên bước 3 và file Excel dùng chung.
 * Giá trị giữ ở dạng CHỮ kiểu Việt ("4.700.000", "0,4", "25/12/2026") để người dùng sửa được ngay trên web.
 */

export interface ScanField { key: string; label: string; type: DocValueType }
export interface ScanSpec { title: string; fields: ScanField[]; items: ScanField[] }
export interface ScanData {
  fields: Record<string, string>;
  items: Record<string, string>[];
  /** Ô AI đọc không chắc: "f.<key>" / "i.<dòng>.<key>". Người dùng sửa hoặc xác nhận thì bỏ khỏi danh sách. */
  uncertain: string[];
}
export interface ScanPage {
  id: string;
  file: string;
  folder: string;
  /** Trang trong file, từ 1. */
  page: number;
  blob: Blob;
  url: string;
  status: 'wait' | 'reading' | 'done' | 'error';
  error?: string;
  data?: ScanData;
  /** Danh sách thông tin lúc AI đọc: mẫu đổi thì phải đọc lại. */
  specKey?: string;
  edited?: boolean;
}
/** Mẫu lập từ phiếu mẫu là ảnh (khớp SCAN_ONLY ở backend): không có cách đọc chữ, trang nào cũng nhờ AI nhìn. */
export const isScanOnly = (rule: DocRule | FormRule | null | undefined) =>
  !!rule && isDocRule(rule) && [...rule.fields.map((field) => field.regex), ...(rule.items ? [rule.items.regex] : [])].every((regex) => regex === '(?!)');

/** Số trang mỗi lượt AI (khớp MAX_SCANS ở backend). */
export const SCAN_BATCH = 4;

const ID_CARD = /căn cước|cccd|cmnd|cmt|định danh/iu;
const PHONE = /điện thoại|sđt|số đt/iu;
const TAX_CODE = /mã số thuế|mst/iu;
const QUANTITY = /số lượng|trọng lượng|khối lượng|^sl$/iu;
const PRICE = /đơn giá/iu;
const AMOUNT = /thành tiền|tổng giá|thanh toán|tổng tiền/iu;
/** Mã số dài phải là chữ, để số thì mất số 0 đầu. */
const typeOf = (label: string, type: DocValueType): DocValueType => (ID_CARD.test(label) || PHONE.test(label) || TAX_CODE.test(label) ? 'text' : type);

/** Các thông tin cần AI đọc, lấy từ mẫu đọc của công ty. */
export function scanSpec(rule: DocRule | FormRule): ScanSpec {
  if (isDocRule(rule)) {
    // Tiêu đề cột Excel thường rõ nghĩa hơn nhãn: gửi kèm để AI hiểu đúng ô.
    const headers = new Map<string, string>();
    for (const sheet of rule.sheets) for (const column of sheet.columns) if (/^[fi]\.\w+$/.test(column.value) && !headers.has(column.value)) headers.set(column.value, column.header);
    const field = (prefix: 'f' | 'i') => (item: { key: string; label: string; type: DocValueType }): ScanField => {
      const header = headers.get(`${prefix}.${item.key}`);
      const label = header && header.toLowerCase() !== item.label.toLowerCase() ? `${item.label} (cột Excel "${header}")` : item.label;
      return { key: item.key, label, type: typeOf(label, item.type) };
    };
    return { title: rule.name, fields: rule.fields.map(field('f')), items: rule.items ? rule.items.fields.map(field('i')) : [] };
  }
  const keys = FIELD_KEYS.filter((key) => key === 'soPhieu' || key === 'ngay' || rule.fields[key]);
  const columns = [...new Set(rule.columns.map((column) => column.field))].filter((key) => key !== 'bo');
  const numeric = new Set(['stt', 'donGia', 'soLuong', 'chietKhau', 'thanhTien']);
  return {
    title: rule.title,
    fields: [
      ...keys.map((key) => ({ key, label: rule.fields[key]?.label ? `${FIELD_NAMES[key]} (sau chữ "${rule.fields[key]!.label}")` : FIELD_NAMES[key], type: (key === 'ngay' ? 'date' : 'text') as DocValueType })),
      { key: 'congSoLuong', label: 'Tổng số lượng ở dòng cộng', type: 'number' },
      { key: 'congThanhTien', label: 'Tổng thành tiền ở dòng cộng', type: 'number' },
    ],
    items: columns.map((key) => ({ key, label: rule.columns.find((column) => column.field === key)?.header || COLUMN_NAMES[key], type: (numeric.has(key) ? 'number' : 'text') as DocValueType })),
  };
}

/** Cột ngày của bảng thường bỏ trống vì ngày đã ghi trên đầu tờ (vd mẫu 02/TNDN): lấy ngày đầu tờ điền vào. */
const fillRowDate = (data: ScanData, spec: ScanSpec): ScanData => {
  const cells = spec.items.filter((field) => field.type === 'date');
  const top = spec.fields.find((field) => field.type === 'date' && data.fields[field.key]);
  // Bảng có nhiều cột ngày (ngày mua, ngày giao…) thì không biết điền cột nào: để trống.
  if (!top || cells.length !== 1) return data;
  const [{ key }] = cells;
  return { ...data, items: data.items.map((item) => (item[key] ? item : { ...item, [key]: data.fields[top.key] })) };
};

const showNumber = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 6 });
/** Kết quả máy chủ trả về → chữ để hiện và sửa. */
export function scanData(page: { fields: Record<string, unknown>; items: Record<string, unknown>[]; uncertain: string[] }, spec: ScanSpec): ScanData {
  const text = (value: unknown, type: DocValueType) => (typeof value === 'number' ? `${showNumber(value)}${type === 'percent' ? '%' : ''}` : typeof value === 'string' ? value : '');
  const row = (source: Record<string, unknown>, fields: ScanField[]) => Object.fromEntries(fields.map((field) => [field.key, text(source[field.key], field.type)]));
  return fillRowDate({ fields: row(page.fields, spec.fields), items: page.items.map((item) => row(item, spec.items)), uncertain: page.uncertain }, spec);
}

/** Số người dùng thấy / gõ: "11.750.000", "0,4", và cả "0.4" (gõ dấu chấm thập phân). Không ra số thì null. */
export function scanNumber(raw: string): number | null {
  const text = raw.replace(/[\s₫đ%]/giu, '');
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(text)) return null;
  let plain: string;
  if (text.includes(',') && text.includes('.')) {
    const decimal = text.lastIndexOf(',') > text.lastIndexOf('.') ? ',' : '.';
    plain = text.split(decimal === ',' ? '.' : ',').join('').replace(decimal, '.');
  } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(text)) plain = text.replace(/\./g, '');
  else if ((text.match(/,/g) || []).length > 1) plain = text.replace(/,/g, '');
  else plain = text.replace(',', '.');
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}

function toValue(raw: string, type: DocValueType): DocValue {
  const text = (raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (type === 'number') return scanNumber(text) ?? text;
  if (type === 'percent') { const value = scanNumber(text); return value === null ? text : Math.round(value * 1e4) / 1e6; }
  if (type === 'date') return docDate(text) ?? text;
  return text;
}

/** Các chỗ cần xem lại của một trang: ô không chắc, số căn cước / điện thoại thiếu số, tiền không khớp phép nhân. */
export function scanProblems(data: ScanData, spec: ScanSpec): { path: string; text: string }[] {
  const problems: { path: string; text: string }[] = [];
  const short = (label: string) => label.replace(/ \((cột Excel|sau chữ) .*$/u, '');
  const check = (path: string, field: ScanField, raw: string, where: string) => {
    const text = (raw || '').trim();
    if (!text) return;
    const name = `${short(field.label)}${where}`;
    const digits = text.replace(/\D/g, '');
    if (ID_CARD.test(field.label)) {
      if (/[^\d\s.]/.test(text) || (digits.length !== 12 && digits.length !== 9)) problems.push({ path, text: `${name} có ${digits.length} số (căn cước phải đủ 12 số)` });
      else if (digits.length === 12 && !/^0(0[1-9]|[1-8]\d|9[0-6])/.test(digits)) problems.push({ path, text: `${name}: 3 số đầu "${digits.slice(0, 3)}" không phải mã tỉnh` });
    } else if (PHONE.test(field.label)) {
      if (!/^0\d{9,10}$/.test(digits)) problems.push({ path, text: `${name} có ${digits.length} số (điện thoại phải đủ 10 số)` });
    } else if (field.type === 'number' || field.type === 'percent') {
      if (scanNumber(text) === null) problems.push({ path, text: `${name}: "${text}" không phải số` });
    } else if (field.type === 'date' && !docDate(text)) problems.push({ path, text: `${name}: "${text}" không phải ngày` });
  };
  for (const field of spec.fields) check(`f.${field.key}`, field, data.fields[field.key], '');
  const numeric = (pattern: RegExp) => spec.items.find((field) => field.type === 'number' && pattern.test(short(field.label)));
  const quantity = numeric(QUANTITY); const price = numeric(PRICE); const amount = numeric(AMOUNT);
  data.items.forEach((item, row) => {
    const where = data.items.length > 1 ? ` dòng ${row + 1}` : '';
    for (const field of spec.items) check(`i.${row}.${field.key}`, field, item[field.key], where);
    if (!quantity || !price || !amount) return;
    const [sl, gia, tien] = [quantity, price, amount].map((field) => scanNumber(item[field.key] || ''));
    if (sl === null || gia === null || tien === null) return;
    // Có cột chiết khấu thì phép nhân không cần bằng thành tiền.
    if (spec.items.some((field) => /chiết khấu|k\.?mại|giảm giá/iu.test(field.label) && item[field.key])) return;
    if (Math.abs(sl * gia - tien) > 1) problems.push({ path: `i.${row}.${amount.key}`, text: `Tiền${where} không khớp: ${showNumber(sl)} × ${showNumber(gia)} = ${showNumber(Math.round(sl * gia))}, trên giấy ${showNumber(tien)}` });
  });
  // Tổng in ở cuối bảng so với cộng các dòng.
  const total = spec.fields.find((field) => field.type === 'number' && /tổng|cộng/iu.test(field.label) && !QUANTITY.test(short(field.label)));
  if (total && amount && data.items.length) {
    const expected = scanNumber(data.fields[total.key] || '');
    const amounts = data.items.map((item) => scanNumber(item[amount.key] || ''));
    const sum = amounts.reduce<number>((acc, value) => acc + (value ?? 0), 0);
    if (expected !== null && Math.abs(sum - expected) > 1) problems.push({ path: `f.${total.key}`, text: `Cộng các dòng = ${showNumber(sum)}, khác tổng ghi trên giấy ${showNumber(expected)}` });
  }
  const labels = data.uncertain.map((path) => {
    const [kind, a, b] = path.split('.');
    const field = kind === 'f' ? spec.fields.find((item) => item.key === a) : spec.items.find((item) => item.key === b);
    return field ? `${short(field.label)}${kind === 'i' && data.items.length > 1 ? ` dòng ${Number(a) + 1}` : ''}` : '';
  }).filter(Boolean);
  if (labels.length) problems.push({ path: '', text: `AI đọc không chắc: ${[...new Set(labels)].join(', ')}` });
  return problems;
}

const pageName = (page: Pick<ScanPage, 'file' | 'page'>) => (/\.pdf$/i.test(page.file) ? `${page.file} (trang ${page.page})` : page.file);

/** Trang ảnh đã đọc → một "giấy tờ" của mẫu tổng quát. */
export function scanToDoc(page: ScanPage, rule: DocRule, spec: ScanSpec): DocResult {
  const data = page.data!;
  const row = (source: Record<string, string>, fields: ScanField[]) => Object.fromEntries(fields.map((field) => [field.key, toValue(source[field.key], field.type)]));
  const result: DocResult = {
    file: pageName(page), ...(page.folder ? { folder: page.folder } : {}), scan: page.id,
    fields: row(data.fields, spec.fields), raw: { ...data.fields }, items: data.items.map((item) => row(item, spec.items)), warnings: [],
  };
  const problems = scanProblems(data, spec).map((problem) => problem.text);
  // Tổng đã so ở scanProblems: chỉ lấy thêm cảnh báo thiếu dòng / thiếu thông tin bắt buộc.
  checkDoc(result, problems.some((text) => text.startsWith('Cộng các dòng')) ? { ...rule, checks: [] } : rule);
  result.warnings.push(...problems);
  return result;
}

/** Trang ảnh đã đọc → một phiếu của mẫu phiếu kho dạng bảng hàng. */
export function scanToSlip(page: ScanPage, rule: FormRule, spec: ScanSpec): IssueSlip {
  const data = page.data!;
  const number = (raw: string | undefined) => scanNumber(raw || '');
  const date = docDate(data.fields.ngay || '')?.date.slice(0, 10).split('-').reverse().join('/') ?? '';
  const fields: IssueSlip['fields'] = {};
  for (const key of FIELD_KEYS as readonly FieldKey[]) if (key in data.fields) fields[key] = { label: rule.fields[key]?.label || FIELD_NAMES[key], value: key === 'ngay' ? date : data.fields[key] };
  const soPhieu = data.fields.soPhieu || '';
  const total = { soLuong: number(data.fields.congSoLuong), chietKhau: null, thanhTien: number(data.fields.congThanhTien) };
  const lines = data.items.map((item) => ({
    stt: number(item.stt), ten: item.ten || '', ma: item.ma || '', dvt: item.dvt || '',
    donGia: number(item.donGia), soLuong: number(item.soLuong), chietKhau: number(item.chietKhau), thanhTien: number(item.thanhTien),
  }));
  const warnings = scanProblems(data, spec).map((problem) => problem.text);
  if (!soPhieu) warnings.unshift(page.page > 1 ? 'Không thấy số phiếu (có thể là trang tiếp của phiếu trước)' : 'Không thấy số phiếu');
  if (!date) warnings.unshift('Không thấy ngày phiếu');
  if (!lines.length) warnings.unshift('Không đọc được dòng hàng nào');
  return { file: page.file, page: page.page, soPhieu, ngay: date, fields, mauSo: '', banHanh: '', ngayIn: '', noiKy: '', lines, total: total.soLuong === null && total.thanhTien === null ? null : total, warnings };
}

/** Mẫu có sẵn: Bảng kê thu mua hàng hóa, dịch vụ không có hóa đơn (02/TNDN) — đủ 10 cột của mẫu, mỗi dòng mua một dòng Excel. */
export const PURCHASE_LIST_RULE = {
  kind: 'doc', version: 1, name: 'Bảng kê thu mua hàng hóa dịch vụ không có hóa đơn (Mẫu 02/TNDN)', decimal: ',', ignore: [], skip: [],
  fields: [
    { key: 'ngay', label: 'Ngày lập bảng kê', regex: '\\(\\s*(Ngày[^)]*\\d{4})\\s*\\)', type: 'date' },
    { key: 'tenDoanhNghiep', label: 'Tên doanh nghiệp', regex: 'Tên doanh nghiệp:[\\s|]*(.+)$', type: 'text' },
    { key: 'maSoThue', label: 'Mã số thuế', regex: 'Mã số thuế:[\\s|]*([\\d-]+)', type: 'text' },
    { key: 'noiThuMua', label: 'Địa chỉ nơi tổ chức thu mua', regex: 'Địa chỉ nơi tổ chức thu mua:[\\s|]*(.+)$', type: 'text' },
    { key: 'tongGiaTri', label: 'Tổng giá trị hàng hóa, dịch vụ mua vào', regex: 'Tổng giá trị hàng hóa, dịch vụ mua vào:[\\s.|]*(\\d[\\d.,]*)', type: 'number' },
  ],
  items: {
    // Tên, địa chỉ dài xuống dòng: các ô cách nhau bằng " | " hoặc bằng dấu xuống dòng.
    regex: '^(?:(?<ngayMua>\\d{1,2}/\\d{1,2}/\\d{4})(?: \\| |\\n))?(?<tenNguoiBan>[^|\\n\\d]*\\p{L}[^|\\n\\d]*)(?: \\| |\\n)(?<diaChi>[^|]{3,200}?)(?: \\| |\\n)(?<canCuoc>\\d{12}|\\d{9})(?: \\| |\\n)(?:(?<dienThoai>0\\d[\\d .]{7,12})(?: \\| |\\n))?(?<tenHang>[^|]{1,150}?)(?: \\| |\\n)(?<soLuong>\\d[\\d.,]*)[ ]?(?<dvt>\\p{L}*)(?: \\| |\\n)(?<donGia>\\d[\\d.,]*)(?: \\| |\\n)(?<thanhTien>\\d[\\d.,]*)(?: \\| (?<ghiChu>[^|\\n]+))?$',
    fields: [
      { key: 'ngayMua', label: 'Ngày tháng năm mua hàng', type: 'date' },
      { key: 'tenNguoiBan', label: 'Tên người bán', type: 'text' },
      { key: 'diaChi', label: 'Địa chỉ người bán', type: 'text' },
      { key: 'canCuoc', label: 'Số căn cước', type: 'text' },
      { key: 'dienThoai', label: 'Số điện thoại', type: 'text' },
      { key: 'tenHang', label: 'Tên hàng hóa, dịch vụ', type: 'text' },
      { key: 'soLuong', label: 'Số lượng, trọng lượng', type: 'number' },
      { key: 'dvt', label: 'Đơn vị tính (viết kèm số lượng, vd "chỉ")', type: 'text' },
      { key: 'donGia', label: 'Đơn giá', type: 'number' },
      { key: 'thanhTien', label: 'Tổng giá thanh toán', type: 'number' },
      { key: 'ghiChu', label: 'Ghi chú', type: 'text' },
    ],
  },
  checks: [{ item: 'thanhTien', field: 'tongGiaTri', tolerance: 1 }],
  required: ['ngay', 'tongGiaTri', 'maSoThue'],
  groupBy: 'folder',
  sheets: [{
    name: 'Bang_ke_thu_mua', title: 'BẢNG KÊ THU MUA HÀNG HÓA, DỊCH VỤ KHÔNG CÓ HÓA ĐƠN', subtitle: '{f.tenDoanhNghiep} - MST: {f.maSoThue}', rows: 'item',
    columns: [
      // Ngày luôn là cột đầu (như mẫu giấy và Excel mẫu của công ty).
      { header: 'Ngày tháng năm mua hàng', value: 'i.ngayMua', width: 14 },
      { header: 'Tên người bán', value: 'i.tenNguoiBan', width: 24 },
      { header: 'Địa chỉ', value: 'i.diaChi', width: 36 },
      { header: 'Số căn cước', value: 'i.canCuoc', width: 16, numFmt: '@' },
      { header: 'Số điện thoại', value: 'i.dienThoai', width: 14, numFmt: '@' },
      { header: 'Tên hàng hóa, dịch vụ', value: 'i.tenHang', width: 22 },
      { header: 'Số lượng', value: 'i.soLuong', width: 11 },
      { header: 'ĐVT', value: 'i.dvt', width: 8 },
      { header: 'Đơn giá', value: 'i.donGia', width: 14 },
      { header: 'Tổng giá thanh toán', value: 'i.thanhTien', width: 17, sum: true },
      { header: 'Ghi chú', value: 'i.ghiChu', width: 12 },
      { header: 'File', value: 'file', width: 34 },
    ],
  }],
};
