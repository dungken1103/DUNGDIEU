import { useRef, useState } from 'react';
import { Pencil, Upload } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { askImportMode } from '../../lib/ui/confirm';
import type { Company } from '../../types/transaction';
import { ListTableEditor } from '../company/ListTableEditor';

export type CatalogKind = 'customers' | 'suppliers' | 'items';

const LABEL: Record<CatalogKind, { title: string; unit: string }> = {
  customers: { title: 'Khách hàng', unit: 'khách hàng' },
  suppliers: { title: 'Nhà cung cấp', unit: 'nhà cung cấp' },
  items: { title: 'Hàng hóa, dịch vụ', unit: 'mặt hàng' },
};

const countOf = (company: Company | null, kind: CatalogKind) => (kind === 'items' ? company?.items?.length : company?.[kind]?.length) || 0;

/**
 * Danh mục của công ty trên trang chứng từ mua / bán: mỗi danh mục nhập file (nhập thêm hoặc thay toàn bộ) và sửa trên bảng.
 * Đổi xong gọi `onChanged` để trang tính lại mã.
 */
export function CatalogBar({ companyId, company, kinds, busy, hint, onChanged, onError }: {
  companyId: string;
  company: Company | null;
  kinds: CatalogKind[];
  busy: boolean;
  hint: string;
  onChanged: () => Promise<void> | void;
  onError: (message: string) => void;
}) {
  const [working, setWorking] = useState(false);
  const [editing, setEditing] = useState<CatalogKind | null>(null);
  const inputs = useRef<Partial<Record<CatalogKind, HTMLInputElement | null>>>({});
  const disabled = busy || working;

  const run = async (action: () => Promise<void>, fallback: string) => {
    setWorking(true);
    onError('');
    try {
      await action();
    } catch (requestError) {
      onError(await errorMessage(requestError, fallback));
    } finally {
      setWorking(false);
    }
  };

  const importFile = async (kind: CatalogKind, file: File) => {
    const mode = await askImportMode(countOf(company, kind), LABEL[kind].unit);
    if (!mode) return;
    await run(async () => {
      const form = new FormData();
      form.append('file', file);
      form.append('mode', mode);
      await api.post(kind === 'items' ? `/companies/${companyId}/catalog-items` : `/companies/${companyId}/catalog/${kind}`, form);
      await onChanged();
    }, 'Không nhập được file danh mục.');
  };

  const save = async (kind: CatalogKind, rows: Record<string, string>[]) => {
    let message = '';
    await run(async () => {
      await api.put(`/companies/${companyId}/lists/${kind}`, { rows });
      await onChanged();
      message = 'Đã lưu danh sách.';
      setEditing(null);
    }, 'Không lưu được danh sách.');
    return message;
  };

  return (
    <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="font-medium text-slate-700">Danh mục của công ty:</span>
        {kinds.map((kind) => (
          <span key={kind} className="flex items-center gap-2">
            <button className="link-button" disabled={disabled} onClick={() => inputs.current[kind]?.click()} type="button"
              title="Nhập file Excel — chọn nhập thêm vào danh sách đang có hoặc thay toàn bộ">
              <Upload size={13} /> {LABEL[kind].title} ({countOf(company, kind)})
            </button>
            <button className="link-button" disabled={disabled || !company} onClick={() => setEditing((current) => (current === kind ? null : kind))} type="button"
              title="Xem và sửa danh sách: thêm dòng, sửa ô, xóa dòng">
              <Pencil size={12} /> Sửa
            </button>
            <input ref={(element) => { inputs.current[kind] = element; }} className="hidden" type="file" accept=".xlsx,.xls" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importFile(kind, file);
              event.target.value = '';
            }} />
          </span>
        ))}
        {working && <span className="spinner spinner-dark" />}
      </div>
      <p className="muted mt-1 text-xs">{hint}</p>
      {editing && company && (
        <div className="mt-3">
          <ListTableEditor key={`${company.id}-${editing}`} kind={editing} company={company} busy={disabled}
            onSave={(rows) => save(editing, rows)} onClose={() => setEditing(null)} />
        </div>
      )}
    </div>
  );
}
