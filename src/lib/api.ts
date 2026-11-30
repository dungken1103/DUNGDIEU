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
  return message || error.message || fallback;
}

/** Tải file từ API (xlsx hoặc zip) về thư mục Downloads của trình duyệt. */
export async function downloadFile(url: string, body: unknown, fileName: string) {
  const response = await api.post(url, body, { responseType: 'blob' });
  const objectUrl = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(objectUrl);
}
