import { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { matchesSearch } from '../../lib/core/text';

/**
 * Ô chọn nhiều kiểu Select2: các mục đã chọn hiện thành thẻ (bấm × để bỏ), gõ ngay trong ô để tìm,
 * ↑ ↓ Enter để chọn / bỏ chọn, Backspace khi ô trống để bỏ thẻ cuối, Esc để đóng.
 */
export function MultiSelect({ options, value, onChange, placeholder = 'Gõ để tìm và chọn…', disabled, className = '' }: {
  options: { value: string; label: string }[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = new Set(value);
  const labelOf = new Map(options.map((option) => [option.value, option.label]));
  const filtered = options.filter((option) => matchesSearch(query, option.label));

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  useEffect(() => setActive(0), [query, open]);

  const toggle = (id: string) => {
    onChange(selected.has(id) ? value.filter((item) => item !== id) : [...value, id]);
    setQuery('');
    inputRef.current?.focus();
  };
  const allFilteredSelected = filtered.length > 0 && filtered.every((option) => selected.has(option.value));
  const toggleFiltered = () => {
    const ids = new Set(filtered.map((option) => option.value));
    onChange(allFilteredSelected ? value.filter((id) => !ids.has(id)) : [...value, ...filtered.map((option) => option.value).filter((id) => !selected.has(id))]);
  };

  return (
    <div className={`multi-select ${disabled ? 'multi-select-disabled' : ''} ${className}`} ref={boxRef}>
      <div className="multi-select-box" onClick={() => { if (!disabled) { setOpen(true); inputRef.current?.focus(); } }}>
        {value.map((id) => (
          <span key={id} className="multi-select-tag" title={labelOf.get(id) || id}>
            <span className="truncate">{labelOf.get(id) || '(công ty đã xóa)'}</span>
            {!disabled && (
              <button onClick={(event) => { event.stopPropagation(); toggle(id); }} aria-label="Bỏ chọn" type="button"><X size={12} /></button>
            )}
          </span>
        ))}
        <input
          ref={inputRef}
          className="multi-select-input"
          disabled={disabled}
          value={query}
          placeholder={value.length ? '' : placeholder}
          onFocus={() => setOpen(true)}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, filtered.length - 1)); }
            if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
            if (event.key === 'Enter' && filtered[active]) { event.preventDefault(); toggle(filtered[active].value); }
            if (event.key === 'Backspace' && !query && value.length) onChange(value.slice(0, -1));
            if (event.key === 'Escape') setOpen(false);
          }}
        />
      </div>
      {open && !disabled && (
        <div className="multi-select-menu">
          {filtered.length > 1 && (
            <button className="search-select-option font-semibold" onClick={toggleFiltered} type="button">
              <span className="flex-1 text-left">{allFilteredSelected ? 'Bỏ chọn' : 'Chọn'} tất cả {query.trim() ? `${filtered.length} kết quả tìm` : `${filtered.length} công ty`}</span>
            </button>
          )}
          <ul className="search-select-list">
            {filtered.map((option, index) => (
              <li key={option.value}>
                <button
                  className={`search-select-option ${index === active ? 'search-select-option-active' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => toggle(option.value)}
                  type="button"
                >
                  <span className="flex-1 text-left">{option.label}</span>
                  {selected.has(option.value) && <Check size={14} className="text-teal-700" />}
                </button>
              </li>
            ))}
            {!filtered.length && <li className="px-3 py-2 text-xs text-slate-400">Không có mục nào khớp.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
