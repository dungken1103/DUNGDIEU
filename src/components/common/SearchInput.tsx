import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { phraseSuggestions } from '../../lib/core/text';

/** Ô tìm kiếm dùng chung: biểu tượng kính lúp, nút xóa nhanh, (tùy chọn) hiện số kết quả. */
export function SearchInput({ value, onChange, placeholder = 'Tìm…', count, total, className = '', suggestFrom }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  count?: number;
  total?: number;
  className?: string;
  /** Dữ liệu để gợi ý cụm chữ khi gõ (vd diễn giải các dòng) — bỏ trống thì không gợi ý. */
  suggestFrom?: { value: string; count: number }[];
}) {
  const [focused, setFocused] = useState(false);
  const hints = useMemo(() => (focused && suggestFrom && value.trim().length >= 2 && !value.startsWith('"') ? phraseSuggestions(suggestFrom, value, 8) : []), [focused, suggestFrom, value]);
  return (
    <div className={`search-input ${className}`} onFocus={() => setFocused(true)} onBlur={() => setTimeout(() => setFocused(false), 150)}>
      <Search size={14} className="search-input-icon" />
      <input
        className="text-input"
        style={value && count !== undefined ? { paddingRight: 96 } : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type="search"
      />
      {value && (
        <button className="search-input-clear" onClick={() => onChange('')} title="Xóa tìm kiếm" type="button"><X size={13} /></button>
      )}
      {hints.length > 0 && (
        <div className="search-hints">
          {hints.map((hint) => (
            <button key={hint.key} className="excel-hint" onMouseDown={(event) => event.preventDefault()} onClick={() => { onChange(`"${hint.label}"`); setFocused(false); }} title={hint.variants.join(' · ')} type="button">
              <span className="truncate">{hint.label}{hint.variants.length > 1 && <span className="text-slate-400"> · {hint.variants.filter((v) => v !== hint.label).slice(0, 2).join(' · ')}</span>}</span>
              <span className="text-[10px] text-slate-400">{hint.count.toLocaleString('vi-VN')}</span>
            </button>
          ))}
        </div>
      )}
      {value && count !== undefined && (
        <span className="search-input-count">{count.toLocaleString('vi-VN')}{total !== undefined ? ` / ${total.toLocaleString('vi-VN')}` : ''}</span>
      )}
    </div>
  );
}
