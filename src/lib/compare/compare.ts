/**
 * Đối chiếu các bảng hóa đơn (cổng thuế, bảng kê MISA, sổ chi tiết 511) với một nguồn gốc:
 * ghép theo ký hiệu + số hóa đơn, so ngày và số tiền.
 */
export type Cell = string | number | boolean | null;
export type Rows = Cell[][];
export type Direction = 'sold' | 'purchase';
/** So theo số tiền nào: tổng thanh toán, tiền chưa thuế, tiền thuế. */
export type Basis = 'total' | 'pretax' | 'tax';

export interface Mapping {
  headerRow: number;
  /** Ký hiệu hóa đơn (số hóa đơn đếm lại theo từng ký hiệu); -1 = không có (cũng áp cho các cột dưới). */
  series: number;
  number: number;
  date: number;
  total: number;
  pretax: number;
  tax: number;
  /** Sổ chi tiết: cột Phát sinh Nợ, trừ khỏi cột Phát sinh Có (đặt ở `pretax`). */
  minus: number;
  taxCode: number;
  name: number;
  status: number;
  /** Tỷ giá của hóa đơn ngoại tệ (cổng thuế ghi tiền theo nguyên tệ). */
  rate: number;
  /** Phí (cổng thuế tách riêng, phần mềm hay gộp vào tiền hàng). */
  fee: number;
}

export interface Invoice { series: string; number: string; rawNumber: string; date: string; amount: number; taxCode: string; name: string; status: string;
  /** Tiền thuế, phí của hóa đơn (null = nguồn không có cột thuế) — để đoán lý do lệch. */
  tax: number | null; fee: number;
  /** Tỷ giá nếu là hóa đơn ngoại tệ, 1 nếu tiền Việt. */
  rate: number }
/** Dòng có ngày, có tiền nhưng không ghi số hóa đơn (hay gặp ở sổ chi tiết). */
export interface Orphan { date: string; text: string; amount: number }
export interface MatchedRow {
  key: number; series: string; number: string; name: string; cells: (Invoice | null)[];
  missing: number[]; moneyDiff: boolean; dateDiff: boolean; taxDiff: boolean; seriesDiff: boolean;
  /** Phần chênh lớn nhất so với nguồn gốc (nguồn đầu tiên) — thiếu hóa đơn thì tính cả số tiền. */
  impact: number;
  /** Trạng thái trên cổng khi không phải "Hóa đơn mới" (thay thế, điều chỉnh, hủy…). */
  status: string;
}

const norm = (value: unknown) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const plain = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
const find = (headers: string[], patterns: RegExp[]) => {
  for (const pattern of patterns) {
    const index = headers.findIndex((header) => pattern.test(header));
    if (index >= 0) return index;
  }
  return -1;
};

/** Bán ra hay mua vào: theo tên trang tính, rồi dòng tiêu đề lớn (không đọc dòng tên cột — bảng bán ra có cột "người mua"). */
export function guessDirection(sheetName: string, rows: Rows, fileName = ''): Direction {
  for (const text of [plain(sheetName), plain((rows[0] || []).join(' ')), plain((rows[1] || []).join(' ')), plain(fileName)]) {
    if (/mua vao|\bmua\b|dau vao/.test(text)) return 'purchase';
    if (/ban ra|dau ra|\bban\b|\b(511|515|711)\b|\bra\b/.test(text)) return 'sold';
  }
  return 'purchase';
}

/** Tìm dòng tiêu đề (trong 30 dòng đầu) và đoán cột; đối tượng là người mua (bán ra) hoặc người bán (mua vào). */
export function guessMapping(rows: Rows, direction: Direction): Mapping {
  const party = direction === 'sold' ? 'người mua' : '(người bán|ncc|nhà cung cấp)';
  let headerRow = rows.slice(0, 30).findIndex((row) => {
    const headers = row.map(norm);
    return headers.some((header) => /số (hóa đơn|hoá đơn|hđ)/.test(header)) && headers.some((header) => /tiền|tổng|cộng|phát sinh/.test(header));
  });
  if (headerRow < 0) headerRow = Math.max(0, rows.slice(0, 30).findIndex((row) => row.filter((cell) => norm(cell)).length >= 3));
  const headers = (rows[headerRow] || []).map(norm);
  const credit = find(headers, [/^phát sinh có$/]);
  const ledger = credit >= 0;
  return {
    headerRow,
    series: find(headers, [/^ký hiệu (hóa đơn|hoá đơn|hđ)$/, /^ký hiệu$/]),
    number: find(headers, [/^số (hóa đơn|hoá đơn|hđ)$/, /số (hóa đơn|hoá đơn|hđ)/]),
    date: find(headers, [/ngày (hóa đơn|hoá đơn|hđ|lập)/, /^ngày chứng từ/, /^ngày hạch toán/, /^ngày/]),
    total: ledger ? -1 : find(headers, [/tổng (tiền )?thanh toán/, /^tổng tiền( \(.*\))?$/, /^tổng cộng/, /thành tiền sau thuế/, /tổng giá trị/]),
    pretax: ledger ? credit : find(headers, [/^tổng tiền chưa thuế/, /chưa (có )?thuế/, /^tổng tiền hàng/, /^thành tiền$/]),
    tax: ledger ? -1 : find(headers, [/^(tổng )?(tiền )?thuế( gtgt)?$/, /^tiền thuế/, /tổng tiền thuế/]),
    minus: ledger ? find(headers, [/^phát sinh nợ$/]) : -1,
    taxCode: ledger ? -1 : find(headers, [new RegExp(`(mst|mã số thuế).*${party}`), /^(mst|mã số thuế)$/]),
    name: find(headers, [new RegExp(`tên ${party}`), direction === 'sold' ? /khách hàng/ : /nhà cung cấp/, /^tên đối tượng$/]),
    status: find(headers, [/^trạng thái hóa đơn$/, /^trạng thái$/]),
    rate: find(headers, [/^tỷ giá/, /^tỉ giá/]),
    fee: find(headers, [/^tổng tiền phí/]),
  };
}

/** Bảng này có đủ cột để lấy được loại tiền đang so không. */
export const hasBasis = (map: Mapping, basis: Basis) => map.number >= 0
  && (basis === 'total' ? map.total >= 0 || (map.pretax >= 0 && map.tax >= 0) : basis === 'pretax' ? map.pretax >= 0 : map.tax >= 0);

/** Số tiền: nhận số của Excel hoặc chữ "1.234.567,5" / "1,234,567.5" / "(1.000)". */
export function parseMoney(value: Cell): number | null {
  if (typeof value === 'number') return value;
  let text = String(value ?? '').replace(/[^\d.,()-]/g, '');
  if (!/\d/.test(text)) return null;
  const negative = /^\(.*\)$/.test(text) || text.startsWith('-');
  text = text.replace(/[()-]/g, '');
  const grouped = /^\d{1,3}([.,]\d{3})+([.,]\d{1,2})?$/.exec(text);
  if (grouped) text = text.split(grouped[1][0]).join('').replace(/[.,]/, '.');
  else text = text.replace(',', '.');
  const number = Number(text);
  return Number.isFinite(number) ? (negative ? -number : number) : null;
}

/** Ngày: số serial của Excel, dd/mm/yyyy hoặc yyyy-mm-dd → dd/mm/yyyy. */
export function parseDate(value: Cell): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const date = new Date((Math.floor(value) - 25569) * 86_400_000);
    return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
  }
  const text = String(value ?? '').trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (iso) return `${pad(+iso[3])}/${pad(+iso[2])}/${iso[1]}`;
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})/.exec(text);
  return local ? `${pad(+local[1])}/${pad(+local[2])}/${local[3].length === 2 ? `20${local[3]}` : local[3]}` : text;
}

/** Số hóa đơn so theo giá trị: "00004611" = "4611". */
const invoiceKey = (value: Cell) => norm(value).replace(/\s/g, '').replace(/^0+(?=.)/, '');
/** "1C26TDD" (MISA ghi kèm mẫu số) = "C26TDD" (cổng thuế). */
const seriesKey = (value: Cell) => norm(value).replace(/\s/g, '').toUpperCase().replace(/^\d+(?=[CK]\d{2})/, '');

/**
 * Gom các dòng của một bảng thành từng hóa đơn (bảng kê, sổ chi tiết có nhiều dòng cho một hóa đơn).
 * Cột "Tổng tiền …" của cổng lặp cùng một số trên mọi dòng thì lấy một lần; cột khác thì cộng dồn.
 */
export function readInvoices(rows: Rows, map: Mapping, basis: Basis): { invoices: Invoice[]; orphans: Orphan[] } {
  const column = basis === 'total' ? map.total : basis === 'pretax' ? map.pretax : map.tax;
  const composed = column < 0;
  const sumLines = composed || !/^tổng tiền/.test(norm(rows[map.headerRow]?.[column]));
  const amountOf = (row: Cell[]) => {
    if (composed) {
      const before = parseMoney(row[map.pretax] ?? null);
      return before === null ? null : before + (parseMoney(row[map.tax] ?? null) ?? 0);
    }
    // Cổng thuế vẫn ghi tổng tiền cho hóa đơn đã bị thay thế / hủy — hóa đơn đó không còn giá trị.
    if (map.status >= 0 && /đã bị (thay thế|hủy|huỷ|xóa|xoá)/.test(norm(row[map.status]))) return 0;
    let value = parseMoney(row[column] ?? null);
    if (map.total >= 0 && map.pretax >= 0) {
      const total = parseMoney(row[map.total] ?? null);
      const before = parseMoney(row[map.pretax] ?? null);
      const tax = map.tax >= 0 ? parseMoney(row[map.tax] ?? null) : null;
      // Hóa đơn không tách thuế (chỉ có tổng tiền) thì tiền chưa thuế chính là tổng.
      if (basis === 'pretax' && before === null && tax === null) value = total;
      // Hóa đơn điều chỉnh giảm: cổng ghi tổng dương trong khi tiền hàng âm.
      if (basis === 'total' && value !== null && before !== null && value > 0 && Math.abs(value + before + (tax ?? 0)) <= 1) value = -value;
    }
    const minus = map.minus >= 0 ? parseMoney(row[map.minus] ?? null) : null;
    return value === null && minus === null ? null : (value ?? 0) - (minus ?? 0);
  };

  const groups = new Map<string, { invoice: Invoice; amounts: number[] }>();
  const orphans: Orphan[] = [];
  for (const row of rows.slice(map.headerRow + 1)) {
    const number = invoiceKey(row[map.number] ?? '');
    const rate = map.rate >= 0 ? parseMoney(row[map.rate] ?? null) ?? 0 : 0;
    const original = amountOf(row);
    const amount = original !== null && rate > 1 ? Math.round(original * rate) : original;
    const date = map.date >= 0 ? parseDate(row[map.date] ?? null) : '';
    if (!/\d/.test(number)) {
      // Dòng cộng / tiêu đề nhóm không có ngày → bỏ; có ngày mà thiếu số hóa đơn thì báo ra.
      if (amount && /^\d{2}\/\d{2}\/\d{4}$/.test(date)) orphans.push({ date, amount, text: row.map((cell) => String(cell)).filter((cell) => /\p{L}{3}/u.test(cell)).slice(0, 2).join(' · ') });
      continue;
    }
    const series = map.series >= 0 ? seriesKey(row[map.series] ?? '') : '';
    const taxCode = map.taxCode >= 0 ? norm(row[map.taxCode]).replace(/[^\d-]/g, '') : '';
    const name = map.name >= 0 ? String(row[map.name] ?? '').trim() : '';
    const status = map.status >= 0 ? String(row[map.status] ?? '').trim() : '';
    const key = [series, number, date, taxCode || norm(name)].join('|');
    let group = groups.get(key);
    if (!group) groups.set(key, group = { invoice: { series, number, rawNumber: String(row[map.number]).trim(), date, amount: 0, taxCode, name, status, tax: null, fee: 0, rate: rate > 1 ? rate : 1 }, amounts: [] });
    if (amount !== null) group.amounts.push(amount);
    const exchange = rate > 1 ? rate : 1;
    if (map.tax >= 0) group.invoice.tax = (group.invoice.tax ?? 0) + (parseMoney(row[map.tax] ?? null) ?? 0) * exchange;
    if (map.fee >= 0) group.invoice.fee += (parseMoney(row[map.fee] ?? null) ?? 0) * exchange;
  }
  const invoices = [...groups.values()].map(({ invoice, amounts }) => {
    const repeated = !sumLines && amounts.every((value) => value === amounts[0]);
    invoice.amount = repeated ? amounts[0] ?? 0 : amounts.reduce((sum, value) => sum + value, 0);
    return invoice;
  });
  return { invoices, orphans };
}

/** Ghép hóa đơn giữa các nguồn (nguồn đầu là gốc): cùng số, ưu tiên đúng ký hiệu, ngày, tiền. */
export function compareInvoices(files: Invoice[][], tolerance: number): MatchedRow[] {
  type Group = { number: string; cells: (Invoice | null)[] };
  const groups: Group[] = [];
  const byNumber = new Map<string, Group[]>();
  const sameMoney = (a: number, b: number) => Math.abs(a - b) <= tolerance;
  const score = (invoice: Invoice, cells: (Invoice | null)[]) => {
    const others = cells.filter((cell): cell is Invoice => !!cell);
    const exact = others.some((other) => other.date === invoice.date && sameMoney(other.amount, invoice.amount));
    const sameSeries = !!invoice.series && others.some((other) => other.series === invoice.series);
    // Khác ký hiệu / MST: chỉ ghép khi trùng cả ngày lẫn tiền (gõ sai ở phần mềm) rồi báo ra.
    const otherSeries = !!invoice.series && !sameSeries && others.some((other) => other.series);
    const otherTax = !!invoice.taxCode && others.some((other) => other.taxCode && other.taxCode !== invoice.taxCode);
    if ((otherSeries || (otherTax && !sameSeries)) && !exact) return -1;
    const points = Math.max(...others.map((other) => (other.date === invoice.date ? 2 : 0) + (sameMoney(other.amount, invoice.amount) ? 4 : 0)
      + (invoice.name && norm(other.name) === norm(invoice.name) ? 1 : 0) + (other.taxCode && other.taxCode === invoice.taxCode ? 8 : 0)))
      + (sameSeries ? 32 : 0);
    // Chỉ trùng số, còn ngày, tiền, tên đều khác → hai hóa đơn khác nhau.
    const differentNames = !!invoice.name && others.every((other) => other.name && norm(other.name) !== norm(invoice.name));
    return points === 0 && differentNames ? -1 : points;
  };

  files.forEach((invoices, file) => {
    const pairs: { invoice: Invoice; group: Group; points: number }[] = [];
    for (const invoice of invoices) {
      for (const group of byNumber.get(invoice.number) || []) {
        const points = score(invoice, group.cells);
        if (points >= 0) pairs.push({ invoice, group, points });
      }
    }
    const placed = new Set<Invoice>();
    for (const { invoice, group } of pairs.sort((a, b) => b.points - a.points)) {
      if (placed.has(invoice) || group.cells[file]) continue;
      group.cells[file] = invoice;
      placed.add(invoice);
    }
    for (const invoice of invoices) {
      if (placed.has(invoice)) continue;
      const group: Group = { number: invoice.number, cells: files.map((_, index) => (index === file ? invoice : null)) };
      groups.push(group);
      byNumber.set(invoice.number, [...(byNumber.get(invoice.number) || []), group]);
    }
  });

  const differ = (values: string[]) => new Set(values.filter(Boolean)).size > 1;
  return groups.map(({ cells }, key) => {
    const present = cells.filter((cell): cell is Invoice => !!cell);
    const base = cells[0]?.amount ?? 0;
    return {
      key,
      series: present.find((cell) => cell.series)?.series || '',
      number: present[0].rawNumber,
      name: present.find((cell) => cell.name)?.name || '',
      cells,
      // Không có ở một nguồn mà mọi nơi đều 0 đ thì không phải chỗ lệch.
      missing: present.every((cell) => sameMoney(cell.amount, 0)) ? [] : cells.flatMap((cell, index) => (cell ? [] : [index])),
      moneyDiff: present.some((cell) => !sameMoney(cell.amount, present[0].amount)),
      dateDiff: differ(present.map((cell) => cell.date)),
      taxDiff: differ(present.map((cell) => cell.taxCode)),
      seriesDiff: differ(present.map((cell) => cell.series)),
      impact: Math.max(0, ...cells.slice(1).map((cell) => Math.abs((cell?.amount ?? 0) - base))),
      status: present.map((cell) => cell.status).find((status) => status && norm(status) !== 'hóa đơn mới') || '',
    };
  });
}

const vnd = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const money = (value: number) => `${vnd.format(value)} đ`;
const days = (date: string) => { const [d, m, y] = date.split('/').map(Number); return Date.UTC(y, m - 1, d) / 86_400_000; };
const month = (date: string) => (/^\d{2}\/\d{2}\/\d{4}$/.test(date) ? date.slice(3) : '');
const REPLACED = /đã bị (thay thế|hủy|huỷ|xóa|xoá)/;

/** Tháng của kỳ đang đối chiếu = tháng có nhiều hóa đơn nhất. */
export function mainMonth(rows: MatchedRow[]): string {
  const count = new Map<string, number>();
  for (const row of rows) {
    const value = month(row.cells.find(Boolean)?.date || '');
    if (value) count.set(value, (count.get(value) || 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

/**
 * Giải thích vì sao một dòng bị lệch so với nguồn gốc (nguồn đầu tiên): chuyện gì xảy ra, số liệu hai bên,
 * kế toán cần làm gì. Mỗi nguyên nhân một dòng; chuỗi rỗng = khớp.
 */
export function explain(row: MatchedRow, rows: MatchedRow[], names: string[], orphans: Orphan[][], tolerance: number, checkDate = true, period = mainMonth(rows)): string {
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(tolerance, 1);
  const base = row.cells[0];
  const first = row.cells.find((cell): cell is Invoice => !!cell)!;
  const goc = names[0];
  const reasons: string[] = [];
  const add = (text: string) => { if (!reasons.includes(text)) reasons.push(text); };
  const status = norm(row.status);

  // ---- Nguồn không có hóa đơn này ----
  const absent: string[] = [];
  // Nguồn gốc cũng không có → nói một lần: đang chỉ có ở đâu.
  if (!base && row.missing.length) {
    const have = row.cells.flatMap((cell, index) => (cell ? [names[index]] : [])).join(' và ');
    add(`Chỉ có trong ${have} (${money(first.amount)}, ngày ${first.date || '?'}), KHÔNG có trong ${goc}. Có thể do ghi sai số hoặc ký hiệu, hóa đơn thuộc kỳ khác, hoặc hạch toán mà chưa có hóa đơn. Cần tìm chứng từ gốc và tra số này trên cổng thuế.`);
  }
  for (const index of base ? row.missing : []) {
    const name = names[index];
    const other = base!;
    // Dòng không ghi số hóa đơn có đúng số tiền (một dòng, hoặc cộng các dòng cùng ngày).
    const loose = orphans[index] || [];
    const sameDay = new Map<string, number>();
    for (const item of loose) sameDay.set(item.date, (sameDay.get(item.date) || 0) + item.amount);
    const line = loose.find((item) => near(item.amount, other.amount));
    const lineDate = line?.date || [...sameDay].find(([, sum]) => near(sum, other.amount))?.[0];
    // Một số hóa đơn khác chỉ có ở nguồn này mà đúng số tiền → nhiều khả năng gõ sai số.
    const typo = rows.find((item) => item !== row && !item.cells[0] && item.cells[index] && near(item.cells[index]!.amount, other.amount))?.cells[index];
    if (lineDate) {
      const text = line?.text || loose.find((item) => item.date === lineDate)?.text || '';
      add(`${name}: số tiền ${money(other.amount)} đã được ghi ngày ${lineDate}${text ? ` ("${text}")` : ''} nhưng BỎ TRỐNG cột Số hóa đơn nên không đối chiếu được. Tiền không mất; cần điền số hóa đơn ${row.number} vào dòng đó.`);
    } else if (typo) {
      add(`${name}: có hóa đơn số ${typo.number} đúng ${money(typo.amount)} nhưng không có số đó trên ${goc} → nhiều khả năng nhập SAI SỐ HÓA ĐƠN (đúng là ${row.number}). Cần sửa số.`);
    } else {
      absent.push(name);
    }
  }
  if (absent.length && base) {
    const who = absent.join(' và ');
    const facts = `${money(base.amount)}${base.date ? `, lập ngày ${base.date}` : ''}`;
    const old = /(?:thay thế|điều chỉnh)(?: cho)? hđ (?:số )?(\d+)/.exec(status)?.[1];
    if (/^hóa đơn thay thế/.test(status)) {
      add(`${who}: CHƯA NHẬP hóa đơn thay thế (${facts}). Cổng ghi "${row.status}": hóa đơn cũ${old ? ` số ${old}` : ''} đã hết giá trị, phải ghi hóa đơn mới này thay vào, nếu không sẽ thiếu ${money(base.amount)}.`);
    } else if (/^hóa đơn điều chỉnh/.test(status)) {
      add(`${who}: CHƯA NHẬP hóa đơn điều chỉnh (${facts}). Cổng ghi "${row.status}". Thiếu hóa đơn này thì số trên phần mềm đang ${base.amount < 0 ? 'CAO' : 'THẤP'} hơn thực tế ${money(Math.abs(base.amount))}.`);
    } else if (base.tax !== null && near(base.tax, 0)) {
      add(`${who}: không có hóa đơn này (${facts}). Hóa đơn không có thuế GTGT nên không ảnh hưởng tiền thuế, nhưng tổng tiền đang thiếu ${money(base.amount)}. Nếu đơn vị có đưa hóa đơn không thuế vào bảng kê / sổ thì cần nhập bổ sung.`);
    } else {
      add(`${who}: CHƯA NHẬP hóa đơn này (${facts}${base.tax ? `, thuế ${money(base.tax)}` : ''}). Kiểm tra đã nhận hóa đơn chưa rồi nhập bổ sung.`);
    }
    if (period && month(base.date) && month(base.date) !== period) {
      add(`Lưu ý: hóa đơn lập tháng ${month(base.date)}, khác kỳ đang đối chiếu (${period}) nên dễ bị bỏ sót; xác định lại kỳ kê khai.`);
    }
  }

  // ---- Nguồn có hóa đơn nhưng ghi khác ----
  row.cells.forEach((cell, index) => {
    if (!cell || !base || !index) return;
    const name = names[index];
    const diff = cell.amount - base.amount;
    if (!near(diff, 0)) {
      const tax = base.tax ?? 0;
      const sides = `${goc} ${money(base.amount)}, ${name} ${money(cell.amount)}, chênh ${diff > 0 ? '+' : ''}${money(diff)}.`;
      if (near(base.amount, 0) && REPLACED.test(norm(base.status))) add(`${sides} Cổng ghi "${base.status}" nên hóa đơn này không còn giá trị, nhưng ${name} vẫn ghi tiền → cần hủy bút toán và chỉ ghi hóa đơn thay thế.`);
      else if (near(cell.amount, -base.amount)) add(`${sides} Ghi NGƯỢC DẤU: hóa đơn điều chỉnh ${base.amount < 0 ? 'giảm phải ghi âm' : 'tăng phải ghi dương'}.`);
      else if (base.rate > 1) add(`${sides} Hóa đơn ngoại tệ: cổng ${exact.format(base.amount / base.rate)} × tỷ giá ${exact.format(base.rate)}; ${name} đang tính theo tỷ giá khoảng ${vnd.format(cell.amount / (base.amount / base.rate))}. Cần thống nhất tỷ giá ghi sổ.`);
      else if (base.fee && near(Math.abs(diff), base.fee)) add(`${sides} Đúng bằng TIỀN PHÍ ${money(base.fee)} trên hóa đơn: một bên tính phí vào tiền hàng, một bên để riêng. Xem phí này có thuộc giá tính thuế không.`);
      else if (tax && near(diff, -tax)) add(`${sides} Đúng bằng tiền thuế: ${name} ghi THIẾU thuế GTGT ${money(tax)}.`);
      else if (tax && near(diff, tax)) add(`${sides} Đúng bằng tiền thuế: ${name} CỘNG THỪA thuế GTGT ${money(tax)} (có thể đã gộp thuế vào tiền hàng).`);
      else if (Math.abs(diff) < 1000) add(`${sides} Chênh nhỏ do LÀM TRÒN từng dòng hàng.`);
      else add(`${sides} ${name} ghi ${diff > 0 ? 'THỪA' : 'THIẾU'}: mở hóa đơn gốc so từng dòng hàng (có thể nhập thiếu / thừa dòng hoặc gõ sai số tiền).`);
    }
    if (checkDate && cell.date && base.date && cell.date !== base.date) {
      const gap = days(cell.date) - days(base.date);
      const other = month(cell.date) !== month(base.date) ? ' KHÁC THÁNG nên làm lệch số giữa các kỳ.' : ' Cùng tháng, tổng kỳ không đổi.';
      add(`${name}: ghi ngày ${cell.date}, hóa đơn lập ngày ${base.date}${Number.isFinite(gap) ? ` (${gap < 0 ? 'sớm' : 'muộn'} ${Math.abs(gap)} ngày)` : ''}.${other} Sửa ngày chứng từ / ngày hóa đơn cho đúng.`);
    }
    if (cell.series && base.series && cell.series !== base.series) {
      add(`${name}: ghi ký hiệu ${cell.series}, trên cổng là ${base.series}. Tiền không lệch nhưng bảng kê khai sai ký hiệu → sửa lại.`);
    }
    if (cell.taxCode && base.taxCode && cell.taxCode !== base.taxCode) {
      add(cell.taxCode.split('-')[0] === base.taxCode.split('-')[0]
        ? `${name}: MST ${cell.taxCode}, trên hóa đơn là ${base.taxCode} (khác đuôi chi nhánh) → chọn đúng mã đối tượng.`
        : `${name}: MST ${cell.taxCode} KHÁC MST trên hóa đơn ${base.taxCode} → kiểm tra có chọn nhầm đối tượng không.`);
    }
  });
  // Hóa đơn khớp nhưng cổng báo đã bị điều chỉnh / thay thế sau đó → nhắc kế toán.
  if (!reasons.length) return '';
  if (/đã bị điều chỉnh/.test(status)) add(`Lưu ý trên cổng: "${row.status}".`);
  return reasons.join('\n');
}
