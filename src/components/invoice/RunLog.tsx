import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownToLine, LoaderCircle, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { getInvoiceVersionLog } from '../../lib/invoice/invoiceSessions';

/** Một dòng nhật ký: giờ (ISO, có thể trống) + nội dung. */
export interface LogLine { at?: string; text: string }

/** Trang đang hiện tối đa ngần này dòng cuối (nhật ký dài vẫn tải về đủ bằng nút Tải về). */
const MAX_SHOWN = 5000;
const POLL_MS = 3000;
/** Lượt vừa kết thúc: hỏi thêm chừng này nữa — máy chạy gửi nốt các dòng cuối ("Đã dừng.") ở nhịp báo sau. */
const TAIL_MS = 60_000;

const timeOf = (at?: string) => (at ? new Date(at).toLocaleTimeString('vi-VN', { hour12: false }) : '');
const toneOf = (text: string) =>
  text.startsWith('[Máy chủ]') ? 'font-semibold text-teal-800'
    : /^(\[\d+\] )?(Lỗi|LỖI)|lỗi:|thất bại|không (được|chuyển|tìm thấy|đọc được)|Không (được|chuyển|tìm thấy|đọc được)/.test(text) ? 'text-red-700'
      : 'text-slate-700';

/** Tải nhật ký thành tệp .txt (mỗi dòng "giờ  nội dung"). */
function downloadLog(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const safeName = (text: string) => text.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'nhat-ky';

/** Khung chữ nhật ký: cuộn tới cuối khi có dòng mới (trừ khi người xem đang kéo lên đọc dòng cũ). */
function LogBox({ lines, empty }: { lines: LogLine[]; empty: string }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  return (
    <div ref={box} className="mt-2 max-h-[28rem] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-xs leading-5"
      onScroll={(event) => {
        const el = event.currentTarget;
        stick.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
      }}>
      {!lines.length && <div className="muted">{empty}</div>}
      {lines.map((line, index) => (
        <div key={index} className={`whitespace-pre-wrap break-words ${toneOf(line.text)}`}>
          {line.at && <span className="mr-2 select-none text-slate-400">{timeOf(line.at)}</span>}{line.text}
        </div>
      ))}
    </div>
  );
}

interface JobLogPage {
  id: string;
  status: string;
  phase?: string;
  companyName: string;
  username: string;
  startedAt?: string;
  finishedAt?: string;
  skippedLines: number;
  lines: { n: number; at: string; text: string }[];
  next: number;
}
const STATUS: Record<string, string> = { RUNNING: 'Đang chạy', QUEUED: 'Đang chờ', DONE: 'Xong', FAILED: 'Lỗi', CANCELLED: 'Đã dừng' };
const BADGE: Record<string, string> = { RUNNING: 'badge-info', QUEUED: 'badge-neutral', DONE: 'badge-ok', FAILED: 'badge-error', CANCELLED: 'badge-neutral' };

/**
 * Nhật ký một lượt máy chạy, lấy từ máy chủ (không phụ thuộc tab đang chạy lượt) → mở ở tab / máy khác, hay F5, vẫn thấy
 * quá trình chạy từ đầu và chạy tiếp (hỏi dòng mới mỗi 3 giây tới khi lượt xong).
 */
export function RunnerJobLog({ jobId, onClose, onGone }: { jobId: string; onClose: () => void; /** Máy chủ không còn lượt này (hết hạn / khởi động lại). */ onGone?: () => void }) {
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;
  const [lines, setLines] = useState<LogLine[]>([]);
  const [info, setInfo] = useState<Omit<JobLogPage, 'lines'> | null>(null);
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState(0);
  const all = useRef<LogLine[]>([]);
  useEffect(() => {
    let live = true;
    let timer = 0;
    let next = 0;
    all.current = [];
    setLines([]);
    setInfo(null);
    setError('');
    setSkipped(0);
    const again = (ms: number) => { if (live) timer = window.setTimeout(() => void load(), ms); };
    const load = async () => {
      if (document.hidden) return again(POLL_MS); // tab ẩn: chưa hỏi, hiện lại thì hỏi tiếp
      try {
        const { data } = await api.get<JobLogPage>(`/tax-portal/queue/${encodeURIComponent(jobId)}/log`, { params: { after: next }, timeout: 20_000 });
        if (!live) return;
        const { lines: fresh, ...rest } = data;
        if (!next && data.skippedLines) setSkipped(data.skippedLines);
        next = data.next;
        setInfo(rest);
        setError('');
        if (fresh.length) {
          all.current = [...all.current, ...fresh.map((line) => ({ at: line.at, text: line.text }))].slice(-50_000);
          setLines(all.current.slice(-MAX_SHOWN));
        }
        const active = data.status === 'RUNNING' || data.status === 'QUEUED';
        const tail = data.finishedAt && Date.now() - new Date(data.finishedAt).getTime() < TAIL_MS;
        if (active || tail) again(POLL_MS);
      } catch (requestError) {
        if (!live) return;
        const status = (requestError as { response?: { status?: number } })?.response?.status;
        setError(await errorMessage(requestError, 'Không tải được nhật ký.'));
        if (status === 404 && onGoneRef.current) return onGoneRef.current();
        if (status !== 404 && status !== 403) again(10_000); // mạng chập chờn → thử lại; hết hạn / không có quyền thì thôi
      }
    };
    void load();
    return () => { live = false; window.clearTimeout(timer); };
  }, [jobId]);

  const active = info?.status === 'RUNNING' || info?.status === 'QUEUED';
  const title = info ? (info.companyName || `MST ${info.username}`) : 'Đang tải…';
  return (
    <div className="mt-3 rounded-lg border border-teal-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-slate-800">Nhật ký: {title}</span>
        {info && <span className={`badge ${BADGE[info.status] || 'badge-neutral'}`}>{STATUS[info.status] || info.status}</span>}
        {active && <LoaderCircle size={14} className="animate-spin text-teal-600" />}
        {info?.startedAt && <span className="muted">bắt đầu {timeOf(info.startedAt)}</span>}
        {info?.finishedAt && <span className="muted">· kết thúc {timeOf(info.finishedAt)}</span>}
        <span className="muted">· {all.current.length} dòng{active ? ' · tự cập nhật mỗi 3 giây' : ''}</span>
        <div className="ml-auto flex items-center gap-1">
          <button className="button button-ghost" type="button" disabled={!all.current.length}
            onClick={() => downloadLog(`nhat-ky-${safeName(title)}-${new Date().toISOString().slice(0, 10)}.txt`,
              (skipped ? `(… bỏ ${skipped} dòng đầu)\n` : '') + all.current.map((line) => `${timeOf(line.at)}  ${line.text}`).join('\n'))}>
            <ArrowDownToLine size={14} /> Tải về
          </button>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Đóng nhật ký" title="Đóng nhật ký"><X size={16} /></button>
        </div>
      </div>
      {error && <div className="mt-2 text-sm font-medium text-red-700">{error}</div>}
      {skipped > 0 && <div className="muted mt-1 text-xs">Nhật ký dài — máy chủ chỉ giữ các dòng cuối (bỏ {skipped} dòng đầu).</div>}
      {all.current.length > lines.length && <div className="muted mt-1 text-xs">Đang hiện {lines.length} dòng cuối — bấm Tải về để xem đủ {all.current.length} dòng.</div>}
      <LogBox lines={lines} empty={info ? 'Chưa có dòng nào (máy chạy gửi nhật ký vài giây một lần).' : 'Đang tải nhật ký…'} />
    </div>
  );
}

/** Nhật ký lượt lấy đã lưu kèm một bản của phiên (xem lại sau khi lượt xong, kể cả máy chủ đã khởi động lại). */
export function VersionLog({ versionId, label, onClose }: { versionId: string; label: string; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setText(null);
    setError('');
    getInvoiceVersionLog(versionId)
      .then((data) => { if (live) setText(data.log || ''); })
      .catch(async (requestError) => { if (live) setError(await errorMessage(requestError, 'Không tải được nhật ký của bản.')); });
    return () => { live = false; };
  }, [versionId]);
  const lines: LogLine[] = (text || '').split('\n').filter(Boolean).map((line) => ({ text: line }));
  return (
    <div className="mt-2 rounded-lg border border-teal-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-slate-800">Nhật ký lượt lấy · {label}</span>
        {text === null && !error && <LoaderCircle size={14} className="animate-spin text-slate-400" />}
        {text !== null && <span className="muted">{lines.length} dòng</span>}
        <div className="ml-auto flex items-center gap-1">
          <button className="button button-ghost" type="button" disabled={!text}
            onClick={() => downloadLog(`nhat-ky-ban-${safeName(label)}.txt`, text || '')}>
            <ArrowDownToLine size={14} /> Tải về
          </button>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Đóng nhật ký" title="Đóng nhật ký"><X size={16} /></button>
        </div>
      </div>
      {error && <div className="mt-2 text-sm font-medium text-red-700">{error}</div>}
      {text !== null && <LogBox lines={lines.slice(-MAX_SHOWN)} empty="Bản này không có nhật ký." />}
      {lines.length > MAX_SHOWN && <div className="muted mt-1 text-xs">Đang hiện {MAX_SHOWN} dòng cuối — bấm Tải về để xem đủ.</div>}
    </div>
  );
}
