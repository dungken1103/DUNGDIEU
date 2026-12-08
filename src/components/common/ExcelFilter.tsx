import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownAZ, ArrowUpAZ, ChevronDown, Filter, FilterX } from 'lucide-react';
import { BLANK, isActive, type ExcelFilterState } from '../../lib/core/excelFilter';
import { matchesSearch, phraseSuggestions } from '../../lib/core/text';

const MAX_LISTED = 1000;

/**
 * Ô trong dòng lọc dưới tiêu đề cột, kiểu Excel: bấm ▼ → sắp xếp A→Z / Z→A, điều kiện (số / chữ),
 * tìm trong danh sách, tích chọn giá trị — (Chọn tất cả), (Trống). Bỏ `name` → ô trống (cột nút…).
 */
export function ExcelFilterCell<T>({ name, rows, state, className = '' }: { name?: string; rows: T[]; state: ExcelFilterState<T>; className?: string }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  if (!name) return <th className={`filter-cell ${className}`} />;
  const filter = state.filters[name];
  const active = isActive(filter);
  const sorted = state.sort?.key === name ? state.sort.dir : null;
  return (
    <th className={`filter-cell ${className}`}>
      <button
        ref={buttonRef}
        className={`excel-filter-button ${active ? 'excel-filter-button-active' : ''}`}
        onClick={() => setOpen(!open)}
        title="Lọc / sắp xếp cột này"
        type="button"
      >
        {active ? <Filter size={12} /> : sorted === 'asc' ? <ArrowDownAZ size={12} /> : sorted === 'desc' ? <ArrowUpAZ size={12} /> : null}
        <span className="truncate">{active ? describe(filter!) : 'Tất cả'}</span>
        <ChevronDown size={12} className="flex-none" />
      </button>
      {open && createPortal(<ExcelFilterMenu name={name} rows={rows} state={state} anchor={buttonRef.current} onClose={() => setOpen(false)} />, document.body)}
    </th>
  );
}

function describe(filter: { selected?: string[]; condition?: string }) {
  const parts: string[] = [];
  if (filter.condition?.trim()) parts.push(filter.condition.trim());
  if (filter.selected) parts.push(filter.selected.length === 1 ? filter.selected[0] : `${filter.selected.length} giá trị`);
  return parts.join(' · ');
}

function ExcelFilterMenu<T>({ name, rows, state, anchor, onClose }: { name: string; rows: T[]; state: ExcelFilterState<T>; anchor: HTMLElement | null; onClose: () => void }) {
  const options = useMemo(() => state.optionsFor(rows, name), [rows, name, state]);
  const current = state.filters[name];
  const [search, setSearch] = useState('');
  const [condition, setCondition] = useState(current?.condition || '');
  // Tập giá trị đang tích (mặc định: tất cả).
  const [checked, setChecked] = useState<Set<string>>(() => new Set(current?.selected ?? options.map((option) => option.value)));
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  useLayoutEffect(() => {
    const rect = anchor?.getBoundingClientRect();
    if (!rect) return;
    const width = 300;
    setPosition({ top: Math.min(rect.bottom + 4, window.innerHeight - 440), left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) });
  }, [anchor]);
  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !anchor?.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [anchor, onClose]);

  const visible = options.filter((option) => matchesSearch(search, option.value));
  // Gợi ý cụm chữ có thật trong cột khi gõ điều kiện (gom các cách viết cùng âm: "Việt Âu" / "VIET AU").
  const hints = useMemo(() => (condition.trim() && !/^[<>=!]/.test(condition.trim()) ? phraseSuggestions(options, condition, 8) : []), [options, condition]);
  const applyCondition = (text: string) => {
    state.setColumn(name, { selected: undefined, condition: text });
    onClose();
  };
  const listed = visible.slice(0, MAX_LISTED);
  const allVisibleChecked = visible.length > 0 && visible.every((option) => checked.has(option.value));

  const toggleAll = () => {
    const next = new Set(checked);
    for (const option of visible) {
      if (allVisibleChecked) next.delete(option.value);
      else next.add(option.value);
    }
    setChecked(next);
  };
  const toggle = (value: string) => {
    const next = new Set(checked);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setChecked(next);
  };
  const apply = () => {
    // Đang tìm trong danh sách mà bấm OK → chỉ giữ các giá trị khớp tìm kiếm đang tích (giống Excel).
    const pool = search.trim() ? visible : options;
    const selectedValues = pool.filter((option) => checked.has(option.value)).map((option) => option.value);
    const everything = !search.trim() && selectedValues.length === options.length;
    state.setColumn(name, { selected: everything ? undefined : selectedValues, condition: condition.trim() || undefined });
    onClose();
  };

  return (
    <div className="excel-filter-menu" ref={menuRef} style={{ top: position.top, left: position.left }}>
      <div className="flex gap-1">
        <button className={`excel-menu-item flex-1 ${state.sort?.key === name && state.sort.dir === 'asc' ? 'excel-menu-item-active' : ''}`} onClick={() => { state.setSort({ key: name, dir: 'asc' }); onClose(); }} type="button"><ArrowDownAZ size={14} /> Sắp xếp A → Z</button>
        <button className={`excel-menu-item flex-1 ${state.sort?.key === name && state.sort.dir === 'desc' ? 'excel-menu-item-active' : ''}`} onClick={() => { state.setSort({ key: name, dir: 'desc' }); onClose(); }} type="button"><ArrowUpAZ size={14} /> Z → A</button>
      </div>
      {state.sort?.key === name && <button className="excel-menu-item mt-1 w-full text-slate-500" onClick={() => { state.setSort(null); onClose(); }} type="button">Bỏ sắp xếp</button>}

      <label className="mt-2 block text-[11px] font-semibold text-slate-500">Lọc theo điều kiện</label>
      <input
        className="text-input mt-1 h-8 w-full text-xs"
        value={condition}
        onChange={(event) => setCondition(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && apply()}
        placeholder={'vd: viet au · "viet au" · >1.000.000 · !lương'}
        title='chữ = khớp theo chữ (vd "viet au" không khớp "DAU") · "trong ngoặc kép" = đúng trọn cụm · !chữ = không chứa · >, >=, <, <=, = số · 1.000-5.000 = khoảng · = ô trống · != ô không trống'
      />
      {hints.length > 0 && (
        <div className="excel-hints">
          <div className="text-[10px] text-slate-400">Gợi ý — bấm để lọc đúng cụm:</div>
          {hints.map((hint) => (
            <button key={hint.key} className="excel-hint" onClick={() => applyCondition(`"${hint.label}"`)} title={hint.variants.length > 1 ? `Các cách viết: ${hint.variants.join(' · ')}` : undefined} type="button">
              <span className="truncate">{hint.label}{hint.variants.length > 1 && <span className="text-slate-400"> · {hint.variants.filter((v) => v !== hint.label).slice(0, 2).join(' · ')}</span>}</span>
              <span className="text-[10px] text-slate-400">{hint.count.toLocaleString('vi-VN')}</span>
            </button>
          ))}
        </div>
      )}

      <input className="text-input mt-2 h-8 w-full text-xs" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Tìm trong ${options.length.toLocaleString('vi-VN')} giá trị…`} autoFocus />
      <div className="excel-filter-list">
        <label className="excel-filter-option font-semibold">
          <input type="checkbox" checked={allVisibleChecked} onChange={toggleAll} />
          <span className="flex-1">{search.trim() ? '(Chọn tất cả kết quả tìm)' : '(Chọn tất cả)'}</span>
        </label>
        {listed.map((option) => (
          <label key={option.value} className="excel-filter-option">
            <input type="checkbox" checked={checked.has(option.value)} onChange={() => toggle(option.value)} />
            <span className={`flex-1 truncate ${option.value === BLANK ? 'italic text-slate-500' : ''}`} title={option.value}>{option.value}</span>
            <span className="text-[10px] text-slate-400">{option.count.toLocaleString('vi-VN')}</span>
          </label>
        ))}
        {visible.length > MAX_LISTED && <div className="px-2 py-1 text-[11px] text-slate-400">… còn {(visible.length - MAX_LISTED).toLocaleString('vi-VN')} giá trị — gõ tìm để thu hẹp.</div>}
        {!visible.length && <div className="px-2 py-1 text-[11px] text-slate-400">Không có giá trị nào khớp.</div>}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <button className="excel-menu-item text-rose-700" disabled={!isActive(current)} onClick={() => { state.setColumn(name, undefined); onClose(); }} type="button"><FilterX size={14} /> Xóa lọc cột</button>
        <span className="flex gap-1">
          <button className="button button-ghost h-8 px-3" onClick={onClose} type="button">Hủy</button>
          <button className="button button-primary h-8 px-4" onClick={apply} type="button">OK</button>
        </span>
      </div>
    </div>
  );
}

/** "Đang lọc N cột · hiện x / y dòng · Bỏ lọc" cho bảng có bộ lọc kiểu Excel. */
export function ExcelFilterStatus<T>({ state, shown, total }: { state: ExcelFilterState<T>; shown: number; total: number }) {
  if (!state.activeCount && !state.sort) return null;
  return (
    <div className="filter-status">
      {state.activeCount > 0 && <>Đang lọc {state.activeCount} cột · hiện <b>{shown.toLocaleString('vi-VN')}</b> / {total.toLocaleString('vi-VN')} dòng</>}
      {state.sort && <>{state.activeCount > 0 ? ' · ' : ''}đang sắp xếp</>}
      <button className="ml-2 font-semibold text-teal-700 underline" onClick={state.clear} type="button">Bỏ lọc & sắp xếp</button>
    </div>
  );
}
