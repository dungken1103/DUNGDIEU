import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { api } from '../../lib/core/api';
import { type RunNotice, missingText, noticeTitle } from '../../lib/invoice/runNotice';

const POLL_MS = 15_000;

/** Bảng to giữa màn hình báo lượt lấy hóa đơn đã kết thúc. Chỉ tắt bằng OK / X / Esc, bấm ra ngoài không tắt (khỏi lỡ tay). */
export function RunNoticeDialog({ notice, onClose }: { notice: RunNotice; onClose: () => void }) {
  const okRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    okRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.repeat) closeRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [notice.id]);
  const missing = missingText(notice);
  const good = notice.ok && !missing;
  const Icon = good ? CheckCircle2 : AlertTriangle;
  return (
    <div className="modal-backdrop confirm-backdrop" role="presentation">
      <section className="card relative flex max-h-[85vh] w-full max-w-2xl flex-col p-6 shadow-2xl sm:p-8" role="alertdialog" aria-modal="true" aria-label={noticeTitle(notice)} data-testid="run-notice">
        <button className="button button-ghost absolute right-3 top-3" type="button" aria-label="Đóng" title="Đóng" onClick={onClose}><X size={22} /></button>
        <div className="flex flex-col items-center gap-3 text-center">
          <Icon size={56} className={good ? 'text-green-600' : notice.ok ? 'text-amber-500' : 'text-red-600'} />
          <h2 className="text-2xl font-bold text-slate-900">{noticeTitle(notice)}</h2>
          {notice.companyName && <p className="text-lg font-semibold text-slate-800">{notice.companyName}{notice.year ? ` (năm ${notice.year})` : ''}</p>}
          {notice.range && <p className="text-base text-slate-600">{notice.range}</p>}
        </div>
        <div className="mt-4 min-h-0 overflow-y-auto whitespace-pre-line break-words text-center text-base text-slate-700">{notice.message}</div>
        {missing && <p className="mt-3 text-center text-base font-medium text-amber-700">{missing}</p>}
        <div className="mt-6 flex justify-center">
          <button ref={okRef} className="button button-primary h-12 text-lg" style={{ minWidth: 180 }} type="button" onClick={onClose}>OK</button>
        </div>
      </section>
    </div>
  );
}

/**
 * Thông báo các lượt đã đẩy lên máy chủ, theo TÀI KHOẢN đẩy: đang ở màn hình nào cũng hiện, tắt máy rồi mở lại vẫn thấy.
 * Bấm OK / X ở một tab thì các tab khác tự tắt theo (lần hỏi kế tiếp).
 */
export function RunNotices() {
  const [notices, setNotices] = useState<RunNotice[]>([]);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    let busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const { data } = await api.get<RunNotice[]>('/tax-portal/notices', { timeout: 20_000 });
        if (!live || !Array.isArray(data)) return;
        // Lần báo "đã xem" trước bị rớt mạng → gửi lại, không hiện lại.
        for (const { id } of data) if (seen.current.has(id)) void api.post(`/tax-portal/notices/${id}/seen`).catch(() => undefined);
        setNotices(data.filter(({ id }) => !seen.current.has(id)));
      } catch { /* mạng chập chờn → lần sau hỏi lại */ } finally { busy = false; }
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, []);
  const current = notices[0];
  if (!current) return null;
  return <RunNoticeDialog key={current.id} notice={current} onClose={() => {
    seen.current.add(current.id);
    setNotices((list) => list.filter(({ id }) => id !== current.id));
    void api.post(`/tax-portal/notices/${current.id}/seen`).catch(() => undefined);
  }} />;
}
