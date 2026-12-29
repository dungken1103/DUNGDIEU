import { useMemo, useState } from 'react';
import { ArrowDownToLine, FolderUp, Trash2, Upload, X } from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { SheetTable } from '../common/SheetTable';
import { api, downloadFile, errorMessage } from '../../lib/core/api';
import { confirmDialog } from '../../lib/ui/confirm';
import { pickedFromDrop } from '../../lib/stock/dropFiles';
import { compareInvoices, explain, guessDirection, guessMapping, hasBasis, readInvoices, type Basis, type Direction, type MatchedRow, type Mapping, type Rows } from '../../lib/compare/compare';

/** Một trang tính của một file = một nguồn để đối chiếu. */
interface Source { id: number; fileName: string; sheetName: string; rows: Rows; label: string; direction: Direction; use: boolean; mapping: Mapping }
type Filter = 'diff' | 'missing' | 'money' | 'date' | 'info' | 'same' | 'all';
type Field = Exclude<keyof Mapping, 'headerRow'>;

const DIRECTIONS: [Direction, string][] = [['sold', 'Bán ra'], ['purchase', 'Mua vào']];
const BASES: [Basis, string][] = [['total', 'Tổng thanh toán'], ['pretax', 'Tiền chưa thuế'], ['tax', 'Tiền thuế']];
const FIELDS: [Field, string][] = [
  ['series', 'Ký hiệu'], ['number', 'Số hóa đơn'], ['date', 'Ngày'], ['total', 'Tổng thanh toán'], ['pretax', 'Tiền chưa thuế / PS Có'],
  ['tax', 'Tiền thuế'], ['minus', 'Trừ đi (PS Nợ)'], ['name', 'Tên đối tượng'], ['taxCode', 'MST đối tượng'], ['status', 'Trạng thái'], ['rate', 'Tỷ giá'], ['fee', 'Tiền phí'],
];
const MAX_SHOWN = 1000;
const money = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const signed = (value: number) => `${value > 0 ? '+' : ''}${money.format(value)}`;
let sourceSeq = 0;

/** Đối chiếu danh sách hóa đơn cổng thuế với bảng kê / sổ của phần mềm: hóa đơn nào làm lệch số. */
export function ComparePage({ onHome }: { onHome: () => void }) {
  const [sources, setSources] = useState<Source[]>([]);
  const [direction, setDirection] = useState<Direction>('sold');
  const [chosenBasis, setBasis] = useState<Basis>('total');
  const [goc, setGoc] = useState<Record<Direction, number>>({ sold: 0, purchase: 0 });
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<Filter>('diff');
  const [checkDate, setCheckDate] = useState(true);
  const [tolerance, setTolerance] = useState('10');
  const [query, setQuery] = useState('');
  /** Lý do người dùng tự sửa, theo dòng; không sửa thì dùng lý do tự đoán. */
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  const patch = (id: number, next: Partial<Source>) => setSources((current) => current.map((source) => (source.id === id ? { ...source, ...next } : source)));

  const clearAll = async () => {
    if (!(await confirmDialog({ title: 'Xóa hết file', message: 'Bỏ hết các file đã đưa vào và các lý do đã ghi?', confirmText: 'Xóa hết', danger: true }))) return;
    setSources([]); setNotes({}); setGoc({ sold: 0, purchase: 0 }); setError('');
  };

  const load = async (picked: File[]) => {
    // Chọn cả thư mục: chỉ lấy file Excel / CSV (kể cả thư mục con), bỏ file tạm "~$…" Excel tạo khi đang mở file.
    const files = picked.filter((file) => /\.(xlsx|xls|csv)$/i.test(file.name) && !file.name.startsWith('~$'));
    if (!files.length) {
      setError(picked.length ? 'Không có file Excel / CSV nào trong các file vừa chọn.' : '');
      return;
    }
    setBusy(true);
    setError('');
    const added: Source[] = [];
    const failed: string[] = [];
    for (const file of files) {
      try {
        const form = new FormData();
        form.append('file', file);
        const { data } = await api.post<{ sheets: { name: string; rows: Rows }[] }>('/compare/parse', form);
        for (const sheet of data.sheets) {
          const way = guessDirection(sheet.name, sheet.rows, file.name);
          const mapping = guessMapping(sheet.rows, way);
          const use = mapping.number >= 0 && (mapping.total >= 0 || mapping.pretax >= 0);
          // Tên trang chung chung ("Báo cáo", "Sheet1") hoặc trùng nhau thì lấy tên file.
          const fileLabel = file.name.replace(/\.[^.]+$/, '');
          const generic = /^(báo cáo|sheet ?\d*)$/i.test(sheet.name.normalize('NFC'));
          let label = generic ? fileLabel : sheet.name;
          if ([...sources, ...added].some((item) => item.label === label)) label = `${sheet.name} (${fileLabel})`;
          added.push({ id: ++sourceSeq, fileName: file.name, sheetName: sheet.name, rows: sheet.rows, label, direction: way, use, mapping });
        }
      } catch (requestError) {
        failed.push(`${file.name}: ${await errorMessage(requestError, 'Không đọc được tệp.')}`);
      }
    }
    setSources((current) => [...current, ...added]);
    if (failed.length) setError(failed.join(' · '));
    setBusy(false);
  };

  const inDirection = useMemo(() => sources.filter((source) => source.direction === direction && source.use), [sources, direction]);
  // Sổ chi tiết 511 chỉ có doanh thu chưa thuế → có nó thì mọi nguồn so theo tiền chưa thuế.
  const ledger = inDirection.some((source) => source.mapping.minus >= 0);
  const basis: Basis = ledger ? 'pretax' : chosenBasis;
  /** Nguồn gốc: người dùng chọn; chưa chọn thì file cổng thuế "mới", rồi tới nguồn đầu tiên. */
  const ready = useMemo(() => {
    const usable = inDirection.filter((source) => hasBasis(source.mapping, basis));
    const base = usable.find((source) => source.id === goc[direction])
      || usable.find((source) => /mới|moi/i.test(`${source.fileName} ${source.sheetName}`.normalize('NFC'))) || usable[0];
    return base ? [base, ...usable.filter((source) => source !== base)] : [];
  }, [inDirection, basis, goc, direction]);
  const reads = useMemo(() => ready.map((source) => readInvoices(source.rows, source.mapping, basis)), [ready, basis]);
  const totals = reads.map((read) => read.invoices.reduce((sum, item) => sum + item.amount, 0));
  const names = ready.map((source) => source.label);
  const allowed = Math.max(0, Number(tolerance) || 0);
  const rows = useMemo(() => (ready.length >= 2
    ? compareInvoices(reads.map((read) => read.invoices), allowed).sort((a, b) => b.impact - a.impact || a.key - b.key)
    : []), [ready, reads, allowed]);

  const reasons = useMemo(() => {
    const orphans = reads.map((read) => read.orphans);
    return new Map(rows.map((row) => [row.key, explain(row, rows, ready.map((source) => source.label), orphans, allowed, checkDate)]));
  }, [rows, reads, ready, allowed, checkDate]);
  const noteKey = (row: MatchedRow) => [direction, row.series, row.number, row.cells.find(Boolean)!.date].join('|');
  const reason = (row: MatchedRow) => notes[noteKey(row)] ?? reasons.get(row.key) ?? '';
  const isDate = (row: MatchedRow) => checkDate && row.dateDiff;
  // Khác ký hiệu / MST không làm lệch số → để ở mục "Cần xem", không tính là chỗ lệch.
  const differs = (row: MatchedRow) => row.missing.length > 0 || row.moneyDiff || isDate(row);
  const tests: Record<Filter, (row: MatchedRow) => boolean> = {
    diff: differs, missing: (row) => row.missing.length > 0, money: (row) => row.moneyDiff, date: isDate,
    info: (row) => row.taxDiff || row.seriesDiff || !!row.status, same: (row) => !differs(row), all: () => true,
  };
  const words = query.trim().toLowerCase();
  const shown = rows.filter(tests[filter]).filter((row) => !words || `${row.series} ${row.number} ${row.name} ${reason(row)}`.toLowerCase().includes(words));

  const result = (row: MatchedRow) => {
    const parts: string[] = [];
    if (row.missing.length) parts.push(`Thiếu ở: ${row.missing.map((index) => names[index]).join(', ')}`);
    if (row.moneyDiff) parts.push('Lệch tiền');
    if (isDate(row)) parts.push('Lệch ngày');
    if (row.seriesDiff) parts.push(`Khác ký hiệu (${[...new Set(row.cells.flatMap((cell) => (cell?.series ? [cell.series] : [])))].join(' / ')})`);
    if (row.taxDiff) parts.push('Khác MST');
    if (row.status) parts.push(`Trên cổng: ${row.status}`);
    return parts.join(' · ') || 'Khớp';
  };

  /** Chênh của một nguồn so với gốc, tách theo nguyên nhân (cộng lại bằng tổng chênh). */
  const breakdown = (index: number) => {
    const parts = { missing: 0, extra: 0, amount: 0, missingCount: 0, extraCount: 0, amountCount: 0 };
    for (const row of rows) {
      const base = row.cells[0];
      const cell = row.cells[index];
      const diff = (cell?.amount ?? 0) - (base?.amount ?? 0);
      if (!diff) continue;
      const kind = !cell ? 'missing' : !base ? 'extra' : 'amount';
      parts[kind] += diff;
      parts[`${kind}Count`] += 1;
    }
    return parts;
  };

  const download = async () => {
    setError('');
    const columns = [
      { key: 'series', header: 'Ký hiệu', width: 12 }, { key: 'number', header: 'Số hóa đơn', width: 16 }, { key: 'name', header: 'Đối tượng', width: 45 },
      ...names.flatMap((name, index) => [
        { key: `date${index}`, header: `Ngày - ${name}`, type: 'date', width: 18 },
        { key: `amount${index}`, header: `${name}`, type: 'number', width: 22 },
      ]),
      { key: 'impact', header: 'Chênh so với gốc', type: 'number', width: 20 },
      { key: 'result', header: 'Kết quả', width: 60 },
      { key: 'reason', header: 'Lý do sai', width: 100, wrap: true },
    ];
    const data = shown.map((row) => ({
      series: row.series, number: row.number, name: row.name, impact: row.impact, result: result(row), reason: reason(row),
      ...Object.fromEntries(row.cells.flatMap((cell, index) => [[`date${index}`, cell?.date ?? ''], [`amount${index}`, cell?.amount ?? null]])),
    }));
    try {
      const fileName = `Doi_chieu_hoa_don_${direction === 'sold' ? 'ban_ra' : 'mua_vao'}.xlsx`;
      await downloadFile('/export/rows', { rows: data, columns, sheetName: 'Đối chiếu', fileName }, fileName);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được file.'));
    }
  };

  const filters: [Filter, string][] = [['diff', 'Tất cả chỗ lệch'], ['missing', 'Thiếu hóa đơn'], ['money', 'Lệch tiền'], ...(checkDate ? [['date', 'Lệch ngày'] as [Filter, string]] : []),
    ['info', 'Cần xem (ký hiệu, MST, trạng thái)'], ['same', 'Khớp'], ['all', 'Tất cả']];

  return (
    <main className="min-h-screen pb-12">
      <PageHeader title="So sánh file hóa đơn" onHome={onHome} />

      <div className="page-wide space-y-4 pt-4">
        <section className="card">
          <h2 className="text-lg font-bold text-slate-900">Chọn file cần đối chiếu</h2>
          <p className="muted mt-1 text-sm">Đưa mọi file (hoặc cả thư mục) vào một lượt: danh sách hóa đơn trên cổng thuế, bảng kê mua vào / bán ra MISA, sổ chi tiết 511. Mỗi trang tính thành một nguồn, tự chia Bán ra / Mua vào.</p>
          <div
            className={`mt-3 flex flex-wrap items-center justify-center gap-2 rounded-xl border-2 border-dashed p-5 ${dragging ? 'border-teal-500 bg-teal-50' : 'border-slate-300'}`}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => { event.preventDefault(); setDragging(false); if (!busy) void pickedFromDrop(event.dataTransfer).then((picked) => load(picked.map((item) => item.file))); }}
          >
            <span className="text-sm text-slate-600">Kéo thả file Excel / CSV hoặc cả thư mục vào đây, hoặc</span>
            <label className={`button button-primary cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}>
              {busy ? <span className="spinner" /> : <Upload size={15} />} Thêm file
              <input type="file" multiple accept=".xlsx,.xls,.csv" className="sr-only" onChange={(event) => { void load(Array.from(event.target.files || [])); event.target.value = ''; }} />
            </label>
            <label className={`button button-secondary cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`} title="Lấy mọi file Excel / CSV trong thư mục (kể cả thư mục con)">
              <FolderUp size={15} /> Thêm thư mục
              <input type="file" multiple className="sr-only" {...{ webkitdirectory: '' }} onChange={(event) => { void load(Array.from(event.target.files || [])); event.target.value = ''; }} />
            </label>
            {sources.length > 0 && <button className="button button-ghost" disabled={busy} onClick={() => void clearAll()} type="button"><Trash2 size={14} /> Xóa hết</button>}
          </div>
          {error && <div className="error-banner mt-3">{error}</div>}
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {sources.map((source) => {
              const headers = source.rows[source.mapping.headerRow] || [];
              return (
                <div key={source.id} className={`rounded-lg border border-slate-200 p-3 ${source.use ? '' : 'opacity-60'}`}>
                  <div className="flex items-center gap-2">
                    <input type="checkbox" checked={source.use} onChange={(event) => patch(source.id, { use: event.target.checked })} aria-label={`Đối chiếu nguồn ${source.label}`} />
                    <input className="min-w-0 flex-1 bg-transparent font-semibold text-slate-800" value={source.label} onChange={(event) => patch(source.id, { label: event.target.value })} aria-label="Tên nguồn" />
                    <button className="icon-button" title="Bỏ nguồn này" type="button" onClick={() => setSources((current) => current.filter((item) => item.id !== source.id))}><X size={14} /></button>
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-500" title={source.fileName}>{source.fileName} · trang "{source.sheetName}"</div>
                  <div className="mt-2 flex items-center gap-2 text-xs">
                    <select className="cell-select w-28" value={source.direction} aria-label="Loại hóa đơn" onChange={(event) => { const way = event.target.value as Direction; patch(source.id, { direction: way, mapping: guessMapping(source.rows, way) }); }}>
                      {DIRECTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select>
                    {source.mapping.number < 0 && <span className="font-semibold text-amber-700">Chọn cột Số hóa đơn</span>}
                    {source.mapping.minus >= 0 && <span className="badge badge-info">Sổ chi tiết</span>}
                  </div>
                  <details className="mt-2 text-xs text-slate-600">
                    <summary className="cursor-pointer text-teal-700">Cột đã nhận</summary>
                    <div className="mt-2 space-y-1">
                      <label className="flex items-center justify-between gap-2">Dòng tiêu đề
                        <input className="text-input h-7 w-44" type="number" min={1} value={source.mapping.headerRow + 1} onChange={(event) => patch(source.id, { mapping: { ...source.mapping, headerRow: Math.max(0, Number(event.target.value) - 1) } })} />
                      </label>
                      {FIELDS.map(([key, label]) => (
                        <label key={key} className="flex items-center justify-between gap-2">{label}
                          <select className="cell-select w-44" value={source.mapping[key]} onChange={(event) => patch(source.id, { mapping: { ...source.mapping, [key]: Number(event.target.value) } })}>
                            <option value={-1}>(không dùng)</option>
                            {headers.map((header, at) => (String(header).trim() ? <option key={at} value={at}>{String(header)}</option> : null))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </details>
                </div>
              );
            })}
          </div>
        </section>

        {sources.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="tab-switch pill-tabs" role="tablist">
              {DIRECTIONS.map(([id, label]) => (
                <button key={id} role="tab" aria-selected={direction === id} className={direction === id ? 'tab-active' : ''} onClick={() => setDirection(id)} type="button">
                  {label} ({sources.filter((source) => source.use && source.direction === id).length} nguồn)
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-sm text-slate-700">So theo
              <select className="cell-select w-44" value={basis} disabled={ledger} onChange={(event) => setBasis(event.target.value as Basis)}>
                {BASES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              {ledger && <span className="text-xs text-slate-500">(có sổ chi tiết nên so tiền chưa thuế)</span>}
            </label>
          </div>
        )}
        {sources.length > 0 && ready.length < 2 && <p className="muted text-sm">Cần ít nhất 2 nguồn {direction === 'sold' ? 'bán ra' : 'mua vào'} có cột đang so.</p>}

        {ready.length >= 2 && (
          <section className="card overflow-x-auto">
            <h3 className="font-bold text-slate-900">Tổng hợp — chênh bao nhiêu và do đâu</h3>
            <SheetTable sheet="compare-sum" className="recon-table">
              <thead><tr><th className="!text-left">Nguồn</th><th>Số hóa đơn</th><th>Tổng tiền</th><th>Chênh so với gốc</th><th>Do thiếu hóa đơn</th><th>Do thừa hóa đơn</th><th>Do ghi khác số tiền</th><th>Gốc</th></tr></thead>
              <tbody>
                {ready.map((source, index) => {
                  const parts = index ? breakdown(index) : null;
                  const cell = (value: number, count: number) => (parts && count ? `${signed(value)} (${count} HĐ)` : '—');
                  return (
                    <tr key={source.id}>
                      <td className="!text-left">{names[index]}</td>
                      <td>{reads[index].invoices.length.toLocaleString('vi-VN')}</td>
                      <td>{money.format(totals[index])}</td>
                      <td className={parts && Math.abs(totals[index] - totals[0]) > allowed ? '!text-rose-700 font-bold' : ''}>{parts ? signed(totals[index] - totals[0]) : 'gốc'}</td>
                      <td>{cell(parts?.missing ?? 0, parts?.missingCount ?? 0)}</td>
                      <td>{cell(parts?.extra ?? 0, parts?.extraCount ?? 0)}</td>
                      <td>{cell(parts?.amount ?? 0, parts?.amountCount ?? 0)}</td>
                      <td><input type="radio" name="goc" checked={index === 0} onChange={() => setGoc((current) => ({ ...current, [direction]: source.id }))} aria-label={`Lấy ${names[index]} làm gốc`} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </SheetTable>
            {reads.map((read, index) => read.orphans.length > 0 && (
              <details key={ready[index].id} className="mt-2 text-sm text-amber-800">
                <summary className="cursor-pointer">{names[index]}: {read.orphans.length} dòng không ghi số hóa đơn, tổng {money.format(read.orphans.reduce((sum, item) => sum + item.amount, 0))} đ (không tính trong bảng trên)</summary>
                <ul className="mt-1 max-h-56 list-disc overflow-auto pl-5 text-xs">
                  {read.orphans.map((item, at) => <li key={at}>{item.date} · {money.format(item.amount)} đ · {item.text}</li>)}
                </ul>
              </details>
            ))}
          </section>
        )}

        {ready.length >= 2 && (
          <section className="card overflow-hidden p-0">
            <div className="flex flex-wrap items-center gap-2 p-4">
              {filters.map(([id, label]) => (
                <button key={id} className={`filter-chip ${filter === id ? 'filter-chip-active' : ''}`} onClick={() => setFilter(id)} type="button">{label} ({rows.filter(tests[id]).length})</button>
              ))}
              <input className="text-input w-56" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm số hóa đơn, tên…" />
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={checkDate} onChange={(event) => { setCheckDate(event.target.checked); if (filter === 'date') setFilter('diff'); }} /> Báo lệch ngày
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">Bỏ qua chênh ≤
                <input className="text-input h-8 w-20 text-right" value={tolerance} onChange={(event) => setTolerance(event.target.value)} /> đ
              </label>
              <button className="button button-primary ml-auto" disabled={!shown.length} onClick={() => void download()} type="button"><ArrowDownToLine size={15} /> Tải Excel ({shown.length})</button>
            </div>
            <div className="table-scroll">
              <SheetTable sheet="compare" className="transaction-table">
                <thead>
                  <tr>
                    <th>Ký hiệu</th><th>Số hóa đơn</th><th>Đối tượng</th>
                    {ready.flatMap((source, index) => [<th key={`d${source.id}`}>Ngày · {names[index]}</th>, <th key={`t${source.id}`} className="text-right">Tiền · {names[index]}</th>])}
                    <th className="text-right">Chênh</th><th>Kết quả</th><th>Lý do sai</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, MAX_SHOWN).map((row) => {
                    const first = row.cells.find(Boolean)!;
                    return (
                      <tr key={row.key}>
                        <td className="whitespace-nowrap">{row.series}</td>
                        <td className="font-medium">{row.number}</td>
                        <td className="max-w-64">{row.name}</td>
                        {row.cells.flatMap((cell, index) => (cell ? [
                          <td key={`d${index}`} className={`whitespace-nowrap ${checkDate && cell.date && first.date && cell.date !== first.date ? '!bg-amber-100 font-semibold' : ''}`}>{cell.date}</td>,
                          <td key={`t${index}`} className={`whitespace-nowrap text-right ${Math.abs(cell.amount - first.amount) > allowed ? '!bg-rose-100 font-semibold text-rose-700' : ''}`}>{money.format(cell.amount)}</td>,
                        ] : [
                          <td key={`d${index}`} className="!bg-slate-100 text-slate-400">—</td>,
                          <td key={`t${index}`} className="!bg-slate-100 text-right text-slate-400">không có</td>,
                        ]))}
                        <td className="whitespace-nowrap text-right">{row.impact > allowed ? money.format(row.impact) : ''}</td>
                        <td className={differs(row) ? 'text-rose-700' : row.seriesDiff || row.taxDiff ? 'text-amber-700' : 'text-emerald-700'}>{result(row)}</td>
                        <td style={{ minWidth: '30rem' }}>
                          <textarea className="w-full resize-y bg-transparent leading-snug" rows={Math.min(8, Math.max(2, Math.ceil(reason(row).length / 75)))} value={reason(row)} aria-label={`Lý do sai hóa đơn ${row.number}`}
                            onChange={(event) => setNotes((current) => ({ ...current, [noteKey(row)]: event.target.value }))} />
                        </td>
                      </tr>
                    );
                  })}
                  {!shown.length && <tr><td className="empty-table" colSpan={6 + ready.length * 2}>{filter === 'diff' && !query ? 'Các nguồn khớp nhau, không có chỗ lệch.' : 'Không có hóa đơn nào.'}</td></tr>}
                </tbody>
              </SheetTable>
            </div>
            {shown.length > MAX_SHOWN && <div className="table-footer">Hiện {MAX_SHOWN} dòng đầu / {shown.length.toLocaleString('vi-VN')} — tải Excel để xem đủ.</div>}
          </section>
        )}
      </div>
    </main>
  );
}
