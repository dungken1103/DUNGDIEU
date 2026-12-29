import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Download, Trash2, X } from 'lucide-react';
import { downloadFile, errorMessage } from '../../lib/core/api';
import { confirmDialog } from '../../lib/ui/confirm';
import { copyText } from '../../lib/ui/copyText';
import { type DocGroup, type DocResult, type DocRule, buildDocSheets, cleanDocRule, groupDocs, orderDocs, readDoc, showCell } from '../../lib/stock/docRule';
import type { PdfDoc } from '../../lib/stock/stockIssue';
import { SheetTable } from '../common/SheetTable';

/** Giao diện cho mẫu đọc TỔNG QUÁT (giấy tờ bất kỳ + Excel nhiều sheet), dùng trong StockIssuePage. */

const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function WarningList({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null;
  return <>{warnings.map((warning, index) => <div key={index} className="flex items-start gap-1 text-xs text-amber-700"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {warning}</div>)}</>;
}

/** Tóm tắt + sửa JSON của mẫu tổng quát (người rành có thể sửa regex / cột trực tiếp). */
export function DocRuleEditor({ rule, onChange, disabled }: { rule: DocRule; onChange: (rule: DocRule) => void; disabled?: boolean }) {
  const [text, setText] = useState(() => JSON.stringify(rule, null, 2));
  const [error, setError] = useState('');
  useEffect(() => { setText(JSON.stringify(rule, null, 2)); setError(''); }, [rule]);
  const apply = () => {
    try {
      onChange(cleanDocRule({ ...JSON.parse(text), kind: 'doc' }));
      setError('');
    } catch {
      setError('JSON bị lỗi cú pháp — chưa áp dụng.');
    }
  };
  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-lg bg-slate-50 p-3">
        <div className="font-semibold text-slate-800">{rule.name || 'Mẫu đọc tổng quát'}</div>
        <div className="mt-1 text-slate-600">
          Lấy {rule.fields.length} thông tin: {rule.fields.map((field) => field.label).join(', ')}.
        </div>
        {rule.items && <div className="text-slate-600">Dòng chi tiết: {rule.items.fields.map((field) => field.label).join(', ')}{rule.items.emit ? ' (dòng cha – con)' : ''}.</div>}
        {rule.skip.length > 0 && <div className="text-slate-600">Bỏ qua file: {rule.skip.map((item) => item.reason).join('; ')}.</div>}
        {rule.checks.length > 0 && <div className="text-slate-600">Đối chiếu: {rule.checks.map((check) => `tổng ${check.item} = ${check.field}`).join('; ')}.</div>}
        <div className="mt-1 text-slate-600">
          Excel: {rule.sheets.map((sheet) => `sheet "${sheet.name}" (${sheet.columns.length} cột, ${sheet.rows === 'item' ? 'mỗi dòng chi tiết một dòng' : 'mỗi file một dòng'})`).join(' · ')}
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-slate-600">Sửa chi tiết mẫu (JSON — dành cho người rành biểu thức chính quy)</summary>
        <textarea className="text-input mt-2 h-96 w-full py-2 font-mono text-xs" value={text} disabled={disabled} spellCheck={false} onChange={(event) => setText(event.target.value)} />
        <div className="mt-1 flex items-center gap-2">
          <button className="button button-secondary text-sm" type="button" disabled={disabled} onClick={apply}>Áp dụng</button>
          {error && <span className="text-xs text-red-600">{error}</span>}
        </div>
      </details>
    </div>
  );
}

/** Bảng xem trước một sheet (tối đa `limit` dòng). */
function SheetPreview({ sheet, limit = 30 }: { sheet: ReturnType<typeof buildDocSheets>[number]; limit?: number }) {
  return (
    <div className="mb-4">
      <div className="mb-1 text-xs font-semibold text-slate-700">Sheet "{sheet.name}" · {sheet.rows.length} dòng{sheet.subtitle ? ` · ${sheet.subtitle}` : ''}</div>
      <div className="table-scroll">
        <SheetTable sheet="doc-rule-sheet" className="transaction-table text-xs">
          <thead><tr>{sheet.columns.map((column, index) => <th key={index} className="whitespace-nowrap">{column.header}</th>)}</tr></thead>
          <tbody>
            {sheet.rows.slice(0, limit).map((row, rowIndex) => (
              <tr key={rowIndex}>{row.map((cell, index) => <td key={index} className={typeof cell === 'number' ? 'text-right' : ''}>{showCell(cell)}</td>)}</tr>
            ))}
            {sheet.rows.length > limit && <tr><td colSpan={sheet.columns.length} className="text-center text-slate-400">… còn {sheet.rows.length - limit} dòng</td></tr>}
          </tbody>
        </SheetTable>
      </div>
    </div>
  );
}

/** Xem thử mẫu tổng quát trên PDF mẫu + các chỗ lệch so với Excel mẫu. */
export function DocPreview({ doc, rule, problems }: { doc: PdfDoc | null; rule: DocRule; problems: string[] }) {
  const result = useMemo(() => (doc ? readDoc(doc, rule) : null), [doc, rule]);
  const [copied, setCopied] = useState('');
  useEffect(() => setCopied(''), [problems]);
  const sheets = useMemo(() => (result && !result.skipped ? buildDocSheets([result], rule) : []), [result, rule]);
  if (!doc || !result) return <p className="muted text-sm">Chọn 1 PDF mẫu để xem thử mẫu đọc.</p>;
  return (
    <div className="space-y-3">
      {problems.length > 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <div className="mb-1 font-semibold">Còn {problems.length} chỗ chưa khớp Excel mẫu (xem lại trước khi lưu; khác do người gõ tay Excel thì bỏ qua được):</div>
          <ul className="list-disc space-y-0.5 pl-4">{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
          <button className="button button-ghost mt-2 text-xs" type="button" title="Dùng khi lập mẫu bằng Gemini của bạn: dán vào cùng cuộc trò chuyện để Gemini sửa"
            onClick={() => void copyText(`Chạy thử mẫu đọc bạn vừa trả trên chính PDF mẫu bị các lỗi sau. Hãy sửa và trả lại TOÀN BỘ khối JSON mẫu đọc (không giải thích):\n- ${problems.join('\n- ')}\n\nMẫu hiện tại:\n${JSON.stringify(rule)}`).then((ok) => setCopied(ok ? 'Đã chép, dán vào Gemini.' : 'Trình duyệt không cho chép, hãy bôi đen danh sách trên rồi chép tay.'))}>
            Chép danh sách lệch cho Gemini sửa
          </button>
          {copied && <span className="ml-2">{copied}</span>}
        </div>
      ) : (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-800">Kết quả đọc PDF mẫu khớp Excel mẫu.</div>
      )}
      {result.skipped && <div className="text-sm text-amber-700">PDF mẫu bị bỏ qua: {result.skipped}</div>}
      <WarningList warnings={result.warnings} />
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        {rule.fields.map((field) => (
          <Fragment key={field.key}><span className="text-slate-500">{field.label}</span><span>{showCell(result.fields[field.key] ?? null) || <i className="text-red-600">không tìm thấy</i>}</span></Fragment>
        ))}
      </div>
      {sheets.map((sheet) => <SheetPreview key={sheet.name} sheet={sheet} limit={15} />)}
    </div>
  );
}

/** Khóa của một file: thư mục + tên (hai thư mục con có thể có file trùng tên). */
export const docId = (item: { folder?: string; file?: string; name?: string }) => `${item.folder || ''}/${item.file ?? item.name ?? ''}`;

/** Bước 3 cho mẫu tổng quát: danh sách file (chia nhóm), cảnh báo, xem trước sheet, tải Excel (nhiều nhóm → .zip). */
export function DocResults({ docs, scans, fileCount, rule, companyName, onClear, reading, onGroupBy }: {
  docs: PdfDoc[];
  /** Kết quả các trang ảnh chụp AI đã đọc. */
  scans: DocResult[]; fileCount: number; rule: DocRule; companyName: string; onClear: () => void; reading: boolean;
  /** Lưu lựa chọn "Tách Excel theo" vào mẫu của công ty (chỉ quản lý); không có thì chỉ đổi tạm. */
  onGroupBy?: (groupBy: string) => Promise<void>;
}) {
  const [view, setView] = useState<'all' | 'warn' | 'skip' | 'sheets'>('all');
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [groupBy, setGroupBy] = useState(rule.groupBy || 'folder');
  const [groupKey, setGroupKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Chỉ đổi cách tách nhóm (groupBy) thì không coi là đổi mẫu: giữ các file đã bỏ / đã mở.
  const ruleKey = useMemo(() => JSON.stringify({ ...rule, groupBy: undefined }), [rule]);
  useEffect(() => { setRemoved(new Set()); setExpanded(new Set()); }, [ruleKey]);
  useEffect(() => { setGroupBy(rule.groupBy || 'folder'); }, [rule.groupBy]);
  /** Kết quả đọc từng file (file đọc dần vào thì không đọc lại các file trước). */
  const cache = useMemo(() => new WeakMap<PdfDoc, DocResult>(), [ruleKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const ordered = useMemo(() => orderDocs([...docs.map((doc) => {
    let result = cache.get(doc);
    if (!result) { result = readDoc(doc, rule); cache.set(doc, result); }
    return result;
  }), ...scans], rule), [docs, scans, rule, cache]);
  const allResults = useMemo(() => ordered.results.filter((result) => !removed.has(docId(result))), [ordered, removed]);
  const groups = useMemo(() => groupDocs(allResults, { groupBy }), [allResults, groupBy]);
  const skippedGroups = useMemo(() => groupDocs(ordered.skipped, { groupBy }), [ordered, groupBy]);
  const group = groups.find((item) => item.key === groupKey);
  useEffect(() => { if (groupKey && !groups.some((item) => item.key === groupKey)) setGroupKey(''); }, [groups, groupKey]);
  const results = group ? group.results : allResults;
  const skippedHere = groupKey ? skippedGroups.find((item) => item.key === groupKey)?.results ?? [] : ordered.skipped;
  const warned = results.filter((result) => result.warnings.length);
  // Xem trước: đúng file Excel của nhóm đang chọn (chưa chọn nhóm → nhóm đầu).
  const previewGroup = group ?? groups[0];
  const sheets = useMemo(() => (previewGroup ? buildDocSheets(previewGroup.results, rule) : []), [previewGroup, rule]);
  const shown: DocResult[] = view === 'warn' ? warned : view === 'skip' ? skippedHere : results;
  const dateKey = rule.fields.find((field) => field.type === 'date')?.key;
  const main = rule.required.slice(0, 3);
  const split = groups.length > 1;
  const toggle = (set: Set<string>, key: string) => { const next = new Set(set); if (next.has(key)) next.delete(key); else next.add(key); return next; };

  const period = (list: DocResult[]) => {
    const months = dateKey ? [...new Set(list.map((result) => { const value = result.fields[dateKey]; return value && typeof value === 'object' ? value.date.slice(0, 7) : ''; }).filter(Boolean))] : [];
    return months.length === 1 ? `_T${months[0].slice(5)}-${months[0].slice(0, 4)}` : '';
  };
  const fileName = (label: string, list: DocResult[], extension = '.xlsx') =>
    `${plain(rule.name || 'Tong_hop').slice(0, 40)}_${plain(label || companyName || 'cong_ty').slice(0, 50)}${period(list)}${extension}`;

  /** Tải một nhóm (1 file Excel) hoặc mọi nhóm (mỗi nhóm một file, gói .zip). */
  const exportExcel = async (only?: DocGroup) => {
    const chosen = only ? [only] : groups;
    const files = chosen.filter((item) => item.results.length);
    if (!files.length) return;
    const warnCount = files.reduce((sum, item) => sum + item.results.filter((result) => result.warnings.length).length, 0);
    if (warnCount && !(await confirmDialog({ message: `Còn ${warnCount} file có cảnh báo (tab "Cần xem"). Vẫn xuất Excel?`, confirmText: 'Vẫn xuất' }))) return;
    setBusy(true); setError('');
    try {
      if (files.length === 1) {
        const name = fileName(split ? files[0].label : '', files[0].results);
        await downloadFile('/stock-issue/export-doc', { sheets: buildDocSheets(files[0].results, rule), fileName: name }, name);
      } else {
        const zipName = fileName('', allResults, '.zip');
        const payload = files.map((item) => ({ fileName: fileName(item.label, item.results), sheets: buildDocSheets(item.results, rule) }));
        await downloadFile('/stock-issue/export-doc', { files: payload, fileName: zipName }, zipName);
      }
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xuất được file Excel.'));
    } finally {
      setBusy(false);
    }
  };

  const changeGroupBy = async (value: string) => {
    setGroupBy(value); setGroupKey('');
    if (onGroupBy) {
      try { await onGroupBy(value); } catch (requestError) { setError(await errorMessage(requestError, 'Không lưu được cách tách Excel vào mẫu.')); }
    }
  };

  return (
    <section className="card">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">BƯỚC 3 · KIỂM TRA VÀ XUẤT EXCEL</p>
          <h2 className="mt-1 text-lg font-bold text-slate-900">{allResults.length} {scans.length ? 'giấy tờ' : 'file'}{split ? ` · ${groups.length} file Excel` : ''}{reading ? ' · đang đọc tiếp…' : ''}</h2>
          <p className="muted mt-1 text-sm">
            Từ {fileCount} file{scans.length ? `, trong đó ${scans.length} trang ảnh AI đọc` : ' PDF'}.
            {ordered.skipped.length > 0 && <b className="text-slate-600"> Bỏ qua {ordered.skipped.length} file ({[...new Set(ordered.skipped.map((item) => item.skipped))].join(', ')}).</b>}
            {ordered.duplicates.length > 0 && <b className="text-amber-700"> Bỏ {ordered.duplicates.length} file trùng.</b>}
            {allResults.some((result) => result.warnings.length) ? <b className="text-amber-700"> {allResults.filter((result) => result.warnings.length).length} file cần xem lại.</b> : ' Mọi file đọc đủ thông tin.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-sm text-slate-700" title={onGroupBy ? 'Lưu luôn vào mẫu của công ty' : 'Chỉ đổi lần này (quản lý mới lưu được vào mẫu)'}>
            Tách Excel theo
            <select className="text-input py-1 text-sm" value={groupBy} disabled={busy} onChange={(event) => void changeGroupBy(event.target.value)}>
              <option value="folder">Thư mục con</option>
              {rule.fields.map((field) => <option key={field.key} value={`f.${field.key}`}>{field.label}</option>)}
              <option value="none">Không tách (1 file)</option>
            </select>
          </label>
          <button className="button button-ghost" type="button" onClick={onClear} disabled={reading}><Trash2 size={14} /> Xóa hết file</button>
          {group && split && (
            <button className="button button-secondary" type="button" onClick={() => void exportExcel(group)} disabled={!group.results.length || reading || busy}>
              <Download size={15} /> Tải Excel "{group.label}"
            </button>
          )}
          <button className="button button-primary" type="button" onClick={() => void exportExcel()} disabled={!allResults.length || reading || busy}>
            {busy ? <span className="spinner" /> : <Download size={15} />} {split ? `Tải tất cả (${groups.length} file Excel, .zip)` : 'Tải Excel'}
          </button>
        </div>
      </div>
      {error && <div className="error-banner mt-3" role="alert">{error}</div>}
      {split && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button type="button" className={`rounded-full border px-3 py-1 text-sm ${groupKey === '' ? 'border-blue-300 bg-blue-50 font-semibold text-blue-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`} onClick={() => setGroupKey('')}>Tất cả nhóm ({allResults.length})</button>
          {groups.map((item) => {
            const warn = item.results.filter((result) => result.warnings.length).length;
            const skip = skippedGroups.find((other) => other.key === item.key)?.results.length ?? 0;
            return (
              <button key={item.key} type="button" className={`rounded-full border px-3 py-1 text-sm ${groupKey === item.key ? 'border-blue-300 bg-blue-50 font-semibold text-blue-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`} onClick={() => setGroupKey(item.key)} title={`${item.results.length} file vào Excel${skip ? `, ${skip} bỏ qua` : ''}${warn ? `, ${warn} cần xem` : ''}`}>
                {item.label} ({item.results.length}{skip ? `, ${skip} bỏ qua` : ''}){warn > 0 && <span className="text-amber-700"> · {warn} cần xem</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="mt-4 tab-switch pill-tabs" role="tablist">
        <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'tab-active' : ''} onClick={() => setView('all')} type="button">Tất cả ({results.length})</button>
        <button role="tab" aria-selected={view === 'warn'} className={view === 'warn' ? 'tab-active' : ''} onClick={() => setView('warn')} type="button">Cần xem ({warned.length})</button>
        {skippedHere.length > 0 && <button role="tab" aria-selected={view === 'skip'} className={view === 'skip' ? 'tab-active' : ''} onClick={() => setView('skip')} type="button">Bỏ qua ({skippedHere.length})</button>}
        <button role="tab" aria-selected={view === 'sheets'} className={view === 'sheets' ? 'tab-active' : ''} onClick={() => setView('sheets')} type="button">Xem trước Excel{split && previewGroup ? ` "${previewGroup.label}"` : ''}</button>
      </div>
      {view === 'sheets' ? (
        <div className="mt-3">
          {split && !group && <p className="muted mb-2 text-xs">Đang xem file Excel của nhóm "{previewGroup?.label}" — bấm tên nhóm ở trên để xem nhóm khác.</p>}
          {sheets.map((sheet) => <SheetPreview key={sheet.name} sheet={sheet} limit={50} />)}
        </div>
      ) : (
        <div className="table-scroll mt-3">
          <SheetTable sheet="doc-rule-list" className="transaction-table" style={{ minWidth: 900 }}>
            <thead>
              <tr>
                <th style={{ width: 34 }} /><th>STT</th>
                {main.map((key) => <th key={key}>{rule.fields.find((field) => field.key === key)?.label || key}</th>)}
                {rule.items && <th className="text-right">Số dòng</th>}
                <th>File</th><th>Ghi chú</th><th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && <tr><td className="empty-table" colSpan={6 + main.length}>Không có file nào.</td></tr>}
              {shown.map((result, index) => {
                const id = docId(result);
                const open = expanded.has(id);
                return (
                  <Fragment key={id}>
                    <tr className={result.warnings.length ? 'row-uncertain' : ''}>
                      <td><button className="icon-button" type="button" title={open ? 'Thu gọn' : 'Xem thông tin đọc được'} onClick={() => setExpanded((set) => toggle(set, id))}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                      <td className="text-slate-400">{index + 1}</td>
                      {main.map((key) => <td key={key} className="whitespace-nowrap">{showCell(result.fields[key] ?? null)}</td>)}
                      {rule.items && <td className="text-right">{result.items.length}</td>}
                      <td className="text-slate-500">{result.folder ? <span className="text-slate-400">{result.folder}/</span> : null}{result.file}</td>
                      <td>{result.skipped ? <span className="text-xs text-slate-500">{result.skipped}</span> : <WarningList warnings={result.warnings} />}</td>
                      <td>{!result.skipped && <button className="icon-button" type="button" title="Bỏ file này khỏi Excel" onClick={() => setRemoved((set) => toggle(set, id))}><X size={14} /></button>}</td>
                    </tr>
                    {open && (
                      <tr><td /><td colSpan={5 + main.length}>
                        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 py-1 text-xs">
                          {rule.fields.map((field) => <Fragment key={field.key}><span className="text-slate-500">{field.label}</span><span>{showCell(result.fields[field.key] ?? null)}</span></Fragment>)}
                        </div>
                        {rule.items && result.items.length > 0 && (
                          <SheetTable sheet="doc-rule-items" className="transaction-table mt-1 text-xs">
                            <thead><tr>{rule.items.fields.map((field) => <th key={field.key}>{field.label}</th>)}</tr></thead>
                            <tbody>{result.items.map((item, row) => <tr key={row}>{rule.items!.fields.map((field) => <td key={field.key}>{showCell(item[field.key] ?? null)}</td>)}</tr>)}</tbody>
                          </SheetTable>
                        )}
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </SheetTable>
        </div>
      )}
      {removed.size > 0 && <div className="mt-2 text-xs text-slate-500">Đã bỏ {removed.size} file khỏi Excel. <button className="link-button" type="button" onClick={() => setRemoved(new Set())}>Lấy lại</button></div>}
    </section>
  );
}
