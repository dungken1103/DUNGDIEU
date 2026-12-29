import { useEffect, useRef } from 'react';

type Guard = () => Promise<boolean>;
const guards = new Set<Guard>();

/** Hỏi lần lượt mọi trang còn giữ dữ liệu chưa lưu (kể cả trang đang ẩn). false = người dùng chọn ở lại. */
export async function confirmLeave(): Promise<boolean> {
  for (const guard of [...guards]) if (!(await guard())) return false;
  return true;
}

/** Trang đăng ký việc cần làm trước khi đăng xuất: lưu nốt hoặc hỏi lại. Trả về false thì không đăng xuất. */
export function useLeaveGuard(guard: Guard) {
  const latest = useRef(guard);
  latest.current = guard;
  useEffect(() => {
    const run: Guard = () => latest.current();
    guards.add(run);
    return () => { guards.delete(run); };
  }, []);
}
