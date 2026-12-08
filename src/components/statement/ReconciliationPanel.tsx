import { useState } from 'react';
import { AlertTriangle, CircleCheck, Eye, HelpCircle } from 'lucide-react';
import type { Issue } from '../../types/transaction';
import type { Reconciliation } from '../../lib/statement/reconcile';
import { formatMoney } from '../../lib/core/text';
import { ExcelTable } from '../common/ExcelTable';

interface ReconciliationPanelProps {
  reconciliation: Reconciliation;
  warnings: string[];
  onOpenIssue: (issue: Issue) => void;
}

const ISSUE_PREVIEW = 8;

function MatchIcon({ value }: { value: boolean | null }) {
  if (value === null) return <span title="Không có số in trên sao kê để so"><HelpCircle size={14} className="text-amber-500" /></span>;
  return value ? <CircleCheck size={14} className="text-emerald-600" /> : <AlertTriangle size={14} className="text-rose-600" />;
}

export function ReconciliationPanel({ reconciliation, warnings, onOpenIssue }: ReconciliationPanelProps) {
  const [showAll, setShowAll] = useState(false);
  const issues = [...reconciliation.issues].sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  const visible = showAll ? issues : issues.slice(0, ISSUE_PREVIEW);

  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">ĐỐI CHIẾU</p>
          <h2>Kiểm tra với số liệu in trên sao kê</h2>
          <p className="muted mt-1">Số dư đầu kỳ + Thu − Chi phải bằng số dư cuối kỳ; tổng phát sinh phải khớp dòng "Tổng số".</p>
        </div>
        <span className={`status-pill ${reconciliation.errorCount ? 'status-pill-error' : 'status-pill-ok'}`}>
          {reconciliation.errorCount ? `${reconciliation.errorCount} lỗi cần xử lý` : 'Khớp hoàn toàn'}
        </span>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 lg:grid-cols-2">
        {reconciliation.files.map((check) => {
          const header = check.file.header;
          return (
            <div className="recon-card" key={check.file.index}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-800">{check.file.name}</div>
                  <div className="muted text-xs">
                    {header.bankName || 'Chưa rõ ngân hàng'} · TK {header.accountNumber || '?'} · {header.periodFrom || '?'} – {header.periodTo || '?'} · {check.file.pageCount} trang · {check.transactionCount} giao dịch
                  </div>
                </div>
              </div>
              <ExcelTable
                className="recon-table"
                rowKey={(row) => row.label}
                rows={[
                  { label: 'Số dư đầu kỳ', printed: header.openingBalance, computed: null as number | null, ok: null as boolean | null },
                  { label: 'Tổng ghi nợ (chi)', printed: header.totalDebit, computed: check.totalDebit, ok: check.debitMatches },
                  { label: 'Tổng ghi có (thu)', printed: header.totalCredit, computed: check.totalCredit, ok: check.creditMatches },
                  { label: 'Số dư cuối kỳ', printed: header.closingBalance, computed: check.computedClosing, ok: check.closingMatches },
                ]}
                columns={[
                  { key: 'label', header: 'Chỉ tiêu', value: (row) => row.label },
                  { key: 'printed', header: 'In trên sao kê', value: (row) => row.printed, render: (row) => (row.printed === null ? '—' : formatMoney(row.printed)) },
                  { key: 'computed', header: 'Tính từ giao dịch', value: (row) => row.computed, render: (row) => (row.label === 'Số dư đầu kỳ' ? '' : row.computed === null ? '—' : formatMoney(row.computed)) },
                  { key: 'ok', header: 'Khớp', value: (row) => (row.ok === null ? null : row.ok ? 'Khớp' : 'Lệch'), render: (row) => (row.label === 'Số dư đầu kỳ' ? null : <MatchIcon value={row.ok} />) },
                ]}
              />
            </div>
          );
        })}
      </div>

      {warnings.map((warning) => <div className="warning-banner mt-3" key={warning}>{warning}</div>)}

      {issues.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 text-xs font-semibold text-slate-600">Cần kiểm tra ({issues.length})</div>
          <ul className="issue-list">
            {visible.map((issue, index) => (
              <li key={`${issue.message}-${index}`} className={issue.level === 'error' ? 'issue-error' : 'issue-warning'}>
                <span>{issue.message}</span>
                {issue.fileIndex !== undefined && (
                  <button className="source-button" onClick={() => onOpenIssue(issue)} type="button"><Eye size={13} /> Xem{issue.page ? ` trang ${issue.page}` : ''}</button>
                )}
              </li>
            ))}
          </ul>
          {issues.length > ISSUE_PREVIEW && (
            <button className="button button-ghost mt-2" onClick={() => setShowAll(!showAll)} type="button">
              {showAll ? 'Thu gọn' : `Xem tất cả ${issues.length} mục`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
