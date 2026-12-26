import { useMemo, useState } from 'react';
import { ArrowDownToLine } from 'lucide-react';
import { downloadFile, errorMessage } from '../../lib/core/api';
import { formatMoney } from '../../lib/core/text';
import type { InvoiceChange } from '../../lib/invoice/invoiceSessions';
import { DateInput } from '../common/DateInput';
import { SheetTable } from '../common/SheetTable';

const pad = (n: number) => String(n).padStart(2, '0');
/** Thời điểm phát hiện (ISO) → giờ Việt Nam (UTC+7), không theo múi giờ máy. */
const vietnam = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000);
/** yyyy-mm-dd theo giờ Việt Nam — để lọc theo khoảng ngày phát hiện. */
const isoDay = (iso: string) => { const d = vietnam(iso); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const dmy = (iso: string) => { const d = vietnam(iso); return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`; };
const dmyTime = (iso: string) => { const d = vietnam(iso); return `${dmy(iso)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };

/** Cột báo cáo Excel, đúng thứ tự đã thống nhất. */
const COLUMNS = [
  { key: 'series', header: 'Ký hiệu', width: 12 },
  { key: 'number', header: 'Số HĐ', width: 12 },
  { key: 'issueDate', header: 'Ngày lập', type: 'date', width: 12 },
  { key: 'taxCode', header: 'MST', width: 16 },
  { key: 'name', header: 'Tên người bán/mua', width: 40, wrap: true },
  { key: 'field', header: 'Nội dung thay đổi', width: 24 },
  { key: 'oldValue', header: 'Giá trị cũ', width: 22 },
  { key: 'newValue', header: 'Giá trị mới', width: 22 },
  { key: 'difference', header: 'Chênh lệch', type: 'number', width: 18 },
  { key: 'reason', header: 'Lý do', width: 60, wrap: true },
  { key: 'related', header: 'Hóa đơn liên quan', width: 30 },
  { key: 'booking', header: 'Cách ghi sổ', width: 40, wrap: true },
  { key: 'detectedAt', header: 'Ngày phát hiện', type: 'date', width: 14 },
];

/**
 * Bảng "Hóa đơn thay đổi so với lần đồng bộ trước" của phiên: trạng thái (bị thay thế / điều chỉnh / hủy), kết quả kiểm tra,
 * tiền / ngày đổi cùng số (bất thường — tô đỏ). Lọc theo ngày phát hiện, xuất báo cáo Excel. Không có thay đổi → không hiện.
 */
export function InvoiceChangesPanel({ changes, companyLabel }: { changes: InvoiceChange[]; companyLabel?: string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = useMemo(() => changes.filter((change) => {
    const day = isoDay(change.detectedAt);
    return (!from || day >= from) && (!to || day <= to);
  }), [changes, from, to]);
  const anomalies = shown.filter((change) => change.anomaly).length;

  if (!changes.length) return null;

  const download = async () => {
    setError('');
    setBusy(true);
    const rows = shown.map((change) => ({
      series: `${change.khmshdon}${change.khhdon}`,
      number: change.shdon,
      issueDate: change.issueDate,
      taxCode: change.partyTaxCode,
      name: change.partyName,
      field: change.fieldLabel,
      oldValue: change.oldValue,
      newValue: change.newValue,
      difference: change.difference,
      reason: change.reason,
      related: change.related,
      booking: change.booking,
      detectedAt: dmy(change.detectedAt),
      anomaly: change.anomaly,
    }));
    try {
      const fileName = `Bao_cao_thay_doi_hoa_don${companyLabel ? `_${companyLabel}` : ''}.xlsx`;
      await downloadFile('/export/rows', { rows, columns: COLUMNS, sheetName: 'Thay đổi hóa đơn', fileName, highlightKey: 'anomaly' }, fileName);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được báo cáo thay đổi.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card overflow-hidden p-0">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5 sm:p-6">
        <div>
          <p className="eyebrow">THAY ĐỔI</p>
          <h2>Hóa đơn thay đổi so với lần đồng bộ trước</h2>
          <p className="muted mt-1 text-sm">
            {shown.length.toLocaleString('vi-VN')} thay đổi{shown.length !== changes.length ? ` (trong tổng ${changes.length.toLocaleString('vi-VN')})` : ''}
            {anomalies ? <> · <span className="font-semibold text-rose-700">{anomalies} bất thường</span> (tô đỏ: tiền / ngày / MST đổi mà số hóa đơn giữ nguyên)</> : null}.
            {' '}Dữ liệu trong bảng kết quả đã cập nhật theo bản mới của cổng.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="muted block text-xs">Phát hiện từ ngày</span>
            <DateInput className="text-input w-40" value={from} onChange={setFrom} />
          </label>
          <label className="text-sm">
            <span className="muted block text-xs">đến ngày</span>
            <DateInput className="text-input w-40" value={to} onChange={setTo} />
          </label>
          {(from || to) && <button className="button button-ghost" type="button" onClick={() => { setFrom(''); setTo(''); }}>Bỏ lọc</button>}
          <button className="button button-primary" type="button" disabled={busy || !shown.length} onClick={() => void download()}>
            <ArrowDownToLine size={15} /> Xuất báo cáo thay đổi
          </button>
        </div>
      </div>
      {error && <div className="error-banner mx-5 mb-3" role="alert">{error}</div>}
      <div className="table-scroll max-h-96">
        <SheetTable sheet="invoice-changes" className="transaction-table">
          <thead>
            <tr>
              <th>Ký hiệu</th><th>Số HĐ</th><th>Ngày lập</th><th>MST</th><th>Tên người bán/mua</th><th>Nội dung thay đổi</th>
              <th>Giá trị cũ</th><th>Giá trị mới</th><th className="text-right">Chênh lệch</th><th>Lý do</th><th>Hóa đơn liên quan</th><th>Cách ghi sổ</th><th>Phát hiện</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((change) => (
              <tr key={change.id} className={change.anomaly ? 'bg-rose-50 text-rose-900' : undefined}>
                <td className="whitespace-nowrap">{change.khmshdon}{change.khhdon}</td>
                <td>{change.shdon}</td>
                <td className="whitespace-nowrap">{change.issueDate}</td>
                <td className="whitespace-nowrap">{change.partyTaxCode}</td>
                <td className="max-w-64"><div className="truncate-2">{change.partyName}</div></td>
                <td className="whitespace-nowrap font-medium">{change.fieldLabel}</td>
                <td>{change.oldValue}</td>
                <td className="font-semibold">{change.newValue}</td>
                <td className="whitespace-nowrap text-right">{change.difference === null ? '' : formatMoney(change.difference)}</td>
                <td className="min-w-64">{change.reason}</td>
                <td>{change.related}</td>
                <td className="min-w-48">{change.booking}</td>
                <td className="whitespace-nowrap">{dmyTime(change.detectedAt)}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={13} className="muted py-4 text-center">Không có thay đổi nào trong khoảng ngày này.</td></tr>}
          </tbody>
        </SheetTable>
      </div>
    </section>
  );
}
