import { useState } from 'react';
import { AlertTriangle, CircleCheck, Eye, HelpCircle } from 'lucide-react';
import type { Issue } from '../../types/transaction';
import type { Reconciliation } from '../../lib/statement/reconcile';
import { formatMoney } from '../../lib/core/text';

interface ReconciliationPanelProps {
  reconciliation: Reconciliation;
  warnings: string[];
  /** Xem trang sao kê gốc (tệp thứ mấy, trang mấy). */
  onOpenPage: (fileIndex: number, page: number) => void;
  /** Nhảy tới dòng giao dịch bị lỗi trong bảng bên dưới. */
  onGoToRow: (issue: Issue) => void;
}

const ISSUE_PREVIEW = 8;

const money = (value: number | null) => (value === null ? '—' : formatMoney(value));

function MatchIcon({ value }: { value: boolean | null }) {
  if (value === null) return <span title="Không có số in trên sao kê để so"><HelpCircle size={14} className="text-amber-500" /></span>;
  return value ? <CircleCheck size={14} className="text-emerald-600" /> : <AlertTriangle size={14} className="text-rose-600" />;
}

export function ReconciliationPanel({ reconciliation, warnings, onOpenPage, onGoToRow }: ReconciliationPanelProps) {
  const [showAll, setShowAll] = useState(false);
  const issues = [...reconciliation.issues].sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  const warningCount = reconciliation.issues.length - reconciliation.errorCount;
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
          {reconciliation.errorCount ? `${reconciliation.errorCount} lỗi cần xử lý` : warningCount ? `Không có lỗi · ${warningCount} chỗ cần xem lại` : 'Khớp hoàn toàn'}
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
                <thead><tr><th className="!text-left">Chỉ tiêu</th><th>In trên sao kê</th><th>Tính từ giao dịch</th><th>Khớp</th></tr></thead>
                <tbody>
                  <tr><td>Số dư đầu kỳ</td><td>{money(header.openingBalance)}</td><td /><td /></tr>
                  <tr><td>Tổng ghi nợ (chi)</td><td>{money(header.totalDebit)}</td><td>{money(check.totalDebit)}</td><td><MatchIcon value={check.debitMatches} /></td></tr>
                  <tr><td>Tổng ghi có (thu)</td><td>{money(header.totalCredit)}</td><td>{money(check.totalCredit)}</td><td><MatchIcon value={check.creditMatches} /></td></tr>
                  <tr><td>Số dư cuối kỳ</td><td>{money(header.closingBalance)}</td><td>{money(check.computedClosing)}</td><td><MatchIcon value={check.closingMatches} /></td></tr>
                </tbody>
              </table>
            </div>
          );
        })}
      </div>

      {warnings.map((warning, index) => <div className="warning-banner mt-3" key={index}>{warning}</div>)}

      {issues.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 text-xs font-semibold text-slate-600">Cần kiểm tra ({issues.length})</div>
          <ul className="issue-list">
            {visible.map((issue, index) => (
              <li key={`${issue.message}-${index}`} className={issue.level === 'error' ? 'issue-error' : 'issue-warning'}>
                <span>{issue.message}</span>
                {issue.transactionId && <button className="source-button" onClick={() => onGoToRow(issue)} type="button">Đến dòng</button>}
                {issue.fileIndex !== undefined && (
                  <button className="source-button" onClick={() => onOpenPage(issue.fileIndex!, issue.page || 1)} type="button"><Eye size={13} /> Xem{issue.page ? ` trang ${issue.page}` : ''}</button>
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
