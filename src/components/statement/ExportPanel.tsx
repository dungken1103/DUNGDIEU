import { ArrowDownToLine, FileArchive, FileSpreadsheet, ShieldAlert } from 'lucide-react';
import type { Issue, NumberingSettings } from '../../types/transaction';
import type { VoucherBuild } from '../../lib/invoice/vouchers';

export type ExportKind = 'receipts' | 'payments' | 'cash-receipts' | 'cash-payments' | 'new-objects' | 'statement' | 'all';
/** Phần mềm kế toán nhận file import (mẫu file khác nhau). */
export type ExportFormat = 'ASP' | 'AMIS' | 'SME';

const FORMATS: { id: ExportFormat; name: string; note: string }[] = [
  { id: 'ASP', name: 'ASP Kế toán', note: 'Mẫu đang dùng từ trước' },
  { id: 'AMIS', name: 'MISA AMIS', note: 'AMIS Kế toán (bản web)' },
  { id: 'SME', name: 'MISA SME', note: 'Phần mềm cài trên máy' },
];

/** Loại phiếu phần mềm chưa có file mẫu: nút mờ kèm lý do, file .zip bỏ qua loại này. */
const MISSING_TEMPLATES: Partial<Record<ExportFormat, ExportKind[]>> = {};
export const hasTemplate = (format: ExportFormat, kind: ExportKind) => !MISSING_TEMPLATES[format]?.includes(kind);

interface ExportPanelProps {
  format: ExportFormat | null;
  onFormatChange: (format: ExportFormat) => void;
  numbering: NumberingSettings;
  onNumberingChange: (numbering: NumberingSettings) => void;
  build: VoucherBuild | null;
  blockingIssues: Issue[];
  newObjectCount: number;
  override: boolean;
  onOverrideChange: (value: boolean) => void;
  exporting: ExportKind | null;
  onExport: (kind: ExportKind) => void;
  onOpenIssue: (issue: Issue) => void;
}

const uniqueNumbers = (rows: VoucherBuild['receipts']) => [...new Set(rows.map((row) => String(row.voucherNo)))];

export function ExportPanel({
  format,
  onFormatChange,
  numbering,
  onNumberingChange,
  build,
  blockingIssues,
  newObjectCount,
  override,
  onOverrideChange,
  exporting,
  onExport,
  onOpenIssue,
}: ExportPanelProps) {
  const receiptNumbers = build ? uniqueNumbers(build.receipts) : [];
  const paymentNumbers = build ? uniqueNumbers(build.payments) : [];
  const cashReceiptNumbers = build ? uniqueNumbers(build.cashReceipts) : [];
  const cashPaymentNumbers = build ? uniqueNumbers(build.cashPayments) : [];
  const blocked = blockingIssues.length > 0 && !override;
  const change = (patch: Partial<NumberingSettings>) => onNumberingChange({ ...numbering, ...patch });
  const paymentsMissing = !!format && !hasTemplate(format, 'payments');

  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">XUẤT FILE</p>
          <h2>Xuất file import phần mềm kế toán</h2>
          <p className="muted mt-1">Tiền vào → Phiếu thu tiền gửi (PT), tiền ra → Phiếu chi tiền gửi (UNC). Một giao dịch = một số chứng từ.</p>
        </div>
      </div>

      <fieldset className="mt-5">
        <legend className="text-sm font-semibold text-slate-800">1. Chọn phần mềm nhận file</legend>
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {FORMATS.map((item) => (
            <label key={item.id} className={`format-option ${format === item.id ? 'format-option-active' : ''}`}>
              <input type="radio" name="export-format" checked={format === item.id} onChange={() => onFormatChange(item.id)} />
              <span>
                <b>{item.name}</b>
                <small>{item.note}</small>
              </span>
            </label>
          ))}
        </div>
        {paymentsMissing && (
          <p className="mt-2 text-xs text-amber-700">Chưa có file mẫu Phiếu chi tiền gửi cho phần mềm này nên chưa xuất được loại phiếu này.</p>
        )}
      </fieldset>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <fieldset className="option-group">
          <legend>Số bắt đầu</legend>
          <label><input type="radio" checked={numbering.startMode === 'FROM_ONE'} onChange={() => change({ startMode: 'FROM_ONE' })} /> Bắt đầu từ 0001</label>
          <label><input type="radio" checked={numbering.startMode === 'CUSTOM'} onChange={() => change({ startMode: 'CUSTOM' })} /> Nhập số tiếp theo (tiếp nối số đã có trong phần mềm)</label>
          {numbering.startMode === 'CUSTOM' && (
            <div className="mt-2 flex flex-wrap gap-3 pl-6">
              <label className="flex items-center gap-2">PT <input className="text-input w-24" type="number" min={1} value={numbering.receiptStart} onChange={(event) => change({ receiptStart: Math.max(1, Number(event.target.value) || 1) })} /></label>
              <label className="flex items-center gap-2">UNC <input className="text-input w-24" type="number" min={1} value={numbering.paymentStart} onChange={(event) => change({ paymentStart: Math.max(1, Number(event.target.value) || 1) })} /></label>
            </div>
          )}
        </fieldset>
        <fieldset className="option-group">
          <legend>Kiểu đánh số</legend>
          <label><input type="radio" checked={numbering.resetMode === 'CONTINUOUS'} onChange={() => change({ resetMode: 'CONTINUOUS' })} /> Liên tục: PT0001, PT0002…</label>
          <label><input type="radio" checked={numbering.resetMode === 'MONTHLY'} onChange={() => change({ resetMode: 'MONTHLY' })} /> Đánh lại theo tháng: PT01/0001… (sang tháng sau về 0001)</label>
        </fieldset>
      </div>

      {build && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="stat-card">
            <span>Phiếu thu</span>
            <strong>{receiptNumbers.length} <small>chứng từ · {build.receipts.length} dòng</small></strong>
            <small className="muted">{receiptNumbers.length ? `${receiptNumbers[0]} → ${receiptNumbers[receiptNumbers.length - 1]}` : '—'}</small>
          </div>
          <div className="stat-card">
            <span>Phiếu chi</span>
            <strong>{paymentNumbers.length} <small>chứng từ · {build.payments.length} dòng</small></strong>
            <small className="muted">{paymentNumbers.length ? `${paymentNumbers[0]} → ${paymentNumbers[paymentNumbers.length - 1]}` : '—'}</small>
          </div>
          {build.cashReceipts.length > 0 && (
            <div className="stat-card">
              <span>Phiếu thu tiền mặt</span>
              <strong>{cashReceiptNumbers.length} <small>chứng từ · {build.cashReceipts.length} dòng</small></strong>
              <small className="muted">{cashReceiptNumbers[0]} → {cashReceiptNumbers[cashReceiptNumbers.length - 1]}</small>
            </div>
          )}
          {build.cashPayments.length > 0 && (
            <div className="stat-card">
              <span>Phiếu chi tiền mặt</span>
              <strong>{cashPaymentNumbers.length} <small>chứng từ · {build.cashPayments.length} dòng</small></strong>
              <small className="muted">{cashPaymentNumbers[0]} → {cashPaymentNumbers[cashPaymentNumbers.length - 1]}</small>
            </div>
          )}
          <div className="stat-card">
            <span>Đối tượng mới sẽ thêm vào danh mục</span>
            <strong>{newObjectCount}</strong>
            <small className="muted">Tự lưu vào danh mục công ty khi xuất phiếu</small>
          </div>
        </div>
      )}

      {/* Thiếu TK Nợ / Có không tính là lỗi (có thể hàng nghìn dòng): chỉ nhắc một dòng, ô trống đã tô ở bảng Hạch toán. */}
      {build && build.missingAccounts > 0 && (
        <div className="note-box mt-4">
          {build.missingAccounts} giao dịch chưa có TK Nợ / TK Có — ô TK sẽ để trống trong file. Điền ở bước Hạch toán (lọc “Thiếu TK Nợ/Có”) nếu cần.
        </div>
      )}

      {blockingIssues.length > 0 && (
        <div className="block-box mt-4">
          <div className="flex items-center gap-2 font-semibold text-rose-700"><ShieldAlert size={16} /> Còn {blockingIssues.length} lỗi chưa xử lý — chưa nên import</div>
          <ul className="issue-list mt-2 max-h-48 overflow-y-auto">
            {blockingIssues.slice(0, 50).map((issue, index) => (
              <li key={`${issue.message}-${index}`} className="issue-error">
                <span>{issue.message}</span>
                {issue.transactionId && <button className="source-button" onClick={() => onOpenIssue(issue)} type="button">Đến dòng</button>}
              </li>
            ))}
          </ul>
          <label className="mt-3 flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={override} onChange={(event) => onOverrideChange(event.target.checked)} />
            Tôi đã kiểm tra và vẫn muốn xuất
          </label>
        </div>
      )}

      {!format ? (
        <div className="export-bar mt-4">
          <div className="text-sm font-semibold text-slate-700">Chọn phần mềm nhận file ở mục 1 ở trên để hiện các nút xuất.</div>
        </div>
      ) : (
      <div className="export-bar mt-4">
        <div className="text-xs">
          {blocked && (
            <div className="mb-1 font-semibold text-rose-700">
              Còn {blockingIssues.length} lỗi nên chưa xuất được Phiếu thu / Phiếu chi (kể cả trong file .zip). Xử lý lỗi ở trên hoặc tích "vẫn muốn xuất".
            </div>
          )}
          <div className="muted">Nên tải "Danh sách đối tượng mới" và tạo các đối tượng này trong phần mềm trước, sau đó mới import phiếu thu / phiếu chi.</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="button button-secondary" disabled={!newObjectCount || exporting !== null} onClick={() => onExport('new-objects')} type="button">
            <FileSpreadsheet size={16} /> Đối tượng mới ({newObjectCount})
          </button>
          <button className="button button-secondary" disabled={exporting !== null} onClick={() => onExport('statement')} type="button">
            <FileSpreadsheet size={16} /> Sao kê chi tiết
          </button>
          <button className="button button-primary" disabled={blocked || !build?.receipts.length || exporting !== null} onClick={() => onExport('receipts')} type="button">
            <ArrowDownToLine size={16} /> {exporting === 'receipts' ? 'Đang xuất…' : 'Phiếu thu tiền gửi'}
          </button>
          <button className="button button-primary" disabled={blocked || paymentsMissing || !build?.payments.length || exporting !== null} onClick={() => onExport('payments')} type="button"
            title={paymentsMissing ? 'Chưa có file mẫu Phiếu chi tiền gửi cho phần mềm này.' : ''}>
            <ArrowDownToLine size={16} /> {exporting === 'payments' ? 'Đang xuất…' : `Phiếu chi tiền gửi${paymentsMissing ? ' (chưa có mẫu)' : ''}`}
          </button>
          {/* Luôn hiện để người dùng biết có loại phiếu này; chưa có giao dịch thì mờ kèm lý do. */}
          <button
            className="button button-primary"
            disabled={blocked || !build?.cashReceipts.length || exporting !== null}
            onClick={() => onExport('cash-receipts')}
            title={build?.cashReceipts.length ? '' : 'Chưa có giao dịch nào: khoản chi cho nhân viên (cần nhập danh sách nhân viên) hoặc quy tắc đặt loại phiếu "Phiếu thu tiền mặt".'}
            type="button"
          >
            <ArrowDownToLine size={16} /> {exporting === 'cash-receipts' ? 'Đang xuất…' : `Phiếu thu tiền mặt${build?.cashReceipts.length ? '' : ' (0)'}`}
          </button>
          <button
            className="button button-primary"
            disabled={blocked || !build?.cashPayments.length || exporting !== null}
            onClick={() => onExport('cash-payments')}
            title={build?.cashPayments.length ? '' : 'Chưa có giao dịch nào: cần quy tắc đặt loại phiếu "Phiếu chi tiền mặt" (vd nộp quỹ).'}
            type="button"
          >
            <ArrowDownToLine size={16} /> {exporting === 'cash-payments' ? 'Đang xuất…' : `Phiếu chi tiền mặt${build?.cashPayments.length ? '' : ' (0)'}`}
          </button>
          <button className="button button-primary" disabled={exporting !== null} onClick={() => onExport('all')} type="button"
            title={blocked ? 'Còn lỗi chưa xử lý: file .zip sẽ không có Phiếu thu / Phiếu chi' : `Sao kê chi tiết, Phiếu thu, Phiếu chi${paymentsMissing ? ' (trừ Phiếu chi tiền gửi: chưa có mẫu)' : ''}, Đối tượng mới trong một file .zip`}>
            <FileArchive size={16} /> {exporting === 'all' ? 'Đang xuất…' : blocked ? 'Tải tất cả (.zip) — chưa gồm phiếu thu/chi' : 'Tải tất cả (.zip)'}
          </button>
        </div>
      </div>
      )}
    </section>
  );
}
