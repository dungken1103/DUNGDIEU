import type { ColumnFilters } from '../../lib/core/columnFilter';

const HELP = 'Lọc cột: gõ chữ = chứa · !chữ = không chứa · >1000, <=50.000, =0 = so sánh số · 1.000-5.000 = trong khoảng · = ô trống · != ô không trống';

/** Một ô lọc trong dòng lọc dưới tiêu đề cột. Bỏ `name` → ô trống (cột không lọc, vd cột nút). */
export function FilterCell({ name, filters, onChange, placeholder, className = '' }: {
  name?: string;
  filters: ColumnFilters;
  onChange: (key: string, value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  if (!name) return <th className={`filter-cell ${className}`} />;
  const value = filters[name] || '';
  return (
    <th className={`filter-cell ${className}`}>
      <input
        className={`filter-input ${value.trim() ? 'filter-input-active' : ''}`}
        value={value}
        onChange={(event) => onChange(name, event.target.value)}
        placeholder={placeholder || 'Lọc…'}
        title={HELP}
        aria-label={`Lọc cột ${name}`}
      />
    </th>
  );
}

/** Dòng "Đang lọc N cột · Bỏ lọc" — đặt trên / dưới bảng. */
export function FilterStatus({ activeCount, shown, total, onClear }: { activeCount: number; shown: number; total: number; onClear: () => void }) {
  if (!activeCount) return null;
  return (
    <div className="filter-status">
      Đang lọc {activeCount} cột · hiện <b>{shown.toLocaleString('vi-VN')}</b> / {total.toLocaleString('vi-VN')} dòng
      <button className="ml-2 font-semibold text-teal-700 underline" onClick={onClear} type="button">Bỏ lọc</button>
    </div>
  );
}
