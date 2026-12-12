import type { ReactNode } from 'react';
import { useExcelFilter } from '../../lib/core/excelFilter';
import type { PurchaseColumn } from '../../lib/invoice/purchaseColumns';
import { SheetTable } from '../common/SheetTable';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';

type Row = Record<string, string | number | null>;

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
            {shown.map((row, index) => (
              <tr key={data.indexOf(row)}>
                <td className="text-slate-400">{index + 1}</td>
                {columns.map((column) => renderCell(column, row))}
                {extraCell?.(row)}
              </tr>
            ))}
          </tbody>
        </SheetTable>
      </div>
    </div>
  );
}
