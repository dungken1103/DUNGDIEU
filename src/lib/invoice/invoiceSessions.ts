import { api } from '../core/api';

/** Phiên hóa đơn gom nhiều tháng: một công ty + một năm (khớp SessionInfo của backend). */
export interface InvoiceSessionInfo {
  id: string;
  companyId: string;
  year: number;
  invoiceCount: number;
  /** Số hóa đơn T1–T12 của năm phiên. */
  months: number[];
  /** Hóa đơn ngày lập khác năm phiên. */
  otherYears: number;
  xmlCount: number;
  updatedAt: string;
  /** Ngày tự xóa nếu không sửa gì thêm. */
  expiresAt: string;
}

/** Một thay đổi của hóa đơn giữa hai lần đồng bộ (khớp InvoiceChange của backend, kèm id dòng lịch sử). */
export interface InvoiceChange {
  id: string;
  invoiceKey: string;
  kind: 'purchase' | 'sold';
  khmshdon: string;
  khhdon: string;
  shdon: string;
  issueDate: string;
  /** Mua vào: người bán; bán ra: người mua. */
  partyTaxCode: string;
  partyName: string;
  field: string;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  difference: number | null;
  reason: string;
  related: string;
  booking: string;
  anomaly: boolean;
  /** ISO */
  detectedAt: string;
}

/** job: lượt của cả phiên (dùng như lượt đọc hóa đơn hiện tại); kiểu job do trang hóa đơn định nghĩa. changes: lịch sử thay đổi, mới nhất trước. */
export interface SessionResult<Job> { session: InvoiceSessionInfo | null; job: Job | null; changes?: InvoiceChange[] }

export const openInvoiceSession = async <Job>(companyId: string, year: number) =>
  (await api.post<SessionResult<Job>>('/invoice-sessions/open', { companyId, year })).data;

/** Gộp lượt vừa đọc (jobId) vào phiên công ty-năm. */
export const appendToInvoiceSession = async <Job>(companyId: string, year: number, jobId: string) =>
  (await api.post<SessionResult<Job>>('/invoice-sessions/append', { companyId, year, jobId })).data;

export const dropInvoiceSessionMonth = async <Job>(sessionId: string, month: number) =>
  (await api.delete<SessionResult<Job>>(`/invoice-sessions/${sessionId}/month/${month}`)).data;

export const deleteInvoiceSession = async (sessionId: string) => {
  await api.delete(`/invoice-sessions/${sessionId}`);
};

export const getInvoiceSessionKeepDays = async () => (await api.get<{ keepDays: number }>('/invoice-sessions/settings')).data.keepDays;

/** Chỉ admin. */
export const setInvoiceSessionKeepDays = async (keepDays: number) =>
  (await api.put<{ keepDays: number }>('/invoice-sessions/settings', { keepDays })).data.keepDays;

/** Chế độ lấy hóa đơn: 'client' = tiện ích trên máy nhân viên; 'server' = máy chủ tự chạy. */
export type SyncMode = 'client' | 'server';
export const getInvoiceSyncMode = async () => (await api.get<{ mode: SyncMode }>('/tax-portal/mode')).data.mode;

/** Chỉ admin. */
export const setInvoiceSyncMode = async (mode: SyncMode) =>
  (await api.put<{ mode: SyncMode }>('/tax-portal/mode', { mode })).data.mode;
