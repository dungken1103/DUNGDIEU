import type { Company, Invoice, Issue, NumberingSettings, StatementFile, Transaction } from '../types/transaction';
import { amountOf, directionOf } from './accounting';
import { buildCatalogIndex } from './objects';
import { formatMoney } from './text';

export type VoucherRow = Record<string, string | number | null>;

export interface VoucherBuild {
  receipts: VoucherRow[];
  payments: VoucherRow[];
  voucherNoById: Map<string, string>;
  issues: Issue[];
}

const pad = (value: number) => String(value).padStart(4, '0');

/**
 * Bộ đánh số theo mẫu MISA: PT0001… / UNC0001… (liên tục) hoặc PT01/0001… (đánh lại mỗi tháng).
 * Số bắt đầu chỉ áp dụng cho tháng đầu tiên khi đánh theo tháng.
 */
export function createNumberer(prefix: string, start: number, resetMode: NumberingSettings['resetMode']) {
  let current = Math.max(1, Math.floor(start) || 1);
  let month: string | null = null;
  return (date: string) => {
    if (resetMode === 'MONTHLY') {
      const nextMonth = date.slice(3, 10);
      if (month !== null && nextMonth !== month) current = 1;
      month = nextMonth;
      return `${prefix}${nextMonth.slice(0, 2)}/${pad(current++)}`;
    }
    return `${prefix}${pad(current++)}`;
  };
}

/**
 * Dựng các dòng Phiếu thu / Phiếu chi tiền gửi theo đúng cột của file mẫu.
 * Mỗi giao dịch = một số chứng từ; giao dịch chi có hóa đơn tách thành dòng chi phí + dòng thuế (cùng số UNC).
 */
export function buildVouchers(
  transactions: Transaction[],
  files: StatementFile[],
  invoices: Invoice[],
  company: Company,
): VoucherBuild {
  const settings = company.settings;
  const numbering = settings.numbering;
  const custom = numbering.startMode === 'CUSTOM';
  const nextReceipt = createNumberer('PT', custom ? numbering.receiptStart : 1, numbering.resetMode);
  const nextPayment = createNumberer('UNC', custom ? numbering.paymentStart : 1, numbering.resetMode);
  const fileByIndex = new Map(files.map((file) => [file.index, file]));
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const catalog = buildCatalogIndex(company);

  const receipts: VoucherRow[] = [];
  const payments: VoucherRow[] = [];
  const voucherNoById = new Map<string, string>();
  const issues: Issue[] = [];

  transactions.forEach((transaction, position) => {
    const accounting = transaction.accounting;
    const header = fileByIndex.get(transaction.sourceFileIndex)?.header;
    const stt = position + 1;
    const problem = (message: string) =>
      issues.push({
        level: 'error',
        message: `Dòng ${stt} (${transaction.transactionDate}): ${message}`,
        transactionId: transaction.id,
        fileIndex: transaction.sourceFileIndex,
        page: transaction.pageNumber,
      });

    if (!accounting) return problem('chưa có thông tin hạch toán (chưa chọn công ty).');
    if (!accounting.debitAccount) problem('chưa có TK Nợ.');
    if (!accounting.creditAccount) problem('chưa có TK Có.');
    if (accounting.objectStatus === 'AMBIGUOUS' && !accounting.objectCode) {
      problem(`tên "${accounting.objectName}" khớp nhiều đối tượng (${accounting.candidates.join(', ')}) — cần chọn một.`);
    }

    const direction = directionOf(transaction);
    const amount = amountOf(transaction);
    const common = {
      postingDate: transaction.transactionDate,
      documentDate: transaction.transactionDate,
      // Khớp hóa đơn trong sổ bán / mua hàng: ghi nguyên tên khách hàng / NCC trong sổ; còn lại ghi mã đối tượng.
      objectCode: accounting.exportName || accounting.objectCode,
      bankAccountNo: header?.accountNumber || '',
      bankName: header?.bankName || '',
      reason: accounting.reason,
      description: transaction.description,
      debitAccount: accounting.debitAccount,
      creditAccount: accounting.creditAccount,
      amount,
      lineObjectCode: accounting.objectCode,
    };

    if (direction === 'IN') {
      const voucherNo = nextReceipt(transaction.transactionDate);
      voucherNoById.set(transaction.id, voucherNo);
      receipts.push({ ...common, voucherNo, reasonDescription: transaction.description, sameDayAmountObject: accounting.sameDayAmountObject || '' });
      return;
    }

    const voucherNo = nextPayment(transaction.transactionDate);
    voucherNoById.set(transaction.id, voucherNo);
    const paymentCommon = {
      ...common,
      voucherNo,
      paymentMethod: settings.paymentMethod,
      paymentContent: transaction.description,
      receiverAccountNo: '',
      receiverBankName: '',
    };

    const linked = accounting.invoiceIds.map((id) => invoiceById.get(id)).filter((invoice): invoice is Invoice => !!invoice);
    if (!linked.length) {
      payments.push(paymentCommon);
      return;
    }

    const invoiceTotal = linked.reduce((sum, invoice) => sum + (invoice.totalAmount || 0), 0);
    if (invoiceTotal !== amount) {
      problem(`tổng tiền hóa đơn ${formatMoney(invoiceTotal)} ≠ số tiền chi ${formatMoney(amount)}.`);
    }
    for (const invoice of linked) {
      if (invoice.amountBeforeTax === null || invoice.vatAmount === null) {
        problem(`hóa đơn số ${invoice.invoiceNo || '?'} thiếu tiền trước thuế hoặc tiền thuế.`);
      }
      const supplier = catalog.byCode.get(accounting.objectCode.toUpperCase());
      payments.push({
        ...paymentCommon,
        amount: invoice.amountBeforeTax,
        multiInvoice: linked.length > 1 ? 'Có' : 'Không',
        taxDescription: 'Thuế GTGT',
        hasInvoice: 'Có',
        amountBeforeTax: invoice.amountBeforeTax,
        vatRate: invoice.vatRate,
        vatAmount: invoice.vatAmount,
        vatAccount: settings.vatAccountCode,
        invoiceDate: invoice.invoiceDate,
        invoiceNo: invoice.invoiceNo,
        purchaseGroup: settings.purchaseGroup,
        supplierCode: accounting.objectCode,
        supplierName: invoice.sellerName || supplier?.name || '',
        supplierTaxCode: invoice.sellerTaxCode || supplier?.taxCode || '',
      });
      if (invoice.vatAmount) {
        payments.push({
          ...paymentCommon,
          description: `Thuế GTGT hóa đơn số ${invoice.invoiceNo || ''}`.trim(),
          debitAccount: settings.vatAccountCode,
          amount: invoice.vatAmount,
        });
      }
    }
  });

  return { receipts, payments, voucherNoById, issues };
}
