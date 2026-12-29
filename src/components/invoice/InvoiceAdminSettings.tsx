import { useEffect, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { SyncMode } from '../../lib/invoice/invoiceSessions';

/** Cài đặt chung cả hệ thống, chỉ quản trị thấy: ai lấy hóa đơn (máy nhân viên / máy chủ), bao lâu thì tự xóa phiên. */
export function InvoiceAdminSettings({ mode, onMode, keepDays, onKeepDays, locked }: {
  /** Không có → trang không dùng chế độ lấy (trang kéo file). */
  mode?: SyncMode;
  onMode: (mode: SyncMode) => void;
  keepDays: number;
  onKeepDays: (days: number) => void;
  /** Đang đồng bộ / đọc hóa đơn: đổi chế độ lúc này sẽ gỡ mất lượt đang chạy. */
  locked: boolean;
}) {
  const [days, setDays] = useState(String(keepDays));
  useEffect(() => setDays(String(keepDays)), [keepDays]);
  const choice = (value: SyncMode, label: string) => (
    <button type="button" disabled={locked} aria-pressed={mode === value} onClick={() => onMode(value)}
      className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${mode === value ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>{label}</button>
  );
  return (
    <details className="card" data-testid="invoice-admin-settings">
      <summary className="cursor-pointer text-sm font-semibold text-slate-700"><Settings2 size={15} className="mr-1.5 inline text-slate-400" />Cài đặt cho quản trị</summary>
      <div className="mt-4 space-y-4 text-sm text-slate-700">
        {mode && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold">Nơi lấy hóa đơn</span>
            <div className="flex rounded-full border border-slate-200 p-1">{choice('client', 'Tiện ích trên máy')}{choice('server', 'Máy chủ tự chạy')}</div>
            <span className="muted">{mode === 'server' ? 'Nhân viên đẩy lượt lên máy chủ, không cần tiện ích trên máy.' : 'Tiện ích mở cổng thuế trên máy của nhân viên.'}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">Tự xóa phiên hóa đơn sau</span>
          <input className="text-input w-20" type="number" min={1} max={365} value={days} onChange={(event) => setDays(event.target.value)} aria-label="Số ngày tự xóa phiên" />
          ngày không sửa
          <button className="button button-secondary" type="button" disabled={locked || Number(days) === keepDays || !(Number(days) >= 1 && Number(days) <= 365)}
            onClick={() => onKeepDays(Math.floor(Number(days)))}>Lưu</button>
          <span className="muted">Dọn lúc 11–12 giờ trưa, gồm cả bản cũ không gắn sao. Phiên có bản gắn sao không tự xóa.</span>
        </div>
      </div>
    </details>
  );
}
