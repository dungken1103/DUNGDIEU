import jsQR from 'jsqr';
import type { CardSide } from './labor';

/**
 * Đường tắt không tốn AI: mã QR in ở góc trên bên phải mặt trước CCCD là chuỗi
 * "số CCCD|số CMND cũ|họ tên|ngày sinh|giới tính|địa chỉ|ngày cấp" (ngày dạng ddmmyyyy).
 * Chạy hoàn toàn trên trình duyệt; ảnh mờ / không có QR thì trả null và ảnh đó vẫn gửi cho AI như bình thường.
 * (Thử trên ảnh khách gửi qua Zalo: chỉ ~1/6 mặt trước đọc được, nhưng đọc được là đủ 7 trường và đúng.)
 */

const toDate = (value: string) => (/^\d{8}$/.test(value) ? `${value.slice(0, 2)}/${value.slice(2, 4)}/${value.slice(4)}` : '');

/** Chuỗi QR → các trường; sai cấu trúc thì null (tránh nhận nhầm mã QR khác). */
export function parseCccdQr(text: string): Omit<CardSide, 'index'> | null {
  const parts = text.split('|').map((part) => part.trim());
  if (parts.length < 7 || !/^\d{12}$/.test(parts[0])) return null;
  const dateOfBirth = toDate(parts[3]);
  const issueDate = toDate(parts[6]);
  if (!parts[2] || !dateOfBirth || !issueDate) return null;
  return {
    kind: 'FRONT', idNumber: parts[0], fullName: parts[2], dateOfBirth, address: parts[5] || null, issueDate,
    // Nơi cấp in ở mặt sau, không có trong QR.
    issuer: null, uncertainFields: [], mrzName: null, notes: [], source: 'qr',
  };
}

type Region = { x: number; y: number; w: number; h: number };

/** Vẽ vùng ảnh lên canvas (phóng to), chuyển xám và kéo giãn độ tương phản. */
function grab(bitmap: ImageBitmap, region: Region, scale: number, stretch: boolean): ImageData {
  const width = Math.max(1, Math.round(region.w * scale));
  const height = Math.max(1, Math.round(region.h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, region.x, region.y, region.w, region.h, 0, 0, width, height);
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  let low = 255;
  let high = 0;
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    data[i] = data[i + 1] = data[i + 2] = gray;
    if (gray < low) low = gray;
    if (gray > high) high = gray;
  }
  if (stretch && high - low > 20) {
    const factor = 255 / (high - low);
    for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = (data[i] - low) * factor;
  }
  return image;
}

/** Đọc QR của một ảnh; null nếu không đọc được. Nhường luồng giữa các lần thử để trang không bị đơ. */
export async function readCccdQr(blob: Blob): Promise<Omit<CardSide, 'index'> | null> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(blob); } catch { return null; }
  try {
    const { width: W, height: H } = bitmap;
    if (Math.min(W, H) < 200) return null;
    const topRight: Region = { x: Math.round(W * 0.55), y: 0, w: Math.round(W * 0.45), h: Math.round(H * 0.5) };
    const whole: Region = { x: 0, y: 0, w: W, h: H };
    // Ảnh nhỏ cần phóng to nhiều hơn; ảnh lớn thì giữ cạnh dài không quá ~2400px cho nhanh.
    const cap = (region: Region, scale: number) => Math.min(scale, 2400 / Math.max(region.w, region.h));
    const attempts: [Region, number, boolean][] = [[topRight, 2, false], [topRight, 3, true], [whole, 1, false], [whole, 2, true], [topRight, 4, false]];
    for (const [region, scale, stretch] of attempts) {
      const image = grab(bitmap, region, cap(region, scale), stretch);
      const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
      const side = found?.data ? parseCccdQr(found.data) : null;
      if (side) return side;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return null;
  } finally {
    bitmap.close();
  }
}
