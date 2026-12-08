import type { Issue, StatementFile, Transaction } from '../../types/transaction';
import { formatMoney, parseVnDate } from '../core/text';

export interface RowCheck {
  /** Số dư tính toán tại dòng có in số dư. */
  expectedBalance: number | null;
  balanceError: boolean;
  /** Dòng nằm trong đoạn (từ mốc số dư trước) chứa sai lệch. */
  segmentError: boolean;
  messages: string[];
}

export interface FileCheck {
  file: StatementFile;
  transactionCount: number;
  totalDebit: number;
  totalCredit: number;
  computedClosing: number | null;
  debitMatches: boolean | null;
  creditMatches: boolean | null;
  closingMatches: boolean | null;
}

export interface Reconciliation {
  rows: Map<string, RowCheck>;
  files: FileCheck[];
  issues: Issue[];
  errorCount: number;
}

const FIELD_LABELS: Record<string, string> = {
  transactionDate: 'Ngày',
  documentNo: 'Số CT',
  description: 'Diễn giải',
  debitAmount: 'Ghi nợ',
  creditAmount: 'Ghi có',
  balance: 'Số dư',
};

export const fieldLabel = (field: string) => FIELD_LABELS[field] || field;

/**
 * Đối chiếu thuần bằng code: chuỗi số dư (chỉ so ở dòng có in số dư), tổng phát sinh,
 * số dư cuối kỳ, tính liên tục giữa các tệp và luật từng dòng.
 */
export function reconcile(files: StatementFile[], transactions: Transaction[]): Reconciliation {
  const rows = new Map<string, RowCheck>();
  const issues: Issue[] = [];
  const fileChecks: FileCheck[] = [];
  const sttById = new Map(transactions.map((transaction, index) => [transaction.id, index + 1]));

  const rowIssue = (transaction: Transaction, message: string, level: Issue['level'] = 'error') => {
    rows.get(transaction.id)!.messages.push(message);
    issues.push({
      level,
      message: `Dòng ${sttById.get(transaction.id)} (${transaction.transactionDate || 'không ngày'}): ${message}`,
      transactionId: transaction.id,
      fileIndex: transaction.sourceFileIndex,
      page: transaction.pageNumber,
    });
  };

  for (const file of files) {
    const header = file.header;
    const list = transactions.filter((transaction) => transaction.sourceFileIndex === file.index);
    const periodFrom = parseVnDate(header.periodFrom);
    const periodTo = parseVnDate(header.periodTo);

    file.failedPages.forEach((failed) =>
      issues.push({
        level: 'error',
        message: `${file.name}: không đọc được trang ${failed.startPage}–${failed.endPage} (${failed.error}). Cần bóc tách lại hoặc nhập tay.`,
        fileIndex: file.index,
        page: failed.startPage,
      }),
    );
    if (header.openingBalance === null) {
      issues.push({ level: 'error', message: `${file.name}: chưa đọc được số dư đầu kỳ.`, fileIndex: file.index, page: 1 });
    }

    let running = header.openingBalance;
    let computedClosing = header.openingBalance;
    let segmentStart = 0;
    let totalDebit = 0;
    let totalCredit = 0;

    list.forEach((transaction, position) => {
      rows.set(transaction.id, { expectedBalance: null, balanceError: false, segmentError: false, messages: [] });
      const { debitAmount, creditAmount } = transaction;

      if (debitAmount === null || creditAmount === null) {
        rowIssue(transaction, 'chưa đọc được số tiền, cần nhập tay.');
      } else if ((debitAmount > 0) === (creditAmount > 0)) {
        rowIssue(transaction, 'phải có đúng một trong hai cột Ghi nợ / Ghi có.');
      }
      const date = parseVnDate(transaction.transactionDate);
      if (!date) rowIssue(transaction, 'ngày không đúng định dạng DD/MM/YYYY.');
      else if ((periodFrom && date < periodFrom) || (periodTo && date > periodTo)) {
        rowIssue(transaction, 'ngày nằm ngoài kỳ sao kê.');
      }
      if (transaction.uncertainFields.length && !transaction.confirmed) {
        rowIssue(
          transaction,
          `AI đọc không chắc chắn (${transaction.uncertainFields.map(fieldLabel).join(', ')}) — cần đối chiếu bản gốc và xác nhận.`,
        );
      }

      totalDebit += debitAmount || 0;
      totalCredit += creditAmount || 0;
      const delta = (creditAmount || 0) - (debitAmount || 0);
      if (running !== null) running += delta;
      if (computedClosing !== null) computedClosing += delta;

      if (transaction.balance !== null) {
        const check = rows.get(transaction.id)!;
        check.expectedBalance = running;
        if (running !== null && running !== transaction.balance) {
          check.balanceError = true;
          for (let index = segmentStart; index <= position; index += 1) {
            rows.get(list[index].id)!.segmentError = true;
          }
          rowIssue(
            transaction,
            `số dư in trên sao kê ${formatMoney(transaction.balance)} ≠ số dư tính toán ${formatMoney(running)} (lệch ${formatMoney(transaction.balance - running)}). Lỗi nằm trong các dòng từ mốc số dư trước tới dòng này.`,
          );
        }
        running = transaction.balance;
        segmentStart = position + 1;
      }
    });

    const compare = (printed: number | null, computed: number | null) =>
      printed === null || computed === null ? null : printed === computed;
    const check: FileCheck = {
      file,
      transactionCount: list.length,
      totalDebit,
      totalCredit,
      computedClosing,
      debitMatches: compare(header.totalDebit, totalDebit),
      creditMatches: compare(header.totalCredit, totalCredit),
      closingMatches: compare(header.closingBalance, computedClosing),
    };
    fileChecks.push(check);

    const pushTotal = (label: string, printed: number | null, computed: number | null, matches: boolean | null) => {
      if (printed === null) {
        issues.push({ level: 'warning', message: `${file.name}: không đọc được ${label} in trên sao kê để đối chiếu.`, fileIndex: file.index, page: file.pageCount });
      } else if (matches === false) {
        issues.push({
          level: 'error',
          message: `${file.name}: ${label} in trên sao kê ${formatMoney(printed)} ≠ tính từ giao dịch ${formatMoney(computed)} (lệch ${formatMoney(printed - (computed || 0))}).`,
          fileIndex: file.index,
          page: file.pageCount,
        });
      }
    };
    pushTotal('tổng ghi nợ', header.totalDebit, totalDebit, check.debitMatches);
    pushTotal('tổng ghi có', header.totalCredit, totalCredit, check.creditMatches);
    pushTotal('số dư cuối kỳ', header.closingBalance, computedClosing, check.closingMatches);
  }

  for (let index = 1; index < files.length; index += 1) {
    const previous = files[index - 1].header;
    const current = files[index].header;
    if (previous.accountNumber && current.accountNumber && previous.accountNumber !== current.accountNumber) {
      issues.push({ level: 'warning', message: `${files[index].name}: số tài khoản khác tệp trước (${previous.accountNumber} → ${current.accountNumber}).` });
    } else if (
      previous.closingBalance !== null &&
      current.openingBalance !== null &&
      previous.closingBalance !== current.openingBalance
    ) {
      issues.push({
        level: 'error',
        message: `${files[index].name}: số dư đầu kỳ ${formatMoney(current.openingBalance)} ≠ số dư cuối kỳ tệp trước ${formatMoney(previous.closingBalance)} — có thể thiếu một kỳ sao kê.`,
        fileIndex: files[index].index,
        page: 1,
      });
    }
  }

  return { rows, files: fileChecks, issues, errorCount: issues.filter((issue) => issue.level === 'error').length };
}
