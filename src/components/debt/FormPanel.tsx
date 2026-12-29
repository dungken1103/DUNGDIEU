import { useMemo, useState } from 'react';
import { Save, Trash2, X } from 'lucide-react';
import { SheetTable } from '../common/SheetTable';
import { api, errorMessage } from '../../lib/core/api';
import { formatMoney } from '../../lib/core/text';
import type { Rows } from '../../lib/compare/compare';
import { draftReading, findReading, FORM_FIELDS, headerKey, headerLabels, isComplete, readingAt, receiptsWith, salesWith, type FileKind, type Reading, type SheetForm } from '../../lib/debt/sheetForm';
import { confirmDialog } from '../../lib/ui/confirm';
import { useEscape } from '../../lib/ui/useEscape';

/** Số dòng hiện ở bảng xem thử (cuộn dọc trong bảng). */
const PREVIEW = 100;
const HEADER_ROWS = 60;
const letter = (index: number): string => (index >= 26 ? letter(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));
const count = (value: number) => value.toLocaleString('vi-VN');
const shorten = (value: unknown, size = 32) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size)}…` : text; };

/** Đọc file mẫu: tự nhận cột theo tiêu đề và theo số liệu trong file (không dùng AI); người dùng xem lại rồi lưu. File cùng dòng tiêu đề lần sau tự đọc. */
export function FormPanel({ fileName, sheets, kind, forms, company, companyId, sample = false, onUse, onDeleted, onClose }: {
  fileName: string;
  sheets: { name: string; rows: Rows }[];
  kind: FileKind;
  forms: SheetForm[];
  company: string;
  /** Mẫu lưu riêng cho công ty này; '' = chưa chọn, không lưu được. */
  companyId: string;
  /** File chỉ để lập mẫu, không đưa số liệu vào đối soát. */
  sample?: boolean;
  /** Mẫu vừa chọn (đã lưu hoặc chỉ dùng lần này). */
  onUse: (form: SheetForm) => void;
  onDeleted: (form: SheetForm) => void;
  onClose: () => void;
}) {
  const open = (index: number): Reading => findReading(sheets[index].rows, kind, forms) || draftReading(sheets[index].rows, kind);
  const [sheet, setSheet] = useState(() => Math.max(0, sheets.findIndex((item) => findReading(item.rows, kind, forms))));
  const [reading, setReading] = useState<Reading>(() => open(sheet));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEscape(onClose);

  const { rows } = sheets[sheet];
  const { header, columns, saved } = reading;
  const labels = useMemo(() => headerLabels(rows, header), [rows, header]);
  const key = headerKey(labels);
  /** Ví dụ từng cột: ô có chữ đầu tiên dưới tiêu đề. */
  const samples = useMemo(() => labels.map((_, column) => rows.slice(header.row + 1, header.row + 60).map((row) => row[column]).find((cell) => String(cell ?? '').trim() && !/^\[\d+\]$/.test(String(cell)))), [rows, header, labels]);
  const complete = isComplete(kind, columns);
  const receipts = useMemo(() => (kind === 'receipts' && complete ? receiptsWith(rows, reading, company) : []), [rows, reading, kind, complete, company]);
  const sold = useMemo(() => (kind === 'sales' && complete ? salesWith(rows, reading) : { sales: [], cancelled: 0 }), [rows, reading, kind, complete]);
  const found = kind === 'receipts' ? receipts.length : sold.sales.length;
  const sum = (kind === 'receipts' ? receipts : sold.sales).reduce((all, item) => all + item.amount, 0);

  const moveHeader = (row: number, double: boolean) => setReading(readingAt(rows, kind, { row, double: double && row > 0 }));
  const setColumn = (field: string, column: number) => {
    const next = { ...columns };
    if (column < 0) delete next[field]; else next[field] = column;
    setReading({ ...reading, columns: next });
  };
  const form = (): SheetForm => ({ kind, headers: key, columns, sampleName: fileName });
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      onUse((await api.put<SheetForm>(`/debt/forms/${companyId}`, form())).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được mẫu. Vẫn có thể bấm "Chỉ dùng lần này".'));
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!saved?.id || !(await confirmDialog({ title: 'Xóa mẫu đã lưu', message: 'File có dòng tiêu đề này sẽ quay về cách tự nhận cột, với mọi người làm công ty này.', confirmText: 'Xóa mẫu' }))) return;
    setBusy(true);
    try {
      await api.delete(`/debt/forms/${companyId}/${saved.id}`);
      onDeleted(saved);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xóa được mẫu.'));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="card panel-modal !max-w-5xl" role="dialog" aria-modal="true" aria-label="Chọn cột của file Excel" onClick={(event) => event.stopPropagation()} data-testid="debt-form">
        <div className="section-heading">
          <div className="min-w-0">
            <h2>{sample ? 'File mẫu' : 'Các cột của file'}: {kind === 'receipts' ? 'sao kê / tiền vào' : 'hóa đơn bán ra'}</h2>
            <p className="mt-1 break-words text-sm text-slate-600">{fileName}</p>
          </div>
          <button className="icon-button" onClick={onClose} title="Đóng" type="button"><X size={18} /></button>
        </div>
        {/* Phần giữa cuộn dọc; tên file và hàng nút luôn thấy dù màn hình thấp. */}
        <div className="mt-1 min-h-0 !flex-[0_1_auto] overflow-y-auto pr-1">
        {saved && <p className="mt-1 text-sm text-slate-600">Đang đọc theo mẫu đã lưu{saved.updatedBy ? ` của ${saved.updatedBy}` : ''}{saved.updatedAt ? ` ngày ${new Date(saved.updatedAt).toLocaleDateString('vi-VN')}` : ''}.</p>}

        <p className="mt-2 text-sm text-slate-600">{complete ? 'Đã tự nhận ra các cột. Xem lại bảng xem thử rồi lưu.' : 'Chưa chắc hết các cột: chọn nốt các ô có dấu * bên dưới.'}</p>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          {sheets.length > 1 && (
            <label className="text-sm font-medium text-slate-700">Sheet
              <select className="cell-select mt-1 block" value={sheet} onChange={(event) => { const next = Number(event.target.value); setSheet(next); setReading(open(next)); setError(''); }}>
                {sheets.map((item, index) => <option key={item.name} value={index}>{item.name}</option>)}
              </select>
            </label>
          )}
          <label className="min-w-0 flex-1 text-sm font-medium text-slate-700">Dòng tiêu đề
            <select className="cell-select mt-1 block w-full" value={header.row} onChange={(event) => moveHeader(Number(event.target.value), header.double)}>
              {rows.slice(0, Math.max(HEADER_ROWS, header.row + 1)).map((row, index) => <option key={index} value={index}>Dòng {index + 1}: {shorten(row.filter((cell) => String(cell ?? '').trim()).join(' · '), 110) || '(trống)'}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 pb-2 text-sm text-slate-700">
            <input type="checkbox" checked={header.double} disabled={header.row === 0} onChange={(event) => moveHeader(header.row, event.target.checked)} /> Tiêu đề in 2 dòng (dòng này và dòng trên)
          </label>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FORM_FIELDS[kind].map(([field, label, required]) => (
            <label key={field} className="text-sm font-medium text-slate-700">{label}{required && <span className="text-rose-700"> *</span>}
              <select className="cell-select mt-1 block w-full" value={columns[field] ?? -1} onChange={(event) => setColumn(field, Number(event.target.value))}>
                <option value={-1}>Không có</option>
                {labels.map((name, column) => (name || samples[column] !== undefined) && <option key={column} value={column}>{letter(column)}: {shorten(name) || '(không tiêu đề)'}{samples[column] !== undefined ? `, ví dụ ${shorten(samples[column], 24)}` : ''}</option>)}
              </select>
            </label>
          ))}
        </div>
        {kind === 'sales' && <p className="muted mt-2 text-xs">Có cột tổng thanh toán thì lấy cột đó. Không có thì lấy tiền chưa thuế cộng tiền thuế.</p>}

        <p className={`mt-4 text-sm font-semibold ${found ? 'text-teal-800' : 'text-amber-700'}`} data-testid="debt-form-total">
          {!complete ? (kind === 'receipts' ? 'Chọn đủ cột ngày và cột số tiền vào.' : 'Chọn đủ cột ngày, số hóa đơn và một cột số tiền.')
            : !found ? 'Chưa đọc được dòng nào với các cột này.'
              : `Đọc được ${count(found)} ${kind === 'receipts' ? 'khoản tiền vào' : 'hóa đơn'}, tổng ${formatMoney(sum)} ₫${sold.cancelled ? `, bỏ ${count(sold.cancelled)} hóa đơn hủy / bị thay thế` : ''}`}
        </p>
        {found > 0 && (
          <div className="table-scroll mt-2 !max-h-72">
            {kind === 'receipts' ? (
              <SheetTable sheet="debt-form-receipts" className="transaction-table !min-w-0">
                <thead><tr><th>Ngày</th><th>Số CT</th><th className="!text-right">Số tiền</th><th>Người trả</th><th>Diễn giải</th></tr></thead>
                <tbody>{receipts.slice(0, PREVIEW).map((item) => <tr key={item.key}><td className="whitespace-nowrap">{item.date}</td><td>{item.voucher}</td><td className="whitespace-nowrap text-right">{formatMoney(item.amount)}</td><td>{item.party}</td><td className="max-w-80"><div className="truncate-2" title={item.description}>{item.description}</div></td></tr>)}</tbody>
              </SheetTable>
            ) : (
              <SheetTable sheet="debt-form-sales" className="transaction-table !min-w-0">
                <thead><tr><th>Ngày</th><th>Ký hiệu</th><th>Số</th><th>Tên người mua</th><th>Mã số thuế</th><th className="!text-right">Số tiền</th></tr></thead>
                <tbody>{sold.sales.slice(0, PREVIEW).map((item) => <tr key={item.key}><td className="whitespace-nowrap">{item.date}</td><td>{item.series}</td><td>{item.number}</td><td>{item.name}</td><td>{item.taxCode}</td><td className="whitespace-nowrap text-right">{formatMoney(item.amount)}</td></tr>)}</tbody>
              </SheetTable>
            )}
          </div>
        )}

        {found > PREVIEW && <p className="muted mt-1 text-xs">Bảng xem thử hiện {PREVIEW} dòng đầu.</p>}
        </div>

        {error && <div className="error-banner mt-3 !mb-0">{error}</div>}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {saved?.id && <button className="link-button mr-auto" disabled={busy} onClick={() => void remove()} type="button"><Trash2 size={14} /> Xóa mẫu đã lưu</button>}
          {!sample && <button className="button button-secondary" disabled={busy || !found || !key} onClick={() => onUse(form())} type="button">Chỉ dùng lần này</button>}
          <button className="button button-primary" disabled={busy || !found || !key || !companyId} onClick={() => void save()} title={companyId ? `Lưu cho ${company}: file có cùng dòng tiêu đề lần sau tự đọc` : 'Chọn công ty trước thì mới lưu được mẫu'} type="button">{busy ? <span className="spinner" /> : <Save size={15} />} {sample ? 'Lưu mẫu' : 'Lưu mẫu và dùng'}</button>
        </div>
      </section>
    </div>
  );
}
