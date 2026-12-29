/**
 * Đọc file Excel sao kê / danh sách hóa đơn theo "mẫu cột": cột nào là ngày, số tiền, số hóa đơn…
 * Mẫu tự đoán theo chữ tiêu đề; phần mềm / ngân hàng nào đoán không ra thì người dùng chỉ cột một lần,
 * lần sau gặp file có cùng dòng tiêu đề là tự đọc. Hàm thuần, chạy trên trình duyệt, không gọi AI.
 */
import { normalizeText, parseVnDate } from '../core/text.ts';
import { parseDate, parseMoney, type Cell, type Rows } from '../compare/compare.ts';
import { extractObjectName, stripOwnNames } from '../statement/objects.ts';
import { interestReason, internalReason, isRetail, markSharedCodes, receiptKey, saleKey, uniqueKeys, type Receipt, type Sale } from './debtMatch.ts';

export type FileKind = 'receipts' | 'sales';
export type Columns = Record<string, number>;
export interface SheetForm {
  /** Chỉ có ở mẫu đã lưu trên máy chủ. */
  id?: string;
  kind: FileKind;
  /** Chữ của dòng tiêu đề, để nhận ra file cùng mẫu. */
  headers: string;
  /** Tên thông tin → thứ tự cột (từ 0). Không có trong file thì không ghi. */
  columns: Columns;
  sampleName?: string;
  updatedBy?: string;
  updatedAt?: string;
}
/** Vị trí tiêu đề trong file: `row` là dòng tiêu đề (dòng dưới nếu tiêu đề in 2 dòng). */
export interface Header { row: number; double: boolean }
export interface Reading { header: Header; columns: Columns; saved?: SheetForm }

/** [tên, nhãn hiện cho người dùng, bắt buộc] */
export const FORM_FIELDS: Record<FileKind, [string, string, boolean][]> = {
  receipts: [
    ['date', 'Ngày giao dịch', true], ['amount', 'Số tiền vào', true], ['description', 'Nội dung / diễn giải', false], ['party', 'Người trả tiền', false],
    ['voucher', 'Số chứng từ / mã giao dịch', false], ['code', 'Mã khách', false], ['type', 'Loại chứng từ (thu / chi)', false], ['reason', 'Lý do', false],
  ],
  sales: [
    ['date', 'Ngày hóa đơn', true], ['number', 'Số hóa đơn', true], ['total', 'Tổng thanh toán (gồm thuế)', false], ['pretax', 'Tiền chưa thuế', false], ['tax', 'Tiền thuế', false],
    ['series', 'Ký hiệu', false], ['name', 'Tên người mua', false], ['taxCode', 'Mã số thuế người mua', false], ['code', 'Mã khách', false],
    ['voucher', 'Số chứng từ', false], ['paid', 'Trạng thái thanh toán', false], ['status', 'Trạng thái hóa đơn', false], ['note', 'Ghi chú', false],
  ],
};

const PATTERNS: Record<FileKind, Record<string, RegExp[]>> = {
  receipts: {
    date: [/^NGAY GIAO DICH/, /^NGAY HACH TOAN/, /^NGAY CHUNG TU/, /^NGAY/, /DATE/, /^THOI GIAN/],
    amount: [/^(SO TIEN )?(PHAT SINH |GHI )?CO( \(.*\))?$/, /CREDIT/, /^(SO )?TIEN (VAO|THU|GHI CO)\b/, /^SO TIEN/],
    voucher: [/^SO CHUNG TU/, /^SO CT/, /SO THAM CHIEU/, /SO GIAO DICH/, /MA GIAO DICH/],
    description: [/^DIEN GIAI/, /NOI DUNG/, /MO TA/, /DESCRIPTION/],
    code: [/^MA (KHACH HANG|DOI TUONG|KH)$/],
    party: [/^(TEN )?(DOI TUONG|KHACH HANG)$/, /^TEN (TAI KHOAN|TK) DOI UNG/, /^NGUOI (NOP|CHUYEN)/],
    type: [/^LOAI CHUNG TU/], reason: [/^LY DO/],
  },
  sales: {
    number: [/^SO (HOA DON|HD)$/, /SO (HOA DON|HD)/],
    total: [/TONG (TIEN )?THANH TOAN/, /^TONG CONG/, /^TONG TIEN( \(.*\))?$/, /TONG GIA TRI/, /THANH TIEN SAU THUE/],
    pretax: [/^(TONG )?(DOANH (SO|THU)|TIEN|GIA TRI|THANH TIEN).*(CHUA|TRUOC|KHONG).*THUE/],
    tax: [/^(TONG )?(TIEN )?THUE (GTGT|VAT|SUAT GTGT TIEN)$/, /^(TONG )?TIEN THUE/],
    date: [/^NGAY (HOA DON|HD|LAP)/, /^NGAY HACH TOAN/, /^NGAY CHUNG TU/, /^NGAY/],
    voucher: [/^SO CHUNG TU/, /^SO CT/], series: [/^KY HIEU (HOA DON|HD)$/, /^KY HIEU$/],
    code: [/^MA (KHACH HANG|KH|DOI TUONG)$/],
    name: [/^(TEN )?(KHACH HANG|NGUOI MUA|DOI TUONG)$/, /TEN NGUOI MUA/, /TEN KHACH HANG/],
    taxCode: [/(MST|MA SO THUE).*(NGUOI MUA|KHACH)/, /^(MST|MA SO THUE)$/],
    paid: [/^(TT|TRANG THAI|TINH TRANG) THANH TOAN/], status: [/^TRANG THAI( HOA DON)?$/, /^TT HOA DON$/], note: [/^GHI CHU/],
  },
};

/** Tiêu đề chỉ tìm trong ngần này dòng đầu. */
const TOP = 40;
const plain = (value: Cell) => normalizeText(String(value ?? ''));
const text = (row: Cell[], column = -1) => (column < 0 ? '' : String(row[column] ?? '').replace(/\s+/g, ' ').trim());
const money = (row: Cell[], column = -1) => (column < 0 ? null : parseMoney(row[column]));
const isDate = (value: Cell) => !!parseVnDate(parseDate(value ?? ''));
/** Ngày lưu dạng số của Excel (2018–2033). */
const isSerial = (cell: Cell) => typeof cell === 'number' && cell > 43_000 && cell < 49_000;
/** Ô số, ngày, "[1]": là dữ liệu hoặc số thứ tự cột, không phải chữ tiêu đề. */
const isValue = (value: Cell) => typeof value === 'number' || /^[\d.,/:[\]() -]*\d[\d.,/:[\]() -]*$/.test(String(value ?? '').trim());

/** Chữ tiêu đề từng cột. Tiêu đề 2 dòng: lấy dòng dưới, cột nào dòng dưới trống (ô gộp dọc) thì lấy dòng trên. */
export function headerLabels(rows: Rows, { row, double }: Header): string[] {
  const lower = rows[row] || [];
  const upper = double ? rows[row - 1] || [] : [];
  return Array.from({ length: Math.max(lower.length, upper.length) }, (_, index) => text(lower, index) || text(upper, index));
}
/** Dấu nhận ra mẫu: chữ các cột, giữ cả cột trống ở giữa để thêm / bớt cột là thành mẫu khác. */
export const headerKey = (labels: string[]) => labels.map(plain).join('|').replace(/\|+$/, '');

function guessColumns(labels: string[], kind: FileKind): Columns {
  const headers = labels.map(plain);
  const columns: Columns = {};
  for (const [field, patterns] of Object.entries(PATTERNS[kind])) {
    for (const pattern of patterns) {
      const index = headers.findIndex((header) => pattern.test(header));
      if (index >= 0) { columns[field] = index; break; }
    }
  }
  return columns;
}

/** Đủ cột bắt buộc để đọc; hóa đơn phải có tổng thanh toán hoặc tiền chưa thuế. */
export const isComplete = (kind: FileKind, columns: Columns) => FORM_FIELDS[kind].every(([field, , required]) => !required || columns[field] >= 0)
  && (kind === 'receipts' || columns.total >= 0 || columns.pretax >= 0);

/** Các dòng có thể là tiêu đề: từng dòng một, rồi từng cặp dòng liền nhau (dòng dưới phải toàn chữ). */
function headers(rows: Rows): Header[] {
  const top = rows.slice(0, TOP).map((_, row) => row);
  return [
    ...top.map((row) => ({ row, double: false })),
    ...top.filter((row) => row > 0 && rows[row].some((cell) => plain(cell)) && !rows[row].some(isValue)).map((row) => ({ row, double: true })),
  ];
}

/** Tìm cách đọc một sheet: mẫu đã lưu trước, rồi đoán theo chữ tiêu đề. null = không nhận ra. */
export function findReading(rows: Rows, kind: FileKind, forms: SheetForm[] = []): Reading | null {
  const places = headers(rows);
  const mine = forms.filter((form) => form.kind === kind && form.headers);
  if (mine.length) {
    for (const header of places) {
      const key = headerKey(headerLabels(rows, header));
      const saved = key && mine.find((form) => form.headers === key);
      if (saved) return { header, columns: saved.columns, saved };
    }
  }
  const guesses = places.map((header) => ({ header, columns: guessColumns(headerLabels(rows, header), kind) })).filter(({ columns }) => isComplete(kind, columns));
  return guesses.find(({ columns }) => kind === 'receipts' || columns.total >= 0) || guesses[0] || null;
}

/** File chưa nhận ra: đoán dòng tiêu đề là dòng chữ ngay trên dòng dữ liệu đầu tiên (có ngày và có số), để người dùng chỉ còn chọn cột. */
export function draftReading(rows: Rows, kind: FileKind): Reading {
  const found = findReading(rows, kind);
  if (found) return found;
  const top = rows.slice(0, TOP * 2);
  const dated = (cell: Cell | undefined) => cell !== undefined && ((typeof cell === 'string' && isDate(cell)) || isSerial(cell));
  const filled = (line: Cell[]) => line.filter((cell) => String(cell ?? '').trim()).length >= 3;
  // Hai dòng liền nhau cùng có ngày ở một cột mới là bảng; "Từ ngày … đến ngày …" ở đầu sao kê thì không.
  const table = top.findIndex((line, index) => filled(line) && line.some((cell, column) => dated(cell) && dated(rows[index + 1]?.[column])));
  const first = table >= 0 ? table : top.findIndex((line) => filled(line) && line.some(dated));
  let row = Math.max(0, first - 1);
  while (row > 0 && rows[row].filter((cell) => plain(cell) && !isValue(cell)).length < 2) row -= 1;
  // Dòng trên có chữ ở cột mà dòng dưới bỏ trống → tiêu đề 2 dòng.
  const above = rows[row - 1] || [];
  const double = row > 0 && above.filter((cell) => plain(cell)).length >= 2 && above.some((cell, index) => plain(cell) && !plain(rows[row]?.[index] ?? ''));
  const header = { row, double };
  return readingAt(rows, kind, header);
}

/**
 * Điền các cột còn thiếu theo chính số liệu trong file (chữ tiêu đề lạ vẫn nhận được, không dùng AI). Chỉ điền khi số liệu xác nhận:
 * - sao kê: số dư dòng này = số dư dòng trước + tiền vào − tiền ra;
 * - hóa đơn: tổng thanh toán = tiền chưa thuế + tiền thuế; ký hiệu dạng C26TAA; mã số thuế 10–14 số; số hóa đơn không lặp.
 */
export function fillByNumbers(rows: Rows, kind: FileKind, reading: Reading): Reading {
  const { header } = reading;
  const columns = { ...reading.columns };
  const data = rows.slice(header.row + 1, header.row + 301);
  const every = Array.from({ length: Math.max(0, ...data.map((row) => row.length)) }, (_, column) => column);
  const written = (cell: Cell | undefined) => String(cell ?? '').trim();
  const missing = (field: string) => !(columns[field] >= 0);
  const free = (column: number) => !Object.values(columns).includes(column);
  /** Cột chưa dùng mà ít nhất 80% ô có chữ đạt điều kiện. */
  const mostly = (list: Cell[][], test: (cell: Cell) => boolean) => every.find((column) => {
    const cells = list.map((row) => row[column]).filter(written);
    return free(column) && cells.length >= 2 && cells.filter(test).length >= cells.length * 0.8;
  });
  const put = (field: string, column: number | undefined) => { if (missing(field) && column !== undefined) columns[field] = column; };

  if (missing('date')) put('date', mostly(data, (cell) => typeof cell === 'string' && isDate(cell)) ?? mostly(data, isSerial));
  if (missing('date')) return { ...reading, columns };
  // Chỉ xét dòng có ngày: bỏ dòng tổng cộng, tên nhóm, số thứ tự cột.
  const lines = data.filter((row) => isDate(row[columns.date]));
  const value = (row: Cell[], column: number) => parseMoney(row[column]) || 0;
  const moneyColumns = every.filter((column) => free(column) && lines.some((row) => value(row, column)) && lines.every((row) => !written(row[column]) || isValue(row[column])));
  const enough = Math.max(2, (lines.length - 1) * 0.9);

  if (kind === 'receipts' && missing('amount')) {
    const fits = (into: number, out: number, balance: number, step: 1 | -1) => {
      if (!lines.some((row) => value(row, into) > 0) || !lines.some((row) => value(row, out))) return false;
      let good = 0;
      for (let index = 1; index < lines.length; index += 1) {
        // Xếp cũ trước: dòng sau làm đổi số dư; xếp mới trước: dòng đứng trên làm đổi số dư.
        const moved = step === 1 ? lines[index] : lines[index - 1];
        const change = step * (value(lines[index], balance) - value(lines[index - 1], balance));
        if (Math.abs(change - (value(moved, into) - Math.abs(value(moved, out)))) < 1) good += 1;
      }
      return good >= enough;
    };
    search: for (const balance of moneyColumns) for (const into of moneyColumns) for (const out of moneyColumns) {
      if (new Set([balance, into, out]).size === 3 && (fits(into, out, balance, 1) || fits(into, out, balance, -1))) { columns.amount = into; break search; }
    }
  }
  // Cả file chỉ có một cột tiền (danh sách tiền thu) thì đó là số tiền vào.
  if (kind === 'receipts') {
    const real = moneyColumns.filter((column) => {
      const values = lines.map((row) => value(row, column));
      // Bỏ cột ngày, cột một giá trị (số tài khoản) và cột số thứ tự.
      return !lines.every((row) => isSerial(row[column])) && new Set(values).size > 1 && !values.every((item, index) => item === index + 1);
    });
    if (real.length === 1 && lines.every((row) => value(row, real[0]) > 0)) put('amount', real[0]);
  }
  if (kind === 'sales') {
    put('series', mostly(lines, (cell) => /^\d?[CK]\d{2}[A-Z]{3}$/.test(written(cell))));
    put('taxCode', mostly(lines, (cell) => /^\d{10}(-?\d{3})?$|^\d{12}$/.test(written(cell))));
    if (missing('total') && missing('pretax')) {
      search: for (const total of moneyColumns) for (const pretax of moneyColumns) for (const tax of moneyColumns) {
        if (new Set([total, pretax, tax]).size < 3 || !lines.some((row) => value(row, tax))) continue;
        const good = lines.filter((row) => Math.abs(value(row, total) - value(row, pretax) - value(row, tax)) < 2 && Math.abs(value(row, tax)) <= Math.abs(value(row, pretax)) * 0.11 + 1).length;
        if (good >= enough) { Object.assign(columns, { total, pretax, tax }); break search; }
      }
    }
    if (missing('number')) {
      // Số hóa đơn: 1–8 chữ số, gần như không lặp; loại cột số thứ tự (1, 2, 3… từ dòng đầu). Hai cột cùng giống thì để người dùng chọn.
      const found = every.filter((column) => {
        const cells = lines.map((row) => written(row[column]));
        return free(column) && cells.length >= 3 && cells.every((cell) => /^\d{1,8}$/.test(cell)) && new Set(cells).size >= cells.length * 0.9
          && !cells.every((cell, index) => Number(cell) === Number(cells[0]) + index && Number(cells[0]) === 1);
      });
      const padded = found.filter((column) => lines.every((row) => /^0\d{6,7}$|^\d{8}$/.test(written(row[column]))));
      if (padded.length === 1) put('number', padded[0]); else if (found.length === 1) put('number', found[0]);
    }
  }
  const words = (column: number) => lines.reduce((sum, row) => sum + (typeof row[column] === 'string' && !isValue(row[column]) ? written(row[column]).length : 0), 0) / Math.max(1, lines.length);
  const wordy = every.filter(free).sort((a, b) => words(b) - words(a))[0];
  if (wordy !== undefined && words(wordy) >= 10) put(kind === 'receipts' ? 'description' : 'name', wordy);
  return { ...reading, columns };
}

/** Nhận các cột khi đã biết dòng tiêu đề: theo chữ trước, theo số liệu sau. */
export const readingAt = (rows: Rows, kind: FileKind, header: Header): Reading => fillByNumbers(rows, kind, { header, columns: guessColumns(headerLabels(rows, header), kind) });

/** Tên chủ tài khoản ghi ở đầu sao kê; '' = không ghi. */
function accountOwner(rows: Rows): string {
  for (const row of rows) {
    const at = row.findIndex((cell) => /^(TEN )?CHU TAI KHOAN|^ACCOUNT (NAME|HOLDER)|^TEN TAI KHOAN|^TEN KHACH HANG/.test(plain(cell)));
    if (at < 0) continue;
    const [, inline = ''] = /:\s*(.+)$/.exec(text(row, at)) || [];
    return inline || row.slice(at + 1).map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim()).find(Boolean) || '';
  }
  return '';
}

/** Người trả ghi trong diễn giải ("BIDV;…;NGUYEN VAN A chuyen tien"), bỏ tên công ty mình. Ngân hàng cắt cụt chỉ còn "HO THI" thì coi như không biết tên. */
function payerIn(description: string, own: string[]): string {
  // Họ ít gặp (Vi, Lữ, Kèm…) bộ tách chung không nhận: lấy cụm IN HOA 3–6 chữ đứng ngay trước "chuyen tien".
  const upper = () => /(?:^|[^A-Za-z\s]\s*)((?:[A-Z]+ ){2,5}[A-Z]+) (?:chuyen (?:tien|khoan)|CHUYEN (?:TIEN|KHOAN))/i.exec(stripOwnNames(description, own))?.[1] || '';
  const loose = () => { const found = upper(); return found === found.toUpperCase() && !/\b(TIEN|HANG|TOAN|TT|CK|MUA|BAN|HOA DON|HD|CTY|CONG TY)\b/.test(found) ? found : ''; };
  const name = (extractObjectName(description, 'IN', own) || loose()).trim();
  return /^\S+( (THI|VAN))?$/.test(normalizeText(name)) || isRetail(name) ? '' : name;
}

/** `company`: tên công ty đang chọn, để không nhầm là người trả tiền. */
export function receiptsWith(rows: Rows, { header, columns }: Reading, company = ''): Receipt[] {
  const owner = accountOwner(rows.slice(0, header.row));
  const own = [owner, company].filter(Boolean);
  return uniqueKeys(rows.slice(header.row + 1).flatMap((row): Receipt[] => {
    const amount = money(row, columns.amount);
    const date = parseDate(row[columns.date] ?? '');
    if (!amount || amount < 0 || !parseVnDate(date)) return [];
    if (/\bCHI\b/.test(plain(text(row, columns.type)))) return [];
    const description = text(row, columns.description);
    const party = text(row, columns.party);
    const skip = interestReason(`${description} | ${text(row, columns.reason)}`) || internalReason(description, owner);
    // File có cột tên người trả thì tin cột đó, kể cả khi để trống.
    const payer = columns.party >= 0 ? (isRetail(party) ? '' : party) : skip ? '' : payerIn(description, own);
    const receipt = { date, amount, description, party: payer, code: text(row, columns.code), voucher: text(row, columns.voucher), key: '' };
    return [{ ...receipt, key: receiptKey(receipt), skip }];
  }));
}

/** Ghi chú "Hóa đơn bị thay thế", "Đã hủy" = hóa đơn bỏ đi; "Hóa đơn thay thế (cho hóa đơn đã hủy…)" là hóa đơn mới, vẫn tính. */
const cancelledNote = (note: string) => !/^(HOA DON |HD )?THAY THE/.test(note) && /\b(DA|BI) (BI )?(HUY|THAY THE)\b|^(HOA DON |HD )?HUY( BO)?$/.test(note);

export function salesWith(rows: Rows, { header, columns }: Reading): { sales: Sale[]; cancelled: number } {
  let cancelled = 0;
  const byTotal = columns.total >= 0;
  let sales = rows.slice(header.row + 1).flatMap((row): Sale[] => {
    const pretax = money(row, columns.pretax);
    const amount = byTotal ? money(row, columns.total) : pretax === null ? null : pretax + (money(row, columns.tax) || 0);
    const date = parseDate(row[columns.date] ?? '');
    if (amount === null || !parseVnDate(date)) return [];
    if (/HUY|DA BI THAY THE/.test(plain(text(row, columns.status))) || cancelledNote(plain(text(row, columns.note)))) { cancelled += 1; return []; }
    const voucher = text(row, columns.voucher);
    const sale = { date, amount, voucher, series: text(row, columns.series), number: text(row, columns.number), code: text(row, columns.code), name: text(row, columns.name), taxCode: text(row, columns.taxCode) };
    return [{ ...sale, key: saleKey(sale), cash: /^PT/i.test(voucher) || /^DA THANH TOAN/.test(plain(text(row, columns.paid))) }];
  });
  if (!byTotal) {
    // Bảng kê không có tổng thanh toán chia theo thuế suất: hóa đơn nhiều thuế suất nằm ở nhiều dòng → cộng lại thành một.
    const merged = new Map<string, Sale>();
    for (const sale of sales) {
      const id = sale.number ? `${sale.key}|${sale.date}` : `${sale.key}|${merged.size}`;
      const same = merged.get(id);
      if (same) same.amount += sale.amount; else merged.set(id, { ...sale });
    }
    sales = [...merged.values()];
  }
  return { sales: uniqueKeys(markSharedCodes(sales)), cancelled };
}

/** File thu tiền gửi (MISA…) hoặc sao kê Excel có cột tiền vào. null = không nhận ra cột ngày / số tiền. */
export function readReceiptSheet(rows: Rows, forms: SheetForm[] = [], company = ''): Receipt[] | null {
  const reading = findReading(rows, 'receipts', forms);
  return reading && receiptsWith(rows, reading, company);
}

/** File bán hàng (MISA "Bán hàng", bảng kê bán ra, danh sách hóa đơn tải từ cổng). */
export function readSaleSheet(rows: Rows, forms: SheetForm[] = []): { sales: Sale[]; cancelled: number } | null {
  const reading = findReading(rows, 'sales', forms);
  return reading && salesWith(rows, reading);
}

/** Trang chi tiết hàng hóa lặp lại hóa đơn của trang danh sách → chỉ lấy một trang: trang có mẫu đã lưu, có cột tổng thanh toán, rồi mới tới trang chỉ có tiền chưa thuế. */
export function readSaleBook(sheets: { rows: Rows }[], forms: SheetForm[] = []): { sales: Sale[]; cancelled: number } | null {
  const readings = sheets.flatMap(({ rows }) => { const reading = findReading(rows, 'sales', forms); return reading ? [{ rows, reading }] : []; });
  const rank = ({ reading }: { reading: Reading }) => (reading.saved ? 0 : reading.columns.total >= 0 ? 1 : 2);
  for (const { rows, reading } of [...readings].sort((a, b) => rank(a) - rank(b))) {
    const result = salesWith(rows, reading);
    if (result.sales.length) return result;
  }
  return null;
}
