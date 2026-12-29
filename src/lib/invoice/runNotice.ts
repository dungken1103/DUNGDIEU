import type { RunMissing } from './missing';

/** Thông báo một lượt lấy hóa đơn vừa kết thúc (bảng to giữa màn hình, chỉ tài khoản đẩy / chạy lượt thấy). */
export interface RunNotice { id: string; ok: boolean; companyName?: string; year?: number | null; range?: string; message: string; missingRanges?: number; missingInvoices?: number }

/** Người dùng tự bấm Dừng → đã biết, không cần thông báo. */
export const isStoppedByUser = (message: string) => /^(Cửa sổ \d+: )?Đã dừng\.?/.test(message.trim());

export const noticeTitle = (notice: RunNotice) =>
  !notice.ok ? 'Lấy hóa đơn chưa xong' : notice.missingRanges || notice.missingInvoices ? 'Đã chạy xong, còn thiếu một phần' : 'Đã lấy xong hóa đơn';

/** "2 khoảng ngày và 5 hóa đơn chưa lấy được" — đủ hết thì ''. */
export function missingText(notice: RunNotice): string {
  const parts = [notice.missingRanges ? `${notice.missingRanges} khoảng ngày` : '', notice.missingInvoices ? `${notice.missingInvoices.toLocaleString('vi-VN')} hóa đơn` : ''].filter(Boolean);
  return parts.length ? `Còn ${parts.join(' và ')} chưa lấy được, xem bảng "Chưa lấy được" ở trang Đồng bộ hóa đơn.` : '';
}

export const missingCounts = (missing?: RunMissing | null) => ({ missingRanges: missing?.ranges.length || 0, missingInvoices: missing?.invoices.length || 0 });
