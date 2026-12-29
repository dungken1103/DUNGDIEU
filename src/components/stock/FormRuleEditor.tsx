import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { COLUMN_KEYS, COLUMN_NAMES, DEFAULT_EXCEL, EXCEL_VALUES, EXCEL_VALUE_NAMES, FIELD_KEYS, FIELD_NAMES, type ColumnKey, type ExcelColumn, type ExcelLayout, type ExcelValue, type FieldKey, type FieldRule, type FormRule } from '../../lib/stock/stockIssue';
import { SheetTable } from '../common/SheetTable';

const splitList = (text: string, separator: RegExp) => text.split(separator).map((item) => item.trim()).filter(Boolean);

/** Ô nhập danh sách: giữ nguyên chữ đang gõ (dấu phẩy / dòng trống cuối), chỉ đổi theo khi danh sách bị thay từ ngoài (AI, chép mẫu). */
function ListInput({ value, onChange, multiline, ...rest }: { value: string[]; onChange: (value: string[]) => void; multiline?: boolean; placeholder?: string; disabled?: boolean; className?: string }) {
  const separator = multiline ? /\n/ : /,/;
  const joined = value.join(multiline ? '\n' : ', ');
  const [text, setText] = useState(joined);
  useEffect(() => {
    if (splitList(text, separator).join('\u0000') !== value.join('\u0000')) setText(joined);
  }, [joined]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (next: string) => { setText(next); onChange(splitList(next, separator)); };
  return multiline
    ? <textarea {...rest} rows={2} value={text} onChange={(event) => change(event.target.value)} />
    : <input {...rest} value={text} onChange={(event) => change(event.target.value)} />;
}

/** Sửa tay mẫu đọc: nhãn chữ của từng thông tin đầu phiếu + tiêu đề từng cột bảng hàng. Sửa đến đâu, phần xem thử đọc lại đến đó. */
export function FormRuleEditor({ rule, onChange, disabled }: { rule: FormRule; onChange: (rule: FormRule) => void; disabled?: boolean }) {
  const setField = (key: FieldKey, patch: Partial<FieldRule>) => {
    const next: FieldRule = { label: '', ...rule.fields[key], ...patch };
    const fields = { ...rule.fields };
    if (!next.label.trim() && !next.until && !next.after && !next.pattern) delete fields[key];
    else fields[key] = next;
    onChange({ ...rule, fields });
  };
  const setColumn = (index: number, patch: Partial<{ header: string; field: ColumnKey }>) =>
    onChange({ ...rule, columns: rule.columns.map((column, at) => (at === index ? { ...column, ...patch } : column)) });
  const moveColumn = (index: number, step: number) => {
    const columns = [...rule.columns];
    const [column] = columns.splice(index, 1);
    columns.splice(index + step, 0, column);
    onChange({ ...rule, columns });
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-sm text-slate-700">
          <div className="mb-1 font-semibold">Tiêu đề in trên phiếu</div>
          <input className="text-input w-full" value={rule.title} disabled={disabled} placeholder="PHIẾU XUẤT KHO" onChange={(event) => onChange({ ...rule, title: event.target.value })} />
          <div className="muted mt-1 text-xs">File có nhiều phiếu thì tách tại trang có chữ này.</div>
        </label>
        <label className="text-sm text-slate-700">
          <div className="mb-1 font-semibold">Chữ ở dòng cộng cuối bảng</div>
          <ListInput className="text-input w-full" value={rule.tableEnd} disabled={disabled} placeholder="Cộng, Tổng cộng" onChange={(tableEnd) => onChange({ ...rule, tableEnd })} />
          <div className="muted mt-1 text-xs">Bảng hàng dừng ở đây; số trên dòng này dùng để đối chiếu.</div>
        </label>
        <label className="text-sm text-slate-700">
          <div className="mb-1 font-semibold">Dấu thập phân trong số</div>
          <select className="text-input w-full" value={rule.decimal} disabled={disabled} onChange={(event) => onChange({ ...rule, decimal: event.target.value === '.' ? '.' : ',' })}>
            <option value=",">Dấu phẩy — 0,5 · 1.200.000</option>
            <option value=".">Dấu chấm — 0.5 · 1,200,000</option>
          </select>
        </label>
      </div>

      <div>
        <div className="mb-1 text-sm font-semibold text-slate-700">Thông tin đầu phiếu</div>
        <p className="muted mb-2 text-xs">
          <b>Nhãn</b>: chữ in ngay trước giá trị, chép đúng như trên phiếu (vd <code>Số:</code>). <b>Dừng trước</b>: nhãn đứng ngay sau giá trị trên cùng dòng (vd <code>Mã số:</code>),
          hoặc nhãn của dòng dưới khi giá trị dài xuống dòng. <b>Chỉ tìm sau chữ</b>: tránh nhầm nhãn trùng (vd ngày phiếu nằm sau tiêu đề, không phải "Ngày in").
        </p>
        <div className="table-scroll">
          <SheetTable sheet="form-rule" className="transaction-table" style={{ minWidth: 820 }}>
            <thead>
              <tr><th style={{ width: 190 }}>Thông tin</th><th>Nhãn trên phiếu</th><th>Dừng trước</th><th>Chỉ tìm sau chữ</th><th style={{ width: 150 }} title="Biểu thức chính quy (nâng cao), lấy nhóm 1 nếu có">Mẫu lọc</th></tr>
            </thead>
            <tbody>
              {FIELD_KEYS.map((key) => {
                const field = rule.fields[key];
                const input = (part: keyof FieldRule, placeholder = '') => (
                  <input className="text-input w-full" value={field?.[part] || ''} placeholder={placeholder} disabled={disabled} onChange={(event) => setField(key, { [part]: event.target.value })} />
                );
                return (
                  <tr key={key}>
                    <td className="whitespace-nowrap">{FIELD_NAMES[key]}{(key === 'soPhieu' || key === 'ngay') && <span className="text-red-600"> *</span>}</td>
                    <td>{input('label', key === 'soPhieu' ? 'Số:' : key === 'ngay' ? 'Ngày' : '— không có —')}</td>
                    <td>{input('until')}</td>
                    <td>{input('after')}</td>
                    <td>{input('pattern')}</td>
                  </tr>
                );
              })}
            </tbody>
          </SheetTable>
        </div>
      </div>

      <div>
        <div className="mb-1 text-sm font-semibold text-slate-700">Cột của bảng hàng (trái → phải)</div>
        <p className="muted mb-2 text-xs">Chép đúng chữ tiêu đề cột in trên phiếu; tiêu đề in 2 dòng thì ghép bằng dấu cách. Cột không cần lấy chọn "bỏ qua".</p>
        <div className="space-y-1.5">
          {rule.columns.map((column, index) => (
            <div key={index} className="flex items-center gap-1.5">
              <span className="w-5 flex-none text-right text-xs text-slate-400">{index + 1}</span>
              <input className="text-input min-w-0 flex-1" value={column.header} disabled={disabled} placeholder="Tiêu đề cột trên phiếu" onChange={(event) => setColumn(index, { header: event.target.value })} />
              <span className="text-slate-400">→</span>
              <select className="text-input min-w-0 flex-1" value={column.field} disabled={disabled} onChange={(event) => setColumn(index, { field: event.target.value as ColumnKey })}>
                {COLUMN_KEYS.map((key) => <option key={key} value={key}>{COLUMN_NAMES[key]}</option>)}
              </select>
              <button className="icon-button" type="button" title="Lên" disabled={disabled || index === 0} onClick={() => moveColumn(index, -1)}><ArrowUp size={14} /></button>
              <button className="icon-button" type="button" title="Xuống" disabled={disabled || index === rule.columns.length - 1} onClick={() => moveColumn(index, 1)}><ArrowDown size={14} /></button>
              <button className="icon-button" type="button" title="Bỏ cột này" disabled={disabled} onClick={() => onChange({ ...rule, columns: rule.columns.filter((_, at) => at !== index) })}><X size={14} /></button>
            </div>
          ))}
          <button className="button button-ghost text-sm" type="button" disabled={disabled} onClick={() => onChange({ ...rule, columns: [...rule.columns, { header: '', field: 'bo' }] })}><Plus size={14} /> Thêm cột</button>
        </div>
      </div>

      <ExcelLayoutEditor rule={rule} onChange={onChange} disabled={disabled} />

      <label className="block text-sm text-slate-700">
        <div className="mb-1 font-semibold">Bỏ qua các chữ này (mỗi dòng một chữ / biểu thức)</div>
        <ListInput multiline className="text-input w-full py-2" value={rule.ignore} disabled={disabled} placeholder="Chữ in ở đầu / chân mỗi trang không thuộc phiếu (giờ in, số trang của trình duyệt đã tự bỏ)"
          onChange={(ignore) => onChange({ ...rule, ignore })} />
      </label>
    </div>
  );
}

/** Bố cục file Excel xuất ra (sheet tổng hợp) của công ty: không có thì dùng bố cục mặc định. */
function ExcelLayoutEditor({ rule, onChange, disabled }: { rule: FormRule; onChange: (rule: FormRule) => void; disabled?: boolean }) {
  const layout = rule.excel;
  const setLayout = (next: ExcelLayout | undefined) => {
    const { excel: _excel, ...rest } = rule;
    onChange(next ? { ...rest, excel: next } : rest);
  };
  const setColumn = (index: number, patch: Partial<ExcelColumn>) => layout && setLayout({ ...layout, columns: layout.columns.map((column, at) => (at === index ? { ...column, ...patch } : column)) });
  const moveColumn = (index: number, step: number) => {
    if (!layout) return;
    const columns = [...layout.columns];
    const [column] = columns.splice(index, 1);
    columns.splice(index + step, 0, column);
    setLayout({ ...layout, columns });
  };

  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="mb-1 text-sm font-semibold text-slate-700">File Excel xuất ra (sheet tổng hợp)</div>
      {!layout ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          Đang dùng bố cục mặc định ({DEFAULT_EXCEL.columns.map((column) => column.header).join(', ')}).
          <button className="button button-ghost text-sm" type="button" disabled={disabled} onClick={() => setLayout({ ...DEFAULT_EXCEL, columns: DEFAULT_EXCEL.columns.map((column) => ({ ...column })) })}>
            <Plus size={14} /> Đặt bố cục riêng cho công ty này
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input className="text-input min-w-64 flex-1" value={layout.title} disabled={disabled} placeholder="Dòng tiêu đề trên cùng sheet" onChange={(event) => setLayout({ ...layout, title: event.target.value })} />
            <input className="text-input w-48" value={layout.sheetName} maxLength={31} disabled={disabled} placeholder="Tên sheet" onChange={(event) => setLayout({ ...layout, sheetName: event.target.value })} />
            <label className="flex items-center gap-1.5 text-sm text-slate-600">
              <input type="checkbox" checked={layout.perSlipSheets} disabled={disabled} onChange={(event) => setLayout({ ...layout, perSlipSheets: event.target.checked })} /> Kèm mỗi phiếu một sheet
            </label>
          </div>
          {layout.columns.map((column, index) => (
            <div key={index} className="flex items-center gap-1.5">
              <span className="w-5 flex-none text-right text-xs text-slate-400">{index + 1}</span>
              <input className="text-input min-w-0 flex-1" value={column.header} disabled={disabled} placeholder="Tiêu đề cột trong Excel" onChange={(event) => setColumn(index, { header: event.target.value })} />
              <span className="text-slate-400">←</span>
              <select className="text-input min-w-0 flex-1" value={column.value} disabled={disabled} onChange={(event) => setColumn(index, { value: event.target.value as ExcelValue })}>
                {EXCEL_VALUES.map((key) => <option key={key} value={key}>{EXCEL_VALUE_NAMES[key]}</option>)}
              </select>
              <input className="text-input w-16 flex-none" type="number" min={3} max={120} value={column.width ?? ''} disabled={disabled} title="Độ rộng cột" placeholder="rộng"
                onChange={(event) => setColumn(index, { width: event.target.value ? Number(event.target.value) : undefined })} />
              <button className="icon-button" type="button" title="Lên" disabled={disabled || index === 0} onClick={() => moveColumn(index, -1)}><ArrowUp size={14} /></button>
              <button className="icon-button" type="button" title="Xuống" disabled={disabled || index === layout.columns.length - 1} onClick={() => moveColumn(index, 1)}><ArrowDown size={14} /></button>
              <button className="icon-button" type="button" title="Bỏ cột này" disabled={disabled || layout.columns.length === 1} onClick={() => setLayout({ ...layout, columns: layout.columns.filter((_, at) => at !== index) })}><X size={14} /></button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button className="button button-ghost text-sm" type="button" disabled={disabled} onClick={() => setLayout({ ...layout, columns: [...layout.columns, { header: '', value: 'trong' }] })}><Plus size={14} /> Thêm cột</button>
            <button className="button button-ghost text-sm" type="button" disabled={disabled} onClick={() => setLayout(undefined)}><X size={14} /> Về bố cục mặc định</button>
          </div>
        </div>
      )}
    </div>
  );
}
