import { useLayoutEffect, useRef, useState } from 'react';

interface ExpandableTextProps {
  text: string;
  /** Chữ đứng trước nội dung (vd "Xuất file: "), cũng bị cắt cùng nội dung. */
  prefix?: string;
  className?: string;
  /** Số dòng hiện khi thu gọn (mặc định 1). */
  lines?: number;
  /** Lớp chữ cho phần nội dung (vd "font-medium text-slate-700"). */
  textClassName?: string;
}

/**
 * Cắt chữ dài bằng "…" cho bảng khỏi bị kéo dài; chỉ khi thật sự bị cắt mới hiện nút "Xem thêm"
 * NGAY SAU dấu "…" (cuối dòng cuối), bấm để bung hết, bấm "Thu gọn" để gập lại.
 */
export function ExpandableText({ text, prefix = '', className = '', lines = 1, textClassName = '' }: ExpandableTextProps) {
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // Đo lúc đang thu gọn; khi đã bung thì giữ kết quả cũ để còn nút "Thu gọn".
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || open) return;
    setClipped(lines > 1 ? box.scrollHeight > box.clientHeight + 1 : box.scrollWidth > box.clientWidth + 1);
  }, [text, prefix, open, lines]);

  const clampStyle = !open && lines > 1
    ? { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden' }
    : undefined;

  return (
    <div className={`expandable ${className}`}>
      <div
        ref={boxRef}
        className={`${open ? 'whitespace-normal break-words' : lines > 1 ? 'break-words' : 'truncate'} ${textClassName}`}
        style={clampStyle}
        title={open ? undefined : prefix + text}
      >
        {prefix}{text}
        {open && (
          <button className="link-button ml-1 inline" onClick={(event) => { event.stopPropagation(); setOpen(false); }} type="button">Thu gọn</button>
        )}
      </div>
      {clipped && !open && (
        <button className="expandable-more" onClick={(event) => { event.stopPropagation(); setOpen(true); }} type="button">… Xem thêm</button>
      )}
    </div>
  );
}
