import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Ký tự được phép trong mật khẩu: chữ không dấu, số, ký hiệu trên bàn phím (ASCII in được). */
const NOT_ALLOWED = /[^\x20-\x7E]/;
const MESSAGE = 'Mật khẩu không dùng chữ có dấu. Hãy tắt bộ gõ tiếng Việt rồi gõ lại.';

/**
 * Ô mật khẩu có nút con mắt để hiện / ẩn — kiểm tra đã gõ đúng chưa.
 *
 * Bộ gõ tiếng Việt (Unikey/EVKey) đang bật sẽ tự gộp phím: "dungdieu" (Telex) thành "đungieu" — chữ d thứ hai biến mất.
 * Không thể khôi phục đúng phím đã bấm, nên KHÔNG tự sửa / xóa ký tự (dễ thành mật khẩu sai mà không biết):
 * giữ nguyên, cảnh báo rõ, có nút xóa để gõ lại; ô mật khẩu mới thì chặn gửi form cho đến khi hết chữ có dấu.
 */
export function PasswordInput({ className = '', ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [visible, setVisible] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hasAccent = NOT_ALLOWED.test(String(props.value ?? ''));
  // Mật khẩu cũ (đăng nhập, mật khẩu hiện tại) có thể đã từng đặt có dấu → chỉ cảnh báo, không chặn.
  const isNew = props.autoComplete === 'new-password';

  useEffect(() => {
    input.current?.setCustomValidity(hasAccent && isNew ? MESSAGE : '');
  }, [hasAccent, isNew]);

  /** Xóa trắng ô (đi qua onChange của React như khi người dùng tự xóa). */
  const clear = () => {
    const element = input.current;
    if (!element) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(element, '');
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.focus();
  };

  return (
    <span className="password-field">
      <span className="relative block">
        <input
          {...props}
          ref={input}
          className={`${className} password-input ${hasAccent ? 'password-input-warn' : ''}`}
          type={visible ? 'text' : 'password'}
          // Gợi ý trình duyệt / bàn phím điện thoại: không tự sửa, không viết hoa, không gợi ý chữ.
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          lang="en"
          aria-invalid={hasAccent && isNew}
        />
        <button
          className="password-toggle"
          onClick={() => setVisible(!visible)}
          // Giữ con trỏ trong ô mật khẩu khi bấm nút mắt.
          onMouseDown={(event) => event.preventDefault()}
          aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          title={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          tabIndex={-1}
          type="button"
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </span>
      {hasAccent && (
        <span className="password-warning" role="alert">
          Có chữ tiếng Việt (đ, â, ư…) do bộ gõ Unikey/EVKey đang bật — các phím có thể đã bị gộp (vd "dd" thành "đ").
          Tắt bộ gõ (Ctrl+Shift hoặc chuyển sang chế độ E), <button className="link-button" onClick={clear} type="button">xóa ô này</button> rồi gõ lại.
        </span>
      )}
    </span>
  );
}
