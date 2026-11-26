import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Eye, Filter } from 'lucide-react';
import { ExpandableText } from './ExpandableText';
import type { Accounting, Company, Invoice, ObjectStatus, TableMode, Transaction } from '../types/transaction';
import { directionOf } from '../lib/accounting';
import { CATEGORIES, categoryOf, suggestCategory } from '../lib/categories';
import { invoiceLabel } from '../lib/invoices';
import { extractAllNames } from '../lib/objects';
import { fieldLabel, type RowCheck } from '../lib/reconcile';
import { formatMoney } from '../lib/text';

interface TransactionTableProps {
  transactions: Transaction[];
  fileNames: Map<number, string>;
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
  /** Ghi nhớ mã đã chọn cho một tên khớp nhiều mã. */
  onPreferCode: (objectName: string, code: string) => void;
  focusId?: string;
}

type ReviewFilter = 'ALL' | 'PROBLEMS' | 'UNCERTAIN' | 'IN' | 'OUT';
type AccountingFilter = 'ALL' | 'MISSING_ACCOUNT' | 'NEW' | 'UNRESOLVED' | 'IN' | 'OUT';

const PAGE_SIZE = 100;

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
  onPreferCode,
  focusId,
}: TransactionTableProps) {
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('ALL');
  const [accountingFilter, setAccountingFilter] = useState<AccountingFilter>('ALL');
  const [page, setPage] = useState(0);
  const [applyToSameName, setApplyToSameName] = useState(true);

  const sttById = useMemo(() => new Map(transactions.map((item, index) => [item.id, index + 1])), [transactions]);
  // Mọi tên người / công ty trong diễn giải (không phụ thuộc đã chọn công ty hay chưa).
  const namesById = useMemo(
    () => new Map(transactions.map((item) => [item.id, extractAllNames(item.description, ownNames)])),
    [transactions, ownNames],
  );
  const objectOptions = useMemo(
    () => (company ? [...company.customers, ...company.suppliers] : []),
    [company],
  );

  const visibleRows = useMemo(
    () =>
      transactions.filter((transaction) => {
        const direction = directionOf(transaction);
        if (mode === 'REVIEW') {
          const check = checks.get(transaction.id);
          if (reviewFilter === 'PROBLEMS') return !!check && (check.messages.length > 0 || check.segmentError);
          if (reviewFilter === 'UNCERTAIN') return transaction.uncertainFields.length > 0 && !transaction.confirmed;
          if (reviewFilter === 'IN') return direction === 'IN';
          if (reviewFilter === 'OUT') return direction === 'OUT';
          return true;
        }
        const accounting = transaction.accounting;
        if (accountingFilter === 'MISSING_ACCOUNT') return !accounting?.debitAccount || !accounting?.creditAccount;
        if (accountingFilter === 'NEW') return accounting?.objectStatus === 'NEW';
        if (accountingFilter === 'UNRESOLVED') return !accounting?.objectCode;
        if (accountingFilter === 'IN') return direction === 'IN';
        if (accountingFilter === 'OUT') return direction === 'OUT';
        return true;
      }),
    [transactions, checks, mode, reviewFilter, accountingFilter],
  );

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = visibleRows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  useEffect(() => setPage(0), [mode, reviewFilter, accountingFilter]);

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
    replace(id, (item) => ({ ...item, category: value === suggestCategory(item) ? undefined : value }));

  const confirmRow = (id: string) => replace(id, (item) => ({ ...item, confirmed: true }));

  /** Sửa hạch toán; tùy chọn áp dụng cho mọi dòng cùng tên đối tượng và cùng chiều tiền. */
  const updateAccounting = (id: string, patch: Partial<Accounting>, manual: Accounting['manual']) => {
    const source = transactions.find((item) => item.id === id);
    const sourceName = source?.accounting?.objectName;
    const sourceDirection = source ? directionOf(source) : undefined;
    onChange(
      transactions.map((item) => {
        const sameGroup =
          item.id === id ||
          (applyToSameName && !!sourceName && item.accounting?.objectName === sourceName && directionOf(item) === sourceDirection);
        if (!sameGroup || !item.accounting) return item;
        return { ...item, accounting: { ...item.accounting, ...patch, manual: { ...item.accounting.manual, ...manual } } };
      }),
    );
  };

  const setObjectCode = (id: string, code: string) =>
    updateAccounting(id, { objectCode: code.trim(), objectStatus: code.trim() ? 'MANUAL' : 'NONE', candidates: [], exportName: undefined }, { object: true });

  const reviewFilters: [ReviewFilter, string][] = [
    ['ALL', 'Tất cả'],
    ['PROBLEMS', 'Có vấn đề'],
    ['UNCERTAIN', 'AI không chắc'],
    ['IN', 'Tiền vào'],
    ['OUT', 'Tiền ra'],
  ];
  const accountingFilters: [AccountingFilter, string][] = [
    ['ALL', 'Tất cả'],
    ['MISSING_ACCOUNT', 'Thiếu TK Nợ/Có'],
    ['UNRESOLVED', 'Chưa có đối tượng'],
    ['NEW', 'Đối tượng mới'],
    ['IN', 'Tiền vào'],
    ['OUT', 'Tiền ra'],
  ];

  return (
    <section className="card overflow-hidden p-0">
      <div className="p-5 sm:p-6">
        <div className="section-heading">
          <div>
            <p className="eyebrow">BƯỚC 2 · BƯỚC 3</p>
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
              <button className="button button-ghost" onClick={onResuggest} disabled={!company} type="button">Gợi ý lại</button>
            </>
          )}
        </div>
        {mode === 'ACCOUNTING' && !company && (
          <div className="warning-banner mt-3">Chọn hoặc tạo công ty khách hàng ở phía trên để có danh mục đối tượng và quy tắc hạch toán.</div>
        )}
      </div>

      <datalist id="object-codes">
        {objectOptions.map((object) => <option key={`${object.kind}-${object.code}`} value={object.code}>{object.name}</option>)}
      </datalist>

      <div className="table-scroll">
        {mode === 'REVIEW' ? (
          <table className="transaction-table">
            <thead>
              <tr>
                <th>STT</th><th>Ngày</th><th>Số CT</th><th>Diễn giải</th><th>Tên người / công ty</th><th>Phân loại</th><th className="text-right">Ghi nợ (chi)</th><th className="text-right">Ghi có (thu)</th><th className="text-right">Số dư</th><th>Nguồn</th><th />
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
                  <tr className={`${rowClass} ${focusId === transaction.id ? 'row-focus' : ''}`} key={transaction.id} id={`row-${transaction.id}`}>
                    <td className="text-slate-400">{sttById.get(transaction.id)}</td>
                    <td><Editable highlight={uncertain.has('transactionDate')} value={transaction.transactionDate} onChange={(value) => updateText(transaction.id, 'transactionDate', value)} /></td>
                    <td><Editable highlight={uncertain.has('documentNo')} value={transaction.documentNo} onChange={(value) => updateText(transaction.id, 'documentNo', value)} /></td>
                    <td className="min-w-64"><Editable highlight={uncertain.has('description')} value={transaction.description} onChange={(value) => updateText(transaction.id, 'description', value)} multiline /></td>
                    <td className="max-w-48"><NameCell names={namesById.get(transaction.id) || []} description={transaction.description} /></td>
                    <td className="min-w-40">
                      <select className="cell-select" value={categoryOf(transaction)} onChange={(event) => updateCategory(transaction.id, event.target.value)}>
                        {CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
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
              {!pageRows.length && <tr><td className="empty-table" colSpan={11}>Không có giao dịch phù hợp với bộ lọc.</td></tr>}
            </tbody>
          </table>
        ) : (
          <table className="transaction-table accounting-table">
            <thead>
              <tr>
                <th>STT</th><th>Ngày</th><th>Diễn giải</th><th>Tên người / công ty</th><th className="text-right">Thu</th><th className="text-right">Chi</th><th>Đối tượng</th><th>Khớp sổ bán hàng (cùng số tiền, lệch ngày trong hạn)</th><th>TK Nợ</th><th>TK Có</th><th>Lý do thu/chi</th><th>Hóa đơn</th><th>Số CT</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((transaction) => {
                const accounting = transaction.accounting;
                const [statusLabel, statusClass] = STATUS_LABELS[accounting?.objectStatus || 'NONE'];
                const missing = !accounting?.debitAccount || !accounting?.creditAccount;
                const invoices = (accounting?.invoiceIds || []).map((id) => invoicesById.get(id)).filter((item): item is Invoice => !!item);
                return (
                  <tr className={`${missing ? 'row-uncertain' : ''} ${focusId === transaction.id ? 'row-focus' : ''}`} key={transaction.id} id={`row-${transaction.id}`}>
                    <td className="text-slate-400">{sttById.get(transaction.id)}</td>
                    <td className="whitespace-nowrap">{transaction.transactionDate}</td>
                    <td className="max-w-72"><div className="truncate-2" title={transaction.description}>{transaction.description}</div></td>
                    <td className="max-w-48"><NameCell names={namesById.get(transaction.id) || []} description={transaction.description} /></td>
                    <td className="text-right text-emerald-700">{transaction.creditAmount ? formatMoney(transaction.creditAmount) : ''}</td>
                    <td className="text-right text-rose-700">{transaction.debitAmount ? formatMoney(transaction.debitAmount) : ''}</td>
                    <td className="min-w-40 max-w-56">
                      {accounting && (
                        <>
                          {accounting.objectStatus === 'AMBIGUOUS' && !accounting.objectCode ? (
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
                              <option value="">Chọn đối tượng…</option>
                              {accounting.candidates.map((code) => (
                                <option key={code} value={code}>{code}</option>
                              ))}
                            </select>
                          ) : (
                            <Editable value={accounting.objectCode} list="object-codes" placeholder="Nhập mã" onChange={(value) => setObjectCode(transaction.id, value)} />
                          )}
                          <span className={`badge ${statusClass}`} title={accounting.ledgerRef}>{statusLabel}</span>
                          {accounting.exportName && <ExpandableText className="text-[10px] font-semibold text-emerald-700" prefix="Xuất file: " text={accounting.exportName} />}
                          {accounting.ledgerRef && <ExpandableText className="text-[10px] text-slate-500" text={accounting.ledgerRef} />}
                        </>
                      )}
                    </td>
                    <td className="max-w-48 text-[11px] font-semibold text-emerald-700">
                      {accounting?.sameDayAmountObject && <ExpandableText text={accounting.sameDayAmountObject} />}
                    </td>
                    <td><Editable highlight={!accounting?.debitAccount} value={accounting?.debitAccount || ''} placeholder="TK" onChange={(value) => updateAccounting(transaction.id, { debitAccount: value.trim() }, { debitAccount: true })} /></td>
                    <td><Editable highlight={!accounting?.creditAccount} value={accounting?.creditAccount || ''} placeholder="TK" onChange={(value) => updateAccounting(transaction.id, { creditAccount: value.trim() }, { creditAccount: true })} /></td>
                    <td className="min-w-40"><Editable value={accounting?.reason || ''} placeholder="—" onChange={(value) => updateAccounting(transaction.id, { reason: value }, { reason: true })} /></td>
                    <td className="max-w-40 text-[10px]">{invoices.map((invoice) => <div key={invoice.id} className="truncate" title={invoice.sellerName || ''}>{invoiceLabel(invoice)}</div>)}</td>
                    <td className="whitespace-nowrap font-medium text-slate-600">{voucherNos.get(transaction.id) || ''}</td>
                  </tr>
                );
              })}
              {!pageRows.length && <tr><td className="empty-table" colSpan={13}>Không có giao dịch phù hợp với bộ lọc.</td></tr>}
            </tbody>
          </table>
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
function NameCell({ names, description }: { names: string[]; description: string }) {
  if (!names.length) {
    return <div className="truncate-2 text-slate-500" title={`Không tách được tên — nội dung chi tiết: ${description}`}>{description}</div>;
  }
  return (
    <div title={names.join('\n')}>
      {names.map((name) => <div key={name} className="truncate font-medium text-slate-700">{name}</div>)}
    </div>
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
function Editable({ value, onChange, numeric = false, multiline = false, align, highlight = false, placeholder, blankLabel, list }: EditableProps) {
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
