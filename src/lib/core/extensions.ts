import { api } from './api';

export const EXTENSIONS = [
  { slot: 'sync', file: 'SoSach-DongBo.zip', title: 'Đồng bộ HĐĐT' },
  { slot: 'invoice', file: 'so-sach-hoa-don.zip', title: 'Tải hóa đơn' },
] as const;

/** Tệp admin đẩy lên (null = chưa đẩy). */
export type Uploaded = Record<(typeof EXTENSIONS)[number]['slot'], { version: string; uploadedAt: string; uploadedBy: string; signed?: boolean } | null>;

/** Phiên bản đi kèm app (pack-extensions ghi versions.json cạnh các tệp .zip). */
export async function bundledVersions(): Promise<Record<string, string>> {
  try {
    const response = await fetch('/extensions/versions.json', { cache: 'no-store' });
    return response.ok ? await response.json() : {};
  } catch {
    return {};
  }
}

/** `a` mới hơn `b` (so từng số: 0.13.10 > 0.13.9). */
export function isNewer(a: string | undefined, b: string | undefined) {
  if (!a || !b) return !!a;
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff > 0;
  }
  return false;
}

/** Địa chỉ tải một tiện ích: bản admin đẩy lên nếu không cũ hơn bản đi kèm app. */
export async function extensionDownload(file: string): Promise<{ href: string; version?: string }> {
  const bundled = (await bundledVersions())[file];
  const slot = EXTENSIONS.find((item) => item.file === file)?.slot;
  try {
    const own = slot ? (await api.get<Uploaded>('/extensions')).data[slot] : null;
    if (own && !isNewer(bundled, own.version)) return { href: `${api.defaults.baseURL}/extensions/${slot}/download`, version: own.version };
  } catch { /* không hỏi được máy chủ: dùng bản đi kèm */ }
  return { href: `/extensions/${file}`, version: bundled };
}
