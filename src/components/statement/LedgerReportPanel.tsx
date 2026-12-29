import { useState } from 'react';
import { Play } from 'lucide-react';
import { buildLedgerReport, type LedgerReport, type SideReport } from '../../lib/statement/ledgerReport';
import { formatMoney } from '../../lib/core/text';
import { ExcelTable } from '../common/ExcelTable';
import type { Company, Transaction } from '../../types/transaction';

interface LedgerReportPanelProps {
  transactions: Transaction[];
  company: Company;
  ownNames: string[];
}


function Stat({ label, count, total }: { label: string; count: number; total: number }) {
  return (
    <div className="stat-card">
      <span>{label}</span>
      <strong>{formatMoney(total)}</strong>
      <small className="muted">{count} dòng</small>
    </div>
  );
}

function Side({ side, bankLabel }: { side: SideReport; bankLabel: string }) {
  return (
    <div className="mt-6">
      <p className="eyebrow">{side.title.toUpperCase()}</p>
      <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Hóa đơn trong sổ" {...side.entries} />
        <Stat label="Đã thanh toán lúc ghi sổ (PT/PC)" {...side.settledAtPosting} />
        <Stat label="Chưa thanh toán (BH/MH)" {...side.open} />
        <Stat label="Hóa đơn ghép được dòng sao kê" {...side.matched} />
        <Stat label={`${bankLabel} trong kỳ sổ`} {...side.bankInRange} />
      </div>

      <details className="mt-3">
        <summary className="cursor-pointer text-xs font-semibold text-slate-600">
          Hóa đơn chưa thanh toán mà chưa thấy tiền ({side.openUnmatched.length})
        </summary>
        <div className="table-scroll mt-2">
          <ExcelTable
            style={{ minWidth: 560 }}
            rows={side.openUnmatched}
            rowKey={(_entry, index) => String(index)}
            limit={200}
            columns={[
              { key: 'date', header: 'NGÀY', value: (entry) => entry.date },
              { key: 'voucherNo', header: 'SỐ CT', value: (entry) => entry.voucherNo },
              { key: 'invoiceNo', header: 'SỐ HĐ', value: (entry) => entry.invoiceNo },
              { key: 'name', header: 'ĐỐI TƯỢNG', value: (entry) => entry.name },
              { key: 'total', header: 'SỐ TIỀN', value: (entry) => entry.total, render: (entry) => formatMoney(entry.total), className: 'text-right' },
            ]}
          />

        </div>
      </details>

      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-semibold text-slate-600">
          Dòng sao kê chưa ghép được hóa đơn nào ({side.bankUnmatched.length})
        </summary>
        <div className="table-scroll mt-2">
          <ExcelTable
            style={{ minWidth: 560 }}
            rows={side.bankUnmatched}
            rowKey={(transaction) => transaction.id}
            limit={200}
            columns={[
              { key: 'date', header: 'NGÀY', value: (transaction) => transaction.transactionDate },
              { key: 'amount', header: 'SỐ TIỀN', value: (transaction) => transaction.creditAmount || transaction.debitAmount, render: (transaction) => formatMoney(transaction.creditAmount || transaction.debitAmount), className: 'text-right' },
              { key: 'description', header: 'DIỄN GIẢI', value: (transaction) => transaction.description },
            ]}
          />

        </div>
      </details>
    </div>
  );
}

function Airlines({ report }: { report: LedgerReport }) {
  if (!report.airlines.length) return null;
  return (
    <div className="mt-6">
      <p className="eyebrow">HÃNG BAY / ĐỐI TÁC NẠP TIỀN THEO ĐỢT</p>
      <p className="muted mt-1 text-xs">Tiền chuyển cho hãng không bằng từng hóa đơn nên so tổng theo tháng. Dòng chi được nhận ra theo từ khóa trong diễn giải.</p>
      <div className="table-scroll mt-2">
        <ExcelTable
          style={{ minWidth: 560 }}
          rows={report.airlines}
          rowKey={(airline) => airline.label}
          columns={[
            { key: 'label', header: 'HÃNG', value: (airline) => airline.label, className: 'font-semibold' },
            { key: 'bought', header: 'MUA (SỔ MUA HÀNG)', value: (airline) => airline.bought, render: (airline) => formatMoney(airline.bought), className: 'text-right' },
            { key: 'paid', header: 'CHI (SAO KÊ)', value: (airline) => airline.paid, render: (airline) => formatMoney(airline.paid), className: 'text-right' },
            { key: 'debt', header: 'CÒN NỢ (MUA − CHI)', value: (airline) => airline.bought - airline.paid, render: (airline) => formatMoney(airline.bought - airline.paid), className: 'text-right' },
          ]}
        />
      </div>
      {report.airlines.map((airline) => (
        <details className="mt-2" key={airline.label}>
          <summary className="cursor-pointer text-xs font-semibold text-slate-600">Theo tháng: {airline.label}</summary>
          <div className="table-scroll mt-2">
            <ExcelTable
              style={{ minWidth: 560 }}
              rows={airline.months}
              rowKey={(month) => month.month}
              columns={[
                { key: 'month', header: 'THÁNG', value: (month) => month.month },
                { key: 'bought', header: 'MUA', value: (month) => month.bought, render: (month) => formatMoney(month.bought), className: 'text-right' },
                { key: 'paid', header: 'CHI', value: (month) => month.paid, render: (month) => formatMoney(month.paid), className: 'text-right' },
                { key: 'balance', header: 'CÒN NỢ LŨY KẾ', value: (month) => month.balance, render: (month) => formatMoney(month.balance), className: 'text-right' },
              ]}
            />
          </div>
        </details>
      ))}
    </div>
  );
}

export function LedgerReportPanel({ transactions, company, ownNames }: LedgerReportPanelProps) {
  const [report, setReport] = useState<LedgerReport | null>(null);
  const [ranWith, setRanWith] = useState<Transaction[] | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const hasLedger = company.sales.length > 0 || company.purchases.length > 0;

  // Đối chiếu mất vài giây với sao kê dài nên chỉ chạy khi bấm nút, không chạy lại mỗi lần sửa ô.
  const run = () => {
    setRunning(true);
    setError('');
    setTimeout(() => {
      try {
        setReport(buildLedgerReport(transactions, company, ownNames));
        setRanWith(transactions);
      } catch (runError) {
        setError(`Không đối chiếu được: ${runError instanceof Error ? runError.message : String(runError)}`);
      } finally {
        setRunning(false);
      }
    }, 20);
  };

  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">THỬ NGHIỆM</p>
          <h2>Đối chiếu sổ bán hàng / mua hàng</h2>
          <p className="muted mt-1">
            Xem hóa đơn nào chưa thấy tiền, dòng sao kê nào chưa có hóa đơn, và công nợ các hãng bay theo tháng. Kết quả là gợi ý, cần kế toán kiểm tra.
          </p>
        </div>
        <button className="button button-secondary" disabled={!hasLedger || running} onClick={run} type="button">
          <Play size={14} /> {running ? 'Đang đối chiếu…' : report ? 'Chạy lại' : 'Chạy đối chiếu'}
        </button>
      </div>

      {error && <div className="error-banner mt-3" role="alert">{error}</div>}
      {!hasLedger && <p className="muted mt-4 text-xs">Chưa có sổ. Nhập sổ bán hàng / mua hàng ở bước 1 "Công ty & danh mục".</p>}
      {report && ranWith !== transactions && <div className="notice-banner mt-4">Dữ liệu sao kê đã thay đổi từ lần chạy trước, bấm "Chạy lại" để cập nhật.</div>}
      {report?.range && (
        <p className="muted mt-4 text-xs">
          Chỉ xét sao kê trong kỳ có dữ liệu sổ: {report.range.from} – {report.range.to}. "Đã thanh toán lúc ghi sổ" tính theo tiền tố số chứng từ PT/PC, các chứng từ này thường là tiền mặt nên không có trên sao kê.
        </p>
      )}
      {report?.sales && <Side side={report.sales} bankLabel="Tiền thu" />}
      {report?.purchases && <Side side={report.purchases} bankLabel="Tiền chi" />}
      {report && <Airlines report={report} />}
    </section>
  );
}
