import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, Copy, FileDown, X } from 'lucide-react';
import { useAuth } from '../../lib/core/auth';
import type { InvoiceView } from './InvoiceDetailModal';
import { copyText } from '../../lib/ui/copyText';
import { useEscape } from '../../lib/ui/useEscape';
import { Pager } from '../common/Pager';
import { SheetTable } from '../common/SheetTable';
import { SHOW_KEY } from './PortalSyncBar';

/**
 * THỬ NGHIỆM — Tải PDF hóa đơn gốc hàng loạt qua tiện ích extension-sync.
 * Lấy link + mã tra cứu đã bóc tách từ XML → tiện ích mở trang tra cứu của nhà cung cấp (cửa sổ thu nhỏ),
 * dùng chính trang đó lấy PDF → gửi về đây → máy chủ gộp 1 file .zip. Kế hoạch: docs/PLAN_TAI_PDF_GOC.md.
 */
/** Bảng vẽ từng trang (phiên cả năm có thể vài nghìn hóa đơn). */
const PAGE_SIZE = 100;
type Provider = 'misa' | 'minvoice';
type Status = 'wait' | 'ok' | 'err' | 'nocode' | 'unsupported';
interface Row { key: string; invoice: InvoiceView; provider: Provider | null; code: string; url: string; status: Status; error?: string; savedAs?: string; downloadId?: number }

const PROVIDERS: Record<Provider, { name: string; url: string; taxCode: string; host: RegExp }> = {
  misa: { name: 'MISA meInvoice', url: 'https://www.meinvoice.vn/tra-cuu/', taxCode: '0101243150', host: /meinvoice\.vn/i },
  minvoice: { name: 'M-Invoice', url: 'https://tracuuhoadon.minvoice.com.vn/', taxCode: '0106026495', host: /minvoice\./i },
};
const providerOf = (invoice: InvoiceView): Provider | null => {
  const x = invoice.extra || {};
  const tax = String(x.providerTaxCode || '').split('-')[0];
  for (const [id, p] of Object.entries(PROVIDERS) as [Provider, (typeof PROVIDERS)[Provider]][]) {
    if (tax === p.taxCode || p.host.test(x.lookupUrl || '')) return id;
  }
  return null;
};
const keyOf = (i: InvoiceView) => `${i.kind}-${i.sellerTaxCode}-${i.khmshdon}${i.khhdon}-${i.shdon}`;
const fileName = (i: InvoiceView) => `${i.khmshdon}${i.khhdon}_${i.shdon}_${i.sellerTaxCode || 'NB'}.pdf`.replace(/[\\/:*?"<>|\s]+/g, '-');
const b64ToBlob = (b64: string) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'application/pdf' });

/** Tên thư mục cho lượt tải: MST mình + loại + khoảng ngày lập (vd 2902194847_mua-vao_01-11-2026_den_30-11-2026). */
function folderName(invoices: InvoiceView[]): string {
  const dayValue = (d: string) => { const [dd, mm, yy] = d.split('/').map(Number); return (yy || 0) * 10000 + (mm || 0) * 100 + (dd || 0); };
  const days = invoices.map((i) => i.issueDate).filter((d) => /^\d{2}\/\d{2}\/\d{4}$/.test(d || '')).sort((a, b) => dayValue(a) - dayValue(b));
  const first = invoices[0];
  const own = first ? (first.kind === 'sold' ? first.sellerTaxCode : first.buyerTaxCode) : '';
  const kinds = new Set(invoices.map((i) => i.kind));
  const kind = kinds.size > 1 ? 'mua-ban' : kinds.has('sold') ? 'ban-ra' : 'mua-vao';
  const range = days.length ? `${days[0]}_den_${days[days.length - 1]}`.replace(/\//g, '-') : new Date().toISOString().slice(0, 10);
  return [own, kind, range].filter(Boolean).join('_');
}

export function PdfBatchPanel({ invoices, onClose, autoStart = false }: { invoices: InvoiceView[]; onClose: () => void; autoStart?: boolean }) {
  const folder = useMemo(() => folderName(invoices), [invoices]);
  const [savedFolder, setSavedFolder] = useState('');
  const { isAdmin } = useAuth();
  const [rows, setRows] = useState<Row[]>(() => invoices.map((invoice) => {
    const x = invoice.extra || {};
    const code = String(x.lookupCode || '').trim();
    const provider = providerOf(invoice);
    const status: Status = !code ? 'nocode' : !provider ? 'unsupported' : 'wait';
    return { key: keyOf(invoice), invoice, provider, code, url: x.lookupUrl || '', status };
  }));
  const pdfs = useRef(new Map<string, Blob>());
  const [running, setRunning] = useState(false);
  const [started, setStarted] = useState(false);
  const [note, setNote] = useState('');
  const [diagnostic, setDiagnostic] = useState('');
  const [error, setError] = useState('');
  const [zipping, setZipping] = useState(false);
  const lastEvent = useRef(0);
  const [page, setPage] = useState(1);
  const [copiedKey, setCopiedKey] = useState('');
  const copyCode = async (row: Row) => { if (await copyText(row.code)) setCopiedKey(row.key); else setError('Trình duyệt không cho chép mã tra cứu.'); };

  const count = useMemo(() => {
    const by = (s: Status) => rows.filter((r) => r.status === s).length;
    return { ok: by('ok'), err: by('err'), wait: by('wait'), nocode: by('nocode'), unsupported: by('unsupported'), total: rows.length };
  }, [rows]);
  const runnable = rows.filter((r) => r.provider && r.code).length;
  const done = count.ok + count.err;

  // Tin từ tiện ích (bridge.js).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || !event.data?.__soSachSyncEvt) return;
      const data = event.data as { __soSachSyncEvt: string; key?: string; ok?: boolean; base64?: string; error?: string; text?: string; savedAs?: string; downloadId?: number };
      if (!data.__soSachSyncEvt.startsWith('pdf')) return;
      lastEvent.current = Date.now();
      if (data.__soSachSyncEvt === 'pdfItem' && data.key) {
        if (data.ok && data.base64) pdfs.current.set(data.key, b64ToBlob(data.base64));
        setRows((list) => list.map((r) => (r.key === data.key ? { ...r, status: data.ok ? 'ok' : 'err', error: data.error, savedAs: data.savedAs, downloadId: data.downloadId } : r)));
      }
      if (data.__soSachSyncEvt === 'pdfProgress') setNote(data.text || '');
      if (data.__soSachSyncEvt === 'pdfDiagnostic') setDiagnostic((old) => `${old}${old ? '\n\n' : ''}${data.text || ''}`);
      if (data.__soSachSyncEvt === 'pdfFinished') { if (data.text) setSavedFolder(data.text); finish('Không chạy tới (trang tra cứu đóng giữa chừng).'); }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  // Canh chừng: tiện ích im lặng 2 phút → dừng.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      if (Date.now() - lastEvent.current > 120_000) {
        window.postMessage({ __soSachSyncCmd: 'pdfCancel' }, location.origin);
        finish('Tiện ích không phản hồi 2 phút.');
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [running]);

  function finish(reason: string) {
    setRunning(false);
    setNote('');
    setRows((list) => list.map((r) => (r.status === 'wait' ? { ...r, status: 'err', error: reason } : r)));
  }

  const start = () => {
    if (!document.documentElement.dataset.soSachSync) { setError('Chưa bật tiện ích Sổ Sách – Đồng bộ HĐĐT (cần bản 0.7.0 trở lên). Bấm ↻ ở tiện ích rồi F5 trang này.'); return; }
    setError('');
    setDiagnostic('');
    // Chỉ tải hóa đơn CHƯA có file trong lượt này (F5 là mất hết, bấm lại từ đầu).
    const need = (r: Row) => !!(r.provider && r.code && !pdfs.current.has(r.key));
    const list = rows.map((r) => (need(r) ? { ...r, status: 'wait' as Status, error: undefined } : r));
    setRows(list);
    const groups = (Object.keys(PROVIDERS) as Provider[]).map((id) => ({
      provider: id, name: PROVIDERS[id].name, url: PROVIDERS[id].url,
      items: list.filter((r) => r.provider === id && need(r)).map((r) => ({ key: r.key, code: r.code, name: fileName(r.invoice), mst: r.invoice.sellerTaxCode })),
    })).filter((g) => g.items.length);
    if (!groups.length) { if (!pdfs.current.size) setError('Không có hóa đơn nào có mã tra cứu của nhà cung cấp đã hỗ trợ.'); setStarted(true); return; }
    lastEvent.current = Date.now();
    setStarted(true);
    setRunning(true);
    // Thư mục có NGÀY GIỜ TẢI để biết lượt nào (vd ..._tai-30-11-2026_16h05).
    const now = new Date();
    const two = (n: number) => String(n).padStart(2, '0');
    const runFolder = `${folder}_tai-${two(now.getDate())}-${two(now.getMonth() + 1)}-${now.getFullYear()}_${two(now.getHours())}h${two(now.getMinutes())}`;
    setSavedFolder(`HoaDon_PDF_goc/${runFolder}`);
    const show = (() => { try { return localStorage.getItem(SHOW_KEY) === '1'; } catch { return false; } })(); // cùng lựa chọn Thu nhỏ / Phóng to
    window.postMessage({ __soSachSyncCmd: 'pdfStart', groups, folder: runFolder, show }, location.origin);
  };
  // Tự động: đồng bộ xong mở bảng này là tự bắt đầu tải (1 lần).
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || !runnable) return;
    autoStarted.current = true;
    const timer = setTimeout(start, 400);
    return () => clearTimeout(timer);
  }, [autoStart, runnable]);

  const stop = () => {
    window.postMessage({ __soSachSyncCmd: 'pdfCancel' }, location.origin);
    finish('Đã dừng.');
  };

  /**
   * Lưu CẢ THƯ MỤC 1 lần: tiện ích lưu từng PDF vào Tải xuống/HoaDon_PDF_goc/<MST_loại_khoảng ngày_tai-ngày giờ>/.
   * Không tải zip từ trang: web chạy http:// nên Chrome chặn file tải về ("Tệp không an toàn").
   */
  const downloadZip = async () => {
    setZipping(true);
    setError('');
    try {
      const now = new Date();
      const two = (n: number) => String(n).padStart(2, '0');
      const zipFolder = `${folder}_tai-${two(now.getDate())}-${two(now.getMonth() + 1)}-${now.getFullYear()}_${two(now.getHours())}h${two(now.getMinutes())}`;
      const files = rows.filter((r) => pdfs.current.has(r.key));
      for (const [index, r] of files.entries()) {
        const blob = pdfs.current.get(r.key)!;
        const base64 = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.readAsDataURL(blob); });
        const saved = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => { window.removeEventListener('message', onReply); resolve(false); }, 30000);
          function onReply(event: MessageEvent) {
            if (event.source !== window || event.data?.__soSachSyncEvt !== 'pdfSaved' || event.data.name !== fileName(r.invoice)) return;
            clearTimeout(timer);
            window.removeEventListener('message', onReply);
            resolve(!!event.data.ok);
          }
          window.addEventListener('message', onReply);
          window.postMessage({ __soSachSyncCmd: 'pdfSaveFile', folder: zipFolder, name: fileName(r.invoice), base64, last: index === files.length - 1 }, location.origin);
        });
        if (!saved) throw new Error(`Không lưu được ${fileName(r.invoice)} (cần tiện ích 0.10.0 trở lên).`);
      }
      setSavedFolder(`HoaDon_PDF_goc/${zipFolder}`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Không lưu được thư mục PDF.');
    } finally {
      setZipping(false);
    }
  };
  const view = (key: string) => {
    const blob = pdfs.current.get(key);
    if (blob) window.open(URL.createObjectURL(blob), '_blank');
  };

  /** File trình duyệt đã tự tải về thư mục Tải xuống/HoaDon_PDF_goc (MISA) → mở chỗ chứa file. */
  const showSaved = (downloadId?: number) => window.postMessage({ __soSachSyncCmd: 'pdfShow', downloadId }, location.origin);
  const savedCount = rows.filter((r) => r.status === 'ok' && r.savedAs).length;
  const zipCount = rows.filter((r) => r.status === 'ok' && pdfs.current.has(r.key)).length;

  useEscape(onClose, !running); // đang tải thì Esc không đóng (đóng là dừng lượt)

  const pct = runnable ? Math.round((done / runnable) * 100) : 0;
  const statusCell = (r: Row) => {
    if (r.status === 'ok' && pdfs.current.has(r.key)) {
      return <button type="button" className="font-semibold text-green-700 hover:underline" onClick={() => view(r.key)}>Xem hóa đơn gốc ↗</button>;
    }
    if (r.status === 'ok' && r.savedAs) {
      return <button type="button" className="font-semibold text-green-700 hover:underline" title={r.savedAs} onClick={() => showSaved(r.downloadId)}>Đã lưu vào Tải xuống, bấm để mở</button>;
    }
    if (r.status === 'ok') return <button type="button" className="font-semibold text-green-700 hover:underline" onClick={() => view(r.key)}>Đã tải, bấm để xem</button>;
    if (r.status === 'wait') return <span className="text-slate-500">{running ? 'Đang chờ…' : 'Chưa tải'}</span>;
    if (r.status === 'nocode') return <span className="text-orange-600">Không có mã tra cứu</span>;
    if (r.status === 'unsupported') return <span className="text-orange-600">Chưa hỗ trợ nhà cung cấp này</span>;
    return <span className="text-red-700" title={isAdmin ? r.error : undefined}>Lỗi{isAdmin && r.error ? `: ${r.error}` : ''}</span>;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-slate-900/40 p-4">
      <div className="card w-full max-w-[1700px] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-xl font-bold">
            {started && !running && done > 0 && <CheckCircle2 className="text-green-600" size={24} />}
            Tải PDF gốc hàng loạt{started && !running ? ' – Hoàn thành' : ''} <span className="badge badge-warn">Thử nghiệm</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {!running && <button className={`button ${zipCount ? 'button-secondary' : 'button-primary'} h-11 px-5 text-base`} type="button" onClick={start} disabled={!runnable}><FileDown size={17} /> {started ? 'Tải lại' : 'Bắt đầu tải'}</button>}
            {running && <button className="button button-secondary h-11 px-5 text-base" type="button" onClick={stop}>Dừng</button>}
            <button className={`button ${zipCount ? 'button-primary' : 'button-secondary'} h-11 px-5 text-base`} type="button" onClick={() => void downloadZip()} disabled={!zipCount || zipping || running}>
              <ArrowDownToLine size={17} /> {zipping ? 'Đang gộp…' : `Tải về cả thư mục (${zipCount} tệp)`}
            </button>
            {savedCount > 0 && <button className="button button-secondary h-11 px-5 text-base" type="button" onClick={() => showSaved()}>Mở thư mục ({savedCount} tệp)</button>}
            <button className="icon-button" type="button" onClick={() => { if (running) stop(); onClose(); }} title="Đóng"><X size={20} /></button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-base">
            <span className="font-medium">{running ? (note || 'Đang tải PDF gốc…') : started ? 'Đã chạy xong.' : `${runnable}/${count.total} hóa đơn có mã tra cứu của nhà cung cấp đã hỗ trợ.`}</span>
            <span className="tabular-nums text-slate-600">{done}/{runnable} ({pct}%)</span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-teal-600 transition-all duration-500" style={{ width: `${pct}%` }} /></div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
            <span>✅ Thành công: <b>{count.ok}</b></span>
            <span>❌ Lỗi: <b>{count.err}</b></span>
            <span>🟠 Không có mã tra cứu: <b>{count.nocode}</b></span>
            <span>🟠 Chưa hỗ trợ nhà cung cấp: <b>{count.unsupported}</b></span>
            {running && <span>⏳ Chờ: <b>{count.wait}</b></span>}
          </div>
          {running && <div className="text-sm text-slate-500">Đang tải ngầm (trang tra cứu thu nhỏ dưới thanh tác vụ, tự đóng khi xong).</div>}
          <div className="text-sm text-slate-600">PDF giữ tạm trên trang (F5 là mất, bấm lại từ đầu). Bấm <b>Tải về cả thư mục</b> để lưu 1 lần vào <b>Tải xuống/{savedFolder || `HoaDon_PDF_goc/${folder}_tai-<ngày giờ>`}</b></div>
        </div>
        {error && <div className="error-banner">{error}</div>}

        <div className="table-scroll max-h-[55vh]">
          <SheetTable sheet="pdf-batch" className="transaction-table">
            <thead><tr><th>#</th><th>Ký hiệu</th><th>Số HĐ</th><th>Ngày</th><th>Người bán</th><th>Link tra cứu</th><th>Mã tra cứu</th><th>File PDF gốc</th></tr></thead>
            <tbody>
              {rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((r, index) => (
                <tr key={r.key}>
                  <td>{(page - 1) * PAGE_SIZE + index + 1}</td>
                  <td>{r.invoice.khmshdon}{r.invoice.khhdon}</td>
                  <td>{r.invoice.shdon}</td>
                  <td className="whitespace-nowrap">{r.invoice.issueDate}</td>
                  <td className="max-w-64 truncate" title={r.invoice.sellerName}>{r.invoice.sellerName}</td>
                  <td className="max-w-52 truncate">{r.url ? <a className="text-teal-700 underline" href={r.url} target="_blank" rel="noreferrer">{r.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a> : '—'}</td>
                  <td>{r.code ? <span className="inline-flex items-center gap-1 font-mono text-xs">{r.code}<button className="icon-button" type="button" title="Chép mã" onClick={() => void copyCode(r)}><Copy size={12} /></button>{copiedKey === r.key && <span className="font-sans text-green-700">Đã chép</span>}</span> : '—'}</td>
                  <td>{statusCell(r)}</td>
                </tr>
              ))}
            </tbody>
          </SheetTable>
        </div>
        {rows.length > PAGE_SIZE && <Pager total={rows.length} page={page} pageSize={PAGE_SIZE} onPage={setPage} unit="hóa đơn" />}
        {isAdmin && diagnostic && (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-slate-700">Thông tin kỹ thuật (admin)</summary>
            <textarea className="text-input mt-2 h-40 w-full font-mono text-xs" readOnly value={diagnostic} onFocus={(e) => e.target.select()} />
          </details>
        )}
      </div>
    </div>
  );
}
