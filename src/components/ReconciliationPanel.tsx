import { useState } from 'react';
import { AlertTriangle, CircleCheck, Eye, HelpCircle } from 'lucide-react';
import type { Issue } from '../types/transaction';
import type { Reconciliation } from '../lib/reconcile';
import { formatMoney } from '../lib/text';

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
              <table className="recon-table">
                <thead>
                  <tr><th /><th>In trên sao kê</th><th>Tính từ giao dịch</th><th /></tr>
                </thead>
                <tbody>
                  <tr><td>Số dư đầu kỳ</td><td>{header.openingBalance === null ? '—' : formatMoney(header.openingBalance)}</td><td /><td /></tr>
                  <tr><td>Tổng ghi nợ (chi)</td><td>{header.totalDebit === null ? '—' : formatMoney(header.totalDebit)}</td><td>{formatMoney(check.totalDebit)}</td><td><MatchIcon value={check.debitMatches} /></td></tr>
                  <tr><td>Tổng ghi có (thu)</td><td>{header.totalCredit === null ? '—' : formatMoney(header.totalCredit)}</td><td>{formatMoney(check.totalCredit)}</td><td><MatchIcon value={check.creditMatches} /></td></tr>
                  <tr><td>Số dư cuối kỳ</td><td>{header.closingBalance === null ? '—' : formatMoney(header.closingBalance)}</td><td>{check.computedClosing === null ? '—' : formatMoney(check.computedClosing)}</td><td><MatchIcon value={check.closingMatches} /></td></tr>
                </tbody>
              </table>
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
