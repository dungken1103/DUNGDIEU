import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { AccountingRule } from '../types/transaction';

interface RulesEditorProps {
  rules: AccountingRule[];
  saving: boolean;
  onSave: (rules: AccountingRule[]) => void;
  onClose: () => void;
}

const newRule = (): AccountingRule => ({
  id: crypto.randomUUID(),
  keyword: '',
  direction: 'OUT',
  debitAccount: '',
  creditAccount: '',
  objectCode: '',
  reason: '',
});

export function RulesEditor({ rules, saving, onSave, onClose }: RulesEditorProps) {
  const [draft, setDraft] = useState<AccountingRule[]>(rules.length ? rules : [newRule()]);

  const update = (id: string, patch: Partial<AccountingRule>) =>
    setDraft(draft.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="preview-modal rules-modal" role="dialog" aria-modal="true" aria-label="Quy tắc hạch toán" onClick={(event) => event.stopPropagation()}>
        <div className="preview-header">
          <div>
            <div className="font-semibold text-slate-800">Quy tắc hạch toán</div>
            <div className="text-xs text-slate-500">
              Áp dụng quy tắc đầu tiên khớp từ khóa (không phân biệt hoa thường, có dấu hay không; nhiều từ khóa cách nhau bằng dấu |).
              TK trống thì dùng TK ngân hàng cho phía ngân hàng, phía còn lại để trống chờ nhập.
            </div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <table className="transaction-table rules-table">
            <thead>
              <tr><th>Từ khóa trong diễn giải</th><th>Chiều tiền</th><th>TK Nợ</th><th>TK Có</th><th>Mã đối tượng (khi không có tên IN HOA)</th><th>Lý do thu/chi</th><th /></tr>
            </thead>
            <tbody>
              {draft.map((rule) => (
                <tr key={rule.id}>
                  <td><input className="text-input w-full" value={rule.keyword} placeholder="vd: nop vj|nop vietjet" onChange={(event) => update(rule.id, { keyword: event.target.value })} /></td>
                  <td>
                    <select className="cell-select" value={rule.direction} onChange={(event) => update(rule.id, { direction: event.target.value as AccountingRule['direction'] })}>
                      <option value="IN">Tiền vào</option>
                      <option value="OUT">Tiền ra</option>
                      <option value="ANY">Cả hai</option>
                    </select>
                  </td>
                  <td><input className="text-input w-20" value={rule.debitAccount} onChange={(event) => update(rule.id, { debitAccount: event.target.value })} /></td>
                  <td><input className="text-input w-20" value={rule.creditAccount} onChange={(event) => update(rule.id, { creditAccount: event.target.value })} /></td>
                  <td><input className="text-input w-full" list="object-codes" value={rule.objectCode} onChange={(event) => update(rule.id, { objectCode: event.target.value })} /></td>
                  <td><input className="text-input w-full" value={rule.reason} onChange={(event) => update(rule.id, { reason: event.target.value })} /></td>
                  <td><button className="icon-button danger-icon" onClick={() => setDraft(draft.filter((item) => item.id !== rule.id))} aria-label="Xóa quy tắc" type="button"><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="button button-ghost mt-3" onClick={() => setDraft([...draft, newRule()])} type="button"><Plus size={14} /> Thêm quy tắc</button>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 p-3">
          <button className="button button-ghost" onClick={onClose} type="button">Hủy</button>
          <button className="button button-primary" disabled={saving} onClick={() => onSave(draft)} type="button">{saving ? 'Đang lưu…' : 'Lưu & áp dụng'}</button>
        </div>
      </div>
    </div>
  );
}
