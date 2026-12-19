import { useCallback, useEffect, useState } from 'react';
import { Check, KeyRound, Pencil, Plus, Power, Trash2, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { ExcelFilterCell } from '../common/ExcelFilter';
import { SheetTable } from '../common/SheetTable';
import { useExcelFilter } from '../../lib/core/excelFilter';
import { confirmDialog } from '../../lib/ui/confirm';

type KeyStatus = 'ACTIVE' | 'EXHAUSTED' | 'INVALID' | 'DISABLED';

interface ApiKeyRow {
  id: number;
  label: string;
  maskedKey: string;
  status: KeyStatus;
  exhaustedUntil: string | null;
  lastError: string | null;
  lastUsedAt: string | null;
  callsToday: number;
  callsTotal: number;
}

interface KeyEvent {
  id: number;
  at: string;
  type: string;
  keyLabel: string;
  message: string;
}

const POLL_MS = 5000;

const STATUS_BADGE: Record<KeyStatus, { label: string; className: string }> = {
  ACTIVE: { label: 'Sẵn sàng', className: 'badge-ok' },
  EXHAUSTED: { label: 'Hết hạn mức', className: 'badge-warn' },
  INVALID: { label: 'Key lỗi', className: 'badge-error' },
  DISABLED: { label: 'Đã tắt', className: 'badge-neutral' },
};

const EVENT_BADGE: Record<string, string> = {
  EXHAUSTED: 'badge-warn',
  INVALID: 'badge-error',
  NO_KEY: 'badge-error',
  SWITCHED: 'badge-info',
  RESTORED: 'badge-ok',
  ENABLED: 'badge-ok',
  ADDED: 'badge-ok',
};

const formatTime = (value: string | null) => (value ? new Date(value).toLocaleString('vi-VN') : '—');

/**
 * Thẻ ở bước "Công ty & danh mục" cho mọi người dùng: chỉ cho biết đã dùng mấy / tổng số key (hôm nay).
 * Thêm / sửa / xóa key nằm riêng trong menu admin (KeysManagePanel).
 */
export function KeysSummary() {
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => api.get<ApiKeyRow[]>('/keys').then(({ data }) => { setKeys(data); setError(''); }).catch(async (requestError) => setError(await errorMessage(requestError, 'Không tải được số key.')));
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, []);

  const total = keys?.length ?? 0;
  const used = keys?.filter((row) => row.callsToday > 0).length ?? 0;
  const usable = keys?.filter((row) => row.status === 'ACTIVE').length ?? 0;
  return (
    <section className="card">
      <p className="eyebrow">GEMINI</p>
      <h2><KeyRound className="mr-2 inline text-slate-400" size={17} />API key</h2>
      {error && <div className="error-banner mt-3" role="alert">{error}</div>}
      {keys && (
        <p className="muted mt-1">
          {total === 0
            ? 'Chưa có key nào — nhờ quản trị viên thêm key để bóc tách sao kê.'
            : <>Đã dùng <b className="text-slate-700">{used}/{total}</b> key hôm nay{usable === 0 ? ' — không còn key khả dụng, nhờ quản trị viên thêm key mới.' : ` · còn ${usable} key khả dụng. Hết hạn mức sẽ tự chuyển sang key kế tiếp.`}</>}
        </p>
      )}
    </section>
  );
}

/** Admin thêm / sửa / xóa key (mở từ menu tài khoản → Quản trị → API key). */
export function KeysManagePanel({ onClose }: { onClose: () => void }) {
  const isAdmin = true;
  const [editing, setEditing] = useState<{ id: number; label: string } | null>(null);
  const keyValues = useCallback(({ row, index }: { row: ApiKeyRow; index: number }): Record<string, unknown> => ({
    index: index + 1, label: row.label, key: row.maskedKey, status: STATUS_BADGE[row.status].label, today: row.callsToday, total: row.callsTotal,
    lastUsed: formatTime(row.lastUsedAt), note: row.status === 'EXHAUSTED' ? `Dùng lại lúc ${formatTime(row.exhaustedUntil)}` : row.lastError,
  }), []);
  const excel = useExcelFilter(keyValues);
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [events, setEvents] = useState<KeyEvent[]>([]);
  const [input, setInput] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [keyList, eventList] = await Promise.all([
        api.get<ApiKeyRow[]>('/keys'),
        isAdmin ? api.get<KeyEvent[]>('/keys/events', { params: { limit: 30 } }) : Promise.resolve({ data: [] as KeyEvent[] }),
      ]);
      setKeys(keyList.data);
      setEvents(eventList.data);
      setError('');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh sách API key.'));
    }
  }, [isAdmin]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    try {
      await action();
      await load();
    } catch (requestError) {
      setError(await errorMessage(requestError, failure));
    } finally {
      setBusy(false);
    }
  };

  const addKeys = () =>
    run(async () => {
      await api.post('/keys', { apiKey: input, label: label || undefined });
      setInput('');
      setLabel('');
    }, 'Không thêm được key.');

  const toggle = (row: ApiKeyRow) =>
    run(() => api.patch(`/keys/${row.id}`, { status: row.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }), 'Không đổi được trạng thái key.');

  const rename = () => {
    if (!editing) return;
    const { id, label: newLabel } = editing;
    setEditing(null);
    if (newLabel.trim()) void run(() => api.patch(`/keys/${id}`, { label: newLabel.trim() }), 'Không đổi được tên key.');
  };

  const remove = async (row: ApiKeyRow) => {
    if (await confirmDialog({ title: 'Xóa key', message: `Xóa key "${row.label}"?`, confirmText: 'Xóa', danger: true })) void run(() => api.delete(`/keys/${row.id}`), 'Không xóa được key.');
  };

  const usable = keys.filter((row) => row.status === 'ACTIVE');
  const current = usable[0];

  return (
    <div className="admin-embed" role="presentation" onClick={onClose}>
    <section className="card panel-modal" role="dialog" aria-modal="true" aria-label="API key" onClick={(event) => event.stopPropagation()}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">GEMINI · QUẢN TRỊ</p>
          <h2><KeyRound className="mr-2 inline text-slate-400" size={17} />API key</h2>
          <p className="muted mt-1">
            {keys.length === 0
              ? 'Chưa có key nào. Thêm key để bóc tách sao kê.'
              : usable.length === 0
                ? 'Không còn key khả dụng — thêm key mới để tiếp tục.'
                : `Đang dùng "${current.label}" · ${usable.length}/${keys.length} key khả dụng. Hết hạn mức sẽ tự chuyển sang key kế tiếp.`}
          </p>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
      </div>

      {error && <div className="error-banner mt-4" role="alert">{error}</div>}

      {(
        <>
          {isAdmin && <div className="mt-5 flex flex-wrap items-start gap-2">
            <textarea
              className="text-input min-h-20 min-w-80 flex-1 py-2"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Dán một hoặc nhiều API key (mỗi dòng một key)"
              aria-label="API key"
            />
            <input className="text-input w-44" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Tên gợi nhớ (tùy chọn)" aria-label="Tên gợi nhớ" />
            <button className="button button-primary" disabled={busy || !input.trim()} onClick={addKeys} type="button"><Plus size={14} /> Thêm key</button>
          </div>}

          <div className="table-scroll mt-4">
            <SheetTable sheet="keys" className="transaction-table" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th>#</th><th>TÊN</th><th>KEY</th><th>TRẠNG THÁI</th><th>HÔM NAY</th><th>TỔNG</th><th>DÙNG LẦN CUỐI</th><th>GHI CHÚ</th>{isAdmin && <th />}
                </tr>
                <tr>
                  {['index', 'label', 'key', 'status', 'today', 'total', 'lastUsed', 'note', ...(isAdmin ? [''] : [])].map((name, index) => (
                    <ExcelFilterCell key={index} name={name || undefined} rows={keys.map((row, i) => ({ row, index: i }))} state={excel} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {keys.length === 0 && <tr><td className="empty-table" colSpan={isAdmin ? 9 : 8}>Chưa có key.</td></tr>}
                {excel.apply(keys.map((row, index) => ({ row, index }))).map(({ row, index }) => (
                  <tr key={row.id}>
                    <td>{index + 1}</td>
                    <td className="font-semibold text-slate-700">
                      {editing?.id === row.id ? (
                        <span className="flex items-center gap-1">
                          <input className="text-input w-36" value={editing.label} autoFocus maxLength={60} onChange={(event) => setEditing({ id: row.id, label: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') rename(); if (event.key === 'Escape') setEditing(null); }} aria-label="Tên key" />
                          <button className="icon-button" onClick={rename} title="Lưu tên" type="button"><Check size={15} /></button>
                        </span>
                      ) : row.label}
                      {row.id === current?.id && <span className="badge badge-info ml-2">Đang dùng</span>}
                    </td>
                    <td className="font-mono">{row.maskedKey}</td>
                    <td><span className={`badge ${STATUS_BADGE[row.status].className}`}>{STATUS_BADGE[row.status].label}</span></td>
                    <td>{row.callsToday}</td>
                    <td>{row.callsTotal}</td>
                    <td>{formatTime(row.lastUsedAt)}</td>
                    <td className="max-w-72 text-slate-500">
                      {row.status === 'EXHAUSTED' && <>Dùng lại lúc {formatTime(row.exhaustedUntil)}</>}
                      {row.status === 'INVALID' && <span title={row.lastError || ''}>{(row.lastError || '').slice(0, 80)}</span>}
                    </td>
                    {isAdmin && <td className="whitespace-nowrap">
                      <button className="icon-button" disabled={busy} onClick={() => setEditing({ id: row.id, label: row.label })} title="Sửa tên key" type="button"><Pencil size={15} /></button>
                      <button className="icon-button" disabled={busy} onClick={() => toggle(row)} title={row.status === 'ACTIVE' ? 'Tắt key' : 'Bật lại key'} type="button"><Power size={15} /></button>
                      <button className="icon-button danger-icon" disabled={busy} onClick={() => remove(row)} title="Xóa key" type="button"><Trash2 size={15} /></button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </SheetTable>
          </div>

          {isAdmin && <>
          <p className="eyebrow mt-5">NHẬT KÝ ĐỔI KEY</p>
          <ul className="mt-2 space-y-1 text-[11px]">
            {events.length === 0 && <li className="muted">Chưa có sự kiện.</li>}
            {events.map((event) => (
              <li className="flex flex-wrap items-center gap-2" key={event.id}>
                <span className="muted w-36 shrink-0">{formatTime(event.at)}</span>
                <span className={`badge ${EVENT_BADGE[event.type] || 'badge-neutral'}`}>{event.type}</span>
                <strong className="text-slate-600">{event.keyLabel}</strong>
                <span className="text-slate-500">{event.message}</span>
              </li>
            ))}
          </ul>
          </>}
        </>
      )}
    </section>
    </div>
  );
}
