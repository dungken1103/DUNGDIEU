import { useEffect, useRef, useState } from 'react';
import { KeyRound, RefreshCw, Square } from 'lucide-react';
import { PasswordInput } from '../account/PasswordInput';
import { useAuth } from '../../lib/core/auth';
import { ExtensionInstall } from './ExtensionInstall';
import { isNewer } from '../../lib/core/extensions';

/** Bản tiện ích đồng bộ đầu tiên biết tự cập nhật theo web: máy còn bản cũ hơn phải cài lại 1 lần. */
const SELF_UPDATING_SINCE = '0.14.0';
import { DateInput } from '../common/DateInput';

type Kind = 'purchase' | 'sold';
type Mode = Kind | 'both';
export interface SyncedXml { name: string; base64: string }
export interface SyncedList { kind: Kind; rows: Record<string, unknown>[]; xmls: SyncedXml[]; failed: string[]; details?: Record<string, unknown>; warnings?: string[] }
type SyncEvent = { type: string; text?: string; rows?: Record<string, unknown>[]; xmls?: SyncedXml[]; failed?: string[]; details?: Record<string, unknown>; warnings?: string[] };

const USER_KEY = 'soSach.hddtUser';
/** Ô "Kết quả kiểm tra" của hóa đơn mua vào trên cổng (mã ttxly cổng gửi đi). Cổng mặc định "Đã cấp mã hóa đơn". */
const CHECKS = [
  ['5', 'Đã cấp mã hóa đơn'],
  ['6', 'Cục Thuế đã nhận không mã'],
  ['8', 'Cục Thuế đã nhận hóa đơn có mã khởi tạo từ máy tính tiền'],
] as const;
export const SHOW_KEY = 'soSach.showPortalWindow';
const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dmy = (iso: string) => iso.split('-').reverse().join('/');
/** 2026-01-31 → "ngày 31 tháng 1 năm 2026" (không phụ thuộc ngôn ngữ máy). */
const longDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `ngày ${d} tháng ${m} năm ${y}`; };
/** Chép chữ: web chạy http://IP (không phải https) thì không có navigator.clipboard → dùng cách cũ. */
function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) { void navigator.clipboard.writeText(text); return; }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.cssText = 'position:fixed;left:-9999px';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}
/**
 * Tiến độ 1 lượt (mua vào hoặc bán ra) đoán từ dòng tiến độ tiện ích gửi về: [0..1, chữ ngắn cho người dùng].
 * Tải XML chiếm phần lớn thời gian → tính theo "Trang p/P · hóa đơn i/n" của bộ xuất XML.
 */
function stageOf(text: string): [number, string] | null {
  const xml = /Trang (\d+)(?:\/(\d+))? · hóa đơn (\d+)\/(\d+)/.exec(text);
  if (xml) {
    const [page, pages, i, n] = [Number(xml[1]), Number(xml[2] || xml[1]), Number(xml[3]), Number(xml[4])];
    const done = (page - 1 + (i - 1) / Math.max(n, 1)) / Math.max(pages, 1);
    return [0.25 + 0.7 * done, `Đang tải hóa đơn ${i}/${n}${pages > 1 ? ` (trang ${page}/${pages})` : ''}…`];
  }
  const steps: [RegExp, number, string][] = [
    [/Đã mở tab cổng thuế/, 0.03, 'Đang mở cổng thuế…'],
    [/Đang đăng nhập/, 0.08, 'Đang đăng nhập cổng thuế…'],
    [/Đăng nhập thành công|đã đăng nhập cổng sẵn/, 0.13, 'Đã đăng nhập.'],
    [/mở menu Tra cứu|mở trang tra cứu/i, 0.16, 'Đang mở trang tra cứu…'],
    [/Chọn ngày/, 0.19, 'Đang tra cứu…'],
    [/Tìm thấy/, 0.22, 'Đã tìm thấy hóa đơn.'],
    [/50 hóa đơn/, 0.24, 'Đang tra cứu…'],
    [/Bắt đầu tải XML/, 0.25, 'Đang tải hóa đơn…'],
    [/Tải được \d+ file XML/, 0.96, 'Đã tải xong hóa đơn.'],
    [/Lấy xong/, 0.98, 'Đang gửi về web…'],
  ];
  const hit = steps.find(([re]) => re.test(text));
  return hit ? [hit[1], hit[2]] : null;
}
const readUser = () => { try { return localStorage.getItem(USER_KEY) || ''; } catch { return ''; } };

/**
 * Đồng bộ hóa đơn từ hoadondientu.gdt.gov.vn qua tiện ích "Sổ Sách – Đồng bộ HĐĐT" (extension-sync).
 * Web gửi lệnh qua window.postMessage → bridge.js của tiện ích → tiện ích tự đăng nhập cổng (tự điền captcha), tra cứu,
 * gửi danh sách về. Mật khẩu KHÔNG lưu: gõ mỗi lần, chuyển cho tiện ích rồi xóa khỏi ô.
 */
export function PortalSyncBar({ onSynced, onStart }: { onSynced: (lists: SyncedList[], range: string) => Promise<void>; onStart?: () => void }) {
  const now = new Date();
  const [mode, setMode] = useState<Mode>('purchase');
  const [check, setCheck] = useState<string>('5'); // 'all' = chạy lần lượt cả 3 loại
  // Cửa sổ cổng thuế: thu nhỏ chạy ngầm (mặc định) hay nổi lên để xem thao tác — nhớ theo máy.
  const [showWindow, setShowWindow] = useState(() => { try { return localStorage.getItem(SHOW_KEY) === '1'; } catch { return false; } });
  const [optionsOpen, setOptionsOpen] = useState(false); // lựa chọn ẩn: bấm vào ô "Đã bật extension" mới hiện
  const changeShow = (value: boolean) => { setShowWindow(value); try { localStorage.setItem(SHOW_KEY, value ? '1' : '0'); } catch { /* bỏ qua */ } };
  const [username, setUsername] = useState(readUser);
  const [password, setPassword] = useState('');
  const [from, setFrom] = useState(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(isoDate(now));
  /** Đổi ngày bắt đầu → ngày kết thúc là cuối tháng đó (28/29/30/31); tháng chưa hết thì lấy hôm nay. */
  const changeFrom = (value: string) => {
    setFrom(value);
    if (!value) return;
    const [year, month] = value.split('-').map(Number);
    const monthEnd = isoDate(new Date(year, month, 0)); // ngày 0 của tháng sau = ngày cuối tháng này
    const today = isoDate(new Date());
    setTo(monthEnd < today ? monthEnd : today);
  };
  const [extension, setExtension] = useState<string | null>(null);
  // Tiện ích tự cập nhật theo web (bridge.mjs báo): updating / updated / current / misplaced / manual / busy / error.
  const [update, setUpdate] = useState<{ status: string; version?: string; text?: string } | null>(null);
  const [running, setRunning] = useState(false);
  const needReinstall = (!!extension && extension !== '?' && isNewer(SELF_UPDATING_SINCE, extension)) || update?.status === 'misplaced' || update?.status === 'manual';
  const [log, setLog] = useState<{ text: string; tone?: 'ok' | 'err' }[]>([]);
  const [diagnostic, setDiagnostic] = useState('');
  const { isAdmin } = useAuth(); // chỉ admin thấy dòng tiến độ chi tiết + thông tin kỹ thuật
  const [progress, setProgress] = useState({ pct: 0, label: '' });
  const kindIndex = useRef(0);
  const kindCount = useRef(1);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const waiter = useRef<((event: SyncEvent) => void) | null>(null);
  // Lần cuối nhận tin từ tiện ích — để báo lỗi thay vì chờ mãi khi tiện ích im lặng.
  const lastEvent = useRef(0);
  const accepted = useRef(false);
  const [startedAt, setStartedAt] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);

  // Nhận tin từ tiện ích (bridge.js).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || !event.data || typeof event.data !== 'object') return;
      const data = event.data as SyncEvent & { __soSachSyncEvt?: string; version?: string };
      if (!data.__soSachSyncEvt) return;
      lastEvent.current = Date.now();
      if (data.__soSachSyncEvt === 'ready') { setExtension(data.version || '?'); return; }
      if (data.__soSachSyncEvt === 'gone') { setExtension(null); return; }
      if (data.__soSachSyncEvt === 'updateStatus') { const u = data as { status?: string; version?: string; text?: string }; setUpdate({ status: u.status || '', version: u.version, text: u.text }); return; }
      if (data.__soSachSyncEvt === 'accepted') { accepted.current = true; return; }
      // Có tiến độ báo về = tiện ích đã nhận lệnh (kể cả bản cũ chưa gửi tín hiệu "accepted").
      if (data.__soSachSyncEvt === 'progress') accepted.current = true;
      if (data.__soSachSyncEvt === 'progress') {
        const stage = stageOf(data.text || '');
        if (stage) setProgress((old) => ({ pct: Math.max(old.pct, (kindIndex.current + stage[0]) / kindCount.current), label: stage[1] }));
      }
      if (data.__soSachSyncEvt === 'progress') setLog((list) => [...list, { text: data.text || '' }]);
      if (data.__soSachSyncEvt === 'diagnostic') setDiagnostic(data.text || '');
      if (['result', 'failed'].includes(data.__soSachSyncEvt)) waiter.current?.({ type: data.__soSachSyncEvt, text: data.text, rows: data.rows, xmls: data.xmls, failed: data.failed, details: data.details, warnings: data.warnings });
    };
    window.addEventListener('message', onMessage);
    const ping = () => window.postMessage({ __soSachSyncCmd: 'ping' }, location.origin);
    ping();
    const timer = setInterval(() => { const version = document.documentElement.dataset.soSachSync; if (!version) { setExtension(null); ping(); } else setExtension(version); }, 2000);
    return () => { window.removeEventListener('message', onMessage); clearInterval(timer); };
  }, []);

  const runOne = (kind: Kind, pass: string, result?: string) => new Promise<SyncedList>((resolve, reject) => {
    const sentAt = Date.now();
    lastEvent.current = sentAt;
    accepted.current = false;
    // Canh chừng: tiện ích không nhận lệnh trong 15 giây, hoặc im lặng 2 phút → báo lỗi, không quay mãi.
    const watchdog = setInterval(() => {
      if (!accepted.current && Date.now() - sentAt > 15_000) {
        finish({ type: 'failed', text: 'Tiện ích không nhận lệnh. Vào chrome://extensions bấm ↻ ở "Sổ Sách – Đồng bộ HĐĐT", rồi bấm F5 tải lại trang web này và Đồng bộ lại.' });
      } else if (Date.now() - lastEvent.current > 120_000) {
        finish({ type: 'failed', text: 'Tiện ích không báo tiến độ 2 phút. Xem cửa sổ cổng thuế đang dừng ở đâu, bấm "Chép thông tin kỹ thuật" (nếu có) rồi Đồng bộ lại.' });
        window.postMessage({ __soSachSyncCmd: 'cancel' }, location.origin);
      }
    }, 2000);
    const finish = (event: SyncEvent) => {
      clearInterval(watchdog);
      waiter.current = null;
      if (event.type === 'result') resolve({ kind, rows: event.rows || [], xmls: event.xmls || [], failed: event.failed || [], details: event.details, warnings: event.warnings });
      else reject(new Error(event.text || 'Đồng bộ không thành công.'));
    };
    waiter.current = finish;
    window.postMessage({ __soSachSyncCmd: 'start', username: username.trim(), password: pass, from: dmy(from), to: dmy(to), kind, show: showWindow, check: result }, location.origin);
  });

  const start = async () => {
    if (!extension) return setLog([{ text: 'Chưa bật tiện ích Sổ Sách – Đồng bộ HĐĐT trên trình duyệt này.', tone: 'err' }]);
    if (!username.trim() || !password) return setLog([{ text: 'Nhập tên đăng nhập (MST) và mật khẩu cổng thuế.', tone: 'err' }]);
    if (!from || !to || from > to) return setLog([{ text: 'Khoảng ngày không hợp lệ.', tone: 'err' }]);
    try { localStorage.setItem(USER_KEY, username.trim()); } catch { /* bỏ qua */ }
    const pass = password;
    setPassword(''); // không giữ mật khẩu trên trang
    setRunning(true);
    onStart?.(); // xoá kết quả lượt trước ngay → không nhầm bảng cũ là kết quả lượt mới
    setStartedAt(Date.now());
    setLog([]);
    setDiagnostic('');
    const kinds: Kind[] = mode === 'both' ? ['purchase', 'sold'] : [mode];
    // Mua vào: mỗi "Kết quả kiểm tra" là một lượt tra cứu riêng trên cổng.
    const results = check === 'all' ? CHECKS.map(([value]) => value as string) : [check];
    const runs = kinds.flatMap((kind): { kind: Kind; result?: string }[] => (kind === 'purchase' ? results.map((result) => ({ kind, result })) : [{ kind }]));
    const lists: SyncedList[] = [];
    kindCount.current = runs.length;
    setProgress({ pct: 0.01, label: 'Đang bắt đầu…' });
    try {
      for (const [index, { kind, result }] of runs.entries()) {
        kindIndex.current = index;
        const label = result ? ` · ${CHECKS.find(([value]) => value === result)![1]}` : '';
        setLog((list) => [...list, { text: `— ${kind === 'purchase' ? 'Hóa đơn mua vào' : 'Hóa đơn bán ra'}${label} —` }]);
        // Mỗi lượt mở 1 cửa sổ cổng mới và tự đăng nhập lại (cổng mất đăng nhập khi tải lại trang).
        lists.push(await runOne(kind, pass, result));
      }
      const total = lists.reduce((sum, list) => sum + list.rows.length, 0);
      const xmlCount = lists.reduce((sum, list) => sum + list.xmls.length, 0);
      const failed = lists.flatMap((list) => list.failed);
      const warnings = lists.flatMap((list) => list.warnings || []);
      setLog((list) => [...list, { text: `Xong: ${total} hóa đơn, ${xmlCount} file XML — đang bóc tách như thẻ Hóa đơn điện tử…`, tone: 'ok' },
        ...failed.slice(0, 10).map((text) => ({ text: `Không tải được XML: ${text}`, tone: 'err' as const })),
        ...warnings.map((text) => ({ text, tone: 'err' as const }))]);
      setProgress({ pct: 0.99, label: 'Đang bóc tách hóa đơn…' });
      setLastSync(new Date());
      await onSynced(lists, `${dmy(from)} – ${dmy(to)}`);
      setProgress({ pct: 1, label: `Xong: ${total} hóa đơn${failed.length ? `, ${failed.length} hóa đơn chưa tải được` : ''}${warnings.length ? ' — còn thiếu, xem thông báo' : ''}.` });
    } catch (error) {
      setLog((list) => [...list, { text: error instanceof Error ? error.message : String(error), tone: 'err' }]);
    } finally {
      setRunning(false);
    }
  };
  const cancel = () => {
    window.postMessage({ __soSachSyncCmd: 'cancel' }, location.origin);
    waiter.current?.({ type: 'failed', text: 'Đã dừng.' });
  };

  const errorLine = [...log].reverse().find((line) => line.tone === 'err')?.text || '';

  const kindButton = (value: Mode, label: string) => (
    <button key={value} type="button" disabled={running} onClick={() => setMode(value)}
      className={`rounded-full px-5 py-2.5 text-base font-semibold transition ${mode === value ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>
      {label}
    </button>
  );

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-full border border-slate-200 p-1">
          {kindButton('purchase', 'Mua vào')}{kindButton('sold', 'Bán ra')}{kindButton('both', 'Cả hai')}
        </div>
        {/* Ô trạng thái tiện ích: trông như nhãn thường; BẤM vào mới hiện lựa chọn ẩn (người dùng không biết là đổi được). */}
        <span role="button" tabIndex={-1} onClick={() => setOptionsOpen((o) => !o)}
          className={`inline-flex cursor-default select-none items-center gap-2 rounded-lg px-4 py-2.5 text-base ${extension ? 'bg-green-50 text-green-800' : 'bg-slate-100 text-slate-600'}`}>
          <span className={`h-2.5 w-2.5 rounded-full ${extension ? 'bg-green-500' : 'bg-slate-400'}`} />
          {extension ? `Đã bật extension ${extension}` : 'Chưa bật extension'}
        </span>
        {optionsOpen && (
          <div className="flex rounded-full border border-slate-200 p-1">
            <button type="button" disabled={running} onClick={() => changeShow(false)}
              className={`rounded-full px-4 py-2.5 text-base font-semibold transition ${!showWindow ? 'bg-slate-200 text-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>Thu nhỏ (chạy ngầm)</button>
            <button type="button" disabled={running} onClick={() => changeShow(true)}
              className={`rounded-full px-4 py-2.5 text-base font-semibold transition ${showWindow ? 'bg-slate-200 text-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>Phóng to (xem thao tác)</button>
          </div>
        )}
      </div>
      {mode !== 'sold' && (
        <label className="flex flex-wrap items-center gap-2 text-base text-slate-700">
          <span className="font-medium text-slate-600">Kết quả kiểm tra (hóa đơn mua vào)</span>
          <select className="text-input h-12 w-full max-w-xl text-base" value={check} disabled={running} onChange={(e) => setCheck(e.target.value)}>
            {CHECKS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            <option value="all">Cả 3 loại (chạy lần lượt)</option>
          </select>
        </label>
      )}
      {update?.status === 'updating' && (
        <p className="rounded-lg bg-brand-50 px-4 py-2.5 text-base text-brand-800">Đang tự cập nhật tiện ích lên bản {update.version}… trang sẽ tự tải lại sau vài giây.</p>
      )}
      {needReinstall && (
        <p className="rounded-lg border border-brand-red-200 bg-brand-red-50 px-4 py-2.5 text-base text-brand-red-700">
          Máy này cần <b>cài lại tiện ích đồng bộ 1 lần</b> theo hướng dẫn bên dưới (gỡ bản cũ trước). Từ đó tiện ích tự cập nhật mỗi khi mở web.
          {isAdmin && update?.text ? <span className="mt-1 block text-sm text-slate-600">{update.text}</span> : null}
        </p>
      )}
      {isAdmin && update?.status === 'error' && update.text && <p className="text-sm text-slate-500">Tự cập nhật tiện ích: {update.text}</p>}
      {/* Tải + tự cài tiện ích đồng bộ (mở sẵn khi máy này chưa cài / phải cài lại). */}
      <details className="rounded-lg border border-slate-200 p-3" open={!extension || needReinstall}>
        <summary className="cursor-pointer text-base font-semibold text-slate-700">{extension && !needReinstall ? 'Cài lại tiện ích đồng bộ' : 'Cài tiện ích đồng bộ (bắt buộc, làm 1 lần trên mỗi máy)'}</summary>
        <div className="mt-3">
          <ExtensionInstall file="SoSach-DongBo.zip" name="đồng bộ" autoUpdate note="Đã cài tiện ích đồng bộ thì có thể tắt tiện ích “Sổ Sách – Tải hóa đơn điện tử” bản gốc (bản đồng bộ đã có tự điền captcha + nút tải hóa đơn)." />
        </div>
      </details>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_auto_auto_auto]">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Tài khoản HĐĐT (MST)</span>
          <input className="text-input h-12 w-full text-base" value={username} disabled={running} onChange={(e) => setUsername(e.target.value)} placeholder="VD: 2902194847" autoComplete="off" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600"><KeyRound size={13} className="mr-1 inline" />Mật khẩu cổng thuế (không lưu)</span>
          <PasswordInput className="text-input h-12 w-full text-base" value={password} disabled={running} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !running) void start(); }} autoComplete="off" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">Ngày lập từ</span>
          <DateInput className="text-input h-12 w-44 text-base" value={from} disabled={running} onChange={changeFrom} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-600">đến</span>
          <DateInput className="text-input h-12 w-44 text-base" value={to} disabled={running} onChange={setTo} />
        </label>
        <div className="flex items-end gap-2">
          {running ? (
            <button className="button button-secondary h-12 px-6 text-base" onClick={cancel} type="button"><Square size={16} /> Dừng</button>
          ) : (
            <button className="button button-primary h-12 px-6 text-base" onClick={() => void start()} type="button"><RefreshCw size={18} /> Đồng bộ</button>
          )}
        </div>
      </div>

      {/* Ghi rõ ngày bằng chữ để kiểm tra lại trước khi đồng bộ. */}
      {from && to && (
        <div className={`text-base ${from > to ? 'text-red-700' : 'text-slate-700'}`}>
          Sẽ lấy hóa đơn lập từ <b>{longDate(from)}</b> đến <b>{longDate(to)}</b> <span className="text-slate-500">({dmy(from)} – {dmy(to)}, ngày/tháng/năm)</span>
          {from > to && ' — ngày bắt đầu đang sau ngày kết thúc'}
        </div>
      )}
      {(running || progress.pct > 0) && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3 text-base">
            <span className="font-medium text-slate-700">{progress.label || 'Đang đồng bộ…'}</span>
            <span className="tabular-nums text-slate-500">{Math.round(progress.pct * 100)}%{running ? ` · ${Math.floor((Date.now() - startedAt) / 1000)} giây` : ''}</span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-slate-200">
            <div className={`h-full rounded-full transition-all duration-500 ${errorLine && !running ? 'bg-red-500' : 'bg-teal-600'}`} style={{ width: `${Math.round(progress.pct * 100)}%` }} />
          </div>
          {running && <div className="text-sm text-slate-500">{showWindow ? 'Cửa sổ cổng thuế đang mở (tự đóng khi xong) — đừng bấm gì trong đó, đừng đóng nó.' : 'Đang chạy ngầm (cửa sổ cổng thuế thu nhỏ dưới thanh tác vụ, tự đóng khi xong) — đừng đóng nó.'}</div>}
          {!running && lastSync && !errorLine && <div className="text-sm text-slate-500">Đồng bộ lúc: <b>{lastSync.toLocaleTimeString('vi-VN')}</b></div>}
        </div>
      )}
      {/* Người dùng thường: chỉ 1 câu báo lỗi ngắn (dòng đầu, bỏ phần kỹ thuật). */}
      {!isAdmin && errorLine && !running && <div className="error-banner">{errorLine.split('\n')[0]}</div>}
      {isAdmin && log.length > 0 && (
        <div className="max-h-48 overflow-auto rounded-lg bg-slate-50 p-3 text-sm">
          {log.map((line, index) => <div key={index} className={line.tone === 'ok' ? 'text-green-700' : line.tone === 'err' ? 'whitespace-pre-wrap text-red-700' : 'text-slate-700'}>{line.text}</div>)}
        </div>
      )}
      {isAdmin && diagnostic && (
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
            Thông tin kỹ thuật (gửi cho người làm tool nếu đồng bộ lỗi)
            <button className="button button-secondary text-sm" type="button" onClick={() => copyText(diagnostic)}>Chép</button>
          </div>
          <textarea className="text-input h-40 w-full font-mono text-xs" readOnly value={diagnostic} onFocus={(e) => e.target.select()} />
        </div>
      )}
    </section>
  );
}
