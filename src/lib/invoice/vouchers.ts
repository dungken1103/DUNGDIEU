import type { Company, Invoice, Issue, NumberingSettings, StatementFile, Transaction, VoucherType } from '../../types/transaction';
import { CASH_ACCOUNT, amountOf, directionOf } from '../statement/accounting';
import { buildCatalogIndex, isEmployeeCode, type CatalogIndex } from '../statement/objects';
import { formatMoney } from '../core/text';

export type VoucherRow = Record<string, string | number | null>;

export interface VoucherBuild {
  receipts: VoucherRow[];
  payments: VoucherRow[];
  /** Phiếu thu / chi tiền mặt (quy tắc chỉ định). */
  cashReceipts: VoucherRow[];
  cashPayments: VoucherRow[];
  voucherNoById: Map<string, string>;
  issues: Issue[];
  /** Số giao dịch còn trống TK Nợ / TK Có: chỉ nhắc, không tính là lỗi (ô trống đã tô ở bảng Hạch toán). */
  missingAccounts: number;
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

/** Cột "Lý do thu / Lý do chi / Lý do nộp" mặc định theo loại phiếu, đúng giá trị trong danh sách của MISA. */
const DEFAULT_REASONS: Record<VoucherType, string> = {
  RECEIPT: 'Thu khác',
  PAYMENT: 'Chi khác',
  CASH_RECEIPT: 'Rút tiền gửi về nhập quỹ',
  CASH_PAYMENT: 'Gửi tiền vào ngân hàng',
};

/**
 * Loại phiếu sẽ xuất cho một giao dịch: quy tắc ép loại phiếu (vd "nop quy" → Phiếu chi tiền mặt) thắng chiều tiền;
 * chi cho nhân viên (kể cả mã nhân viên người dùng tự chọn, chưa bấm "Gợi ý lại") → Phiếu thu tiền mặt.
 */
export function voucherTypeOf(transaction: Transaction, catalog: CatalogIndex): VoucherType {
  const accounting = transaction.accounting;
  const direction = directionOf(transaction);
  if (accounting?.voucherType) return accounting.voucherType;
  if (direction === 'OUT' && isEmployeeCode(accounting?.objectCode, catalog)) return 'CASH_RECEIPT';
  return direction === 'IN' ? 'RECEIPT' : 'PAYMENT';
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
  const nextCashReceipt = createNumberer('PTM', 1, numbering.resetMode);
  const nextCashPayment = createNumberer('PC', 1, numbering.resetMode);
  const fileByIndex = new Map(files.map((file) => [file.index, file]));
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const catalog = buildCatalogIndex(company);
  // Tài khoản ngân hàng của công ty theo số (chỉ chữ số): ghi số TK và tên ngân hàng đúng như khai trong phần mềm.
  const digits = (value: string) => (value || '').replace(/\D/g, '');
  const ownAccounts = new Map(
    (company.bankAccounts || []).filter((account) => digits(account.accountNumber).length >= 6).map((account) => [digits(account.accountNumber), account]),
  );

  const receipts: VoucherRow[] = [];
  const payments: VoucherRow[] = [];
  const cashReceipts: VoucherRow[] = [];
  const cashPayments: VoucherRow[] = [];
  const voucherNoById = new Map<string, string>();
  const issues: Issue[] = [];
  let missingAccounts = 0;

  transactions.forEach((transaction, position) => {
    const accounting = transaction.accounting;
    // Khoản loại trừ (phí ngân hàng, lãi tiền gửi…): không xuất phiếu, không đánh số, không báo lỗi thiếu TK.
    if (accounting?.excluded) return;
    // Giao dịch trùng ở tệp sao kê khác (đã có ở tệp trước): không xuất phiếu lần nữa.
    if (transaction.duplicateOf) return;
    const header = fileByIndex.get(transaction.sourceFileIndex)?.header;
    const statementAccount = ownAccounts.get(digits(header?.accountNumber || ''));
    // Diễn giải nhắc tới một tài khoản khác cũng của công ty → chuyển tiền nội bộ giữa các tài khoản.
    const otherOwnAccount = (transaction.description.match(/\d{6,}/g) || [])
      .map((number) => ownAccounts.get(number))
      .find((account) => account && account !== statementAccount);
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
    if (!accounting.debitAccount || !accounting.creditAccount) missingAccounts += 1;
    if (accounting.objectStatus === 'AMBIGUOUS' && !accounting.objectCode) {
      problem(`tên "${accounting.objectName}" khớp nhiều đối tượng (${accounting.candidates.join(', ')}) — cần chọn một.`);
    }

    const direction = directionOf(transaction);
    const amount = amountOf(transaction);
    // Tên đối tượng như cột "Đối tượng": tên trong sổ, hoặc tên của mã trong danh mục. Không có đối tượng → rỗng.
    const objectLabel = accounting.exportName
      || (accounting.objectCode ? catalog.byCode.get(accounting.objectCode.toUpperCase())?.name || accounting.objectName || accounting.objectCode : '');
    const common = {
      postingDate: transaction.transactionDate,
      documentDate: transaction.transactionDate,
      // Luôn ghi MÃ đối tượng (khớp sổ bán / mua hàng thì là mã khách hàng / NCC trong sổ); không ghi tên.
      objectCode: accounting.objectCode,
      // Cột "Tên đối tượng" của mẫu AMIS / SME (mẫu ASP không có cột này).
      objectName: objectLabel,
      bankAccountNo: statementAccount?.accountNumber || header?.accountNumber || '',
      bankName: statementAccount?.bankName || header?.bankName || '',
      reason: '',
      description: transaction.description,
      debitAccount: accounting.debitAccount,
      creditAccount: accounting.creditAccount,
      amount,
      lineObjectCode: accounting.objectCode,
    };

    const type = voucherTypeOf(transaction, catalog);
    // Lý do thu / chi mặc định theo loại phiếu (danh sách lý do của MISA).
    common.reason = DEFAULT_REASONS[type];
    // Chi cho nhân viên chuyển sang Phiếu thu tiền mặt: thiếu TK Nợ thì lấy TK tiền mặt.
    if (!accounting.voucherType && direction === 'OUT' && type === 'CASH_RECEIPT' && !accounting.debitAccount) {
      common.debitAccount = CASH_ACCOUNT;
    }
    const address = catalog.byCode.get(accounting.objectCode.toUpperCase())?.address || '';
    // "Diễn giải lý do" (quy tắc hoặc sửa tay ở bảng Hạch toán) → cột Diễn giải lý do thu / chi / nộp (phiếu chi tiền gửi: Nội dung thanh toán).
    const reasonText = accounting.reason?.trim() || '';
    const paidTo = reasonText || (objectLabel ? 'Chuyển tiền cho ' + objectLabel : '');
    if (type === 'CASH_RECEIPT') {
      const voucherNo = nextCashReceipt(transaction.transactionDate);
      voucherNoById.set(transaction.id, voucherNo);
      cashReceipts.push({ ...common, voucherNo, address, reasonDescription: reasonText || transaction.description });
      return;
    }
    if (type === 'RECEIPT') {
      const voucherNo = nextReceipt(transaction.transactionDate);
      voucherNoById.set(transaction.id, voucherNo);
      // Phiếu thu tiền gửi: có đối tượng → "Thu tiền của <tên>"; không có → giữ diễn giải sao kê.
      const receivedFrom = objectLabel ? `Thu tiền của ${objectLabel}` : '';
      receipts.push({ ...common, voucherNo, reasonDescription: reasonText || receivedFrom || transaction.description, sameDayAmountObject: (settings.dayAmountColumnMode === 'ALL' ? accounting.sameDayAmountAll?.join('; ') : accounting.sameDayAmountObject) || '' });
      return;
    }

    const cashPayment = type === 'CASH_PAYMENT';
    const target = cashPayment ? cashPayments : payments;
    const voucherNo = cashPayment ? nextCashPayment(transaction.transactionDate) : nextPayment(transaction.transactionDate);
    voucherNoById.set(transaction.id, voucherNo);
    const paymentCommon = {
      ...common,
      voucherNo,
      address,
      // Phiếu chi tiền mặt: "Diễn giải lý do chi" cùng nội dung với "Nội dung thanh toán" của phiếu chi tiền gửi.
      reasonDescription: paidTo,
      paymentMethod: settings.paymentMethod,
      paymentContent: paidTo,
      // Chuyển sang TK khác của chính công ty → số TK đó; không thì số TK đối ứng (bên nhận) nếu sao kê có cột này.
      receiverAccountNo: otherOwnAccount?.accountNumber || transaction.counterAccount || '',
      receiverBankName: otherOwnAccount?.bankName || '',
    };

    const linked = accounting.invoiceIds.map((id) => invoiceById.get(id)).filter((invoice): invoice is Invoice => !!invoice);
    if (!linked.length) {
      target.push(paymentCommon);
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
      target.push({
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
        target.push({
          ...paymentCommon,
          description: `Thuế GTGT hóa đơn số ${invoice.invoiceNo || ''}`.trim(),
          debitAccount: settings.vatAccountCode,
          amount: invoice.vatAmount,
        });
      }
    }
  });

  return { receipts, payments, cashReceipts, cashPayments, voucherNoById, issues, missingAccounts };
}
