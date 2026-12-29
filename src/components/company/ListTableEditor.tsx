import { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { matchesSearch } from '../../lib/core/text';
import { SearchInput } from '../common/SearchInput';
import { SheetTable } from '../common/SheetTable';
import type { Company } from '../../types/transaction';
import { confirmDialog } from '../../lib/ui/confirm';
import { useEscape } from '../../lib/ui/useEscape';

export type ListKind = 'customers' | 'suppliers' | 'employees' | 'bank-accounts' | 'sales' | 'purchases' | 'items';
type Row = Record<string, string>;
type Column = { key: string; label: string; width?: string; align?: 'right' };

export const LIST_CONFIG: Record<ListKind, { title: string; unit: string; columns: Column[] }> = {
  customers: { title: 'Danh sách khách hàng', unit: 'khách hàng', columns: [
    { key: 'code', label: 'Mã', width: '9rem' }, { key: 'name', label: 'Tên' }, { key: 'address', label: 'Địa chỉ' }, { key: 'taxCode', label: 'Mã số thuế', width: '9rem' }, { key: 'phone', label: 'Điện thoại', width: '9rem' },
  ] },
  suppliers: { title: 'Danh sách nhà cung cấp', unit: 'nhà cung cấp', columns: [
    { key: 'code', label: 'Mã', width: '9rem' }, { key: 'name', label: 'Tên' }, { key: 'address', label: 'Địa chỉ' }, { key: 'taxCode', label: 'Mã số thuế', width: '9rem' }, { key: 'phone', label: 'Điện thoại', width: '9rem' },
  ] },
  employees: { title: 'Danh sách nhân viên', unit: 'nhân viên', columns: [
    { key: 'code', label: 'Mã nhân viên', width: '10rem' }, { key: 'name', label: 'Tên nhân viên' },
  ] },
  'bank-accounts': { title: 'Tài khoản ngân hàng của công ty', unit: 'tài khoản', columns: [
    { key: 'accountNumber', label: 'Số tài khoản', width: '11rem' }, { key: 'bankName', label: 'Ngân hàng' }, { key: 'branch', label: 'Chi nhánh' }, { key: 'owner', label: 'Chủ tài khoản' }, { key: 'status', label: 'Trạng thái', width: '9rem' },
  ] },
  sales: { title: 'Sổ bán hàng', unit: 'chứng từ', columns: [
    { key: 'date', label: 'Ngày (DD/MM/YYYY)', width: '9rem' }, { key: 'voucherNo', label: 'Số chứng từ', width: '9rem' }, { key: 'invoiceNo', label: 'Số hóa đơn', width: '9rem' }, { key: 'code', label: 'Mã khách hàng', width: '9rem' }, { key: 'name', label: 'Tên khách hàng' }, { key: 'total', label: 'Tổng tiền', width: '9rem', align: 'right' },
  ] },
  purchases: { title: 'Sổ mua hàng', unit: 'chứng từ', columns: [
    { key: 'date', label: 'Ngày (DD/MM/YYYY)', width: '9rem' }, { key: 'voucherNo', label: 'Số chứng từ', width: '9rem' }, { key: 'invoiceNo', label: 'Số hóa đơn', width: '9rem' }, { key: 'code', label: 'Mã nhà cung cấp', width: '9rem' }, { key: 'name', label: 'Tên nhà cung cấp' }, { key: 'total', label: 'Tổng tiền', width: '9rem', align: 'right' },
  ] },
  items: { title: 'Hàng hóa, dịch vụ', unit: 'mặt hàng', columns: [
    { key: 'code', label: 'Mã', width: '10rem' }, { key: 'name', label: 'Tên hàng hóa, dịch vụ' }, { key: 'unit', label: 'ĐVT', width: '7rem' }, { key: 'altUnit', label: 'ĐVT chuyển đổi', width: '9rem' },
  ] },
};

export function listRows(kind: ListKind, company: Company): Row[] {
  switch (kind) {
    case 'customers':
    case 'suppliers':
    case 'employees':
      return (company[kind] || []).map(({ code, name, address, taxCode, phone }) => ({ code, name, address: address || '', taxCode: taxCode || '', phone: phone || '' }));
    case 'bank-accounts':
      return (company.bankAccounts || []).map(({ accountNumber, bankName, branch, owner, status }) => ({ accountNumber, bankName, branch: branch || '', owner: owner || '', status: status || '' }));
    case 'sales':
    case 'purchases':
      return company[kind].map((entry) => ({ date: entry.date, voucherNo: entry.voucherNo, invoiceNo: entry.invoiceNo, code: entry.code || '', name: entry.name, total: String(entry.total ?? '') }));
    case 'items':
      return (company.items || []).map(({ code, name, unit, altUnit }) => ({ code, name, unit: unit || '', altUnit: altUnit || '' }));
  }
}

const PAGE = 100;
let seq = 0;

/** Bảng sửa trực tiếp một danh mục: thêm dòng, sửa ô, xóa dòng, tìm; Lưu sẽ thay toàn bộ danh sách cũ. */
export function ListTableEditor({ kind, company, busy, onSave, onClose }: { kind: ListKind; company: Company; busy: boolean; onSave: (rows: Row[]) => Promise<string> | string | void; onClose: () => void }) {
  const config = LIST_CONFIG[kind];
  const [rows, setRows] = useState<(Row & { _key: string })[]>(() => listRows(kind, company).map((row) => ({ ...row, _key: `r${seq++}` })));
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(
    () => (search.trim() ? rows.filter((row) => matchesSearch(search, ...config.columns.map((column) => row[column.key]))) : rows),
    [rows, search, config],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * PAGE, current * PAGE + PAGE);

  const edit = (key: string, field: string, value: string) => {
    setDirty(true);
    setRows((list) => list.map((row) => (row._key === key ? { ...row, [field]: value } : row)));
  };
  const remove = (key: string) => {
    setDirty(true);
    setRows((list) => list.filter((row) => row._key !== key));
  };
  const add = () => {
    setDirty(true);
    setSearch('');
    setPage(0);
    setRows((list) => [{ ...Object.fromEntries(config.columns.map((column) => [column.key, ''])), _key: `r${seq++}` }, ...list]);
  };
  const insert = (key: string, where: 'above' | 'below') => {
    const index = rows.findIndex((row) => row._key === key) + (where === 'below' ? 1 : 0);
    const blank = { ...Object.fromEntries(config.columns.map((column) => [column.key, ''])), _key: `r${seq++}` };
    setDirty(true);
    setSearch('');
    setPage(Math.floor(index / PAGE));
    setRows([...rows.slice(0, index), blank, ...rows.slice(index)]);
  };
  const close = async () => {
    if (!dirty || await confirmDialog({ title: 'Thay đổi chưa lưu', message: 'Bỏ các thay đổi chưa lưu?', confirmText: 'Bỏ thay đổi', danger: true })) onClose();
  };
  useEscape(() => void close());
  const save = async () => {
    setError('');
    const message = await onSave(rows.map(({ _key, ...row }) => row));
    if (message) setError(message);
    else onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={config.title}>
      <div className="card panel-modal">
        <div className="section-heading">
          <div>
            <h2>{config.title}</h2>
            <p className="muted mt-1">{rows.length.toLocaleString('vi-VN')} {config.unit}. Sửa trực tiếp hoặc thêm dòng; bấm Lưu để thay danh sách cũ (vẫn có thể nhập lại bằng file Excel).</p>
          </div>
          <button className="button button-ghost" onClick={close} type="button" aria-label="Đóng"><X size={16} /></button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(0); }} placeholder="Tìm trong bảng…" />
          <button className="button button-secondary" onClick={add} disabled={busy} type="button"><Plus size={14} /> Thêm dòng</button>
          {pages > 1 && (
            <span className="ml-auto flex items-center gap-2 text-sm">
              <button className="button button-ghost" disabled={current === 0} onClick={() => setPage(current - 1)} type="button">‹</button>
              Trang {current + 1}/{pages} ({filtered.length.toLocaleString('vi-VN')} dòng)
              <button className="button button-ghost" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} type="button">›</button>
            </span>
          )}
        </div>
        {error && <p className="error-banner mt-3">{error}</p>}
        <div className="table-scroll mt-3">
          <SheetTable sheet={`list-${kind}`} rowActions={{ insert, remove }} className="users-table">
            <thead>
              <tr>
                <th style={{ width: '3rem' }}>#</th>
                {config.columns.map((column) => <th key={column.key} style={column.width ? { width: column.width } : undefined}>{column.label}</th>)}
                <th style={{ width: '3rem' }} />
              </tr>
            </thead>
            <tbody>
              {visible.map((row, index) => (
                <tr key={row._key} data-row={row._key}>
                  <td className="text-center text-xs text-slate-500">{current * PAGE + index + 1}</td>
                  {config.columns.map((column) => (
                    <td key={column.key}>
                      <input
                        className={`settings-input w-full ${column.align === 'right' ? 'text-right' : ''}`}
                        value={row[column.key]}
                        onChange={(event) => edit(row._key, column.key, event.target.value)}
                        aria-label={column.label}
                      />
                    </td>
                  ))}
                  <td><button className="icon-button" onClick={() => remove(row._key)} type="button" title="Xóa dòng" aria-label="Xóa dòng"><Trash2 size={14} /></button></td>
                </tr>
              ))}
              {!visible.length && <tr><td colSpan={config.columns.length + 2} className="py-6 text-center text-slate-500">Chưa có dòng nào — bấm "Thêm dòng" hoặc nhập file Excel.</td></tr>}
            </tbody>
          </SheetTable>
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <button className="button button-ghost" onClick={close} type="button">Đóng</button>
          <button className="button button-primary" onClick={() => void save()} disabled={busy || !dirty} type="button">Lưu danh sách</button>
        </div>
      </div>
    </div>
  );
}
