import { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { SheetTable } from '../common/SheetTable';
import { matchesSearch } from '../../lib/core/text';
import { confirmDialog } from '../../lib/ui/confirm';
import { useEscape } from '../../lib/ui/useEscape';

export interface SurnameRow {
  id: number;
  name: string;
  source: 'seed' | 'user' | 'admin';
  addedBy: string | null;
  createdAt: string;
}

const SOURCE_LABEL: Record<SurnameRow['source'], string> = { seed: 'Có sẵn', user: 'Người dùng thêm', admin: 'Admin thêm' };

/** Bảng họ (chỉ admin): xem, thêm, xóa. Người dùng bấm "Giữ họ này" ở thẻ CCCD thì họ tự vào đây (nguồn "Người dùng thêm"). */
export function SurnamesPanel({ rows, onChange, onClose }: { rows: SurnameRow[]; onChange: (rows: SurnameRow[]) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<'all' | SurnameRow['source']>('all');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const shown = useMemo(
    () => rows.filter((row) => (source === 'all' || row.source === source) && matchesSearch(query, row.name, row.addedBy)),
    [rows, query, source],
  );
  const userAdded = rows.filter((row) => row.source === 'user').length;

  useEscape(onClose);

  const add = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post<SurnameRow>('/labor/surnames', { name: input });
      onChange([...rows.filter((row) => row.id !== data.id), data]);
      setInput('');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không thêm được họ.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: SurnameRow) => {
    if (!(await confirmDialog({ title: 'Xóa họ', message: `Xóa họ "${row.name}" khỏi bảng? Họ này sẽ lại được gợi ý / hỏi khi gặp.`, confirmText: 'Xóa', danger: true }))) return;
    setBusy(true);
    setError('');
    try {
      onChange((await api.delete<SurnameRow[]>(`/labor/surnames/${row.id}`)).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xóa được họ.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="card panel-modal" role="dialog" aria-modal="true" aria-label="Bảng họ" onClick={(event) => event.stopPropagation()}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">THÔNG TIN NGƯỜI LAO ĐỘNG</p>
            <h2>Bảng họ ({rows.length})</h2>
            <p className="muted mt-1">
              Họ có trong bảng thì đọc ảnh không hỏi lại. Họ chưa có: người dùng bấm "Giữ" là tự thêm vào đây ({userAdded} họ do người dùng thêm) — xem lại và xóa họ đọc sai tại đây.
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input className="text-input w-56" value={input} placeholder="Thêm họ (một tiếng, có dấu)" aria-label="Họ mới"
            onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && input.trim() && !busy) void add(); }} />
          <button className="button button-primary" disabled={busy || !input.trim()} onClick={() => void add()} type="button"><Plus size={14} /> Thêm</button>
          <input className="text-input ml-auto w-48" value={query} placeholder="Tìm họ / người thêm" aria-label="Tìm" onChange={(event) => setQuery(event.target.value)} />
          <select className="cell-select w-48" value={source} onChange={(event) => setSource(event.target.value as typeof source)} aria-label="Lọc theo nguồn">
            <option value="all">Mọi nguồn</option>
            <option value="user">Người dùng thêm ({userAdded})</option>
            <option value="admin">Admin thêm</option>
            <option value="seed">Có sẵn</option>
          </select>
        </div>
        {error && <div className="error-banner mt-3" role="alert">{error}</div>}

        <div className="table-scroll mt-3" style={{ maxHeight: '55vh' }}>
          <SheetTable sheet="surnames" className="transaction-table">
            <thead><tr><th>HỌ</th><th>NGUỒN</th><th>NGƯỜI THÊM</th><th>NGÀY THÊM</th><th /></tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td className="empty-table" colSpan={5}>Không có họ nào khớp.</td></tr>}
              {shown.map((row) => (
                <tr key={row.id}>
                  <td className="font-semibold text-slate-700">{row.name}</td>
                  <td><span className={`badge ${row.source === 'user' ? 'badge-warn' : row.source === 'admin' ? 'badge-info' : 'badge-neutral'}`}>{SOURCE_LABEL[row.source]}</span></td>
                  <td>{row.addedBy || '—'}</td>
                  <td className="whitespace-nowrap">{new Date(row.createdAt).toLocaleString('vi-VN')}</td>
                  <td><button className="icon-button danger-icon" disabled={busy} onClick={() => void remove(row)} title="Xóa họ" type="button"><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </SheetTable>
        </div>
      </section>
    </div>
  );
}
