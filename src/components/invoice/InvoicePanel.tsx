import { useCallback, useMemo, useState } from 'react';
import { Link2, Link2Off, RefreshCw } from 'lucide-react';
import type { Invoice, Transaction } from '../../types/transaction';
import { directionOf } from '../../lib/statement/accounting';
import { candidateTransactions } from '../../lib/invoice/invoices';
import { formatMoney } from '../../lib/core/text';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { useExcelFilter } from '../../lib/core/excelFilter';
import { SheetTable } from '../common/SheetTable';
import { ExpandableText } from '../common/ExpandableText';

interface InvoicePanelProps {
  invoices: Invoice[];
  transactions: Transaction[];
  errors: string[];
  onChange: (transactions: Transaction[]) => void;
  onAutoMatch: () => void;
  onFocus: (transactionId: string) => void;
}

export function InvoicePanel({ invoices, transactions, errors, onChange, onAutoMatch, onFocus }: InvoicePanelProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [linkError, setLinkError] = useState('');

  const linkedTo = useMemo(() => {
    const map = new Map<string, { transaction: Transaction; stt: number }>();
    transactions.forEach((transaction, index) =>
      transaction.accounting?.invoiceIds.forEach((id) => map.set(id, { transaction, stt: index + 1 })),
    );
    return map;
  }, [transactions]);

  const setLink = (invoiceId: string, targetId: string | null) => {
    onChange(
      transactions.map((transaction) => {
        if (!transaction.accounting) return transaction;
        const ids = transaction.accounting.invoiceIds.filter((id) => id !== invoiceId);
        if (transaction.id === targetId) ids.push(invoiceId);
        return ids.length === transaction.accounting.invoiceIds.length && transaction.id !== targetId
          ? transaction
          : { ...transaction, accounting: { ...transaction.accounting, invoiceIds: ids } };
      }),
    );
  };

  const linkBySttInput = (invoice: Invoice) => {
    const stt = Number(drafts[invoice.id]);
    const target = transactions[stt - 1];
    if (!target || directionOf(target) !== 'OUT' || !target.accounting) {
      setLinkError(`STT ${drafts[invoice.id] || '?'} không phải giao dịch chi hợp lệ.`);
      return;
    }
    setLinkError('');
    setLink(invoice.id, target.id);
    setDrafts({ ...drafts, [invoice.id]: '' });
  };

  const matched = invoices.filter((invoice) => linkedTo.has(invoice.id)).length;
  // Lọc theo từng cột.
  const invoiceValues = useCallback((invoice: Invoice): Record<string, unknown> => ({
    number: `${invoice.invoiceNo || ''} ${invoice.invoiceSeries || ''}`,
    date: invoice.invoiceDate,
    seller: `${invoice.sellerName || ''} ${invoice.sellerTaxCode || ''}`,
    before: invoice.amountBeforeTax,
    vat: invoice.vatAmount,
    total: invoice.totalAmount,
    source: `${invoice.source === 'XML' ? 'XML' : 'AI đọc'} ${invoice.fileName}${invoice.uncertainFields.length || invoice.notes.length ? ' cần kiểm tra' : ''}`,
    link: linkedTo.get(invoice.id) ? `Đã ghép STT ${linkedTo.get(invoice.id)!.stt} ${linkedTo.get(invoice.id)!.transaction.transactionDate}` : 'Chưa ghép',
  }), [linkedTo]);
  const excel = useExcelFilter(invoiceValues);
  const shownInvoices = useMemo(() => excel.apply(invoices), [excel, invoices]);

  return (
    <section className="card overflow-hidden p-0">
      <div className="p-5 sm:p-6">
        <div className="section-heading">
          <div>
            <p className="eyebrow">HÓA ĐƠN</p>
            <h2>Ghép hóa đơn với giao dịch chi</h2>
            <p className="muted mt-1">
              Tự ghép khi chỉ có một giao dịch chi cùng tổng tiền (±90 ngày) hoặc khớp tên người bán. Hóa đơn ghép xong sẽ điền các cột thuế của phiếu chi.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="count-badge">{matched}/{invoices.length} đã ghép</span>
            <button className="button button-ghost" onClick={onAutoMatch} type="button"><RefreshCw size={14} /> Tự ghép lại</button>
          </div>
        </div>
        {errors.map((error) => <div className="error-banner mt-3" key={error}>{error}</div>)}
        {linkError && <div className="error-banner mt-3">{linkError}</div>}
      </div>
      <div className="px-5"><ExcelFilterStatus state={excel} shown={shownInvoices.length} total={invoices.length} /></div>
      <div className="table-scroll">
        <SheetTable sheet="invoices" className="transaction-table">
          <thead>
            <tr>
              <th>Số HĐ</th><th>Ngày</th><th>Người bán</th><th className="text-right">Trước thuế</th><th className="text-right">Thuế</th><th className="text-right">Tổng</th><th>Nguồn</th><th>Giao dịch chi</th>
            </tr>
            <tr>
              {['number', 'date', 'seller', 'before', 'vat', 'total', 'source', 'link'].map((name) => (
                <ExcelFilterCell key={name} name={name} rows={invoices} state={excel} />
              ))}
            </tr>
          </thead>
          <tbody>
            {shownInvoices.map((invoice) => {
              const link = linkedTo.get(invoice.id);
              const candidates = link ? [] : candidateTransactions(transactions, [invoice]);
              const uncertain = invoice.uncertainFields.length > 0 || invoice.notes.length > 0;
              return (
                <tr key={invoice.id} className={uncertain ? 'row-uncertain' : ''}>
                  <td className="font-medium">{invoice.invoiceNo || <span className="text-rose-500">chưa đọc</span>}<div className="muted text-[10px]">{invoice.invoiceSeries}</div></td>
                  <td className="whitespace-nowrap">{invoice.invoiceDate || '—'}</td>
                  <td className="max-w-64"><ExpandableText text={invoice.sellerName || '—'} /><div className="muted text-[10px]">MST {invoice.sellerTaxCode || '?'}{invoice.vatRate !== null ? ` · ${invoice.vatRate}%` : ''}</div></td>
                  <td className="text-right">{invoice.amountBeforeTax === null ? '—' : formatMoney(invoice.amountBeforeTax)}</td>
                  <td className="text-right">{invoice.vatAmount === null ? '—' : formatMoney(invoice.vatAmount)}</td>
                  <td className="text-right font-semibold">{invoice.totalAmount === null ? '—' : formatMoney(invoice.totalAmount)}</td>
                  <td className="text-[10px]" title={[...invoice.uncertainFields.map((field) => `Không chắc: ${field}`), ...invoice.notes].join('\n')}>
                    <span className={`badge ${invoice.source === 'XML' ? 'badge-ok' : 'badge-info'}`}>{invoice.source === 'XML' ? 'XML' : 'AI đọc'}</span>
                    {uncertain && <div className="text-amber-600">cần kiểm tra</div>}
                    <div className="muted truncate max-w-28">{invoice.fileName}</div>
                  </td>
                  <td className="min-w-56">
                    {link ? (
                      <div className="flex items-center gap-2">
                        <button className="source-button" onClick={() => onFocus(link.transaction.id)} type="button"><Link2 size={13} /> STT {link.stt} · {link.transaction.transactionDate}</button>
                        <button className="icon-button danger-icon" onClick={() => setLink(invoice.id, null)} aria-label="Bỏ ghép" type="button"><Link2Off size={14} /></button>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        {candidates.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {candidates.slice(0, 5).map((transaction) => (
                              <button key={transaction.id} className="filter-chip" onClick={() => setLink(invoice.id, transaction.id)} type="button" title={transaction.description}>
                                STT {transactions.indexOf(transaction) + 1} · {transaction.transactionDate}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center gap-1">
                          <input className="text-input w-20" placeholder="STT" inputMode="numeric" value={drafts[invoice.id] || ''} onChange={(event) => setDrafts({ ...drafts, [invoice.id]: event.target.value })} />
                          <button className="button button-ghost" disabled={!drafts[invoice.id]} onClick={() => linkBySttInput(invoice)} type="button">Ghép</button>
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </SheetTable>
      </div>
    </section>
  );
}
