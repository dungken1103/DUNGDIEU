import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type TableHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, ArrowUpToLine, Eye, EyeOff, Pin, PinOff, RotateCcw, Trash2 } from 'lucide-react';

export interface SheetRowActions {
  insert: (rowId: string, where: 'above' | 'below') => void;
  remove?: (rowId: string) => void;
}

interface Layout { hidden: string[]; widths: Record<string, number>; pinned: string[] }
interface Menu { x: number; y: number; column: string | null; rowId: string | null }

const MIN_WIDTH = 36;
const MIN_HEIGHT = 28;
const EDGE = 6;

const load = (key: string): Layout => {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}');
    return { hidden: saved.hidden || [], widths: saved.widths || {}, pinned: saved.pinned || [] };
  } catch {
    return { hidden: [], widths: {}, pinned: [] };
  }
};
/** Cột không có tiêu đề (ô chọn, nút…) mang khóa "#vị trí" — không cho ẩn. */
const named = (key: string) => !key.startsWith('#');
const headerCells = (table: HTMLTableElement) => Array.from(table.tHead?.rows[0]?.cells || []);

/**
 * Bảng thao tác kiểu Excel: kéo mép phải tiêu đề để đổi độ rộng cột, kéo mép dưới ô đầu dòng để đổi chiều cao,
 * chuột phải để cố định cột (kéo sang phải cột vẫn dính ở mép trái), ẩn / hiện cột (và chèn / xóa dòng nếu bảng cho sửa — dòng phải có data-row="id").
 * Độ rộng, cột ẩn và cột cố định được nhớ theo `sheet` trên máy này.
 */
export function SheetTable({ sheet, rowActions, children, ...rest }: TableHTMLAttributes<HTMLTableElement> & { sheet: string; rowActions?: SheetRowActions }) {
  const storageKey = `sheet:${sheet}`;
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const tableRef = useRef<HTMLTableElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [keys, setKeys] = useState<string[]>([]);
  const [layout, setLayout] = useState<Layout>(() => load(storageKey));
  const [menu, setMenu] = useState<Menu | null>(null);
  // Mép trái (px) của từng cột cố định = tổng độ rộng các cột cố định đứng trước nó.
  const [pinLeft, setPinLeft] = useState<Record<string, number>>({});

  useEffect(() => setLayout(load(storageKey)), [storageKey]);
  // Đọc lại tiêu đề sau mỗi lần vẽ: bảng có cột ẩn / hiện theo dữ liệu nên không nhớ cột theo số thứ tự.
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const next = headerCells(table).map((cell, index) => cell.textContent?.trim() || `#${index}`);
    if (next.join('\n') !== keys.join('\n')) setKeys(next);
  });

  // Độ rộng cột đổi theo dữ liệu / kéo mép / đổi cỡ cửa sổ → đo lại chỗ dính của các cột cố định.
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table || !layout.pinned.length) return;
    const cells = headerCells(table);
    const pinnedCells = cells.map((cell, index) => ({ cell, key: keys[index] })).filter(({ key }) => layout.pinned.includes(key));
    const measure = () => {
      const next: Record<string, number> = {};
      let left = 0;
      for (const { cell, key } of pinnedCells) {
        next[key] = left;
        left += cell.getBoundingClientRect().width;
      }
      setPinLeft((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    pinnedCells.forEach(({ cell }) => observer.observe(cell));
    return () => observer.disconnect();
  }, [keys, layout]);

  const save = (next: Layout) => {
    setLayout(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* không lưu được thì thôi */ }
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const outside = (event: MouseEvent) => !menuRef.current?.contains(event.target as Node) && close();
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && close();
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  // Menu không tràn ra ngoài màn hình.
  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!menu || !element) return;
    element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - element.offsetWidth - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - element.offsetHeight - 8))}px`;
  }, [menu]);

  /** Chuột đang ở mép kéo được nào: mép cột (trên tiêu đề) hay mép dưới ô đầu dòng. */
  const edgeAt = (event: ReactPointerEvent | ReactMouseEvent) => {
    const cell = (event.target as HTMLElement).closest('td,th') as HTMLTableCellElement | null;
    if (!cell || cell.colSpan > 1 || cell.closest('table') !== tableRef.current) return null;
    const rect = cell.getBoundingClientRect();
    const row = cell.parentElement as HTMLTableRowElement;
    if (cell.closest('thead')) {
      if (event.clientX >= rect.right - EDGE) return { type: 'column' as const, index: cell.cellIndex };
      if (event.clientX <= rect.left + EDGE) {
        let index = cell.cellIndex - 1;
        while (index >= 0 && !row.cells[index].offsetWidth) index--;
        return index >= 0 ? { type: 'column' as const, index } : null;
      }
      return null;
    }
    const first = Array.from(row.cells).find((item) => item.offsetWidth);
    return cell === first && event.clientY >= rect.bottom - EDGE ? { type: 'row' as const, row } : null;
  };

  const drag = (cursor: string, move: (event: PointerEvent) => void, done: () => void) => {
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      done();
    };
    document.body.style.cursor = cursor;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLTableElement>) => {
    if (event.button !== 0 || !tableRef.current) return;
    const edge = edgeAt(event);
    if (!edge) return;
    event.preventDefault();
    if (edge.type === 'row') {
      const { row } = edge;
      const startY = event.clientY;
      const start = row.offsetHeight;
      drag('row-resize', (moved) => {
        row.style.setProperty('--row-h', `${Math.max(MIN_HEIGHT, Math.round(start + moved.clientY - startY))}px`);
        row.dataset.sheetH = '';
      }, () => undefined);
      return;
    }
    // Lần kéo đầu: chốt độ rộng đang thấy của mọi cột rồi mới đổi cột được kéo.
    const widths = { ...layout.widths };
    headerCells(tableRef.current).forEach((cell, index) => { if (cell.offsetWidth) widths[keys[index]] = cell.offsetWidth; });
    const key = keys[edge.index];
    const startX = event.clientX;
    const start = widths[key];
    let latest: Layout = { ...layout, widths };
    drag('col-resize', (moved) => {
      latest = { ...latest, widths: { ...widths, [key]: Math.max(MIN_WIDTH, Math.round(start + moved.clientX - startX)) } };
      setLayout(latest);
    }, () => save(latest));
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLTableElement>) => {
    const edge = edgeAt(event);
    event.currentTarget.style.cursor = edge ? (edge.type === 'row' ? 'row-resize' : 'col-resize') : '';
  };

  const onContextMenu = (event: ReactMouseEvent<HTMLTableElement>) => {
    const target = event.target as HTMLElement;
    // Đang gõ trong ô, đang bôi chữ, hoặc giữ Shift → để menu của trình duyệt (chép / dán).
    if (event.shiftKey || (target === document.activeElement && /^(INPUT|TEXTAREA)$/.test(target.tagName)) || window.getSelection()?.toString()) return;
    const cell = target.closest('td,th') as HTMLTableCellElement | null;
    if (!cell) return;
    event.preventDefault();
    const column = cell.colSpan > 1 ? null : keys[cell.cellIndex] ?? null;
    setMenu({ x: event.clientX, y: event.clientY, column, rowId: cell.closest('tbody tr')?.getAttribute('data-row') ?? null });
  };

  const hidden = keys.filter((key) => named(key) && layout.hidden.includes(key));
  const canHide = (key: string) => named(key) && keys.filter((item) => named(item) && !layout.hidden.includes(item)).length > 1;
  const hide = (key: string) => save({ ...layout, hidden: [...layout.hidden, key] });
  const show = (key: string) => save({ ...layout, hidden: layout.hidden.filter((item) => item !== key) });
  const showAll = () => save({ ...layout, hidden: [] });
  const pinned = keys.filter((key) => layout.pinned.includes(key));
  const pin = (key: string) => save({ ...layout, pinned: [...layout.pinned, key] });
  const unpin = (key: string) => save({ ...layout, pinned: layout.pinned.filter((item) => item !== key) });
  const unpinAll = () => save({ ...layout, pinned: [] });
  const columnName = (key: string) => (named(key) ? `cột “${key}”` : 'cột này');

  const scope = `table[data-sheet="${uid}"]`;
  const rules: string[] = [];
  keys.forEach((key, index) => {
    if (hidden.includes(key)) rules.push(`${scope} > * > tr > :nth-child(${index + 1}):not([colspan]) { display: none; }`);
  });
  if (Object.keys(layout.widths).length && keys.length) {
    let total = 0;
    keys.forEach((key, index) => {
      if (hidden.includes(key)) return;
      const width = layout.widths[key] ?? 140;
      total += width;
      rules.push(`${scope} > thead > tr:first-child > :nth-child(${index + 1}) { width: ${width}px !important; min-width: 0 !important; max-width: none !important; }`);
    });
    rules.push(`${scope} { table-layout: fixed; width: ${total}px !important; min-width: 0 !important; }`);
    rules.push(`${scope} > * > tr > * { overflow: hidden; overflow-wrap: anywhere; }`);
    rules.push(`${scope} .editable-description { max-width: 100%; }`);
  }

  // Cột cố định: dính mép trái khung cuộn. Nền trắng đặt bằng :where (độ ưu tiên thấp) để màu dòng (rê chuột, cảnh báo…) vẫn thắng.
  const shownPins = pinned.filter((key) => !hidden.includes(key));
  shownPins.forEach((key, order) => {
    const nth = `:nth-child(${keys.indexOf(key) + 1}):not([colspan])`;
    const last = order === shownPins.length - 1 ? ' border-right: 2px solid #94a3b8;' : '';
    rules.push(`:where(${scope}) > :where(tbody, tfoot) > :where(tr) > :where(${nth}) { background: #fff; }`);
    rules.push(`@media (min-width: 640px) { ${scope} > * > tr > ${nth} { position: sticky; left: ${pinLeft[key] ?? 0}px; right: auto; z-index: 1;${last} } }`);
    rules.push(`${scope} > thead > tr:first-child > ${nth} { box-shadow: inset 0 2px 0 #1e4e9e; }`);
  });

  const act = (run: () => void) => () => { setMenu(null); run(); };
  const resetHeights = () => tableRef.current?.querySelectorAll<HTMLTableRowElement>('tr[data-sheet-h]').forEach((row) => delete row.dataset.sheetH);

  return (
    <>
      {rules.length > 0 && <style>{rules.join('\n')}</style>}
      {hidden.length > 0 && (
        <div className="sheet-hidden">
          Cột đang ẩn:
          {hidden.map((key) => <button key={key} className="filter-chip" onClick={() => show(key)} title="Hiện lại cột này" type="button"><Eye size={12} /> {key}</button>)}
          {hidden.length > 1 && <button className="font-semibold text-teal-700 underline" onClick={showAll} type="button">Hiện tất cả</button>}
        </div>
      )}
      <table {...rest} ref={tableRef} data-sheet={uid} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onContextMenu={onContextMenu}>
        {children}
      </table>
      {menu && createPortal(
        <div className="sheet-menu" ref={menuRef} role="menu" onContextMenu={(event) => event.preventDefault()}>
          {rowActions && menu.rowId && (
            <>
              <button role="menuitem" type="button" onClick={act(() => rowActions.insert(menu.rowId!, 'above'))}><ArrowUpToLine size={14} /> Chèn dòng phía trên</button>
              <button role="menuitem" type="button" onClick={act(() => rowActions.insert(menu.rowId!, 'below'))}><ArrowDownToLine size={14} /> Chèn dòng phía dưới</button>
              {rowActions.remove && <button role="menuitem" type="button" className="text-rose-700" onClick={act(() => rowActions.remove!(menu.rowId!))}><Trash2 size={14} /> Xóa dòng này</button>}
              <hr />
            </>
          )}
          {menu.column && (pinned.includes(menu.column)
            ? <button role="menuitem" type="button" onClick={act(() => unpin(menu.column!))}><PinOff size={14} /> Bỏ cố định {columnName(menu.column)}</button>
            : <button role="menuitem" type="button" onClick={act(() => pin(menu.column!))}><Pin size={14} /> Cố định {columnName(menu.column)}</button>)}
          {pinned.length > 1 && <button role="menuitem" type="button" onClick={act(unpinAll)}><PinOff size={14} /> Bỏ cố định tất cả cột</button>}
          {menu.column && canHide(menu.column) && <button role="menuitem" type="button" onClick={act(() => hide(menu.column!))}><EyeOff size={14} /> Ẩn cột “{menu.column}”</button>}
          {hidden.map((key) => <button role="menuitem" type="button" key={key} onClick={act(() => show(key))}><Eye size={14} /> Hiện cột “{key}”</button>)}
          {hidden.length > 1 && <button role="menuitem" type="button" onClick={act(showAll)}><Eye size={14} /> Hiện tất cả cột</button>}
          <button role="menuitem" type="button" onClick={act(() => { save({ ...layout, widths: {} }); resetHeights(); })}><RotateCcw size={14} /> Đặt lại độ rộng / chiều cao</button>
        </div>,
        document.body,
      )}
    </>
  );
}
