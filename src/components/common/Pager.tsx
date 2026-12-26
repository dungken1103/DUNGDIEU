/** Thanh chuyển trang: "N dòng · trang x / y" + Đầu / Trước / ô số trang / Sau / Cuối (+ chọn số dòng mỗi trang nếu có). */
export function Pager({ total, page, pageSize, onPage, onPageSize, sizes, unit = 'dòng', disabled }: {
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
  sizes?: number[];
  unit?: string;
  disabled?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 py-2 text-sm text-slate-600">
      <span>{from.toLocaleString('vi-VN')}–{to.toLocaleString('vi-VN')} / {total.toLocaleString('vi-VN')} {unit} · trang {page.toLocaleString('vi-VN')} / {pages.toLocaleString('vi-VN')}</span>
      {onPageSize && sizes && (
        <select className="cell-select text-xs" value={pageSize} disabled={disabled} onChange={(event) => onPageSize(Number(event.target.value))} aria-label="Số dòng mỗi trang">
          {sizes.map((size) => <option key={size} value={size}>{size} {unit} / trang</option>)}
        </select>
      )}
      <span className="ml-auto flex items-center gap-1">
        <button className="button button-ghost text-xs" type="button" disabled={disabled || page <= 1} onClick={() => onPage(1)}>« Đầu</button>
        <button className="button button-ghost text-xs" type="button" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>‹ Trước</button>
        <input className="text-input w-16 py-1 text-center text-xs" type="number" min={1} max={pages} value={page} aria-label="Trang" disabled={disabled}
          onChange={(event) => { const value = Math.floor(Number(event.target.value)); if (value >= 1 && value <= pages) onPage(value); }} />
        <button className="button button-ghost text-xs" type="button" disabled={disabled || page >= pages} onClick={() => onPage(page + 1)}>Sau ›</button>
        <button className="button button-ghost text-xs" type="button" disabled={disabled || page >= pages} onClick={() => onPage(pages)}>Cuối »</button>
      </span>
    </div>
  );
}
