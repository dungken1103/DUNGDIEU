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
  /** Ngày tự xóa nếu không sửa gì thêm (starred > 0 thì không tự xóa). */
  expiresAt: string;
  /** Số bản gắn sao — có thì phiên không tự xóa. */
  starred?: number;
}

type Kind = 'purchase' | 'sold';
export interface KindTotals { count: number; booked: number }
/** Một bản của phiên: chụp lại cả bảng sau mỗi lần lấy xong (khớp VersionRow của backend). */
export interface InvoiceVersion {
  id: string;
  sessionId: string;
  /** ISO */
  createdAt: string;
  createdBy: string;
  /** 'sync' (trang Đồng bộ), 'runner' (máy chạy), 'restore' (dùng lại bản cũ). */
  source: string;
  summary: string;
  ok: boolean;
  fetchMode: string;
  skipFetched: boolean | null;
  note: string;
  starred: boolean;
  invoiceCount: number;
  xmlCount: number;
  /** Bản có lưu nhật ký của lượt lấy. */
  hasLog?: boolean;
  stats: {
    purchase?: KindTotals;
    sold?: KindTotals;
    previous?: { added: number; removed: number; changed: number; delta: Record<Kind, number> } | null;
  };
}

/** Đối chiếu tổng tiền 1 loại: lệch = hóa đơn mới + hóa đơn mất + đổi trạng thái + đổi tiền. */
export interface KindReconcile {
  kind: Kind;
  countBefore: number;
  countAfter: number;
  bookedBefore: number;
  bookedAfter: number;
  delta: number;
  fromAdded: number;
  fromRemoved: number;
  fromStatus: number;
  fromAmount: number;
}
export interface VersionDiffItem {
  key: string;
  kind: Kind;
  khmshdon: string;
  khhdon: string;
  shdon: string;
  issueDate: string;
  partyTaxCode: string;
  partyName: string;
  category: 'added' | 'removed' | 'changed';
  bookedBefore: number;
  bookedAfter: number;
  delta: number;
  changes: { label: string; before: string; after: string }[];
  reason: string;
  check: string;
  booking: string;
  anomaly: boolean;
}
export interface VersionCompare {
  before: InvoiceVersion;
  after: InvoiceVersion;
  kinds: KindReconcile[];
  items: VersionDiffItem[];
  added: number;
  removed: number;
  changed: number;
  tips: string[];
}

export const listInvoiceVersions = async (sessionId: string) =>
  (await api.get<{ versions: InvoiceVersion[]; keepDays: number }>(`/invoice-sessions/${sessionId}/versions`)).data;

/** Trang Đồng bộ lấy xong một đợt (đã gửi hóa đơn vào phiên) → chụp bản. */
export const recordInvoiceRun = async (input: { companyId: string; year: number; summary: string; ok: boolean; fetchMode?: 'xml' | 'detail'; skipFetched?: boolean; log?: string }) =>
  (await api.post<InvoiceVersion>('/invoice-sessions/versions', input)).data;

export const updateInvoiceVersion = async (id: string, patch: { note?: string; starred?: boolean }) =>
  (await api.patch<InvoiceVersion>(`/invoice-sessions/versions/${id}`, patch)).data;

export const deleteInvoiceVersion = async (id: string) => {
  await api.delete(`/invoice-sessions/versions/${id}`);
};

/** "Dùng bản này": bảng phiên trở về bản đó; trả phiên như khi mở. */
export const restoreInvoiceVersion = async <Job>(id: string) =>
  (await api.post<SessionResult<Job>>(`/invoice-sessions/versions/${id}/restore`)).data;

/** Nhật ký của lượt lấy đã lưu kèm bản (chữ, mỗi dòng "giờ  nội dung"). */
export const getInvoiceVersionLog = async (id: string) =>
  (await api.get<{ id: string; createdAt: string; source: string; summary: string; log: string }>(`/invoice-sessions/versions/${id}/log`, { timeout: 60_000 })).data;

export const compareInvoiceVersions = async (first: string, second: string) =>
  (await api.get<VersionCompare>(`/invoice-sessions/versions/${first}/compare/${second}`)).data;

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

/**
 * Bỏ qua hóa đơn phiên công ty đã lấy từ trước (mặc định bật). Tắt = lấy lại hết từ cổng; lần chạy lại trong cùng lượt
 * vẫn bỏ qua phần lượt đó vừa lấy.
 */
export const getSkipFetched = async () => (await api.get<{ skip: boolean }>('/tax-portal/skip-fetched')).data.skip !== false;

/** Thẻ "Không có XML" có hiện với nhân viên không (mặc định có; admin luôn thấy). */
export const getShowNoXml = async () => (await api.get<{ show: boolean }>('/tax-portal/show-no-xml')).data.show !== false;

/** Chỉ admin. */
export const setShowNoXml = async (show: boolean) =>
  (await api.put<{ show: boolean }>('/tax-portal/show-no-xml', { show })).data.show !== false;

/** Chỉ admin. */
export const setSkipFetched = async (skip: boolean) =>
  (await api.put<{ skip: boolean }>('/tax-portal/skip-fetched', { skip })).data.skip !== false;
