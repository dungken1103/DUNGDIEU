/**
 * Chép chữ vào bộ nhớ tạm. Trang mở bằng http trong mạng nội bộ không có navigator.clipboard → dùng cách cũ (chọn chữ rồi lệnh copy).
 * Trả về false khi trình duyệt không cho chép.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      console.warn('[Chép] clipboard bị chặn, thử cách cũ', error);
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const done = document.execCommand('copy');
  area.remove();
  return done;
}
