import { useCallback, useState } from 'react';
import { matchesSearch } from './text';

/**
 * Lọc theo từng cột (ô lọc dưới tiêu đề cột). Cú pháp một ô:
 *  - `abc`          : chứa (không phân biệt hoa thường / dấu; nhiều từ = có đủ các từ)
 *  - `!abc`         : KHÔNG chứa
 *  - `>1000`, `>=1.000.000`, `<50000`, `<=0`, `=0` : so sánh số
 *  - `1.000.000-5.000.000` : số trong khoảng
 *  - `=`            : ô trống · `!=` : ô không trống
 */
export type ColumnFilters = Record<string, string>;

const isEmpty = (value: unknown) =>
  value === null || value === undefined || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);

const toNumber = (text: string) => {
  const cleaned = text.replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
};

/** Giá trị số của ô (số, hoặc chuỗi số kiểu "1.500.000"). */
const numericValue = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return toNumber(value);
  return null;
};

export function matchesColumn(filter: string, value: unknown): boolean {
  const raw = (filter || '').trim();
  if (!raw) return true;
  if (raw === '=') return isEmpty(value);
  if (raw === '!=') return !isEmpty(value);

  const compare = /^(>=|<=|>|<|=)\s*(.+)$/.exec(raw);
  if (compare) {
    const target = toNumber(compare[2]);
    const actual = numericValue(value);
    if (target !== null) {
      if (actual === null) return false;
      switch (compare[1]) {
        case '>': return actual > target;
        case '>=': return actual >= target;
        case '<': return actual < target;
        case '<=': return actual <= target;
        default: return actual === target;
      }
    }
    if (compare[1] === '=') return matchesSearch(compare[2], value) && normalizeLoose(value) === normalizeLoose(compare[2]);
  }

  const range = /^(-?[\d.,]+)\s*-\s*(-?[\d.,]+)$/.exec(raw);
  if (range) {
    const low = toNumber(range[1]);
    const high = toNumber(range[2]);
    const actual = numericValue(value);
    if (low !== null && high !== null) return actual !== null && actual >= Math.min(low, high) && actual <= Math.max(low, high);
  }

  if (raw.startsWith('!')) return !raw.slice(1).trim() || !matchesSearch(raw.slice(1), value);
  return matchesSearch(raw, value);
}

const normalizeLoose = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();

/** Áp toàn bộ ô lọc: `values` là { khóa cột: giá trị ô } của một dòng. */
export function passesColumnFilters(filters: ColumnFilters, values: Record<string, unknown>): boolean {
  for (const [key, filter] of Object.entries(filters)) {
    if (filter && filter.trim() && !matchesColumn(filter, values[key])) return false;
  }
  return true;
}

export function useColumnFilters() {
  const [filters, setFilters] = useState<ColumnFilters>({});
  const setFilter = useCallback((key: string, value: string) => setFilters((current) => ({ ...current, [key]: value })), []);
  const clear = useCallback(() => setFilters({}), []);
  const activeCount = Object.values(filters).filter((value) => value && value.trim()).length;
  return { filters, setFilter, clear, activeCount };
}
