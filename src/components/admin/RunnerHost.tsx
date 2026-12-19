import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../lib/core/auth';
import { RunnerPanel } from './RunnerPanel';

/**
 * MÁY CHẠY HÓA ĐƠN CHẠY NGẦM: trước đây máy chạy nằm trong tab Quản trị → Máy chạy hóa đơn, chuyển sang tab / màn hình
 * khác là bị gỡ khỏi trang → tắt luôn. Giờ chỉ có MỘT máy chạy, gắn ở cấp toàn trang (RunnerHost trong main.tsx),
 * vẽ vào một khung riêng (host). Tab Máy chạy hóa đơn (RunnerSlot) chỉ "mượn" khung đó để hiện ra; rời tab thì khung
 * được cất đi nhưng máy chạy vẫn sống và vẫn nhận / chạy lượt.
 */
const host = document.createElement('div');
const ON_KEY = 'soSach.runnerOn'; // trùng với RunnerPanel: đã bật trên trình duyệt này thì mở web là chạy ngầm luôn
const RUNNER_HASH = '#/may-chay-hoa-don';

let wanted = false;
const listeners = new Set<() => void>();
let closeHandler: (() => void) | null = null;

function storedOn() {
  try { return localStorage.getItem(ON_KEY) === '1'; } catch { return false; }
}

/** Gắn 1 lần ở main.tsx (sau khi đăng nhập). Chỉ admin; chỉ khởi động khi đã bật trên trình duyệt này hoặc vừa mở tab. */
export function RunnerHost() {
  const { isStaff } = useAuth();
  const [active, setActive] = useState(() => wanted || storedOn() || window.location.hash === RUNNER_HASH);
  useEffect(() => {
    const wake = () => setActive(true);
    listeners.add(wake);
    return () => { listeners.delete(wake); };
  }, []);
  if (!isStaff || !active) return null;
  return createPortal(<RunnerPanel onClose={() => closeHandler?.()} />, host);
}

/** Chỗ hiện máy chạy trong tab Quản trị → Máy chạy hóa đơn. */
export function RunnerSlot({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose; // onClose đổi mỗi lần vẽ lại → không gắn lại khung (gắn lại làm mất con trỏ đang gõ)
  useEffect(() => {
    const close = () => latestClose.current();
    closeHandler = close;
    if (!wanted) { wanted = true; listeners.forEach((wake) => wake()); }
    ref.current?.appendChild(host);
    return () => {
      host.remove(); // cất khung đi — máy chạy (React) vẫn sống trong khung đã cất
      if (closeHandler === close) closeHandler = null;
    };
  }, []);
  return <div ref={ref} />;
}
