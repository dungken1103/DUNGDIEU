import { useCallback, useEffect, useState } from 'react';
import { Building2, Plus, RotateCcw, Save, Search, Trash2, Undo2, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { matchesSearch } from '../../lib/core/text';
import { confirmDialog } from '../../lib/ui/confirm';
import type { CompanySummary } from '../../types/transaction';
import { SearchInput } from '../common/SearchInput';
import { SheetTable } from '../common/SheetTable';

interface TrashItem { id: string; name: string; taxCode: string; deletedAt: string }
interface Draft { name: string; taxCode: string }
interface TaxLookup { found: boolean; name?: string; unavailable?: boolean }

const cleanTaxCode = (text: string) => text.replace(/\s/g, '');
const shortDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('vi-VN') : '');

/**
 * Quản lý công ty (admin + quản lý): thêm, đổi tên, gắn / bỏ MST, xóa (vào thùng rác) và khôi phục.
 * MST không bắt buộc — để trống vẫn lưu được.
 */
export function CompanyManagePanel({ onClose }: { onClose: () => void }) {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [adding, setAdding] = useState<Draft>({ name: '', taxCode: '' });
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [showTrash, setShowTrash] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [list, deleted] = await Promise.all([api.get<CompanySummary[]>('/companies'), api.get<TrashItem[]>('/companies/trash')]);
      setCompanies(list.data);
      setTrash(deleted.data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh sách công ty.'));
    }
  }, []);
  useEffect(() => void load(), [load]);

  /** Chạy một thao tác: khóa nút, báo lỗi / thông báo, tải lại danh sách. */
  const run = async (key: string, action: () => Promise<string>, fallback: string) => {
    setBusy(key);
    setError('');
    setNotice('');
    try {
      setNotice(await action());
      await load();
    } catch (requestError) {
      setError(await errorMessage(requestError, fallback));
    } finally {
      setBusy('');
    }
  };

  /** Tra tên doanh nghiệp theo MST (dữ liệu Cục Thuế) để điền sẵn tên. */
  const lookupName = async (taxCode: string): Promise<string | null> => {
    const digits = taxCode.replace(/\D/g, '').slice(0, 10);
    if (digits.length !== 10) {
      setError('Nhập đủ 10 số MST rồi mới tra tên được.');
      return null;
    }
    setError('');
    setNotice('');
    try {
      const { data } = await api.get<TaxLookup>(`/companies/tax-lookup/${digits}`);
      if (data.found && data.name) return data.name;
      setError(data.unavailable ? 'Chưa kết nối được dịch vụ tra cứu MST, thử lại sau.' : `Không thấy MST ${digits} trong dữ liệu Cục Thuế (có thể doanh nghiệp mới).`);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tra được tên theo MST.'));
    }
    return null;
  };

  const draftOf = (company: CompanySummary): Draft => drafts[company.id] ?? { name: company.name, taxCode: company.taxCode || '' };
  const isDirty = (company: CompanySummary) => {
    const draft = drafts[company.id];
    return !!draft && (draft.name.trim() !== company.name || cleanTaxCode(draft.taxCode) !== (company.taxCode || ''));
  };
  const edit = (company: CompanySummary, patch: Partial<Draft>) => setDrafts({ ...drafts, [company.id]: { ...draftOf(company), ...patch } });
  const dropDraft = (id: string) => setDrafts(({ [id]: _drop, ...rest }) => rest);

  const create = () => run('new', async () => {
    const { data } = await api.post<CompanySummary>('/companies', { name: adding.name, taxCode: cleanTaxCode(adding.taxCode) });
    setAdding({ name: '', taxCode: '' });
    return `Đã thêm công ty "${data.name}".`;
  }, 'Không thêm được công ty.');

  const save = (company: CompanySummary) => run(company.id, async () => {
    const draft = draftOf(company);
    const taxCode = cleanTaxCode(draft.taxCode);
    // MST trước (hay bị trùng / sai định dạng) để lỗi thì chưa đổi tên.
    if (taxCode !== (company.taxCode || '')) await api.put(`/companies/${company.id}/tax-code`, { taxCode });
    if (draft.name.trim() !== company.name) await api.patch(`/companies/${company.id}`, { name: draft.name });
    dropDraft(company.id);
    return `Đã lưu công ty "${draft.name.trim()}".`;
  }, 'Không lưu được công ty.');

  const remove = async (company: CompanySummary) => {
    const ok = await confirmDialog({
      title: 'Xóa công ty',
      message: `Xóa công ty "${company.name}"${company.taxCode ? ` (MST ${company.taxCode})` : ''}?

Công ty được chuyển vào thùng rác ở cuối bảng này, khôi phục lại được (giữ nguyên danh mục, quy tắc, phân quyền). Các phiên sao kê / hóa đơn đã lưu không bị xóa.`,
      confirmText: 'Xóa',
      danger: true,
    });
    if (!ok) return;
    await run(company.id, async () => {
      await api.delete(`/companies/${company.id}`);
      dropDraft(company.id);
      return `Đã chuyển "${company.name}" vào thùng rác.`;
    }, 'Không xóa được công ty.');
  };

  const restore = (item: TrashItem) => run(item.id, async () => {
    const { data } = await api.post<{ name: string; droppedTaxCode: string }>(`/companies/trash/${item.id}/restore`);
    return data.droppedTaxCode
      ? `Đã khôi phục "${data.name}". MST ${data.droppedTaxCode} đang thuộc công ty khác nên đã bỏ trống — gắn lại nếu cần.`
      : `Đã khôi phục "${data.name}".`;
  }, 'Không khôi phục được công ty.');

  const shown = companies.filter((company) => matchesSearch(query, company.name, company.taxCode));
  const pendingCount = companies.filter(isDirty).length;
  const noTaxCount = companies.filter((company) => !company.taxCode).length;

  return (
    <div className="admin-embed" role="dialog" aria-modal="true">
      <section className="card panel-modal">
        <div className="section-heading">
          <div>
            <p className="eyebrow">QUẢN TRỊ</p>
            <h2><Building2 className="mr-2 inline text-slate-400" size={18} />Công ty {pendingCount > 0 && <span className="badge badge-warn">{pendingCount} chưa lưu</span>}</h2>
            <p className="muted mt-1">
              Thêm, đổi tên, gắn MST, xóa công ty. MST không bắt buộc (để trống vẫn lưu được); có MST thì lúc đồng bộ hóa đơn sẽ kiểm tra đúng công ty.
              Xóa = chuyển vào thùng rác, khôi phục được.
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        {notice && <div className="notice-banner mt-3" role="status">{notice}</div>}

        {/* Thêm công ty mới */}
        <form className="mt-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
            MST (không bắt buộc)
            <span className="flex gap-1">
              <input className="text-input h-9 w-40" value={adding.taxCode} onChange={(event) => setAdding({ ...adding, taxCode: event.target.value })} placeholder="0312345678" />
              <button className="icon-button h-9" title="Tra tên theo MST" disabled={busy !== ''} onClick={async () => { const name = await lookupName(adding.taxCode); if (name) setAdding((current) => ({ ...current, name })); }} type="button"><Search size={14} /></button>
            </span>
          </label>
          <label className="flex min-w-[18rem] flex-1 flex-col gap-1 text-xs font-semibold text-slate-600">
            Tên công ty
            <input className="text-input h-9" value={adding.name} onChange={(event) => setAdding({ ...adding, name: event.target.value })} placeholder="Công ty TNHH …" />
          </label>
          <button className="button button-primary h-9" disabled={busy !== '' || !adding.name.trim()} type="submit"><Plus size={14} /> Thêm công ty</button>
        </form>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <SearchInput className="w-full sm:w-96" value={query} onChange={setQuery} placeholder="Tìm theo tên, MST…" count={shown.length} total={companies.length} />
          {noTaxCount > 0 && <span className="muted text-xs">{noTaxCount} công ty chưa gắn MST</span>}
        </div>

        <div className="table-scroll mt-3">
          <SheetTable sheet="company-manage" className="transaction-table">
            <thead>
              <tr><th className="w-12">STT</th><th className="min-w-[24rem]">Tên công ty</th><th className="w-56">MST</th><th>Ngày tạo</th><th>Khách hàng / NCC</th><th /></tr>
            </thead>
            <tbody>
              {shown.map((company, index) => {
                const draft = draftOf(company);
                const dirty = isDirty(company);
                const locked = busy !== '';
                return (
                  <tr key={company.id} className={dirty ? 'bg-amber-50' : ''}>
                    <td className="text-center text-xs text-slate-500">{index + 1}</td>
                    <td><input className="text-input h-8 w-full" value={draft.name} disabled={locked} onChange={(event) => edit(company, { name: event.target.value })} /></td>
                    <td>
                      <span className="flex gap-1">
                        <input className="text-input h-8 w-36" value={draft.taxCode} disabled={locked} placeholder="Chưa gắn" onChange={(event) => edit(company, { taxCode: event.target.value })} />
                        <button className="icon-button h-8" title="Tra tên theo MST rồi điền vào ô tên" disabled={locked || !draft.taxCode.trim()} onClick={async () => { const name = await lookupName(draft.taxCode); if (name) edit(company, { name, taxCode: draft.taxCode }); }} type="button"><Search size={14} /></button>
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-xs">{shortDate(company.createdAt)}</td>
                    <td className="whitespace-nowrap text-center text-xs">{company.customerCount} / {company.supplierCount}</td>
                    <td className="whitespace-nowrap">
                      <span className="flex gap-1">
                        {dirty && (
                          <>
                            <button className="button button-primary h-8 px-3" disabled={locked || !draft.name.trim()} onClick={() => void save(company)} type="button"><Save size={14} /> Lưu</button>
                            <button className="icon-button" title="Hoàn tác" disabled={locked} onClick={() => dropDraft(company.id)} type="button"><RotateCcw size={14} /></button>
                          </>
                        )}
                        <button className="icon-button text-red-600" title="Xóa công ty (vào thùng rác)" disabled={locked} onClick={() => void remove(company)} type="button"><Trash2 size={14} /></button>
                      </span>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td className="empty-table" colSpan={6}>Không có công ty nào.</td></tr>}
            </tbody>
          </SheetTable>
        </div>

        {/* Thùng rác */}
        <div className="mt-4">
          <button className="button button-ghost h-8" onClick={() => setShowTrash(!showTrash)} type="button"><Trash2 size={14} /> Thùng rác ({trash.length})</button>
          {showTrash && (
            <div className="table-scroll mt-2">
              <SheetTable sheet="company-manage-2" className="transaction-table">
                <thead><tr><th>Tên công ty</th><th>MST</th><th>Ngày xóa</th><th /></tr></thead>
                <tbody>
                  {trash.map((item) => (
                    <tr key={item.id}>
                      <td>{item.name}</td>
                      <td className="text-xs">{item.taxCode || '—'}</td>
                      <td className="whitespace-nowrap text-xs">{new Date(item.deletedAt).toLocaleString('vi-VN')}</td>
                      <td><button className="button button-ghost h-8" disabled={busy !== ''} onClick={() => void restore(item)} type="button"><Undo2 size={14} /> Khôi phục</button></td>
                    </tr>
                  ))}
                  {!trash.length && <tr><td className="empty-table" colSpan={4}>Thùng rác trống.</td></tr>}
                </tbody>
              </SheetTable>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
