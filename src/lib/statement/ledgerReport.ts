import type { Company, LedgerEntry, Transaction } from '../../types/transaction';
import { matchLedger } from './ledger';
import { normalizeText, parseVnDate } from '../core/text';

/**
 * Hãng bay / đối tác nạp tiền theo đợt: tiền chuyển cho hãng không bằng từng hóa đơn nên chỉ so tổng theo tháng.
 * `supplier` khớp tên nhà cung cấp trong sổ mua hàng, `bank` khớp diễn giải trên sao kê (cả hai đã bỏ dấu, IN HOA).
 * Thêm hãng mới tại đây.
 */
export const AIRLINE_GROUPS: { label: string; supplier: RegExp; bank: RegExp }[] = [
  { label: 'Vietjet', supplier: /VIETJET/, bank: /VIETJET|\bVJ\b|\bVJC\b/ },
  // "MDL 37961814 … kỳ báo cáo" là suy đoán từ diễn giải chuyển khoản (MDL = mã đại lý), cần kế toán xác nhận đúng là Vietnam Airlines.
  { label: 'Vietnam Airlines', supplier: /TONG CONG TY HANG KHONG VIET NAM|VIETNAM AIRLINES/, bank: /VIETNAM AIRLINES|\bVNA\b|\bHKVN\b|MDL 37961814|KY BAO CAO/ },
  { label: 'Tre Việt (Bamboo)', supplier: /TRE VIET|BAMBOO/, bank: /TRE VIET|BAMBOO|BANBOO/ },
  { label: 'F.C Việt Nam', supplier: /F\.?C VIET NAM|\bF\.?C VN\b/, bank: /\bFC ?VN\b|\bF\.C VN\b/ },
];

/**
 * Chứng từ đã thanh toán ngay lúc ghi sổ (PT = phiếu thu, PC = phiếu chi, thường là tiền mặt) thì không có trên sao kê;
 * BH / MH là bán / mua chưa thu / chưa trả tiền. Đây là quy ước đặt số chứng từ của dữ liệu mẫu, cần kế toán xác nhận.
 */
const SETTLED_AT_POSTING = /^(PT|PC)/i;
const ANONYMOUS = /KHACH (KHONG LAY HOA DON|LE)\b/;

export interface MoneyCount {
  count: number;
  total: number;
}

export interface SideReport {
  title: string;
  entries: MoneyCount;
  settledAtPosting: MoneyCount;
  open: MoneyCount;
  /** Hóa đơn đã ghép được với một dòng sao kê (không kể trạng thái). */
  matched: MoneyCount;
  /** Hóa đơn chưa thanh toán mà chưa thấy dòng tiền nào, tiền lớn đứng đầu. */
  openUnmatched: LedgerEntry[];
  /** Dòng sao kê trong kỳ của sổ mà không ghép được hóa đơn nào. */
  bankUnmatched: Transaction[];
  bankInRange: MoneyCount;
}

export interface AirlineMonth {
  month: string;
  bought: number;
  paid: number;
  /** Mua trừ chi, cộng dồn từ đầu kỳ: dương = còn nợ hãng, âm = đã nạp dư. */
  balance: number;
}

export interface AirlineReport {
  label: string;
  months: AirlineMonth[];
  bought: number;
  paid: number;
}

export interface LedgerReport {
  sales: SideReport | null;
  purchases: SideReport | null;
  airlines: AirlineReport[];
  range: { from: string; to: string } | null;
}

const monthOf = (date: Date) => `${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;
const dateText = (date: Date) =>
  `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;
const sum = (items: number[]): MoneyCount => ({ count: items.length, total: items.reduce((a, b) => a + b, 0) });

function sideReport(
  title: string,
  entries: LedgerEntry[],
  bank: Transaction[],
  amountOf: (transaction: Transaction) => number,
  company: Company,
  ownNames: string[],
  from: Date,
  to: Date,
): SideReport {
  const linked = new Set<LedgerEntry>();
  const bankUnmatched: Transaction[] = [];
  const inRange = bank.filter((transaction) => {
    const date = parseVnDate(transaction.transactionDate);
    return amountOf(transaction) > 0 && date && date >= from && date <= to;
  });
  for (const transaction of inRange) {
    const match = matchLedger(transaction, company, ownNames);
    if (match?.entries.length) match.entries.forEach((entry) => linked.add(entry));
    else bankUnmatched.push(transaction);
  }
  const settled = entries.filter((entry) => SETTLED_AT_POSTING.test(entry.voucherNo));
  const open = entries.filter((entry) => !SETTLED_AT_POSTING.test(entry.voucherNo));
  return {
    title,
    entries: sum(entries.map((entry) => entry.total)),
    settledAtPosting: sum(settled.map((entry) => entry.total)),
    open: sum(open.map((entry) => entry.total)),
    matched: sum([...linked].map((entry) => entry.total)),
    openUnmatched: open
      .filter((entry) => !linked.has(entry) && !ANONYMOUS.test(normalizeText(entry.name)))
      .sort((a, b) => b.total - a.total),
    bankUnmatched: bankUnmatched.sort((a, b) => amountOf(b) - amountOf(a)),
    bankInRange: sum(inRange.map(amountOf)),
  };
}

function airlineReports(company: Company, bank: Transaction[], from: Date, to: Date): AirlineReport[] {
  const months: string[] = [];
  for (let cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); cursor <= to; cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))) {
    months.push(monthOf(cursor));
  }
  return AIRLINE_GROUPS.map((group) => {
    const bought = new Map<string, number>();
    const paid = new Map<string, number>();
    for (const entry of company.purchases) {
      const date = parseVnDate(entry.date);
      if (date && group.supplier.test(normalizeText(entry.name))) bought.set(monthOf(date), (bought.get(monthOf(date)) || 0) + entry.total);
    }
    for (const transaction of bank) {
      const date = parseVnDate(transaction.transactionDate);
      if (!date || date < from || date > to || !(transaction.debitAmount || 0)) continue;
      if (group.bank.test(normalizeText(transaction.description))) paid.set(monthOf(date), (paid.get(monthOf(date)) || 0) + (transaction.debitAmount || 0));
    }
    let balance = 0;
    const rows = months.map((month) => {
      const b = bought.get(month) || 0;
      const p = paid.get(month) || 0;
      balance += b - p;
      return { month, bought: b, paid: p, balance };
    });
    return { label: group.label, months: rows, bought: rows.reduce((a, r) => a + r.bought, 0), paid: rows.reduce((a, r) => a + r.paid, 0) };
  }).filter((report) => report.bought || report.paid);
}

/** Đối chiếu ngược: hóa đơn trong sổ chưa thấy tiền, dòng sao kê chưa thấy hóa đơn, và công nợ hãng bay theo tháng. Chỉ xét kỳ có dữ liệu trong sổ. */
export function buildLedgerReport(transactions: Transaction[], company: Company, ownNames: string[]): LedgerReport {
  const dates = [...company.sales, ...company.purchases]
    .map((entry) => parseVnDate(entry.date))
    .filter((date): date is Date => !!date)
    .sort((a, b) => a.getTime() - b.getTime());
  if (!dates.length) return { sales: null, purchases: null, airlines: [], range: null };
  const from = dates[0];
  const to = dates[dates.length - 1];
  return {
    sales: company.sales.length
      ? sideReport('Bán hàng ↔ tiền thu', company.sales, transactions, (t) => t.creditAmount || 0, company, ownNames, from, to)
      : null,
    purchases: company.purchases.length
      ? sideReport('Mua hàng ↔ tiền chi', company.purchases, transactions, (t) => t.debitAmount || 0, company, ownNames, from, to)
      : null,
    airlines: airlineReports(company, transactions, from, to),
    range: { from: dateText(from), to: dateText(to) },
  };
}
