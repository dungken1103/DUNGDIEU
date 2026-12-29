import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useExcelFilter } from '../../lib/core/excelFilter';
import type { PurchaseColumn } from '../../lib/invoice/purchaseColumns';
import { Pager } from '../common/Pager';
import { SheetTable } from '../common/SheetTable';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';

type Row = Record<string, string | number | null>;
/** Vẽ từng trang: phiên cả năm có hàng nghìn dòng, vẽ hết một lúc thì sửa ô nào cũng giật. */
const PAGE_SIZES = [100, 200, 500];

/** Bảng chứng từ có hàng lọc kiểu Excel dưới tiêu đề (lọc + sắp xếp từng cột). Dòng nhận diện theo đối tượng nên sửa vẫn đúng dòng khi đang lọc / sắp xếp. */
export function VoucherTable({ columns, data, renderCell, extraHeader, extraFilterKey, extraCell }: {
  columns: PurchaseColumn[];
  data: Row[];
  renderCell: (column: PurchaseColumn, row: Row) => ReactNode;
  extraHeader?: string;
  extraFilterKey?: string;
  extraCell?: (row: Row) => ReactNode;
}) {
  const excel = useExcelFilter<Row>((row) => row);
  const shown = excel.apply(data);
  // Vị trí gốc của dòng làm khóa: sửa / lọc / sắp xếp không đổi khóa nên ô đang gõ không mất chỗ.
  const position = useMemo(() => new Map(data.map((row, index) => [row, index])), [data]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  useEffect(() => { setPage(1); }, [excel.filters, excel.sort]);
  useEffect(() => { setPage((current) => Math.min(current, Math.max(1, Math.ceil(shown.length / pageSize)))); }, [shown.length, pageSize]);
  const start = (page - 1) * pageSize;

  return (
    <div className="mt-3">
      <ExcelFilterStatus state={excel} shown={shown.length} total={data.length} />
      <div className="table-scroll">
        <SheetTable sheet="voucher" className="transaction-table" style={{ width: 'max-content', minWidth: '100%' }}>
          <thead>
            <tr>
              <th>STT</th>
              {columns.map((column) => <th key={column.key} className={column.type === 'number' ? 'text-right' : ''}>{column.header}</th>)}
              {extraHeader && <th>{extraHeader}</th>}
            </tr>
            <tr>
              <ExcelFilterCell rows={data} state={excel} />
              {columns.map((column) => <ExcelFilterCell key={column.key} name={column.key} rows={data} state={excel} />)}
              {extraHeader && <ExcelFilterCell name={extraFilterKey} rows={data} state={excel} />}
            </tr>
          </thead>
          <tbody>
            {shown.slice(start, start + pageSize).map((row, index) => (
              <tr key={position.get(row)}>
                <td className="text-slate-400">{start + index + 1}</td>
                {columns.map((column) => renderCell(column, row))}
                {extraCell?.(row)}
              </tr>
            ))}
          </tbody>
        </SheetTable>
      </div>
      {shown.length > PAGE_SIZES[0] && <Pager total={shown.length} page={page} pageSize={pageSize} onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} sizes={PAGE_SIZES} />}
    </div>
  );
}
