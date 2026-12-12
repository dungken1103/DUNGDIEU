import { useCallback, type CSSProperties, type ReactNode } from 'react';
import { useExcelFilter } from '../../lib/core/excelFilter';
import { SheetTable } from './SheetTable';
import { ExcelFilterCell, ExcelFilterStatus } from './ExcelFilter';

export interface ExcelColumn<T> {
  key: string;
  header: ReactNode;
  /** Giá trị để lọc / sắp xếp (số giữ dạng số). */
  value: (row: T) => unknown;
  /** Nội dung ô (mặc định: hiện value). */
  render?: (row: T) => ReactNode;
  className?: string;
  headerClassName?: string;
  /** false = cột không lọc (vd cột nút). */
  filter?: boolean;
}

/**
 * Bảng có sẵn bộ lọc kiểu Excel cho từng cột (dùng cho các bảng chỉ xem: báo cáo, đối chiếu, chi tiết hóa đơn…).
 * `limit`: chỉ vẽ N dòng đầu sau khi lọc (bảng dài).
 */
export function ExcelTable<T>({ rows, columns, rowKey, className = 'transaction-table', style, empty = 'Không có.', limit, rowClassName }: {
  rows: T[];
  columns: ExcelColumn<T>[];
  rowKey: (row: T, index: number) => string;
  className?: string;
  style?: CSSProperties;
  empty?: ReactNode;
  limit?: number;
  rowClassName?: (row: T) => string;
}) {
  const getValues = useCallback(
    (row: T) => Object.fromEntries(columns.map((column) => [column.key, column.value(row)])),
    // các cột khai báo cố định theo bảng — đổi khi số / khóa cột đổi
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns.map((column) => column.key).join('|')],
  );
  const excel = useExcelFilter(getValues);
  const shown = excel.apply(rows);
  const drawn = limit ? shown.slice(0, limit) : shown;

  return (
    <>
      <ExcelFilterStatus state={excel} shown={shown.length} total={rows.length} />
      <SheetTable sheet={`excel:${columns.map((column) => column.key).join(',')}`} className={className} style={style}>
        <thead>
          <tr>{columns.map((column) => <th key={column.key} className={column.headerClassName}>{column.header}</th>)}</tr>
          <tr>{columns.map((column) => <ExcelFilterCell key={column.key} name={column.filter === false ? undefined : column.key} rows={rows} state={excel} />)}</tr>
        </thead>
        <tbody>
          {drawn.map((row, index) => (
            <tr key={rowKey(row, index)} className={rowClassName?.(row)}>
              {columns.map((column) => {
                const content = column.render ? column.render(row) : column.value(row);
                return <td key={column.key} className={column.className}>{content as ReactNode}</td>;
              })}
            </tr>
          ))}
          {!drawn.length && <tr><td className="empty-table" colSpan={columns.length}>{rows.length ? 'Không có dòng nào khớp bộ lọc.' : empty}</td></tr>}
        </tbody>
      </SheetTable>
      {limit && shown.length > limit && <div className="table-footer">Hiển thị {limit} / {shown.length.toLocaleString('vi-VN')} dòng — lọc để thu hẹp.</div>}
    </>
  );
}
