import { useCallback, useEffect, useMemo, useState } from 'react';
import { RotateCcw, Save, ShieldCheck, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { ROLE_LABELS, type User } from '../../lib/core/auth';
import { matchesSearch } from '../../lib/core/text';
import { useExcelFilter } from '../../lib/core/excelFilter';
import type { CompanySummary } from '../../types/transaction';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { MultiSelect } from '../common/MultiSelect';
import { SheetTable } from '../common/SheetTable';
import { SearchInput } from '../common/SearchInput';

type AccessUser = User & { companyIds: string[] };

const STATUS_LABELS: Record<User['status'], string> = { ACTIVE: 'Hoạt động', PENDING: 'Chờ duyệt', DISABLED: 'Đã khóa' };

/**
 * Phân quyền công ty (admin + quản lý): mỗi tài khoản người dùng chỉ thấy và làm việc với các công ty được phân.
 * Admin và quản lý luôn thấy mọi công ty.
 */
export function CompanyAccessPanel({ onClose }: { onClose: () => void }) {
  const [users, setUsers] = useState<AccessUser[]>([]);
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  // Bản đang sửa của từng tài khoản (chưa lưu).
  const [drafts, setDrafts] = useState<Record<number, string[]>>({});
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [access, list] = await Promise.all([api.get<AccessUser[]>('/auth/access'), api.get<CompanySummary[]>('/companies')]);
      setUsers(access.data);
      setCompanies(list.data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh sách phân quyền.'));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const options = useMemo(() => companies.map((company) => ({ value: company.id, label: company.name })), [companies]);
  const nameOf = useMemo(() => new Map(companies.map((company) => [company.id, company.name])), [companies]);
  const limited = (user: AccessUser) => user.role === 'USER';
  const selectedOf = (user: AccessUser) => drafts[user.id] ?? user.companyIds;
  const isDirty = (user: AccessUser) => drafts[user.id] !== undefined && [...drafts[user.id]].sort().join('|') !== [...user.companyIds].sort().join('|');

  const userValues = useCallback((user: AccessUser): Record<string, unknown> => ({
    name: user.name,
    email: user.email,
    role: ROLE_LABELS[user.role] || user.role,
    status: STATUS_LABELS[user.status],
    companies: limited(user) ? selectedOf(user).map((id) => nameOf.get(id) || '').filter(Boolean) : 'Tất cả công ty',
    count: limited(user) ? selectedOf(user).length : companies.length,
  }), [drafts, nameOf, companies.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const excel = useExcelFilter(userValues);
  const searched = users.filter((user) => matchesSearch(query, user.name, user.email, ROLE_LABELS[user.role], limited(user) ? selectedOf(user).map((id) => nameOf.get(id)) : ''));
  const shown = excel.apply(searched);

  const save = async (user: AccessUser) => {
    setBusyId(user.id);
    setError('');
    setNotice('');
    try {
      const { data } = await api.put<AccessUser[]>(`/auth/access/${user.id}`, { companyIds: selectedOf(user) });
      setUsers(data);
      setDrafts(({ [user.id]: _saved, ...rest }) => rest);
      // Đếm theo dữ liệu máy chủ trả về (đã lưu thật), không theo lựa chọn trên màn hình.
      const savedCount = data.find((item) => item.id === user.id)?.companyIds.length ?? 0;
      setNotice(`Đã lưu: ${user.name || user.email} được phân ${savedCount} công ty.`);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được phân quyền.'));
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = users.filter(isDirty).length;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <section className="card panel-modal">
        <div className="section-heading">
          <div>
            <p className="eyebrow">QUẢN TRỊ</p>
            <h2><ShieldCheck className="mr-2 inline text-slate-400" size={18} />Phân quyền công ty {pendingCount > 0 && <span className="badge badge-warn">{pendingCount} chưa lưu</span>}</h2>
            <p className="muted mt-1">
              Tài khoản <b>Người dùng</b> chỉ thấy và làm việc với các công ty được phân ở đây. <b>Quản trị viên</b> và <b>Quản lý</b> luôn thấy mọi công ty.
              Đổi quyền tài khoản ở mục Người dùng (chỉ quản trị viên).
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        {notice && <div className="notice-banner mt-3" role="status">{notice}</div>}

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <SearchInput className="w-full sm:w-96" value={query} onChange={setQuery} placeholder="Tìm theo tên, email, công ty…" count={shown.length} total={users.length} />
          <ExcelFilterStatus state={excel} shown={shown.length} total={searched.length} />
        </div>

        <div className="table-scroll mt-4">
          {/* Chừa chỗ cho danh sách chọn công ty của các dòng cuối. */}
          <div className="pb-72">
          <SheetTable sheet="company-access" className="transaction-table">
            <thead>
              <tr><th>Họ tên</th><th>Email</th><th>Quyền</th><th>Trạng thái</th><th className="min-w-[28rem]">Công ty được phân</th><th>Số công ty</th><th /></tr>
              <tr>
                {['name', 'email', 'role', 'status', 'companies', 'count', ''].map((name, index) => (
                  <ExcelFilterCell key={index} name={name || undefined} rows={searched} state={excel} />
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((user) => (
                <tr key={user.id} className={isDirty(user) ? 'bg-amber-50' : ''}>
                  <td className="font-medium text-slate-700">{user.name}</td>
                  <td className="text-xs">{user.email}</td>
                  <td><span className={`badge ${user.role === 'USER' ? 'badge-neutral' : 'badge-info'}`}>{ROLE_LABELS[user.role] || user.role}</span></td>
                  <td className="text-xs">{STATUS_LABELS[user.status]}</td>
                  <td>
                    {limited(user) ? (
                      <MultiSelect
                        options={options}
                        value={selectedOf(user)}
                        onChange={(next) => setDrafts({ ...drafts, [user.id]: next })}
                        placeholder="Chưa được phân công ty nào — gõ tên để chọn…"
                        disabled={busyId === user.id}
                      />
                    ) : (
                      <span className="muted text-xs">Thấy tất cả công ty</span>
                    )}
                  </td>
                  <td className="text-center">{limited(user) ? selectedOf(user).length : '—'}</td>
                  <td className="whitespace-nowrap">
                    {limited(user) && isDirty(user) && (
                      <span className="flex gap-1">
                        <button className="button button-primary h-8 px-3" disabled={busyId !== null} onClick={() => void save(user)} type="button"><Save size={14} /> Lưu</button>
                        <button className="icon-button" title="Hoàn tác" onClick={() => setDrafts(({ [user.id]: _undo, ...rest }) => rest)} type="button"><RotateCcw size={14} /></button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {!shown.length && <tr><td className="empty-table" colSpan={7}>Không có tài khoản nào.</td></tr>}
            </tbody>
          </SheetTable>
          </div>
        </div>
      </section>
    </div>
  );
}
