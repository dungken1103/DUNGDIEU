import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { SheetTable } from '../common/SheetTable';
import type { Company, NameAlias } from '../../types/transaction';

interface Row { key: string; id: string; keyword: string; name: string; direction: '' | 'IN' | 'OUT' }

let seq = 0;
const rowKey = () => `alias-${seq++}`;
const toRow = (alias: NameAlias): Row => ({ key: rowKey(), id: alias.id, keyword: alias.keyword, name: alias.name, direction: alias.direction || '' });
const emptyRow = (): Row => ({ key: rowKey(), id: '', keyword: '', name: '', direction: '' });

/** Bảng viết tắt dạng dòng: mỗi dòng một bộ từ khóa (ngăn bằng "|" nghĩa là HOẶC) → tên khách hàng / nhà cung cấp. */
export function AliasEditor({ company, busy, onSave, onClose }: { company: Company; busy: boolean; onSave: (aliases: NameAlias[]) => Promise<string>; onClose: () => void }) {
  const [error, setError] = useState('');
  const [rows, setRows] = useState<Row[]>(() => (company.aliases.length ? company.aliases.map(toRow) : [emptyRow()]));

  const names = useMemo(
    () => [...new Set([...company.customers, ...company.suppliers].map((item) => item.name).concat([...company.sales, ...company.purchases].map((entry) => entry.name)))]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'vi')),
    [company],
  );

  const update = (key: string, patch: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = () => setRows((current) => [...current, emptyRow()]);
  /** Dòng chỉ có một nửa (có từ khóa mà chưa có tên, hoặc ngược lại) sẽ không được lưu → báo trước. */
  const incomplete = rows.filter((row) => !!row.keyword.trim() !== !!row.name.trim()).length;

  /** Lưu được mới đóng; lỗi thì giữ nguyên bảng đang sửa và báo ngay cạnh nút. */
  const save = async () => {
    setError('');
    const failed = await onSave(
      rows
        .map((row) => ({
          id: row.id,
          keyword: row.keyword.split('|').map((part) => part.trim()).filter(Boolean).join('|'),
          name: row.name.trim(),
          ...(row.direction ? { direction: row.direction } : {}),
        }))
        .filter((row) => row.keyword && row.name),
    );
    if (failed) setError(failed);
    else onClose();
  };

  return (
    <div className="mt-3">
      <p className="muted text-xs">
        Nhiều cách viết cho cùng một tên: ghi chung một ô, ngăn bằng <code>|</code> (nghĩa là <b>hoặc</b>), vd <code>nop vj | nop vietjet</code>. Không phân biệt dấu, hoa thường.
      </p>
      <datalist id="alias-names">{names.map((name) => <option key={name} value={name} />)}</datalist>
      <div className="table-scroll mt-2">
        <SheetTable sheet="alias" className="transaction-table" style={{ width: '100%' }}>
          <thead>
            <tr><th>Từ khóa trong diễn giải</th><th>Chiều tiền</th><th>Tên khách hàng / nhà cung cấp</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td className="w-2/5">
                  <div className="flex gap-1">
                    <input className="text-input w-full" value={row.keyword} placeholder="vd: nop vj | nop vietjet" onChange={(event) => update(row.key, { keyword: event.target.value })} />
                    <button
                      className="button button-ghost flex-none"
                      title="Thêm một cách viết khác (hoặc)"
                      disabled={!row.keyword.trim() || /\|\s*$/.test(row.keyword)}
                      onClick={(event) => {
                        update(row.key, { keyword: `${row.keyword.trim()} | ` });
                        (event.currentTarget.previousElementSibling as HTMLInputElement | null)?.focus();
                      }}
                      type="button"
                    >
                      + hoặc
                    </button>
                  </div>
                </td>
                <td className="w-36">
                  <select className="cell-select w-full" value={row.direction} onChange={(event) => update(row.key, { direction: event.target.value as Row['direction'] })}>
                    <option value="">Cả hai</option>
                    <option value="IN">Tiền vào</option>
                    <option value="OUT">Tiền ra</option>
                  </select>
                </td>
                <td>
                  <input className="text-input w-full" list="alias-names" value={row.name} placeholder="Chọn hoặc gõ đúng tên trong sổ" onChange={(event) => update(row.key, { name: event.target.value })} />
                </td>
                <td className="w-10">
                  <button className="icon-button" title="Xóa dòng" onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))} type="button"><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td className="empty-table" colSpan={4}>Chưa có dòng nào.</td></tr>}
          </tbody>
        </SheetTable>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="button button-ghost" onClick={add} type="button"><Plus size={14} /> Thêm dòng</button>
        {incomplete > 0 && <span className="text-xs text-amber-700">{incomplete} dòng thiếu từ khóa hoặc tên sẽ không được lưu.</span>}
        {error && <span className="text-xs font-semibold text-rose-700" role="alert">Chưa lưu được: {error}</span>}
        <div className="ml-auto flex gap-2">
          <button className="button button-ghost" onClick={onClose} type="button">Hủy</button>
          <button className="button button-primary" onClick={() => void save()} disabled={busy} type="button">Lưu</button>
        </div>
      </div>
    </div>
  );
}
