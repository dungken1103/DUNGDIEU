import { useEffect, useRef } from 'react';
import { loginTaxCode } from './periods';

/**
 * Điền sẵn tên đăng nhập cổng thuế theo MST của công ty đang chọn, đổi công ty thì đổi theo (không để sót MST công ty trước).
 * Người dùng tự sửa sau đó thì giữ nguyên cho tới khi đổi công ty; công ty chưa có MST thì chỉ xóa MST đã tự điền.
 */
export function useLoginTaxCode(companyId: string | undefined, taxCode: string | undefined, username: string, setUsername: (value: string) => void) {
  const filled = useRef('');
  useEffect(() => {
    const next = loginTaxCode(taxCode || '');
    if (next) setUsername(next);
    else if (filled.current && username === filled.current) setUsername('');
    filled.current = next;
  }, [companyId, taxCode]); // eslint-disable-line react-hooks/exhaustive-deps
}
