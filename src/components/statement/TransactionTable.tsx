import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Eye, Filter } from 'lucide-react';
import { ExpandableText } from '../common/ExpandableText';
import type { Accounting, Company, Invoice, ObjectStatus, TableMode, Transaction, VoucherType } from '../../types/transaction';
import { CASH_ACCOUNT, applyCategory, directionOf, emptyAccounting, isRetailCustomer, objectReason, reasonFor } from '../../lib/statement/accounting';
import { categoriesFor, categoryOf, suggestCategory, usesSourceBankName } from '../../lib/statement/categories';
import { invoiceLabel } from '../../lib/invoice/invoices';
import { buildCatalogIndex, extractAllNames } from '../../lib/statement/objects';
import { voucherTypeOf } from '../../lib/invoice/vouchers';
import { fieldLabel, type RowCheck } from '../../lib/statement/reconcile';
import { formatMoney, matchesSearch } from '../../lib/core/text';
import { SearchInput } from '../common/SearchInput';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { SheetTable } from '../common/SheetTable';
import { useExcelFilter } from '../../lib/core/excelFilter';
import { confirmDialog } from '../../lib/ui/confirm';

interface TransactionTableProps {
  transactions: Transaction[];
  fileNames: Map<number, string>;
  /** Tên ngân hàng xuất từng tệp sao kê (theo số thứ tự tệp). */
  bankNames: Map<number, string>;
  checks: Map<string, RowCheck>;
  voucherNos: Map<string, string>;
  invoicesById: Map<string, Invoice>;
  company: Company | null;
  /** Tên chủ tài khoản / công ty, không coi là đối tượng. */
  ownNames: string[];
  mode: TableMode;
  onModeChange: (mode: TableMode) => void;
  onChange: (transactions: Transaction[]) => void;
  onPreview: (fileIndex: number, page: number) => void;
  onResuggest: () => void;
  /** Đang gợi ý hạch toán (đã xong / tổng) — nút "Gợi ý lại" hiện tiến độ. */
  suggesting?: { done: number; total: number } | null;
  /** Kết quả lần "Gợi ý lại" gần nhất (hiện cạnh nút vài giây). */
  resuggestMessage?: string;
  /** Ghi nhớ mã đã chọn cho một tên khớp nhiều mã. */
  onPreferCode: (objectName: string, code: string) => void;
  /** "+ Quy tắc": tạo quy tắc hạch toán mới từ một dòng giao dịch. */
  onCreateRule?: (transaction: Transaction) => void;
  focusId?: string;
}

type ReviewFilter = 'ALL' | 'PROBLEMS' | 'UNCERTAIN' | 'IN' | 'OUT' | 'DUPLICATE';
/** Lọc theo loại phiếu sẽ xuất: thu / chi tiền gửi (ngân hàng), thu / chi tiền mặt. */
type AccountingFilter = 'ALL' | 'MISSING_ACCOUNT' | 'NEW' | 'UNRESOLVED' | VoucherType | 'EXCLUDED';

const PAGE_SIZE = 100;

const VOUCHER_LABELS: Record<VoucherType, string> = {
  RECEIPT: 'Thu tiền gửi',
  PAYMENT: 'Chi tiền gửi',
  CASH_RECEIPT: 'Thu tiền mặt',
  CASH_PAYMENT: 'Chi tiền mặt',
};

/** Tên loại phiếu (để lọc cột "Loại phiếu"). */
const VOUCHER_TYPE_LABELS: Record<VoucherType, string> = {
  RECEIPT: 'Phiếu thu tiền gửi', PAYMENT: 'Phiếu chi tiền gửi', CASH_RECEIPT: 'Phiếu thu tiền mặt', CASH_PAYMENT: 'Phiếu chi tiền mặt',
};

const STATUS_LABELS: Record<ObjectStatus, [string, string]> = {
  MATCHED: ['Khớp danh mục', 'badge-ok'],
  LEDGER: ['Theo sổ bán/mua', 'badge-ok'],
  RULE: ['Theo quy tắc', 'badge-ok'],
  MANUAL: ['Sửa tay', 'badge-neutral'],
  NEW: ['Mới — sẽ thêm', 'badge-info'],
  AMBIGUOUS: ['Nhiều khả năng', 'badge-warn'],
  NONE: ['Chưa xác định', 'badge-error'],
};

type AmountField = 'debitAmount' | 'creditAmount' | 'balance';
type TextField = 'transactionDate' | 'documentNo' | 'description';

export function TransactionTable({
  transactions,
  fileNames,
  bankNames,
  checks,
  voucherNos,
  invoicesById,
  company,
  ownNames,
  mode,
  onModeChange,
  onChange,
  onPreview,
  onResuggest,
  suggesting,
  resuggestMessage,
  onPreferCode,
  onCreateRule,
  focusId,
}: TransactionTableProps) {
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('ALL');
  const [accountingFilter, setAccountingFilter] = useState<AccountingFilter>('ALL');
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');

  const [applyToSameName, setApplyToSameName] = useState(false);

  const sttById = useMemo(() => new Map(transactions.map((item, index) => [item.id, index + 1])), [transactions]);
  // Mọi tên người / công ty trong diễn giải (không phụ thuộc đã chọn công ty hay chưa).
  const sourceBankOf = (item: Transaction) => (!item.nameOverride && usesSourceBankName(categoryOf(item)) ? bankNames.get(item.sourceFileIndex) || '' : '');
  const namesById = useMemo(
    () => new Map(transactions.map((item) => [item.id, sourceBankOf(item) ? [sourceBankOf(item)] : item.nameOverride ? item.nameOverride.split(/\n+|;/).map((name) => name.trim()).filter(Boolean) : item.beneficiary ? [item.beneficiary, ...extractAllNames(item.description, ownNames).filter((name) => name.trim().toLowerCase() !== item.beneficiary!.trim().toLowerCase())] : extractAllNames(item.description, ownNames)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, ownNames, bankNames],
  );
  // Sao kê có cột "Tài khoản đối ứng" (ít nhất 1 dòng có số / tên bên kia) → hiện thêm cột "TK đối ứng".
  const hasBeneficiary = useMemo(() => transactions.some((item) => item.beneficiary), [transactions]);
  const hasCounter = useMemo(() => transactions.some((item) => item.counterName || item.counterAccount), [transactions]);
  const objectOptions = useMemo(
    () => {
      if (!company) return [];
      // Danh mục trước, rồi mã có trong sổ bán / mua, rồi mã mới của chính sao kê này (chưa nhập danh mục vẫn có gợi ý khi gõ).
      const list = new Map<string, { code: string; name: string }>();
      const add = (code: string | undefined, name: string | undefined) => {
        const key = code?.trim().toUpperCase();
        if (key && !list.has(key)) list.set(key, { code: code!.trim(), name: name || '' });
      };
      for (const object of [...company.customers, ...company.suppliers, ...(company.employees || [])]) add(object.code, object.name);
      for (const entry of [...(company.sales || []), ...(company.purchases || [])]) add(entry.code, entry.name);
      for (const item of transactions) add(item.accounting?.objectCode, item.accounting?.exportName || item.accounting?.objectName);
      return [...list.values()];
    },
    [company, transactions],
  );
  /** Gợi ý chọn nhanh cho dòng chưa xác định: khách lẻ / người tiêu dùng (tiền vào) và các mã dùng nhiều nhất trong sao kê, cùng chiều tiền. */
  const quickCodes = useMemo(() => {
    const names = new Map(objectOptions.map((object) => [object.code.toUpperCase(), object]));
    const pick = (direction: 'IN' | 'OUT') => {
      const counts = new Map<string, number>();
      for (const item of transactions) {
        const code = item.accounting?.objectCode?.trim().toUpperCase();
        if (code && directionOf(item) === direction) counts.set(code, (counts.get(code) || 0) + 1);
      }
      const retail = direction === 'IN' ? objectOptions.filter((object) => isRetailCustomer(object.name)).slice(0, 5).map((object) => object.code.toUpperCase()) : [];
      const frequent = [...counts].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([code]) => code);
      return [...new Set([...retail, ...frequent])].map((code) => names.get(code)).filter((object): object is { code: string; name: string } => !!object);
    };
    return { IN: pick('IN'), OUT: pick('OUT') };
  }, [objectOptions, transactions]);

  // Loại phiếu sẽ xuất của từng dòng (cùng cách tính với lúc xuất file).
  const catalog = useMemo(() => buildCatalogIndex(company), [company]);
  const voucherTypeById = useMemo(
    () => new Map(transactions.map((item) => [item.id, voucherTypeOf(item, catalog)])),
    [transactions, catalog],
  );
  // Đếm theo loại phiếu — không tính dòng loại trừ (không xuất phiếu).
  const excludedCount = useMemo(() => transactions.filter((item) => item.accounting?.excluded).length, [transactions]);
  const voucherCounts = useMemo(() => {
    const counts = new Map<VoucherType, number>();
    for (const item of transactions) {
      if (item.accounting?.excluded) continue;
      const type = voucherTypeById.get(item.id)!;
      counts.set(type, (counts.get(type) || 0) + 1);
    }
    return counts;
  }, [transactions, voucherTypeById]);

  // Lọc kiểu Excel theo từng cột — mỗi chế độ (Kiểm tra số liệu / Hạch toán) một bộ lọc riêng.
  const reviewValues = useCallback((transaction: Transaction): Record<string, unknown> => ({
    stt: sttById.get(transaction.id), date: transaction.transactionDate, doc: transaction.documentNo, desc: transaction.description,
    names: namesById.get(transaction.id), beneficiary: transaction.beneficiary, counter: counterOf(transaction), category: categoryOf(transaction), debit: transaction.debitAmount, credit: transaction.creditAmount,
    balance: transaction.balance, page: transaction.pageNumber,
  }), [sttById, namesById]);
  const accountingValues = useCallback((transaction: Transaction): Record<string, unknown> => {
    const a = transaction.accounting;
    return {
      stt: sttById.get(transaction.id), date: transaction.transactionDate, desc: transaction.description, names: namesById.get(transaction.id), beneficiary: transaction.beneficiary,
      counter: counterOf(transaction), credit: transaction.creditAmount, debit: transaction.debitAmount,
      // Đối tượng: 'mã — tên' (danh sách lọc gom theo đối tượng).
      object: [a?.objectCode, a?.exportName || a?.objectName].filter(Boolean).join(' — '),
      sameDay: company?.settings.dayAmountColumnMode === 'ALL' ? a?.sameDayAmountAll : a?.sameDayAmountObject,
      debitAccount: a?.debitAccount, creditAccount: a?.creditAccount, reason: a?.reason,
      invoices: (a?.invoiceIds || []).map((id) => invoicesById.get(id)).filter(Boolean).map((invoice) => `${invoiceLabel(invoice!)} ${invoice!.sellerName || ''}`),
      voucherNo: voucherNos.get(transaction.id), voucherType: VOUCHER_TYPE_LABELS[voucherTypeById.get(transaction.id) || 'PAYMENT'],
    };
  }, [sttById, namesById, company, invoicesById, voucherNos, voucherTypeById]);
  // Dữ liệu gợi ý cụm chữ cho ô tìm nhanh: diễn giải + tên đối tượng (gom trùng, đếm số dòng).
  const searchSuggestions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of transactions) {
      for (const text of [item.description, item.accounting?.exportName || item.accounting?.objectName]) {
        if (text) counts.set(text, (counts.get(text) || 0) + 1);
      }
    }
    return [...counts.entries()].map(([value, count]) => ({ value, count }));
  }, [transactions]);
  const reviewExcel = useExcelFilter(reviewValues);
  const accountingExcel = useExcelFilter(accountingValues);
  const excel = mode === 'REVIEW' ? reviewExcel : accountingExcel;

  const baseRows = useMemo(
    () =>
      transactions.filter((transaction) => {
        if (query.trim()) {
          const a = transaction.accounting;
          if (!matchesSearch(query, transaction.transactionDate, transaction.documentNo, transaction.description, transaction.debitAmount, transaction.creditAmount,
            a?.objectName, a?.objectCode, a?.exportName, a?.debitAccount, a?.creditAccount, a?.reason, a?.ledgerRef, transaction.counterName, transaction.counterAccount)) return false;
        }
        const direction = directionOf(transaction);
        if (mode === 'REVIEW') {
          const check = checks.get(transaction.id);
          if (reviewFilter === 'PROBLEMS') return !!check && (check.messages.length > 0 || check.segmentError);
          if (reviewFilter === 'UNCERTAIN') return transaction.uncertainFields.length > 0 && !transaction.confirmed;
          if (reviewFilter === 'IN') return direction === 'IN';
          if (reviewFilter === 'OUT') return direction === 'OUT';
          if (reviewFilter === 'DUPLICATE') return !!transaction.duplicateOf;
          return true;
        }
        const accounting = transaction.accounting;
        if (accountingFilter === 'EXCLUDED') return !!accounting?.excluded;
        // Dòng loại trừ / trùng không xuất phiếu: chỉ hiện ở "Tất cả" (và "Đã loại trừ").
        if (accountingFilter !== 'ALL' && (accounting?.excluded || transaction.duplicateOf)) return false;
        if (accountingFilter === 'MISSING_ACCOUNT') return !accounting?.debitAccount || !accounting?.creditAccount;
        if (accountingFilter === 'NEW') return accounting?.objectStatus === 'NEW';
        if (accountingFilter === 'UNRESOLVED') return !accounting?.objectCode;
        if (accountingFilter !== 'ALL') return voucherTypeById.get(transaction.id) === accountingFilter;
        return true;
      }),
    [transactions, checks, mode, reviewFilter, accountingFilter, voucherTypeById, query],
  );
  const visibleRows = useMemo(() => excel.apply(baseRows), [excel, baseRows]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = visibleRows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  useEffect(() => setPage(0), [mode, reviewFilter, accountingFilter, query, excel.filters, excel.sort]);

  useEffect(() => {
    if (!focusId) return;
    setReviewFilter('ALL');
    setAccountingFilter('ALL');
    const index = transactions.findIndex((item) => item.id === focusId);
    if (index >= 0) setPage(Math.floor(index / PAGE_SIZE));
    const timer = setTimeout(() => document.getElementById(`row-${focusId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
    return () => clearTimeout(timer);
  }, [focusId, transactions]);

  const replace = (id: string, update: (transaction: Transaction) => Transaction) =>
    onChange(transactions.map((item) => (item.id === id ? update(item) : item)));

  const updateText = (id: string, key: TextField, value: string) =>
    replace(id, (item) => ({ ...item, [key]: value, edited: true, uncertainFields: item.uncertainFields.filter((field) => field !== key) }));

  const updateAmount = (id: string, key: AmountField, value: string) => {
    const digits = value.replace(/[^\d-]/g, '');
    const parsed = digits ? Number(digits) : key === 'balance' ? null : 0;
    replace(id, (item) => ({ ...item, [key]: parsed, edited: true, uncertainFields: item.uncertainFields.filter((field) => field !== key) }));
  };

  /** Chọn lại đúng nhóm gợi ý thì bỏ ghi đè, để sửa diễn giải sau này vẫn gợi ý lại được. */
  const updateCategory = (id: string, value: string) =>
    replace(id, (item) => {
      const changed = { ...item, category: value === suggestCategory(item) ? undefined : value };
      return company ? applyCategory(changed, company) : changed;
    });

  /** Chèn một dòng nhập tay cạnh dòng đang chọn (cùng ngày, cùng tệp / trang); bỏ lọc để thấy dòng mới. */
  const insertRow = (id: string, where: 'above' | 'below') => {
    const index = transactions.findIndex((item) => item.id === id);
    if (index < 0) return;
    const near = transactions[index];
    const at = index + (where === 'below' ? 1 : 0);
    const blank: Transaction = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      transactionDate: near.transactionDate, documentNo: '', description: '', debitAmount: 0, creditAmount: 0, balance: null,
      pageNumber: near.pageNumber, sourceFileIndex: near.sourceFileIndex, uncertainFields: [], edited: true, accounting: emptyAccounting(),
    };
    setReviewFilter('ALL');
    setAccountingFilter('ALL');
    setQuery('');
    if (excel.activeCount || excel.sort) excel.clear();
    onChange([...transactions.slice(0, at), blank, ...transactions.slice(at)]);
    // Đợi hiệu ứng đưa về trang đầu (do đổi bộ lọc) chạy xong rồi mới tới trang của dòng mới.
    setTimeout(() => setPage(Math.floor(at / PAGE_SIZE)), 0);
  };
  const removeRow = async (id: string) => {
    if (!(await confirmDialog({ title: 'Xóa dòng', message: `Xóa dòng ${sttById.get(id)} khỏi danh sách giao dịch?`, confirmText: 'Xóa', danger: true }))) return;
    onChange(transactions.filter((item) => item.id !== id).map((item) => (item.duplicateOf === id ? { ...item, duplicateOf: undefined } : item)));
  };
  const rowActions = { insert: insertRow, remove: removeRow };

  const confirmRow = (id: string) => replace(id, (item) => ({ ...item, confirmed: true }));

  /** Sửa hạch toán; tùy chọn áp dụng cho mọi dòng cùng tên đối tượng và cùng chiều tiền. */
  const updateAccounting = (id: string, patch: Partial<Accounting>, manual: Accounting['manual']) => {
    const source = transactions.find((item) => item.id === id);
    const sourceName = source?.accounting?.objectName;
    const sourceDirection = source ? directionOf(source) : undefined;
    onChange(
      transactions.map((original) => {
        const sameGroup =
          original.id === id ||
          (applyToSameName && !!sourceName && original.accounting?.objectName === sourceName && directionOf(original) === sourceDirection);
        if (!sameGroup) return original;
        // Dòng chưa có hạch toán (gợi ý chưa chạy xong / bị lỗi) vẫn sửa được: tạo hạch toán rỗng rồi áp thay đổi.
        const item: Transaction & { accounting: Accounting } = { ...original, accounting: original.accounting || emptyAccounting() };
        // Diễn giải đã sửa tay thì giữ nguyên, không ghi đè bằng diễn giải tự sinh từ đối tượng.
        let rowPatch = patch;
        if ('reason' in patch && item.accounting.manual.reason && !manual.reason) {
          const { reason: _reason, ...withoutReason } = patch;
          rowPatch = withoutReason;
        }
        // Áp mã cho các dòng cùng tên: diễn giải tính lại theo người chuyển của từng dòng, không chép của dòng đang sửa.
        if (item.id !== id && manual.object && rowPatch.reason !== undefined) {
          const code = (rowPatch.objectCode || '').trim();
          rowPatch = { ...rowPatch, reason: reasonFor(original, code ? catalog.byCode.get(code.toUpperCase())?.name || code : '', ownNames) };
        }
        // Dòng cùng tên nhưng CHƯA có đối tượng: không chép TK Nợ / Có sang (không có đối tượng thì không gán TK, vd 331).
        if (item.id !== id && !item.accounting.objectCode?.trim() && !rowPatch.objectCode?.trim()) {
          const { debitAccount: _debit, creditAccount: _credit, ...rest } = rowPatch;
          const { debitAccount: _manualDebit, creditAccount: _manualCredit, ...restManual } = manual;
          if (!Object.keys(rest).length) return item;
          return { ...item, accounting: { ...item.accounting, ...rest, manual: { ...item.accounting.manual, ...restManual } } };
        }
        return { ...item, accounting: { ...item.accounting, ...rowPatch, manual: { ...item.accounting.manual, ...manual } } };
      }),
    );
  };

  /**
   * Nút cuối dòng: chuyển phiếu tiền gửi ↔ tiền mặt. Thu tiền gửi ↔ Phiếu chi tiền mặt (tiền mặt nộp vào ngân hàng),
   * chi tiền gửi ↔ Phiếu thu tiền mặt (rút tiền về quỹ). TK Nợ / Có đổi theo loại phiếu mới; quy tắc không ghi đè lại.
   */
  /** Nút cuối dòng: loại trừ khỏi phiếu thu / chi (hoặc bỏ loại trừ). Lựa chọn tay được giữ khi "Gợi ý lại". */
  const toggleExcluded = (transaction: Transaction) =>
    replace(transaction.id, (item) => item.accounting
      ? { ...item, accounting: { ...item.accounting, excluded: !item.accounting.excluded, excludedBy: undefined, manual: { ...item.accounting.manual, excluded: true } } }
      : item);

  const toggleCash = (transaction: Transaction) => {
    const current = voucherTypeById.get(transaction.id);
    const incoming = directionOf(transaction) === 'IN';
    const toCash = current === 'RECEIPT' || current === 'PAYMENT';
    const target: VoucherType = toCash ? (incoming ? 'CASH_PAYMENT' : 'CASH_RECEIPT') : incoming ? 'RECEIPT' : 'PAYMENT';
    const bank = company?.settings.bankAccountCode || '1121';
    // Phía ngân hàng theo chiều tiền; phía còn lại là TK tiền mặt (phiếu tiền mặt) hoặc để trống chờ quy tắc / điền tay.
    const accounts = incoming
      ? { debitAccount: bank, creditAccount: toCash ? CASH_ACCOUNT : '' }
      : { debitAccount: toCash ? CASH_ACCOUNT : '', creditAccount: bank };
    replace(transaction.id, (item) => item.accounting
      ? { ...item, accounting: { ...item.accounting, voucherType: target, ...accounts, manual: { ...item.accounting.manual, voucherType: true, debitAccount: false, creditAccount: false } } }
      : item);
  };

  const setObjectCode = (id: string, code: string) => {
    const source = transactions.find((item) => item.id === id);
    const name = code.trim() ? catalog.byCode.get(code.trim().toUpperCase())?.name || code.trim() : '';
    // Chọn đối tượng tay → diễn giải lý do tự là "Thu tiền của / Chuyển tiền cho <tên trong danh mục>" (chưa ra tên thì ghi mã) (bỏ chọn thì xóa diễn giải tự sinh).
    updateAccounting(id, { objectCode: code.trim(), objectStatus: code.trim() ? 'MANUAL' : 'NONE', candidates: [], exportName: undefined, reason: source ? reasonFor(source, name, ownNames) : objectReason(undefined, name) }, { object: true });
  };

  const duplicateCount = transactions.filter((transaction) => transaction.duplicateOf).length;
  /** Bỏ đánh dấu trùng: đây là giao dịch thật, xuất phiếu bình thường. */
  const clearDuplicate = (id: string) => onChange(transactions.map((item) => (item.id === id ? { ...item, duplicateOf: undefined } : item)));
  /** Nhãn "Trùng" dưới STT: trùng với dòng nào, nút bỏ đánh dấu. */
  const duplicateBadge = (transaction: Transaction) =>
    transaction.duplicateOf ? (
      <div className="mt-1 flex flex-col items-start gap-0.5">
        <span className="badge badge-warn" title={`Cùng ngày, số tiền, số chứng từ với dòng ${sttById.get(transaction.duplicateOf) ?? '?'} ở tệp sao kê khác — không xuất phiếu.`}>
          Trùng dòng {sttById.get(transaction.duplicateOf) ?? '?'}
        </span>
        <button className="link-button text-[11px]" onClick={() => clearDuplicate(transaction.id)} type="button">Không trùng</button>
      </div>
    ) : null;

  const reviewFilters: [ReviewFilter, string][] = [
    ['ALL', 'Tất cả'],
    ['PROBLEMS', 'Có vấn đề'],
    ['UNCERTAIN', 'AI không chắc'],
    ['IN', 'Tiền vào'],
    ['OUT', 'Tiền ra'],
    ...(duplicateCount ? [['DUPLICATE', `Trùng giữa các tệp (${duplicateCount})`] as [ReviewFilter, string]] : []),
  ];
  const accountingFilters: [AccountingFilter, string][] = [
    ['ALL', 'Tất cả'],
    ['MISSING_ACCOUNT', 'Thiếu TK Nợ/Có'],
    ['UNRESOLVED', 'Chưa có đối tượng'],
    ['NEW', 'Đối tượng mới'],
    ['RECEIPT', `Thu tiền gửi (${voucherCounts.get('RECEIPT') || 0})`],
    ['PAYMENT', `Chi tiền gửi (${voucherCounts.get('PAYMENT') || 0})`],
    ['CASH_RECEIPT', `Thu tiền mặt (${voucherCounts.get('CASH_RECEIPT') || 0})`],
    ['CASH_PAYMENT', `Chi tiền mặt (${voucherCounts.get('CASH_PAYMENT') || 0})`],
    ['EXCLUDED', `Đã loại trừ (${excludedCount})`],
  ];

  return (
    <section className="card overflow-hidden p-0">
      <div className="p-5 sm:p-6">
        <div className="section-heading">
          <div>
            <h2>{mode === 'REVIEW' ? 'Kiểm tra số liệu' : 'Hạch toán'}</h2>
            <p className="muted mt-1">
              {mode === 'REVIEW'
                ? 'Nhấp vào ô để sửa. Ô vàng là chỗ AI đọc không chắc — đối chiếu bản gốc rồi bấm ✓ để xác nhận.'
                : 'Đối tượng lấy theo tên IN HOA trong diễn giải. Ô trống TK Nợ/Có cần điền trước khi xuất.'}
            </p>
          </div>
          <div className="tab-switch">
            <button className={mode === 'REVIEW' ? 'tab-active' : ''} onClick={() => onModeChange('REVIEW')} type="button">Kiểm tra số liệu</button>
            <button className={mode === 'ACCOUNTING' ? 'tab-active' : ''} onClick={() => onModeChange('ACCOUNTING')} type="button">Hạch toán</button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <SearchInput
            className="w-full sm:w-80"
            value={query}
            onChange={setQuery}
            placeholder="Tìm diễn giải, số tiền, đối tượng, mã, TK…"
            suggestFrom={searchSuggestions}
            count={visibleRows.length}
            total={transactions.length}
          />
          <ExcelFilterStatus state={excel} shown={visibleRows.length} total={baseRows.length} />
          <Filter size={16} className="mr-1 text-slate-400" />
          {mode === 'REVIEW'
            ? reviewFilters.map(([value, label]) => (
                <button key={value} onClick={() => setReviewFilter(value)} className={`filter-chip ${reviewFilter === value ? 'filter-chip-active' : ''}`} type="button">{label}</button>
              ))
            : accountingFilters.map(([value, label]) => (
                <button key={value} onClick={() => setAccountingFilter(value)} className={`filter-chip ${accountingFilter === value ? 'filter-chip-active' : ''}`} type="button">{label}</button>
              ))}
          {mode === 'ACCOUNTING' && (
            <>
              <label className="ml-auto flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={applyToSameName} onChange={(event) => setApplyToSameName(event.target.checked)} />
                Sửa một dòng áp dụng cho các dòng cùng tên
              </label>
              {resuggestMessage && !suggesting && <span className="text-xs font-semibold text-emerald-700" role="status">✓ {resuggestMessage}</span>}
              <button className="button button-ghost" onClick={onResuggest} disabled={!company || !!suggesting} type="button" title="Gợi ý lại đối tượng, TK, loại phiếu theo danh mục / sổ / quy tắc mới nhất (giữ nguyên ô đã sửa tay)">
                {suggesting ? (
                  <><span className="spinner spinner-dark" /> Đang gợi ý… {suggesting.total ? Math.round((suggesting.done / suggesting.total) * 100) : 0}%</>
                ) : 'Gợi ý lại'}
              </button>
            </>
          )}
        </div>
        {mode === 'ACCOUNTING' && !company && (
          <div className="warning-banner mt-3">Chọn hoặc tạo công ty khách hàng ở phía trên để có danh mục đối tượng và quy tắc hạch toán.</div>
        )}
      </div>

      <datalist id="object-codes">
        {objectOptions.map((object) => <option key={object.code} value={object.code}>{object.name}</option>)}
      </datalist>

      <div className="table-scroll">
        {mode === 'REVIEW' ? (
          <SheetTable sheet="statement-review" rowActions={rowActions} className="transaction-table">
            <thead>
              <tr>
                <th>STT</th><th>Ngày</th><th>Số CT</th><th>Diễn giải</th><th>Tên người / công ty</th>{hasBeneficiary && <th title="Lấy từ file lệnh chuyển tiền (Transfer…list)">Người thụ hưởng</th>}{hasCounter && <th title="Tên và số tài khoản của bên kia, in trong cột đối ứng của sao kê">TK đối ứng</th>}<th>Phân loại</th><th className="text-right">Ghi nợ (chi)</th><th className="text-right">Ghi có (thu)</th><th className="text-right">Số dư</th><th>Nguồn</th><th />
              </tr>
              <tr>
                {['stt', 'date', 'doc', 'desc', 'names', ...(hasBeneficiary ? ['beneficiary'] : []), ...(hasCounter ? ['counter'] : []), 'category', 'debit', 'credit', 'balance', 'page', ''].map((name, index) => (
                  <ExcelFilterCell key={index} name={name || undefined} rows={baseRows} state={reviewExcel} />
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((transaction) => {
                const check = checks.get(transaction.id);
                const uncertain = new Set(transaction.confirmed ? [] : transaction.uncertainFields);
                const rowClass = check?.balanceError || (check?.messages.length && !uncertain.size)
                  ? 'row-error'
                  : check?.segmentError
                    ? 'row-segment'
                    : uncertain.size
                      ? 'row-uncertain'
                      : '';
                return (
                  <tr className={`${rowClass} ${transaction.duplicateOf ? 'row-excluded' : ''} ${focusId === transaction.id ? 'row-focus' : ''}`} key={transaction.id} id={`row-${transaction.id}`} data-row={transaction.id}>
                    <td className="text-slate-400">{sttById.get(transaction.id)}{duplicateBadge(transaction)}{transaction.feeOf && <span className="badge badge-neutral ml-1" title="Phí chuyển tiền tách từ giao dịch ở dòng trên (theo file lệnh chuyển tiền)">Phí</span>}</td>
                    <td><Editable highlight={uncertain.has('transactionDate')} value={transaction.transactionDate} onChange={(value) => updateText(transaction.id, 'transactionDate', value)} /></td>
                    <td><Editable highlight={uncertain.has('documentNo')} value={transaction.documentNo} onChange={(value) => updateText(transaction.id, 'documentNo', value)} /></td>
                    <td className="min-w-64"><Editable highlight={uncertain.has('description')} value={transaction.description} onChange={(value) => updateText(transaction.id, 'description', value)} multiline /></td>
                    <td className="max-w-48"><div className="min-w-0"><div><NameCell names={namesById.get(transaction.id) || []} description={transaction.description} /></div><Editable value={(namesById.get(transaction.id) || []).join("; ")} placeholder="Sửa" blankLabel="✎ Sửa tên" onChange={(value) => replace(transaction.id, (item) => ({ ...item, nameOverride: value.trim() || undefined, edited: true }))} /></div></td>
                    {hasBeneficiary && <td className="max-w-48 text-xs"><Editable multiline value={transaction.beneficiary || ''} placeholder="Người thụ hưởng" onChange={(value) => replace(transaction.id, (item) => ({ ...item, beneficiary: value.trim() || undefined, edited: true }))} /></td>}
                    {hasCounter && <td className="max-w-48"><CounterCell transaction={transaction} /></td>}
                    <td className="min-w-40">
                      <select className="cell-select" value={categoryOf(transaction)} onChange={(event) => updateCategory(transaction.id, event.target.value)}>
                        {categoriesFor(directionOf(transaction)).map((category) => <option key={category} value={category}>{category}</option>)}
                      </select>
                    </td>
                    <td><Editable numeric highlight={uncertain.has('debitAmount')} value={transaction.debitAmount} onChange={(value) => updateAmount(transaction.id, 'debitAmount', value)} align="right" /></td>
                    <td><Editable numeric highlight={uncertain.has('creditAmount')} value={transaction.creditAmount} onChange={(value) => updateAmount(transaction.id, 'creditAmount', value)} align="right" /></td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <Editable numeric blankLabel="" highlight={uncertain.has('balance')} value={transaction.balance} onChange={(value) => updateAmount(transaction.id, 'balance', value)} align="right" />
                        {check?.balanceError && (
                          <span className="balance-warning" title={`Số dư tính toán: ${formatMoney(check.expectedBalance)} ₫`}><AlertTriangle size={15} /></span>
                        )}
                      </div>
                      {check?.balanceError && <div className="balance-hint">Tính toán: {formatMoney(check.expectedBalance)} ₫</div>}
                    </td>
                    <td>
                      <button className="source-button" onClick={() => onPreview(transaction.sourceFileIndex, transaction.pageNumber)} type="button" title={fileNames.get(transaction.sourceFileIndex)}>
                        <Eye size={14} /> Tr. {transaction.pageNumber}
                      </button>
                    </td>
                    <td>
                      {uncertain.size > 0 && (
                        <button className="confirm-button" onClick={() => confirmRow(transaction.id)} title={`Xác nhận đã đối chiếu: ${[...uncertain].map(fieldLabel).join(', ')}`} type="button"><Check size={14} /></button>
                      )}
                      {check && check.messages.length > 0 && (
                        <span className="row-note" title={check.messages.join('\n')}><AlertTriangle size={13} /></span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!pageRows.length && <tr><td className="empty-table" colSpan={11 + (hasCounter ? 1 : 0) + (hasBeneficiary ? 1 : 0)}>Không có giao dịch phù hợp với bộ lọc.</td></tr>}
            </tbody>
          </SheetTable>
        ) : (
          <SheetTable sheet="statement-accounting" rowActions={rowActions} className="transaction-table accounting-table">
            <thead>
              <tr>
                <th>STT</th><th>Ngày</th><th>Diễn giải</th><th>Tên người / công ty</th>{hasBeneficiary && <th title="Lấy từ file lệnh chuyển tiền (Transfer…list)">Người thụ hưởng</th>}{hasCounter && <th title="Tên và số tài khoản của bên kia, in trong cột đối ứng của sao kê">TK đối ứng</th>}<th className="text-right">Thu</th><th className="text-right">Chi</th><th>Đối tượng</th><th title={company?.settings.dayAmountColumnMode === 'ALL' ? 'Tất cả hóa đơn trùng tiền + ngày trong hạn (tham khảo)' : 'Hóa đơn cùng số tiền, lệch ngày trong hạn (đã lọc)'}>Khớp sổ bán hàng{company?.settings.dayAmountColumnMode === 'ALL' ? ' (tất cả)' : ''}</th><th>TK Nợ</th><th>TK Có</th><th>Diễn giải lý do</th><th>Hóa đơn</th><th>Số CT</th><th>Loại phiếu</th>
              </tr>
              <tr>
                {['stt', 'date', 'desc', 'names', ...(hasBeneficiary ? ['beneficiary'] : []), ...(hasCounter ? ['counter'] : []), 'credit', 'debit', 'object', 'sameDay', 'debitAccount', 'creditAccount', 'reason', 'invoices', 'voucherNo', 'voucherType'].map((name) => (
                  <ExcelFilterCell key={name} name={name} rows={baseRows} state={accountingExcel} />
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((transaction) => {
                const accounting = transaction.accounting;
                const [statusLabel, statusClass] = STATUS_LABELS[accounting?.objectStatus || 'NONE'];
                const missing = !accounting?.excluded && !transaction.duplicateOf && (!accounting?.debitAccount || !accounting?.creditAccount);
                const invoices = (accounting?.invoiceIds || []).map((id) => invoicesById.get(id)).filter((item): item is Invoice => !!item);
                return (
                  <tr className={`${missing ? 'row-uncertain' : ''} ${accounting?.excluded || transaction.duplicateOf ? 'row-excluded' : ''} ${focusId === transaction.id ? 'row-focus' : ''}`} key={transaction.id} id={`row-${transaction.id}`} data-row={transaction.id}>
                    <td className="text-slate-400">{sttById.get(transaction.id)}{duplicateBadge(transaction)}{transaction.feeOf && <span className="badge badge-neutral ml-1" title="Phí chuyển tiền tách từ giao dịch ở dòng trên (theo file lệnh chuyển tiền)">Phí</span>}</td>
                    <td className="whitespace-nowrap">{transaction.transactionDate}</td>
                    <td className="min-w-60 max-w-72 2xl:max-w-[30rem]">
                      <ExpandableText text={transaction.description} lines={2} />
                      {onCreateRule && (
                        <button className="link-button mt-0.5 text-[11px]" onClick={() => onCreateRule(transaction)} title="Tạo quy tắc hạch toán cho các giao dịch có diễn giải giống dòng này" type="button">+ Quy tắc</button>
                      )}
                    </td>
                    <td className="max-w-48"><div className="min-w-0"><div><NameCell names={namesById.get(transaction.id) || []} description={transaction.description} /></div><Editable value={(namesById.get(transaction.id) || []).join("; ")} placeholder="Sửa" blankLabel="✎ Sửa tên" onChange={(value) => replace(transaction.id, (item) => ({ ...item, nameOverride: value.trim() || undefined, edited: true }))} /></div></td>
                    {hasBeneficiary && <td className="max-w-48 text-xs"><Editable multiline value={transaction.beneficiary || ''} placeholder="Người thụ hưởng" onChange={(value) => replace(transaction.id, (item) => ({ ...item, beneficiary: value.trim() || undefined, edited: true }))} /></td>}
                    {hasCounter && <td className="max-w-48"><CounterCell transaction={transaction} /></td>}
                    <td className="text-right text-emerald-700">{transaction.creditAmount ? formatMoney(transaction.creditAmount) : ''}</td>
                    <td className="text-right text-rose-700">{transaction.debitAmount ? formatMoney(transaction.debitAmount) : ''}</td>
                    <td className="min-w-40 max-w-56">
                      {/* Dòng chưa có hạch toán (gợi ý chưa chạy / lỗi) vẫn nhập tay mã được, như ô TK Nợ / Có. */}
                      {!accounting && <CodeInput onCommit={(value) => setObjectCode(transaction.id, value)} />}
                      {accounting && (
                        <>
                          {/* Chưa có mã: gõ thẳng mã đã biết, không cần chọn gợi ý trước. Nhiều mã cùng khớp thì có thêm danh sách gợi ý bên dưới. */}
                          {accounting.objectCode
                            ? <Editable value={accounting.objectCode} list="object-codes" placeholder="Nhập mã" onChange={(value) => setObjectCode(transaction.id, value)} />
                            : <CodeInput onCommit={(value) => setObjectCode(transaction.id, value)} />}
                          {accounting.objectStatus === 'AMBIGUOUS' && !accounting.objectCode && (
                            <select
                              className="cell-select"
                              value=""
                              title="Lựa chọn được ghi nhớ cho tên này ở các lần sau"
                              onChange={(event) => {
                                const code = event.target.value;
                                setObjectCode(transaction.id, code);
                                if (code && accounting.objectName) onPreferCode(accounting.objectName, code);
                              }}
                            >
                              <option value="">hoặc chọn gợi ý…</option>
                              {accounting.candidates.map((code) => (
                                <option key={code} value={code}>{code}{catalog.byCode.get(code.toUpperCase()) ? ` — ${catalog.byCode.get(code.toUpperCase())!.name}` : ''}</option>
                              ))}
                            </select>
                          )}
                          {!accounting.objectCode && accounting.objectStatus !== 'AMBIGUOUS' && quickCodes[directionOf(transaction)].length > 0 && (
                            <select className="cell-select" value="" title="Khách lẻ và các mã dùng nhiều trong sao kê này" onChange={(event) => setObjectCode(transaction.id, event.target.value)}>
                              <option value="">hoặc chọn gợi ý…</option>
                              {quickCodes[directionOf(transaction)].map((object) => <option key={object.code} value={object.code}>{object.code}{object.name ? ` — ${object.name}` : ''}</option>)}
                            </select>
                          )}
                          <span className={`badge ${statusClass}`} title={accounting.ledgerRef}>{statusLabel}</span>
                          {accounting.exportName && <ExpandableText className="text-[10px] font-semibold text-emerald-700" prefix="Tên trong sổ: " text={accounting.exportName} />}
                          {accounting.ledgerRef && <ExpandableText className="text-[10px] text-slate-500" text={accounting.ledgerRef} />}
                        </>
                      )}
                    </td>
                    <td className="max-w-48 text-[11px] font-semibold text-emerald-700">
                      {company?.settings.dayAmountColumnMode === 'ALL' ? (
                        !!accounting?.sameDayAmountAll?.length && (
                          <ul className="list-disc space-y-0.5 pl-4">
                            {accounting.sameDayAmountAll.map((item) => <li key={item}><ExpandableText text={item} /></li>)}
                          </ul>
                        )
                      ) : (
                        accounting?.sameDayAmountObject && <ExpandableText text={accounting.sameDayAmountObject} />
                      )}
                    </td>
                    <td><Editable highlight={!accounting?.debitAccount} value={accounting?.debitAccount || ''} placeholder="TK" onChange={(value) => updateAccounting(transaction.id, { debitAccount: value.trim() }, { debitAccount: true })} /></td>
                    <td><Editable highlight={!accounting?.creditAccount} value={accounting?.creditAccount || ''} placeholder="TK" onChange={(value) => updateAccounting(transaction.id, { creditAccount: value.trim() }, { creditAccount: true })} /></td>
                    <td className="min-w-40"><Editable value={accounting?.reason || ''} placeholder="—" onChange={(value) => updateAccounting(transaction.id, { reason: value }, { reason: true })} /></td>
                    <td className="max-w-40 text-[10px]">{invoices.map((invoice) => <ExpandableText key={invoice.id} text={`${invoiceLabel(invoice)}${invoice.sellerName ? ` — ${invoice.sellerName}` : ''}`} />)}</td>
                    <td className="whitespace-nowrap font-medium text-slate-600">{voucherNos.get(transaction.id) || ''}</td>
                    <td className="whitespace-nowrap">
                      {(() => {
                        const type = voucherTypeById.get(transaction.id) || 'PAYMENT';
                        const cash = type === 'CASH_RECEIPT' || type === 'CASH_PAYMENT';
                        const incoming = directionOf(transaction) === 'IN';
                        const targetLabel = cash ? (incoming ? 'Phiếu thu tiền gửi' : 'Phiếu chi tiền gửi') : incoming ? 'Phiếu chi tiền mặt (nộp tiền vào ngân hàng)' : 'Phiếu thu tiền mặt (rút tiền về quỹ)';
                        if (accounting?.excluded) {
                          return (
                            <>
                              <div className="text-[11px] font-semibold text-slate-500" title={accounting.excludedBy ? `Khớp từ khóa loại trừ "${accounting.excludedBy}"` : 'Loại trừ bằng tay'}>
                                Không xuất phiếu{accounting.excludedBy ? ` · "${accounting.excludedBy}"` : ' · chọn tay'}
                              </div>
                              <button className="link-button text-[11px]" onClick={() => toggleExcluded(transaction)} type="button">↺ Bỏ loại trừ</button>
                            </>
                          );
                        }
                        return (
                          <>
                            <div className={`text-[11px] font-semibold ${cash ? 'text-amber-700' : 'text-slate-600'}`}>
                              {VOUCHER_LABELS[type]}{accounting?.manual?.voucherType ? ' · chọn tay' : ''}
                            </div>
                            <button className="link-button text-[11px]" onClick={() => toggleCash(transaction)} title={`Chuyển sang ${targetLabel}`} type="button">
                              {cash ? '⇄ Về tiền gửi' : '⇄ Sang tiền mặt'}
                            </button>
                            <button className="link-button ml-2 text-[11px] text-slate-500" onClick={() => toggleExcluded(transaction)} title="Không xuất dòng này vào phiếu thu / chi (vd phí ngân hàng, khoản hạch toán riêng theo hóa đơn)" type="button">
                              ⊘ Loại trừ
                            </button>
                          </>
                        );
                      })()}
                    </td>
                  </tr>
                );
              })}
              {!pageRows.length && <tr><td className="empty-table" colSpan={14 + (hasCounter ? 1 : 0) + (hasBeneficiary ? 1 : 0)}>Không có giao dịch phù hợp với bộ lọc.</td></tr>}
            </tbody>
          </SheetTable>
        )}
      </div>
      <div className="table-footer flex items-center justify-between gap-2">
        <span>{visibleRows.length} / {transactions.length} giao dịch</span>
        {pageCount > 1 && (
          <span className="flex items-center gap-2">
            <button className="button button-ghost" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} type="button">Trước</button>
            Trang {currentPage + 1}/{pageCount}
            <button className="button button-ghost" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)} type="button">Sau</button>
          </span>
        )}
      </div>
    </section>
  );
}

/** Có tên thì liệt kê từng tên; không tách được tên thì để nguyên nội dung chi tiết. */
/** Giá trị lọc / tìm của cột "TK đối ứng". */
function counterOf(transaction: Transaction) {
  return [transaction.counterName, transaction.counterAccount].filter(Boolean).join(' — ');
}

function NameCell({ names, description }: { names: string[]; description: string }) {
  if (!names.length) {
    return <ExpandableText className="text-slate-500" text={description} lines={2} />;
  }
  return (
    <div title={names.join('\n')}>
      {names.map((name) => <ExpandableText key={name} textClassName="font-medium text-slate-700" text={name} />)}
    </div>
  );
}

/** Cột "TK đối ứng": tên tài khoản bên kia (đậm) + số tài khoản bên dưới — đúng như in trên sao kê. */
function CounterCell({ transaction }: { transaction: Transaction }) {
  if (!transaction.counterName && !transaction.counterAccount) return null;
  return (
    <div>
      {transaction.counterName && <ExpandableText textClassName="font-medium text-sky-800" text={transaction.counterName} />}
      {transaction.counterAccount && <div className="text-[11px] text-slate-500">{transaction.counterAccount}</div>}
    </div>
  );
}

/** Ô gõ thẳng mã đối tượng (luôn hiện khi dòng chưa có mã): Enter hoặc rời ô là lưu; gõ sẽ gợi ý theo danh mục. */
function CodeInput({ onCommit }: { onCommit: (code: string) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <input
      aria-label="Nhập mã đối tượng"
      className="mb-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-[13px]"
      list="object-codes"
      placeholder="Nhập mã…"
      title="Gõ mã đã biết rồi Enter — không cần chọn gợi ý"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => { if (draft.trim()) onCommit(draft.trim()); }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setDraft('');
      }}
    />
  );
}

interface EditableProps {
  value: string | number | null;
  onChange: (value: string) => void;
  numeric?: boolean;
  multiline?: boolean;
  align?: 'right';
  highlight?: boolean;
  placeholder?: string;
  blankLabel?: string;
  list?: string;
}

/** Ô hiển thị, bấm vào để sửa; chỉ gửi thay đổi khi rời ô hoặc nhấn Enter. */
export function Editable({ value, onChange, numeric = false, multiline = false, align, highlight = false, placeholder, blankLabel, list }: EditableProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const isNull = value === null || value === undefined;
  const display = numeric ? (isNull ? '' : formatMoney(Number(value))) : String(value ?? '');
  const className = `editable-cell ${align === 'right' ? 'text-right' : ''} ${highlight ? 'cell-uncertain' : ''}`;

  const commit = () => {
    setEditing(false);
    if (draft !== String(value ?? '')) onChange(draft);
  };

  if (editing) {
    return (
      <input
        autoFocus
        className={`${className} editable-input`}
        inputMode={numeric ? 'numeric' : undefined}
        list={list}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') setEditing(false);
        }}
      />
    );
  }
  return (
    <button
      className={`${className} ${multiline ? 'editable-description' : ''}`}
      onClick={() => {
        setDraft(String(value ?? ''));
        setEditing(true);
      }}
      title={display || placeholder}
      type="button"
    >
      {display || (numeric && isNull && blankLabel === undefined
        ? <span className="text-rose-500">chưa đọc</span>
        : <span className="text-slate-300">{blankLabel ?? placeholder ?? '—'}</span>)}
    </button>
  );
}
