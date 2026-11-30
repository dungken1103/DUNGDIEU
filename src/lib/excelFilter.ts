import { useCallback, useMemo, useState } from 'react';
import { matchesColumn } from './columnFilter';

/**
 * Bộ lọc kiểu Excel cho bảng nghiệp vụ (sao kê, hạch toán, hóa đơn, quy tắc):
 * mỗi cột có danh sách giá trị để tích (Chọn tất cả / (Trống)), điều kiện (>, <, khoảng, chứa…) và sắp xếp.
 */
export const BLANK = '(Trống)';

export interface ExcelColumnFilter {
  /** Giá trị hiển thị được chọn; undefined = tất cả. */
  selected?: string[];
  /** Điều kiện kiểu ô lọc cột: "abc", "!abc", ">1000", "1.000-5.000", "=", "!=". */
  condition?: string;
}
export type ExcelFilters = Record<string, ExcelColumnFilter>;
export type SortState = { key: string; dir: 'asc' | 'desc' } | null;

/** Chữ hiển thị của một ô (để liệt kê & so khớp danh sách giá trị). */
export function displayValue(value: unknown): string {
  if (value === null || value === undefined) return BLANK;
  if (Array.isArray(value)) {
    const parts = value.map((item) => displayValue(item)).filter((item) => item !== BLANK);
    return parts.length ? parts.join(', ') : BLANK;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString('vi-VN') : BLANK;
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text || BLANK;
}

const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/;
/** So sánh để sắp xếp: số theo số, ngày DD/MM/YYYY theo ngày, chữ theo tiếng Việt; ô trống luôn cuối. */
function compareValues(a: unknown, b: unknown): number {
  const blankA = displayValue(a) === BLANK;
  const blankB = displayValue(b) === BLANK;
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const textA = displayValue(a);
  const textB = displayValue(b);
  const dateA = DATE.exec(textA);
  const dateB = DATE.exec(textB);
  if (dateA && dateB) {
    const key = (m: RegExpExecArray) => Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]);
    return key(dateA) - key(dateB);
  }
  return textA.localeCompare(textB, 'vi', { numeric: true, sensitivity: 'base' });
}

function passes(filter: ExcelColumnFilter | undefined, value: unknown) {
  if (!filter) return true;
  if (filter.selected && !filter.selected.includes(displayValue(value))) return false;
  if (filter.condition && filter.condition.trim() && !matchesColumn(filter.condition, value)) return false;
  return true;
}

export const isActive = (filter: ExcelColumnFilter | undefined) => !!filter && (!!filter.selected || !!filter.condition?.trim());

export interface ExcelFilterState<T> {
  filters: ExcelFilters;
  sort: SortState;
  activeCount: number;
  setColumn: (key: string, filter: ExcelColumnFilter | undefined) => void;
  setSort: (sort: SortState) => void;
  clear: () => void;
  /** Lọc + sắp xếp các dòng. */
  apply: (rows: T[]) => T[];
  /** Danh sách giá trị (kèm số dòng) của một cột, tính trên các dòng đã qua bộ lọc của CÁC CỘT KHÁC (như Excel). */
  optionsFor: (rows: T[], key: string) => { value: string; count: number }[];
}

export function useExcelFilter<T>(getValues: (row: T) => Record<string, unknown>): ExcelFilterState<T> {
  const [filters, setFilters] = useState<ExcelFilters>({});
  const [sort, setSort] = useState<SortState>(null);

  const setColumn = useCallback((key: string, filter: ExcelColumnFilter | undefined) => {
    setFilters((current) => {
      const next = { ...current };
      if (isActive(filter)) next[key] = filter!;
      else delete next[key];
      return next;
    });
  }, []);
  const clear = useCallback(() => { setFilters({}); setSort(null); }, []);
  const activeCount = Object.values(filters).filter(isActive).length;

  return useMemo(() => {
    const apply = (rows: T[]) => {
      const active = Object.entries(filters).filter(([, filter]) => isActive(filter));
      if (!active.length && !sort) return rows;
      const withValues = rows.map((row) => ({ row, values: getValues(row) }));
      const kept = active.length ? withValues.filter(({ values }) => active.every(([key, filter]) => passes(filter, values[key]))) : withValues;
      if (sort) {
        const factor = sort.dir === 'asc' ? 1 : -1;
        kept.sort((a, b) => {
          const result = compareValues(a.values[sort.key], b.values[sort.key]);
          // ô trống luôn ở cuối, kể cả khi sắp giảm dần
          if (displayValue(a.values[sort.key]) === BLANK || displayValue(b.values[sort.key]) === BLANK) return result;
          return result * factor;
        });
      }
      return kept.map(({ row }) => row);
    };
    const optionsFor = (rows: T[], key: string) => {
      const others = Object.entries(filters).filter(([other, filter]) => other !== key && isActive(filter));
      const counts = new Map<string, { count: number; sample: unknown }>();
      for (const row of rows) {
        const values = getValues(row);
        if (!others.every(([other, filter]) => passes(filter, values[other]))) continue;
        const display = displayValue(values[key]);
        const entry = counts.get(display);
        if (entry) entry.count += 1;
        else counts.set(display, { count: 1, sample: values[key] });
      }
      return [...counts.entries()]
        .sort((a, b) => compareValues(a[1].sample, b[1].sample))
        .map(([value, { count }]) => ({ value, count }));
    };
    return { filters, sort, activeCount, setColumn, setSort, clear, apply, optionsFor };
  }, [filters, sort, activeCount, setColumn, clear, getValues]);
}
