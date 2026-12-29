import axios from 'axios';

// Mặc định gọi /api cùng địa chỉ trang (Vite chuyển tiếp về backend — xem vite.config.ts); đặt VITE_API_URL nếu backend ở nơi khác.
export const API_URL = import.meta.env.VITE_API_URL || '/api';

export const api = axios.create({
  baseURL: API_URL,
  // Gửi kèm cookie phiên đăng nhập.
  withCredentials: true,
});

export const AUTH_EXPIRED_EVENT = 'auth:expired';

api.interceptors.response.use(undefined, (error) => {
  if (axios.isAxiosError(error) && error.response?.status === 401 && !String(error.config?.url).startsWith('/auth/')) {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  return Promise.reject(error);
});

/** Lấy thông báo lỗi từ NestJS, kể cả khi phản hồi là blob (tải file). */
export async function errorMessage(error: unknown, fallback: string): Promise<string> {
  if (!axios.isAxiosError(error)) return fallback;
  let data = error.response?.data;
  if (data instanceof Blob) {
    try {
      data = JSON.parse(await data.text());
    } catch {
      return fallback;
    }
  }
  const message = (data as { message?: string | string[] } | undefined)?.message;
  if (Array.isArray(message)) return message.join(', ');
  if (message) return message;
  // Không có câu báo của máy chủ: nói bằng tiếng Việt thay cho "Network Error" / "Request failed with status code 502".
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') return `${fallback} Máy chủ trả lời quá lâu, thử lại sau.`;
  if (!error.response) return `${fallback} Không kết nối được máy chủ — kiểm tra mạng hoặc máy chủ có đang bật không.`;
  return `${fallback} (mã lỗi ${error.response.status})`;
}

/** Tải file từ API (xlsx hoặc zip) về thư mục Downloads của trình duyệt. */
export async function downloadFile(url: string, body: unknown, fileName: string) {
  const objectUrl = await prepareFile(url, body);
  saveObjectUrl(objectUrl, fileName);
  // Thu hồi ngay thì trình duyệt có thể chưa kịp lưu file lớn.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
/** Lấy file từ máy chủ, trả địa chỉ tạm trong trang; nơi gọi tự thu hồi khi không dùng nữa. */
export async function prepareFile(url: string, body: unknown): Promise<string> {
  return URL.createObjectURL((await api.post(url, body, { responseType: 'blob' })).data);
}
export function saveObjectUrl(objectUrl: string, fileName: string) {
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.click();
}
