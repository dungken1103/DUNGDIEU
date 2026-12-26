import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { confirmDialog } from '../../lib/ui/confirm';

interface UpdateState { state: 'running' | 'ok' | 'none' | 'error'; message: string; startedAt: string; from?: string; to?: string; by?: string }
interface Status { available: boolean; reason?: string; current: string; state: UpdateState | null }
interface Schedule { enabled: boolean; time: string; last: { at: string; result: string; message: string } | null }
interface Check { current: string; latest: { version: string; sizeMB: number; newer: boolean } | null; hasToken: boolean; problem: string }

/** "20261211-1407" → "14:07 11/12/2026". */
const nice = (version?: string) => {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(version || '');
  return match ? `${match[4]}:${match[5]} ${match[3]}/${match[2]}/${match[1]}` : version || '?';
};

/** Admin bấm cập nhật máy chủ lên bản phát hành mới nhất ngay trên web (từ máy nào mở được web cũng được). */
export function SystemUpdatePanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  // Web tắt vài phút lúc đổi bản: gọi không được là chuyện bình thường, không phải lỗi.
  const [offline, setOffline] = useState(false);
  const wasRunning = useRef(false);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [time, setTime] = useState('13:00');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleNote, setScheduleNote] = useState('');

  const loadSchedule = useCallback(async () => {
    try {
      const { data } = await api.get<Schedule>('/system-update/schedule');
      setSchedule(data);
      setTime(data.time);
    } catch { /* bản máy chủ cũ chưa có tính năng này: ẩn phần cài đặt */ }
  }, []);
  useEffect(() => { void loadSchedule(); }, [loadSchedule]);

  const saveSchedule = async (enabled: boolean, nextTime: string) => {
    setSavingSchedule(true);
    setScheduleNote('');
    setError('');
    try {
      const { data } = await api.put<Schedule>('/system-update/schedule', { enabled, time: nextTime });
      setSchedule(data);
      setTime(data.time);
      setScheduleNote(data.enabled ? `Đã lưu: tự cập nhật hằng ngày lúc ${data.time} và mỗi khi bật máy.` : 'Đã TẮT tự cập nhật: máy chủ chỉ đổi bản khi bạn bấm nút ở trên.');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được cài đặt tự cập nhật.'));
    } finally {
      setSavingSchedule(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<Status>('/system-update/status');
      setStatus(data);
      setOffline(false);
      return data;
    } catch (requestError) {
      if (wasRunning.current) setOffline(true);
      else setError(await errorMessage(requestError, 'Không đọc được tình trạng cập nhật.'));
      return null;
    }
  }, []);

  const runCheck = useCallback(async () => {
    setChecking(true);
    setError('');
    try {
      const { data } = await api.post<Check>('/system-update/check');
      setCheck(data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không hỏi được bản mới nhất.'));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void load().then((data) => { if (data?.available && data.state?.state !== 'running') void runCheck(); });
  }, [load, runCheck]);

  const running = status?.state?.state === 'running' || (wasRunning.current && offline);
  useEffect(() => { if (status?.state?.state === 'running') wasRunning.current = true; }, [status]);

  // Đang cập nhật: hỏi tiến độ 3 giây / lần. Xong thì tự tải lại trang để lấy giao diện bản mới.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { void load(); }, 3000);
    return () => clearInterval(timer);
  }, [running, load]);
  useEffect(() => {
    if (wasRunning.current && status?.state?.state === 'ok') {
      const timer = setTimeout(() => window.location.reload(), 3000);
      return () => clearTimeout(timer);
    }
  }, [status]);

  const start = async () => {
    if (!(await confirmDialog({ title: 'Cập nhật máy chủ', message: 'Cập nhật máy chủ lên bản mới nhất?\n\nWeb sẽ tạm ngắt khoảng 1–3 phút, mọi người đang dùng bị ngắt. Bấm nút này là cập nhật NGAY: lượt máy chạy đang lấy hóa đơn và các lượt đang chờ sẽ mất, phải đẩy lại. Dữ liệu được sao lưu trước; bản mới lỗi thì máy tự quay lại bản cũ.', confirmText: 'Cập nhật' }))) return;
    setError('');
    wasRunning.current = true;
    try {
      const { data } = await api.post<Status>('/system-update/start');
      setStatus(data);
    } catch (requestError) {
      wasRunning.current = false;
      setError(await errorMessage(requestError, 'Không bắt đầu cập nhật được.'));
    }
  };

  const state = status?.state;
  const finished = !!state && state.state !== 'running';
  const canStart = !!status?.available && !running && !!check?.latest?.newer;

  return (
    <div className="admin-embed" role="presentation" onClick={running ? undefined : onClose}>
      <section className="card panel-modal" role="dialog" aria-modal="true" aria-label="Cập nhật phần mềm" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Cập nhật phần mềm</h2>
            <p className="muted mt-1 text-sm">Đưa máy chủ lên bản phát hành mới nhất. Làm được từ bất kỳ máy nào mở được web này, không cần ngồi ở máy chủ.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        {status && !status.available && <div className="error-banner mt-3" role="alert">{status.reason}</div>}

        {status?.available && (
          <div className="mt-4 space-y-3">
            <div className="rounded-lg border border-slate-200 p-3 text-sm">
              <div>Bản đang chạy: <b>{nice(status.current)}</b></div>
              {!running && (
                <div className="mt-1">
                  {checking && <span className="muted">Đang hỏi bản mới nhất…</span>}
                  {!checking && check?.latest && (check.latest.newer
                    ? <>Bản mới nhất: <b>{nice(check.latest.version)}</b> ({check.latest.sizeMB} MB)</>
                    : <span className="font-semibold text-emerald-700">Đang là bản mới nhất.</span>)}
                  {!checking && check && !check.latest && <span className="text-amber-700">{check.problem || (check.hasToken ? 'Chưa có bản phát hành nào.' : 'Máy chủ chưa có token cập nhật: ngồi ở máy chủ, mở "Cập nhật / quay lại bản cũ…" và nhập token một lần.')}</span>}
                </div>
              )}
            </div>

            {running && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm" role="status">
                <div className="flex items-center gap-2 font-semibold text-slate-800"><span className="spinner" /> Đang cập nhật{state?.to ? ` lên bản ${nice(state.to)}` : ''}…</div>
                <div className="mt-1 text-slate-600">{offline ? 'Web đang khởi động lại, trang sẽ tự cập nhật khi web lên (khoảng 1–3 phút).' : state?.message}</div>
                <div className="muted mt-1 text-xs">Không cần làm gì, cũng không tắt máy chủ. Xong trang tự tải lại.</div>
              </div>
            )}

            {finished && !running && state && (
              <div className={`rounded-lg border p-3 text-sm ${state.state === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`} role="status">
                <div className="flex items-center gap-2 font-semibold">
                  {state.state === 'error' ? 'Lần cập nhật gần nhất không thành công' : <><CheckCircle2 size={16} /> {state.state === 'ok' ? 'Đã cập nhật xong' : 'Không có gì để cập nhật'}</>}
                </div>
                <div className="mt-1">{state.message}</div>
              </div>
            )}

            {schedule && (
              <div className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="font-semibold text-slate-800">Tự cập nhật</div>
                <p className="muted mt-1">Mỗi lần cập nhật web tắt 1–3 phút, người đang dùng web sẽ bị ngắt, nên chọn giờ ít người làm (vd. giờ trưa). Đến giờ mà máy chạy hóa đơn còn lượt thì máy chủ chờ chạy xong hết rồi mới cập nhật.</p>
                <label className="mt-2 flex items-center gap-2">
                  <input type="checkbox" checked={schedule.enabled} disabled={savingSchedule || running} onChange={(event) => void saveSchedule(event.target.checked, time)} />
                  <span>Tự cập nhật khi có bản mới</span>
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span>Giờ kiểm tra hằng ngày:</span>
                  <input className="text-input w-28" type="time" value={time} disabled={!schedule.enabled || savingSchedule || running} onChange={(event) => setTime(event.target.value)} />
                  <button className="button button-secondary" disabled={!schedule.enabled || savingSchedule || running || !time || time === schedule.time} onClick={() => void saveSchedule(true, time)} type="button">Lưu giờ</button>
                  <span className="muted">(ngoài ra máy chủ còn tự kiểm tra mỗi khi bật máy)</span>
                </div>
                {scheduleNote && <div className="mt-2 font-medium text-emerald-700">{scheduleNote}</div>}
                {schedule.last && <div className="muted mt-2 text-xs">Lần tự chạy gần nhất ({schedule.last.at}): {schedule.last.message}</div>}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button className="button button-primary" disabled={!canStart} onClick={() => void start()} type="button">
                <Download size={15} /> {check?.latest?.newer ? `Cập nhật lên bản ${nice(check.latest.version)}` : 'Cập nhật'}
              </button>
              <button className="button button-ghost" disabled={checking || running} onClick={() => void runCheck()} type="button">
                <RefreshCw size={15} /> Kiểm tra lại
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
