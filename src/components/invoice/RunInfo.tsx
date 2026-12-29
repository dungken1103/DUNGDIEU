import type { InvoiceVersion } from '../../lib/invoice/invoiceSessions';
import { runModeText, runRange } from '../../lib/invoice/syncRun';

const TONE: Record<string, string> = { xml: 'badge-info', detail: 'badge-warn', list: 'badge-neutral' };
export const finishedAt = (iso: string) => {
  const at = new Date(iso);
  return `${at.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ngày ${at.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
};

/** Một lượt đã chạy: lấy kiểu gì, khoảng ngày nào, xong lúc mấy giờ. */
export function RunInfo({ version }: { version: InvoiceVersion }) {
  const mode = runModeText(version.fetchMode);
  const range = runRange(version.summary);
  return (
    <>
      {mode && <span className={`badge ${TONE[version.fetchMode] || 'badge-neutral'}`}>{mode}</span>}
      {range && <span className="font-semibold text-slate-800">{range}</span>}
      <span className="text-slate-600">{version.source === 'restore' ? 'dùng lại bản cũ lúc' : version.ok ? 'xong lúc' : 'dừng lúc'} <b>{finishedAt(version.createdAt)}</b></span>
      {!version.ok && <span className="badge badge-warn">Chưa trọn, chỉ có phần đã lấy</span>}
    </>
  );
}
