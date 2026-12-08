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

/** job: lượt của cả phiên (dùng như lượt đọc hóa đơn hiện tại); kiểu job do trang hóa đơn định nghĩa. */
export interface SessionResult<Job> { session: InvoiceSessionInfo | null; job: Job | null }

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
