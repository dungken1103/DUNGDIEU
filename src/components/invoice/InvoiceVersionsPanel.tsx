import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, ChevronDown, ChevronRight, GitCompare, History, LoaderCircle, Pencil, RotateCcw, ScrollText, Star, Trash2, X } from 'lucide-react';
import { downloadFile, errorMessage } from '../../lib/core/api';
import { formatMoney, matchesSearch } from '../../lib/core/text';
import { confirmDialog } from '../../lib/ui/confirm';
import {
  type InvoiceVersion, type VersionCompare, type VersionDiffItem, compareInvoiceVersions, deleteInvoiceVersion, listInvoiceVersions, updateInvoiceVersion,
} from '../../lib/invoice/invoiceSessions';
import { runModeText } from '../../lib/invoice/syncRun';
import { SearchInput } from '../common/SearchInput';
import { RunInfo } from './RunInfo';
import { VersionLog } from './RunLog';
import { SheetTable } from '../common/SheetTable';

const formatTime = (value: string) => new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
const KIND = { purchase: 'Mua vào', sold: 'Bán ra' } as const;
const SOURCE: Record<string, string> = { sync: 'Đồng bộ', runner: 'Máy chạy', restore: 'Dùng lại' };
const CATEGORY = { added: 'Chỉ bản mới có', removed: 'Chỉ bản cũ có', changed: 'Khác nhau' } as const;
const signed = (value: number) => (value > 0 ? `+${formatMoney(value)}` : formatMoney(value));
const tone = (value: number) => (value > 0 ? 'text-emerald-700' : value < 0 ? 'text-rose-700' : 'text-slate-500');

/** Cột file Excel so sánh hai bản. */
const COLUMNS = [
  { key: 'category', header: 'Khác ở đâu', width: 16 },
  { key: 'kind', header: 'Loại', width: 10 },
  { key: 'series', header: 'Ký hiệu', width: 12 },
  { key: 'number', header: 'Số HĐ', width: 12 },
  { key: 'issueDate', header: 'Ngày lập', type: 'date', width: 12 },
  { key: 'taxCode', header: 'MST', width: 16 },
  { key: 'name', header: 'Tên người bán/mua', width: 40, wrap: true },
  { key: 'bookedBefore', header: 'Ghi sổ bản cũ', type: 'number', width: 16 },
  { key: 'bookedAfter', header: 'Ghi sổ bản mới', type: 'number', width: 16 },
  { key: 'delta', header: 'Lệch', type: 'number', width: 16 },
  { key: 'changes', header: 'Thay đổi', width: 40, wrap: true },
  { key: 'reason', header: 'Lý do lệch', width: 60, wrap: true },
  { key: 'check', header: 'Cách kiểm tra', width: 60, wrap: true },
  { key: 'booking', header: 'Cách ghi sổ', width: 40, wrap: true },
];

/** Tóm tắt tiền của một bản: tổng ghi sổ mua vào / bán ra (bỏ hóa đơn hủy / bị thay thế). */
function totalsText(version: InvoiceVersion) {
  const parts = (['purchase', 'sold'] as const)
    .filter((kind) => version.stats[kind]?.count)
    .map((kind) => `${KIND[kind]} ${version.stats[kind]!.count} HĐ (${formatMoney(version.stats[kind]!.booked)} ₫)`);
  return parts.join(' · ') || 'Chưa có hóa đơn';
}

/** So với bản liền trước: thêm / mất / đổi, lệch tiền theo loại. */
function previousText(version: InvoiceVersion) {
  const previous = version.stats.previous;
  if (!previous) return 'Bản đầu tiên';
  const counts = [previous.added && `+${previous.added} HĐ`, previous.removed && `−${previous.removed} HĐ`, previous.changed && `${previous.changed} HĐ khác`].filter(Boolean);
  const money = (['purchase', 'sold'] as const).filter((kind) => previous.delta[kind]).map((kind) => `${KIND[kind].toLowerCase()} lệch ${signed(previous.delta[kind])} ₫`);
  return counts.length || money.length ? `So với bản trước: ${[...counts, ...money].join(', ')}` : 'Giống bản trước';
}

/**
 * Các bản của phiên hóa đơn: mỗi lần lấy xong chụp lại cả bảng. Ghi chú, gắn sao (bản gắn sao không tự xóa, phiên có bản
 * gắn sao cũng không tự xóa), xóa lẻ, "Dùng bản này", chọn 2 bản để so (lệch tiền vì đâu, lý do, cách kiểm tra).
 */
export function InvoiceVersionsPanel({ sessionId, year, refreshKey, busy, open, onOpen, onRestore, onStarred, onLoaded }: {
  /** Danh sách bản vừa tải → thanh phiên hiện các lượt gần nhất. */
  onLoaded: (versions: InvoiceVersion[]) => void;
  /** Đang mở danh sách bản (mặc định thu gọn, trang giữ trạng thái để thanh phiên mở được). */
  open: boolean;
  onOpen: (open: boolean) => void;
  sessionId: string;
  year: number;
  /** Đổi số này → tải lại danh sách (vừa lấy xong / máy chạy vừa lưu). */
  refreshKey: number;
  /** Trang đang đọc / đồng bộ → không cho dùng lại bản. */
  busy: boolean;
  /** Dùng bản này: trang gọi máy chủ và hiện bảng mới; true = được. */
  onRestore: (version: InvoiceVersion) => Promise<boolean>;
  /** Số bản gắn sao đổi → thanh phiên cập nhật câu "không tự xóa". */
  onStarred: (count: number) => void;
}) {
  const [versions, setVersions] = useState<InvoiceVersion[]>([]);
  const [keepDays, setKeepDays] = useState(5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ id: string; note: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [compare, setCompare] = useState<VersionCompare | null>(null);
  /** Bản đang mở nhật ký lượt lấy. */
  const [logOf, setLogOf] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listInvoiceVersions(sessionId);
      setVersions(data.versions);
      setKeepDays(data.keepDays);
      setPicked((list) => list.filter((id) => data.versions.some((version) => version.id === id)));
      setError('');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được các bản của phiên.'));
    } finally {
      setLoading(false);
    }
  }, [sessionId]);
  useEffect(() => { setCompare(null); setPicked([]); setEditing(null); setLogOf(null); }, [sessionId]);
  useEffect(() => void load(), [load, refreshKey]);
  useEffect(() => onLoaded(versions), [versions]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (version: InvoiceVersion, change: { note?: string; starred?: boolean }) => {
    try {
      const updated = await updateInvoiceVersion(version.id, change);
      const next = versions.map((item) => (item.id === updated.id ? updated : item));
      setVersions(next);
      if (change.starred !== undefined) onStarred(next.filter((item) => item.starred).length);
      setError('');
      return true;
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được thay đổi của bản.'));
      return false;
    }
  };

  const remove = async (version: InvoiceVersion) => {
    try {
      await deleteInvoiceVersion(version.id);
      setConfirmDelete(null);
      if (compare && (compare.before.id === version.id || compare.after.id === version.id)) setCompare(null);
      const next = versions.filter((item) => item.id !== version.id);
      setVersions(next);
      setPicked((list) => list.filter((id) => id !== version.id));
      if (version.starred) onStarred(next.filter((item) => item.starred).length);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xóa được bản.'));
    }
  };

  const restore = async (version: InvoiceVersion) => {
    const ok = await confirmDialog({
      title: 'Dùng bản này',
      message: `Bảng hóa đơn của phiên năm ${year} sẽ trở về đúng bản lúc ${formatTime(version.createdAt)} (${version.invoiceCount} hóa đơn${version.note ? `, ghi chú: ${version.note}` : ''}). `
        + 'Bảng hiện tại vẫn còn trong danh sách bản (nếu đã được lưu thành bản) — có thể dùng lại sau.',
      confirmText: 'Dùng bản này',
    });
    if (!ok) return;
    setWorking(true);
    try {
      if (await onRestore(version)) await load();
    } finally {
      setWorking(false);
    }
  };

  const runCompare = async () => {
    if (picked.length !== 2) return;
    setWorking(true);
    try {
      setCompare(await compareInvoiceVersions(picked[0], picked[1]));
      setError('');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không so được hai bản.'));
    } finally {
      setWorking(false);
    }
  };

  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list.slice(-1), id]));

  const listed = versions.filter((version) => matchesSearch(query, version.note, version.summary, runModeText(version.fetchMode), version.createdBy, SOURCE[version.source], formatTime(version.createdAt)));
  const visible = showAll || query.trim() ? listed : listed.slice(0, 5);
  const starred = versions.filter((version) => version.starred).length;

  return (
    <section className="card" id="invoice-versions">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-left" onClick={() => onOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={18} className="shrink-0 text-slate-500" /> : <ChevronRight size={18} className="shrink-0 text-slate-500" />}
        <span className="font-semibold text-slate-800"><History className="mr-1.5 inline text-slate-400" size={16} />Các bản đã lấy của phiên năm {year} ({versions.length})</span>
        {versions[0] && <span className="muted text-sm">· mới nhất {formatTime(versions[0].createdAt)}{starred ? ` · ${starred} bản gắn sao` : ''}</span>}
        {loading && <LoaderCircle size={16} className="animate-spin text-slate-400" />}
      </button>

      {error && <div className="error-banner mt-3" role="alert">{error}</div>}
      {open && (<>
      <p className="muted mt-2 text-sm">
        Mỗi lần lấy xong, cả bảng được lưu thành một bản. Bản không gắn sao tự xóa sau {keepDays} ngày (luôn giữ bản mới nhất); gắn sao thì giữ cả bản lẫn phiên.
      </p>

      {versions.length > 5 && (
        <SearchInput className="mt-4 w-full sm:w-96" value={query} onChange={setQuery} placeholder="Tìm bản theo ghi chú, người lấy, ngày…" count={listed.length} />
      )}

      {versions.length >= 2 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="muted">{picked.length === 2 ? 'Đã chọn 2 bản.' : `Tích chọn 2 bản để so (đã chọn ${picked.length}).`}</span>
          <button className="button button-primary" type="button" disabled={picked.length !== 2 || working} onClick={() => void runCompare()}>
            <GitCompare size={14} /> So sánh 2 bản
          </button>
          {picked.length > 0 && <button className="button button-ghost" type="button" onClick={() => setPicked([])}>Bỏ chọn</button>}
        </div>
      )}

      <ul className="mt-3 space-y-2">
        {!versions.length && !loading && (
          <li className="muted text-sm">Chưa có bản nào. Lấy hóa đơn xong (đồng bộ hoặc máy chạy) sẽ tự lưu bản đầu tiên.</li>
        )}
        {query.trim() && !listed.length && <li className="muted text-sm">Không có bản nào khớp "{query}".</li>}
        {visible.map((version) => {
          const latest = version.id === versions[0]?.id;
          const isPicked = picked.includes(version.id);
          return (
            <li key={version.id} className={`session-row ${isPicked ? 'session-row-current' : ''}`}>
              <input type="checkbox" className="mt-1 shrink-0" checked={isPicked} onChange={() => toggle(version.id)} aria-label="Chọn để so sánh" title="Chọn để so sánh" />
              <button type="button" className="icon-button shrink-0" title={version.starred ? 'Bỏ sao (bản này sẽ tự xóa khi quá hạn)' : 'Gắn sao: giữ bản này, phiên không tự xóa'}
                onClick={() => void patch(version, { starred: !version.starred })}>
                <Star size={16} className={version.starred ? 'fill-amber-400 text-amber-500' : 'text-slate-400'} />
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <RunInfo version={version} />
                  <span className="badge badge-neutral">{SOURCE[version.source] || version.source || 'Bản'}</span>
                  {latest && <span className="badge badge-info">Mới nhất</span>}
                  {version.createdBy && <span className="text-xs font-normal text-slate-500">· {version.createdBy}</span>}
                </div>
                <div className="muted text-xs">{version.invoiceCount} hóa đơn · {version.xmlCount} XML · {totalsText(version)}</div>
                <div className="muted text-xs">{previousText(version)}</div>
                {version.summary && <div className="muted truncate text-xs" title={version.summary}>{version.summary}</div>}
                {editing?.id === version.id ? (
                  <div className="mt-2 flex flex-wrap items-start gap-2">
                    <textarea className="text-input min-h-14 flex-1 py-2 text-sm" value={editing.note} autoFocus maxLength={2000}
                      placeholder="vd: Bản chuẩn đã đối chiếu với kế toán; bản này thiếu tháng 3…" onChange={(event) => setEditing({ id: version.id, note: event.target.value })} />
                    <button className="button button-secondary" type="button" onClick={async () => { if (await patch(version, { note: editing.note.trim() })) setEditing(null); }}>Lưu</button>
                    <button className="button button-ghost" type="button" onClick={() => setEditing(null)}>Hủy</button>
                  </div>
                ) : (
                  <button type="button" className="link-button mt-1 text-left text-xs" onClick={() => setEditing({ id: version.id, note: version.note })}>
                    {version.note ? <span className="text-slate-600">📝 {version.note}</span> : <><Pencil size={12} className="mr-1 inline" />Thêm ghi chú</>}
                  </button>
                )}
                {logOf === version.id && <VersionLog versionId={version.id} label={`${formatTime(version.createdAt)} · ${SOURCE[version.source] || version.source || 'Bản'}`} onClose={() => setLogOf(null)} />}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {version.hasLog && (
                  <button className={logOf === version.id ? 'button button-primary' : 'button button-ghost'} type="button" onClick={() => setLogOf(logOf === version.id ? null : version.id)}
                    title="Xem nhật ký của lượt lấy đã tạo bản này">
                    <ScrollText size={14} /> Nhật ký
                  </button>
                )}
                <button className="button button-secondary" type="button" disabled={busy || working} onClick={() => void restore(version)}
                  title="Đưa bảng hóa đơn của phiên về đúng bản này">
                  <RotateCcw size={14} /> Dùng bản này
                </button>
                {confirmDelete === version.id ? (
                  <>
                    <button className="button button-ghost text-rose-700" onClick={() => void remove(version)} type="button">{version.starred ? 'Xóa cả bản gắn sao' : 'Xác nhận xóa'}</button>
                    <button className="button button-ghost" onClick={() => setConfirmDelete(null)} type="button">Hủy</button>
                  </>
                ) : (
                  <button className="icon-button danger-icon" onClick={() => setConfirmDelete(version.id)} title="Xóa bản này (bảng hóa đơn hiện tại không đổi)" type="button"><Trash2 size={15} /></button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {listed.length > 5 && !query.trim() && (
        <button className="link-button mt-2" onClick={() => setShowAll(!showAll)} type="button">{showAll ? 'Thu gọn' : `Xem tất cả ${listed.length} bản`}</button>
      )}

      {compare && <CompareView compare={compare} year={year} onClose={() => setCompare(null)} />}
      </>)}
    </section>
  );
}

type Filter = 'all' | 'added' | 'removed' | 'changed' | 'anomaly';

/** Kết quả so 2 bản: đối chiếu tổng tiền theo loại, nhận xét chung, từng hóa đơn khác (lý do, cách kiểm tra, cách ghi sổ). */
function CompareView({ compare, year, onClose }: { compare: VersionCompare; year: number; onClose: () => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const anomalies = compare.items.filter((item) => item.anomaly).length;
  const shown = useMemo(() => compare.items
    .filter((item) => (filter === 'all' ? true : filter === 'anomaly' ? item.anomaly : item.category === filter))
    .filter((item) => matchesSearch(query, item.khmshdon + item.khhdon, item.shdon, item.issueDate, item.partyTaxCode, item.partyName, item.reason)),
  [compare.items, filter, query]);
  const name = (version: InvoiceVersion) => `${formatTime(version.createdAt)}${version.note ? ` (${version.note})` : ''}`;

  const download = async () => {
    setDownloading(true);
    setError('');
    const rows = shown.map((item: VersionDiffItem) => ({
      category: CATEGORY[item.category],
      kind: KIND[item.kind],
      series: `${item.khmshdon}${item.khhdon}`,
      number: item.shdon,
      issueDate: item.issueDate,
      taxCode: item.partyTaxCode,
      name: item.partyName,
      bookedBefore: item.category === 'added' ? null : item.bookedBefore,
      bookedAfter: item.category === 'removed' ? null : item.bookedAfter,
      delta: item.delta,
      changes: item.changes.map((change) => `${change.label}: ${change.before} → ${change.after}`).join('\n'),
      reason: item.reason,
      check: item.check,
      booking: item.booking,
      anomaly: item.anomaly,
    }));
    try {
      const fileName = `So_sanh_ban_hoa_don_${year}.xlsx`;
      await downloadFile('/export/rows', { rows, columns: COLUMNS, sheetName: 'So sánh 2 bản', fileName, highlightKey: 'anomaly' }, fileName);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được file so sánh.'));
    } finally {
      setDownloading(false);
    }
  };

  const chip = (value: Filter, label: string, count: number) => (
    <button key={value} type="button" onClick={() => setFilter(value)} disabled={!count && value !== 'all'}
      className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === value ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100 disabled:opacity-40'}`}>
      {label} ({count})
    </button>
  );

  return (
    <div className="mt-5 rounded-xl border border-slate-200">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="eyebrow">SO SÁNH 2 BẢN</p>
          <p className="text-sm text-slate-700">Bản cũ: <b>{name(compare.before)}</b> → Bản mới: <b>{name(compare.after)}</b></p>
          <p className="muted text-xs">Lệch = bản mới − bản cũ. Tiền tính theo <b>tổng thanh toán của hóa đơn được ghi sổ</b> (bỏ hóa đơn đã hủy / đã bị thay thế).</p>
        </div>
        <div className="flex items-center gap-2">
          <button className="button button-secondary" type="button" disabled={downloading || !shown.length} onClick={() => void download()}><ArrowDownToLine size={14} /> Xuất Excel</button>
          <button className="icon-button" type="button" title="Đóng so sánh" onClick={onClose}><X size={16} /></button>
        </div>
      </div>
      {error && <div className="error-banner mx-4 mb-3" role="alert">{error}</div>}

      <div className="table-scroll">
        <SheetTable sheet="invoice-versions-sum" className="transaction-table">
          <thead>
            <tr>
              <th>Loại</th><th className="text-right">Số HĐ cũ → mới</th><th className="text-right">Ghi sổ bản cũ</th><th className="text-right">Ghi sổ bản mới</th>
              <th className="text-right">Lệch</th><th className="text-right">do HĐ chỉ bản mới có</th><th className="text-right">do HĐ chỉ bản cũ có</th>
              <th className="text-right">do hủy / bị thay thế</th><th className="text-right">do đổi tiền</th>
            </tr>
          </thead>
          <tbody>
            {compare.kinds.map((r) => (
              <tr key={r.kind}>
                <td className="font-semibold">{KIND[r.kind]}</td>
                <td className="text-right">{r.countBefore} → {r.countAfter}</td>
                <td className="text-right">{formatMoney(r.bookedBefore)}</td>
                <td className="text-right">{formatMoney(r.bookedAfter)}</td>
                <td className={`text-right font-semibold ${tone(r.delta)}`}>{signed(r.delta)}</td>
                <td className={`text-right ${tone(r.fromAdded)}`}>{r.fromAdded ? signed(r.fromAdded) : '—'}</td>
                <td className={`text-right ${tone(r.fromRemoved)}`}>{r.fromRemoved ? signed(r.fromRemoved) : '—'}</td>
                <td className={`text-right ${tone(r.fromStatus)}`}>{r.fromStatus ? signed(r.fromStatus) : '—'}</td>
                <td className={`text-right ${tone(r.fromAmount)}`}>{r.fromAmount ? signed(r.fromAmount) : '—'}</td>
              </tr>
            ))}
            {!compare.kinds.length && <tr><td colSpan={9} className="muted py-3 text-center">Cả hai bản đều chưa có hóa đơn.</td></tr>}
          </tbody>
        </SheetTable>
      </div>

      {compare.tips.length > 0 && (
        <ul className="mx-4 mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700">
          {compare.tips.map((tip) => <li key={tip}>{tip}</li>)}
        </ul>
      )}

      {compare.items.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 p-4">
            {chip('all', 'Tất cả', compare.items.length)}
            {chip('added', CATEGORY.added, compare.added)}
            {chip('removed', CATEGORY.removed, compare.removed)}
            {chip('changed', CATEGORY.changed, compare.changed)}
            {chip('anomaly', 'Bất thường', anomalies)}
            <SearchInput className="ml-auto w-full sm:w-72" value={query} onChange={setQuery} placeholder="Tìm số, MST, tên…" count={shown.length} />
          </div>
          <div className="table-scroll max-h-[32rem]">
            <SheetTable sheet="invoice-versions-diff" className="transaction-table">
              <thead>
                <tr>
                  <th>Khác ở đâu</th><th>Loại</th><th>Ký hiệu</th><th>Số HĐ</th><th>Ngày lập</th><th>MST</th><th>Tên người bán/mua</th>
                  <th className="text-right">Ghi sổ cũ</th><th className="text-right">Ghi sổ mới</th><th className="text-right">Lệch</th>
                  <th>Thay đổi</th><th>Lý do lệch</th><th>Cách kiểm tra</th><th>Cách ghi sổ</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <tr key={item.key} className={item.anomaly ? 'bg-rose-50 text-rose-900' : undefined}>
                    <td className="whitespace-nowrap font-medium">{CATEGORY[item.category]}</td>
                    <td className="whitespace-nowrap">{KIND[item.kind]}</td>
                    <td className="whitespace-nowrap">{item.khmshdon}{item.khhdon}</td>
                    <td>{item.shdon}</td>
                    <td className="whitespace-nowrap">{item.issueDate}</td>
                    <td className="whitespace-nowrap">{item.partyTaxCode}</td>
                    <td className="max-w-64"><div className="truncate-2">{item.partyName}</div></td>
                    <td className="whitespace-nowrap text-right">{item.category === 'added' ? '—' : formatMoney(item.bookedBefore)}</td>
                    <td className="whitespace-nowrap text-right">{item.category === 'removed' ? '—' : formatMoney(item.bookedAfter)}</td>
                    <td className={`whitespace-nowrap text-right font-semibold ${tone(item.delta)}`}>{item.delta ? signed(item.delta) : '0'}</td>
                    <td className="min-w-48 text-xs">
                      {item.changes.map((change) => <div key={change.label}><b>{change.label}:</b> {change.before} → {change.after}</div>)}
                    </td>
                    <td className="min-w-64">{item.reason}</td>
                    <td className="min-w-64">{item.check}</td>
                    <td className="min-w-48">{item.booking}</td>
                  </tr>
                ))}
                {!shown.length && <tr><td colSpan={14} className="muted py-4 text-center">Không có hóa đơn nào khớp bộ lọc.</td></tr>}
              </tbody>
            </SheetTable>
          </div>
        </>
      )}
    </div>
  );
}
