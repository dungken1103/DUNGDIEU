import type { Invoice, Transaction } from '../../types/transaction';
import { amountOf, directionOf } from '../statement/accounting';
import { DAY_MS, nameKey, parseVnDate } from '../core/text';

/** Hóa đơn và giao dịch chi cách nhau tối đa 90 ngày (trả trước hoặc trả sau). */
const MAX_DAY_GAP = 90;

const linkedInvoiceIds = (transactions: Transaction[]) =>
  new Set(transactions.flatMap((transaction) => transaction.accounting?.invoiceIds || []));

function withinGap(transaction: Transaction, invoices: Invoice[]) {
  const paidOn = parseVnDate(transaction.transactionDate);
  return invoices.every((invoice) => {
    const issuedOn = parseVnDate(invoice.invoiceDate);
    return !paidOn || !issuedOn || Math.abs(paidOn.getTime() - issuedOn.getTime()) <= MAX_DAY_GAP * DAY_MS;
  });
}

function sellerMatches(transaction: Transaction, invoice: Invoice) {
  const seller = nameKey(invoice.sellerName || '');
  if (seller.length < 6) return false;
  const objectName = nameKey(transaction.accounting?.objectName || '');
  const description = nameKey(transaction.description);
  return (objectName.length >= 6 && (seller.includes(objectName) || objectName.includes(seller))) || description.includes(seller);
}

/** Giao dịch chi có thể ghép với nhóm hóa đơn: cùng tổng tiền, chưa ghép hóa đơn khác, ngày gần nhau. */
export function candidateTransactions(transactions: Transaction[], invoices: Invoice[]): Transaction[] {
  const total = invoices.reduce((sum, invoice) => sum + (invoice.totalAmount || 0), 0);
  if (!total) return [];
  return transactions.filter(
    (transaction) =>
      directionOf(transaction) === 'OUT' &&
      amountOf(transaction) === total &&
      !transaction.accounting?.invoiceIds.length &&
      withinGap(transaction, invoices),
  );
}

/**
 * Tự ghép hóa đơn chưa ghép với giao dịch chi. Chỉ ghép khi có DUY NHẤT một giao dịch phù hợp
 * (hoặc duy nhất một giao dịch khớp tên người bán); còn lại để người dùng chọn.
 * Thử từng hóa đơn trước, sau đó thử gộp các hóa đơn cùng người bán (một lần chi trả nhiều hóa đơn).
 */
export function autoMatchInvoices(transactions: Transaction[], invoices: Invoice[]): Transaction[] {
  const next = transactions.map((transaction) =>
    transaction.accounting
      ? { ...transaction, accounting: { ...transaction.accounting, invoiceIds: [...transaction.accounting.invoiceIds] } }
      : transaction,
  );
  const linked = linkedInvoiceIds(next);

  const tryLink = (group: Invoice[]) => {
    const candidates = candidateTransactions(next, group);
    const byName = candidates.filter((transaction) => group.every((invoice) => sellerMatches(transaction, invoice)));
    const chosen = candidates.length === 1 ? candidates[0] : byName.length === 1 ? byName[0] : undefined;
    if (!chosen?.accounting) return;
    chosen.accounting.invoiceIds = group.map((invoice) => invoice.id);
    group.forEach((invoice) => linked.add(invoice.id));
  };

  invoices.filter((invoice) => !linked.has(invoice.id)).forEach((invoice) => tryLink([invoice]));

  const bySeller = new Map<string, Invoice[]>();
  invoices
    .filter((invoice) => !linked.has(invoice.id) && (invoice.sellerTaxCode || invoice.sellerName))
    .forEach((invoice) => {
      const key = invoice.sellerTaxCode || nameKey(invoice.sellerName || '');
      bySeller.set(key, [...(bySeller.get(key) || []), invoice]);
    });
  bySeller.forEach((group) => {
    if (group.length >= 2) tryLink(group);
  });

  return next;
}

export function invoiceLabel(invoice: Invoice) {
  return `HĐ ${invoice.invoiceNo || '?'}${invoice.invoiceDate ? ` ngày ${invoice.invoiceDate}` : ''}`;
}
