import { useState } from 'react';
import { Play } from 'lucide-react';
import { buildLedgerReport, type LedgerReport, type SideReport } from '../lib/ledgerReport';
import { formatMoney } from '../lib/text';
import type { Company, Transaction } from '../types/transaction';

interface LedgerReportPanelProps {
  transactions: Transaction[];
  company: Company;
  ownNames: string[];
}

const LIST_LIMIT = 30;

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
          <table className="transaction-table" style={{ minWidth: 560 }}>
            <thead><tr><th>NGÀY</th><th>SỐ CT</th><th>SỐ HĐ</th><th>ĐỐI TƯỢNG</th><th>SỐ TIỀN</th></tr></thead>
            <tbody>
              {side.openUnmatched.slice(0, LIST_LIMIT).map((entry, index) => (
                <tr key={index}><td>{entry.date}</td><td>{entry.voucherNo}</td><td>{entry.invoiceNo}</td><td>{entry.name}</td><td className="text-right">{formatMoney(entry.total)}</td></tr>
              ))}
              {side.openUnmatched.length === 0 && <tr><td className="empty-table" colSpan={5}>Không có.</td></tr>}
            </tbody>
          </table>
          {side.openUnmatched.length > LIST_LIMIT && <div className="table-footer">Hiển thị {LIST_LIMIT} dòng lớn nhất.</div>}
        </div>
      </details>

      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-semibold text-slate-600">
          Dòng sao kê chưa ghép được hóa đơn nào ({side.bankUnmatched.length})
        </summary>
        <div className="table-scroll mt-2">
          <table className="transaction-table" style={{ minWidth: 560 }}>
            <thead><tr><th>NGÀY</th><th>SỐ TIỀN</th><th>DIỄN GIẢI</th></tr></thead>
            <tbody>
              {side.bankUnmatched.slice(0, LIST_LIMIT).map((transaction) => (
                <tr key={transaction.id}>
                  <td>{transaction.transactionDate}</td>
                  <td className="text-right">{formatMoney(transaction.creditAmount || transaction.debitAmount)}</td>
                  <td>{transaction.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {side.bankUnmatched.length > LIST_LIMIT && <div className="table-footer">Hiển thị {LIST_LIMIT} dòng lớn nhất.</div>}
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
      <p className="muted mt-1 text-xs">Tiền chuyển cho hãng không bằng từng hóa đơn nên so tổng theo tháng. Dòng chi được nhận ra theo từ khóa trong diễn giải (sửa ở AIRLINE_GROUPS trong lib/ledgerReport.ts).</p>
      <div className="table-scroll mt-2">
        <table className="transaction-table" style={{ minWidth: 560 }}>
          <thead><tr><th>HÃNG</th><th>MUA (SỔ MUA HÀNG)</th><th>CHI (SAO KÊ)</th><th>CÒN NỢ (MUA − CHI)</th></tr></thead>
          <tbody>
            {report.airlines.map((airline) => (
              <tr key={airline.label}>
                <td className="font-semibold">{airline.label}</td>
                <td className="text-right">{formatMoney(airline.bought)}</td>
                <td className="text-right">{formatMoney(airline.paid)}</td>
                <td className="text-right">{formatMoney(airline.bought - airline.paid)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {report.airlines.map((airline) => (
        <details className="mt-2" key={airline.label}>
          <summary className="cursor-pointer text-xs font-semibold text-slate-600">Theo tháng: {airline.label}</summary>
          <div className="table-scroll mt-2">
            <table className="transaction-table" style={{ minWidth: 560 }}>
              <thead><tr><th>THÁNG</th><th>MUA</th><th>CHI</th><th>CÒN NỢ LŨY KẾ</th></tr></thead>
              <tbody>
                {airline.months.map((month) => (
                  <tr key={month.month}>
                    <td>{month.month}</td>
                    <td className="text-right">{formatMoney(month.bought)}</td>
                    <td className="text-right">{formatMoney(month.paid)}</td>
                    <td className="text-right">{formatMoney(month.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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

  const hasLedger = company.sales.length > 0 || company.purchases.length > 0;

  // Đối chiếu mất vài giây với sao kê dài nên chỉ chạy khi bấm nút, không chạy lại mỗi lần sửa ô.
  const run = () => {
    setRunning(true);
    setTimeout(() => {
      setReport(buildLedgerReport(transactions, company, ownNames));
      setRanWith(transactions);
      setRunning(false);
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

      {!hasLedger && <p className="muted mt-4 text-xs">Chưa có sổ. Nhập sổ bán hàng / mua hàng ở mục Công ty khách hàng.</p>}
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
