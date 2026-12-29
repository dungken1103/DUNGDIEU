import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bot, Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { type ScanData, type ScanPage, type ScanSpec, SCAN_BATCH, scanProblems } from '../../lib/stock/scanRead';
import type { DocRule } from '../../lib/stock/docRule';

const shortLabel = (label: string) => label.replace(/ \((cột Excel|sau chữ|viết kèm) .*$/u, '');

/** Trang ảnh chụp do AI đọc: ảnh gốc bên cạnh các ô đọc được, ô nghi ngờ tô vàng, sửa trực tiếp. */
export function ScanReview({ pages, spec, specKey, reading, onRead, onChange, onRemove }: {
  pages: ScanPage[]; spec: ScanSpec; specKey: string; reading: { done: number; total: number } | null;
  onRead: (ids: string[]) => void; onChange: (id: string, data: ScanData) => void; onRemove: (id: string) => void;
}) {
  const [current, setCurrent] = useState('');
  const [zoom, setZoom] = useState(false);
  const position = Math.max(0, pages.findIndex((page) => page.id === current));
  const page = pages[position];
  const problems = useMemo(() => new Map(pages.map((item) => [item.id, item.data && item.status === 'done' ? scanProblems(item.data, spec) : []])), [pages, spec]);
  useEffect(() => { setZoom(false); }, [page?.id]);
  if (!page) return null;
  const waiting = pages.filter((item) => item.status === 'wait' || item.status === 'error');
  const stale = pages.filter((item) => item.status === 'done' && item.specKey !== specKey);
  const warned = pages.filter((item) => problems.get(item.id)?.length);
  const calls = (count: number) => Math.ceil(count / SCAN_BATCH);
  const own = problems.get(page.id) ?? [];
  const flagged = new Set([...own.map((problem) => problem.path), ...(page.data?.uncertain ?? [])]);
  const data = page.data;

  const change = (path: string, next: (data: ScanData) => ScanData) => { if (data) onChange(page.id, { ...next(data), uncertain: data.uncertain.filter((item) => item !== path) }); };
  const setField = (key: string, value: string) => change(`f.${key}`, (old) => ({ ...old, fields: { ...old.fields, [key]: value } }));
  const setCell = (row: number, key: string, value: string) => change(`i.${row}.${key}`, (old) => ({ ...old, items: old.items.map((item, index) => (index === row ? { ...item, [key]: value } : item)) }));
  const addRow = () => { if (data) onChange(page.id, { ...data, items: [...data.items, Object.fromEntries(spec.items.map((field) => [field.key, '']))] }); };
  const removeRow = (row: number) => {
    if (!data) return;
    const uncertain = data.uncertain.flatMap((path) => {
      const match = /^i\.(\d+)\.(.+)$/.exec(path);
      if (!match) return [path];
      const index = Number(match[1]);
      return index === row ? [] : [`i.${index > row ? index - 1 : index}.${match[2]}`];
    });
    onChange(page.id, { ...data, items: data.items.filter((_, index) => index !== row), uncertain });
  };
  const box = (path: string) => `text-input w-full py-1 text-sm ${flagged.has(path) ? 'border-amber-400 bg-amber-50' : ''}`;

  return (
    <section className="card">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">TRANG ẢNH CHỤP · AI ĐỌC</p>
          <h2 className="mt-1 text-lg font-bold text-slate-900">{pages.length} trang là ảnh chụp</h2>
          <p className="muted mt-1 text-sm">
            Chữ viết tay AI có thể đọc nhầm: so ô với ảnh, sửa ngay tại đây, bước 3 và file Excel đổi theo.
            {warned.length > 0 && <b className="text-amber-700"> {warned.length} trang cần xem lại.</b>}
          </p>
        </div>
        {!reading && waiting.length > 0 && (
          <button className="button button-primary" type="button" onClick={() => onRead(waiting.map((item) => item.id))}><Bot size={15} /> Nhờ AI đọc {waiting.length} trang ({calls(waiting.length)} lượt AI)</button>
        )}
      </div>
      {reading && (
        <div className="mt-3" role="status">
          <div className="progress-track"><div className="progress-bar" style={{ width: `${(reading.done / Math.max(1, reading.total)) * 100}%` }} /></div>
          <div className="muted mt-1 text-xs">AI đang đọc trang ảnh: {reading.done} / {reading.total} trang… Đừng tải lại trang web.</div>
        </div>
      )}
      {!reading && stale.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Mẫu đọc đã đổi: {stale.length} trang đang đọc theo mẫu cũ nên chưa đưa vào bước 3.
          <button className="button button-secondary text-sm" type="button" onClick={() => onRead(stale.map((item) => item.id))}><Bot size={14} /> Đọc lại ({calls(stale.length)} lượt AI)</button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <button className="icon-button" type="button" title="Trang trước" disabled={position === 0} onClick={() => setCurrent(pages[position - 1].id)}><ChevronLeft size={16} /></button>
        <select className="text-input max-w-full py-1 text-sm" aria-label="Chọn trang ảnh" value={page.id} onChange={(event) => setCurrent(event.target.value)}>
          {pages.map((item, index) => (
            <option key={item.id} value={item.id}>
              {index + 1}/{pages.length} · {item.folder ? `${item.folder}/` : ''}{item.file} · trang {item.page}
              {item.status === 'done' ? (problems.get(item.id)?.length ? ' · cần xem' : ' · đạt') : item.status === 'reading' ? ' · đang đọc' : item.status === 'error' ? ' · lỗi' : ' · chưa đọc'}
            </option>
          ))}
        </select>
        <button className="icon-button" type="button" title="Trang sau" disabled={position >= pages.length - 1} onClick={() => setCurrent(pages[position + 1].id)}><ChevronRight size={16} /></button>
        <span className="ml-auto flex gap-2">
          {page.status === 'done' && <button className="button button-ghost text-sm" type="button" disabled={!!reading} title="Gửi lại ảnh trang này cho AI (1 lượt AI), bỏ các ô đã sửa" onClick={() => onRead([page.id])}><Bot size={14} /> Đọc lại trang này</button>}
          <button className="button button-ghost text-sm" type="button" disabled={!!reading} onClick={() => onRemove(page.id)}><X size={14} /> Bỏ trang này</button>
        </span>
      </div>

      <div className="mt-3 overflow-auto rounded-lg border border-slate-200 bg-slate-100" style={{ maxHeight: 460 }}>
        <img src={page.url} alt={`Trang ${page.page} của ${page.file}`} title={zoom ? 'Bấm để thu nhỏ' : 'Bấm để phóng to'} onClick={() => setZoom((value) => !value)}
          className={zoom ? 'max-w-none cursor-zoom-out' : 'mx-auto max-w-full cursor-zoom-in'} style={zoom ? { width: 2200 } : { maxHeight: 440 }} />
      </div>

      {page.status === 'reading' && <p className="mt-3 flex items-center gap-2 text-sm text-slate-600"><span className="spinner spinner-dark" /> AI đang đọc trang này…</p>}
      {page.status === 'wait' && <p className="mt-3 text-sm text-slate-600">Trang này chưa đọc.</p>}
      {page.status === 'error' && <div className="error-banner mt-3" role="alert">{page.error || 'AI chưa đọc được trang này.'}</div>}
      {page.status === 'done' && data && page.specKey === specKey && (
        <div className="mt-3 space-y-3">
          {own.length > 0 ? (
            <div className="space-y-0.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {own.map((problem, index) => <div key={index} className="flex items-start gap-1.5"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {problem.text}</div>)}
              {data.uncertain.length > 0 && <button className="button button-secondary mt-1 text-xs" type="button" onClick={() => onChange(page.id, { ...data, uncertain: [] })}><Check size={13} /> Đã so với ảnh, các ô không chắc đều đúng</button>}
            </div>
          ) : <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-800">Các phép kiểm tra tự động (tiền, độ dài số căn cước…) không thấy lỗi. Web không tự kiểm được tên, địa chỉ, từng số điện thoại: vẫn so các ô này với ảnh.</div>}
          {spec.fields.length > 0 && (
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
              {spec.fields.map((field) => (
                <label key={field.key} className="text-xs text-slate-600">{shortLabel(field.label)}
                  <input className={box(`f.${field.key}`)} value={data.fields[field.key] ?? ''} onChange={(event) => setField(field.key, event.target.value)} />
                </label>
              ))}
            </div>
          )}
          {spec.items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" style={{ minWidth: spec.items.length * 125 }}>
                <thead><tr className="text-left text-xs text-slate-600">{spec.items.map((field) => <th key={field.key} className="px-1 py-1 font-semibold">{shortLabel(field.label)}</th>)}<th style={{ width: 34 }} /></tr></thead>
                <tbody>
                  {data.items.map((item, row) => (
                    <tr key={row}>
                      {spec.items.map((field) => (
                        <td key={field.key} className="px-1 py-0.5"><input aria-label={`${shortLabel(field.label)} dòng ${row + 1}`} title={item[field.key] ?? ''} className={`${box(`i.${row}.${field.key}`)} ${field.type === 'number' ? 'text-right' : ''}`} value={item[field.key] ?? ''} onChange={(event) => setCell(row, field.key, event.target.value)} /></td>
                      ))}
                      <td><button className="icon-button" type="button" title="Xóa dòng này" onClick={() => removeRow(row)}><X size={14} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button className="button button-ghost mt-1 text-sm" type="button" onClick={addRow}><Plus size={14} /> Thêm dòng</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Mẫu lập từ ảnh: các thông tin / cột AI đề xuất kèm giá trị đọc thử trên phiếu mẫu. */
export function ScanSample({ rule, read }: { rule: DocRule; read?: { fields: Record<string, string>; items: Record<string, string>[] } }) {
  if (!read) return <p className="muted text-sm">Bấm "Nhờ AI đọc phiếu mẫu" để AI nhìn ảnh, lập mẫu và đọc thử.</p>;
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {rule.fields.map((field) => <Fragment key={field.key}><span className="text-slate-500">{field.label}</span><span>{read.fields[field.key] || <i className="text-slate-400">trống</i>}</span></Fragment>)}
      </div>
      {rule.items && (
        <div className="table-scroll">
          <table className="transaction-table text-xs">
            <thead><tr>{rule.items.fields.map((field) => <th key={field.key}>{field.label}</th>)}</tr></thead>
            <tbody>
              {read.items.length === 0 && <tr><td className="empty-table" colSpan={rule.items.fields.length}>AI không thấy dòng nào đã điền.</td></tr>}
              {read.items.map((item, row) => <tr key={row}>{rule.items!.fields.map((field) => <td key={field.key}>{item[field.key] || ''}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-slate-600">Cột trong Excel: {rule.sheets.map((sheet) => sheet.columns.map((column) => column.header).join(' · ')).join(' / ')}</p>
    </div>
  );
}
