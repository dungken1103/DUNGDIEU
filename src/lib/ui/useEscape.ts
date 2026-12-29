import { useEffect, useRef } from 'react';

/** Hộp / menu nhỏ đang mở đè lên cửa sổ: Esc chỉ đóng cái trên cùng, không đóng luôn cửa sổ bên dưới. */
const ON_TOP = '.confirm-backdrop, .excel-filter-menu, .sheet-menu, .search-select-menu, .multi-select-menu';

/** Phím Esc đóng cửa sổ đang mở. */
export function useEscape(onEscape: () => void, active = true) {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Bắt ở pha capture: lúc này hộp con chưa kịp tự đóng nên còn biết nó đang mở.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || document.querySelector(ON_TOP)) return;
      // Chạy sau khi phím này đi hết: hộp hỏi "chưa lưu" mở ra ở đây cũng nghe phím Esc, mở ngay thì chính phím này đóng nó.
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 0);
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [active]);
}
