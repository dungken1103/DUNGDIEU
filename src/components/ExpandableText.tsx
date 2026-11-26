import { useLayoutEffect, useRef, useState } from 'react';

interface ExpandableTextProps {
  text: string;
  /** Chữ đứng trước nội dung (vd "Xuất file: "), cũng bị cắt cùng nội dung. */
  prefix?: string;
  className?: string;
}

/** Một dòng cắt bằng "…" cho bảng khỏi bị kéo dài; chỉ khi bị cắt mới hiện "Xem thêm" để bung xuống dòng. */
export function ExpandableText({ text, prefix = '', className = '' }: ExpandableTextProps) {
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const lineRef = useRef<HTMLDivElement>(null);

  // Đo lúc đang thu gọn; khi đã bung thì giữ kết quả cũ để còn nút "Thu gọn".
  useLayoutEffect(() => {
    const line = lineRef.current;
    if (line && !open) setClipped(line.scrollWidth > line.clientWidth);
  }, [text, prefix, open]);

  return (
    <div className={className}>
      <div ref={lineRef} className={open ? 'whitespace-normal break-words' : 'truncate'} title={open ? undefined : prefix + text}>
        {prefix}{text}
      </div>
      {(clipped || open) && (
        <button className="link-button" onClick={() => setOpen(!open)} type="button">{open ? 'Thu gọn' : 'Xem thêm'}</button>
      )}
    </div>
  );
}
