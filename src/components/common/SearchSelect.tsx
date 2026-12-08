import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { matchesSearch } from '../../lib/core/text';

/**
 * Ô chọn có tìm kiếm (thay cho <select> khi danh sách dài, vd chọn công ty):
 * bấm mở → gõ để lọc (không dấu, nhiều từ) → ↑ ↓ Enter để chọn, Esc để đóng.
 */
export function SearchSelect({ options, value, onChange, placeholder = '— Chọn —', disabled, className = '' }: {
  options: { value: string; label: string; hint?: string }[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.value === value);
  const filtered = options.filter((option) => matchesSearch(query, option.label, option.hint));

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  useEffect(() => setActive(0), [query, open]);

  const choose = (next: string) => {
    setOpen(false);
    setQuery('');
    if (next !== value) onChange(next);
  };

  return (
    <div className={`search-select ${className}`} ref={boxRef}>
      <button className="search-select-button" disabled={disabled} onClick={() => setOpen(!open)} type="button">
        <span className={current ? '' : 'text-slate-400'}>{current?.label || placeholder}</span>
        <ChevronDown size={15} className="text-slate-400" />
      </button>
      {open && (
        <div className="search-select-menu">
          <input
            autoFocus
            className="text-input w-full"
            placeholder={`Tìm trong ${options.length} mục…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, filtered.length - 1)); }
              if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
              if (event.key === 'Enter' && filtered[active]) { event.preventDefault(); choose(filtered[active].value); }
              if (event.key === 'Escape') setOpen(false);
            }}
          />
          <ul className="search-select-list">
            {filtered.map((option, index) => (
              <li key={option.value}>
                <button
                  className={`search-select-option ${index === active ? 'search-select-option-active' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(option.value)}
                  type="button"
                >
                  <span className="flex-1 text-left">{option.label}{option.hint && <span className="muted ml-2 text-xs">{option.hint}</span>}</span>
                  {option.value === value && <Check size={14} className="text-teal-700" />}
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
