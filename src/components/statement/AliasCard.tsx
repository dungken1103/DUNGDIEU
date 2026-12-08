import { useState } from 'react';
import { ChevronDown, ChevronUp, Users } from 'lucide-react';
import type { Company, NameAlias } from '../../types/transaction';
import { AliasEditor } from './AliasEditor';

/** Thẻ "Đối tượng" ở bước Hạch toán: sửa bảng viết tắt ngay cạnh bảng giao dịch, lưu xong bảng tự gợi ý lại. */
export function AliasCard({ company, busy, onSave }: { company: Company; busy: boolean; onSave: (aliases: NameAlias[]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="card" id="alias-panel">
      <button className="section-heading w-full text-left" onClick={() => setOpen(!open)} aria-expanded={open} type="button">
        <div>
          <p className="eyebrow">ĐỐI TƯỢNG</p>
          <h2><Users className="mr-2 inline text-slate-400" size={17} />{company.aliases.length} dòng viết tắt trong diễn giải</h2>
          <p className="muted mt-1">
            Chữ viết tắt trong diễn giải → tên khách hàng / nhà cung cấp, theo chiều tiền, vd <code>nop vj</code> → Vietjet. Lưu xong bảng tự gợi ý lại.
          </p>
        </div>
        {open ? <ChevronUp size={18} className="flex-none text-slate-400" /> : <ChevronDown size={18} className="flex-none text-slate-400" />}
      </button>
      {open && <AliasEditor key={company.id} company={company} busy={busy} onSave={onSave} onClose={() => setOpen(false)} />}
    </section>
  );
}
