import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Download, Plus, Trash2, Upload, X } from 'lucide-react';
import { findRule } from '../../lib/statement/accounting';
import { api, downloadFile, errorMessage } from '../../lib/core/api';
import { matchesSearch, normalizeText } from '../../lib/core/text';
import { SearchInput } from '../common/SearchInput';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { useExcelFilter } from '../../lib/core/excelFilter';
import type { AccountingRule, Transaction } from '../../types/transaction';
import { SheetTable } from '../common/SheetTable';
import { newId } from '../../lib/core/id';

interface RulesEditorProps {
  rules: AccountingRule[];
  saving: boolean;
  /** Trả về '' khi lưu được, ngược lại là câu báo lỗi (hiện ngay dưới bảng). */
  onSave: (rules: AccountingRule[]) => Promise<string> | string | void;
  /** Chế độ hộp thoại (tab Công ty). Bỏ trống khi hiển thị ngay trong trang (inline). */
  onClose?: () => void;
  /** Hiển thị ngay trong tab Hạch toán, thu gọn / mở được. */
  inline?: boolean;
  /** Giao dịch đang làm: đếm mỗi quy tắc đang áp dụng cho bao nhiêu dòng. */
  transactions?: Transaction[];
  /** Quy tắc mới tạo từ một dòng giao dịch ("+ Quy tắc"); đổi key mỗi lần bấm. */
  seed?: { key: number; rule: Partial<AccountingRule> } | null;
}

/** Dòng có nội dung (từ khóa không bắt buộc: trống = quy tắc mặc định). */
const isFilled = (rule: AccountingRule) =>
  [rule.keyword, rule.debitAccount, rule.creditAccount, rule.objectCode, rule.reason].some((value) => (value || '').trim()) ||
  rule.objectSource === 'EMPLOYEE' ||
  (!!rule.voucherType && rule.voucherType !== 'AUTO');

const newRule = (): AccountingRule => ({
  id: newId(),
  keyword: '',
  direction: 'OUT',
  debitAccount: '',
  creditAccount: '',
  objectCode: '',
  reason: '',
  voucherType: 'AUTO',
  objectSource: 'FIXED',
});

export function RulesEditor({ rules, saving, onSave, onClose, inline = false, transactions, seed }: RulesEditorProps) {
  const [draft, setDraft] = useState<AccountingRule[]>(rules.length ? rules : inline ? [] : [newRule()]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(rules);

  // Đã lưu (công ty cập nhật) → lấy lại danh sách quy tắc mới từ máy chủ.
  useEffect(() => {
    setDraft(rules.length ? rules : inline ? [] : [newRule()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules]);

  // "+ Quy tắc" từ một dòng giao dịch: thêm dòng quy tắc điền sẵn, mở bảng và cuộn tới.
  useEffect(() => {
    if (!seed) return;
    setDraft((current) => [...current, { ...newRule(), ...seed.rule, id: newId() }]);
    setOpen(true);
    setTimeout(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }, [seed?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Số giao dịch mỗi quy tắc (bản đang sửa) đang áp dụng — quy tắc đầu tiên khớp thắng. */
  const matchCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!transactions) return counts;
    const active = draft.filter(isFilled);
    for (const transaction of transactions) {
      const rule = findRule(transaction, active);
      if (rule) counts.set(rule.id, (counts.get(rule.id) || 0) + 1);
    }
    return counts;
  }, [draft, transactions]);
  // Lọc kiểu Excel theo từng cột.
  const ruleValues = useCallback((rule: AccountingRule): Record<string, unknown> => ({
    keyword: rule.keyword || '(mặc định — không từ khóa)',
    count: matchCounts.get(rule.id) || 0,
    direction: rule.direction === 'IN' ? 'Tiền vào' : rule.direction === 'OUT' ? 'Tiền ra' : 'Cả hai',
    debitAccount: rule.debitAccount,
    creditAccount: rule.creditAccount,
    object: rule.objectSource === 'EMPLOYEE' ? 'Lấy từ danh sách nhân viên' : rule.objectCode,
    reason: rule.reason,
    voucherType: ({ AUTO: 'Theo chiều tiền', RECEIPT: 'Phiếu thu tiền gửi', PAYMENT: 'Phiếu chi tiền gửi', CASH_RECEIPT: 'Phiếu thu tiền mặt', CASH_PAYMENT: 'Phiếu chi tiền mặt' } as Record<string, string>)[rule.voucherType || 'AUTO'],
  }), [matchCounts]);
  const excel = useExcelFilter(ruleValues);

  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'import' | 'export' | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  /** Nhập từ Excel: quy tắc trùng từ khóa được thay, còn lại thêm vào cuối. Chưa lưu cho đến khi bấm "Lưu & áp dụng". */
  const importFile = async (file: File) => {
    setBusy('import');
    setMessage(null);
    try {
      const data = new FormData();
      data.append('file', file);
      const { data: result } = await api.post<{ rules: AccountingRule[] }>('/companies/rules/import', data);
      // Quy tắc có từ khóa trùng thì thay; quy tắc mặc định (không từ khóa) trùng chiều tiền thì thay.
      const key = (rule: AccountingRule) => normalizeText(rule.keyword) || `(mặc định) ${rule.direction}`;
      const imported = new Map(result.rules.map((rule) => [key(rule), rule]));
      const kept = draft.filter(isFilled);
      const replaced = kept.filter((rule) => imported.has(key(rule))).length;
      const merged = kept.map((rule) => imported.get(key(rule)) || rule);
      const added = result.rules.filter((rule) => !kept.some((other) => key(other) === key(rule)));
      setDraft([...merged, ...added]);
      setMessage({
        error: false,
        text: `Đã đọc ${result.rules.length} quy tắc từ "${file.name}": thêm ${added.length}, thay ${replaced} quy tắc trùng từ khóa. Bấm "Lưu & áp dụng" để lưu.`,
      });
    } catch (error) {
      setMessage({ error: true, text: await errorMessage(error, 'Không đọc được file quy tắc.') });
    } finally {
      setBusy(null);
    }
  };

  const exportFile = async () => {
    setBusy('export');
    setMessage(null);
    try {
      await downloadFile('/companies/rules/export', { rules: draft.filter(isFilled) }, 'Quy_tac_hach_toan.xlsx');
    } catch (error) {
      setMessage({ error: true, text: await errorMessage(error, 'Không xuất được file quy tắc.') });
    } finally {
      setBusy(null);
    }
  };

  const update = (id: string, patch: Partial<AccountingRule>) =>
    setDraft(draft.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));

  const hint = (
    <>
      Áp dụng quy tắc đầu tiên khớp từ khóa (không phân biệt hoa thường, có dấu hay không; nhiều từ khóa cách nhau bằng dấu |).
      TK trống thì dùng TK ngân hàng cho phía ngân hàng, phía còn lại để trống chờ nhập.
    </>
  );
  // Tìm theo từ khóa / mã đối tượng / TK / lý do; chỉ vẽ tối đa MAX_SHOWN dòng một lúc (danh sách hàng nghìn quy tắc vẫn mượt).
  const MAX_SHOWN = 200;
  // Quy tắc mới thêm (chưa lưu) luôn hiện trên cùng, kể cả khi đang tìm / danh sách dài.
  const savedIds = new Set(rules.map((rule) => rule.id));
  const fresh = draft.filter((rule) => !savedIds.has(rule.id));
  const searched = draft.filter((rule) => savedIds.has(rule.id)
    && matchesSearch(query, rule.keyword || 'mặc định không từ khóa', rule.objectCode, rule.debitAccount, rule.creditAccount, rule.reason));
  const matched = excel.apply(searched);
  const shownDraft = [...fresh, ...matched.slice(0, MAX_SHOWN)];
  const searchBar = (draft.length > 5 || excel.activeCount > 0 || !!excel.sort) && (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <SearchInput className="w-full sm:w-96" value={query} onChange={setQuery} placeholder="Tìm quy tắc theo từ khóa, mã đối tượng, TK, lý do…" count={matched.length} total={draft.length} />
      <ExcelFilterStatus state={excel} shown={matched.length} total={searched.length} />
      {matched.length > MAX_SHOWN && <span className="text-xs text-slate-500">Đang hiện {MAX_SHOWN} / {matched.length.toLocaleString('vi-VN')} quy tắc — gõ tìm để thu hẹp.</span>}
    </div>
  );
  const body = (
    <>
      {searchBar}
      <SheetTable sheet="rules" className="transaction-table rules-table">
        <thead>
          <tr><th>Từ khóa trong diễn giải</th>{transactions && <th title="Số giao dịch đang áp dụng quy tắc này (quy tắc đầu tiên khớp thắng)">Khớp</th>}<th>Chiều tiền</th><th>TK Nợ</th><th>TK Có</th><th>Mã đối tượng (khi không có tên IN HOA)</th><th>Diễn giải lý do</th><th>Xuất vào file</th><th /></tr>
          <tr>
            {['keyword', ...(transactions ? ['count'] : []), 'direction', 'debitAccount', 'creditAccount', 'object', 'reason', 'voucherType', ''].map((name, index) => (
              <ExcelFilterCell key={index} name={name || undefined} rows={searched} state={excel} />
            ))}
          </tr>
        </thead>
        <tbody>
          {shownDraft.map((rule) => (
            <tr key={rule.id}>
              <td><input className="text-input w-full" value={rule.keyword} placeholder="vd: nop vj|nop vietjet — trống = mặc định" onChange={(event) => update(rule.id, { keyword: event.target.value })} /></td>
              {transactions && (
                <td className="whitespace-nowrap text-center">
                  <span className={`badge ${matchCounts.get(rule.id) ? 'badge-ok' : 'badge-neutral'}`}>{(matchCounts.get(rule.id) || 0).toLocaleString('vi-VN')} dòng</span>
                </td>
              )}
              <td>
                <select className="cell-select" value={rule.direction} onChange={(event) => update(rule.id, { direction: event.target.value as AccountingRule['direction'] })}>
                  <option value="IN">Tiền vào</option>
                  <option value="OUT">Tiền ra</option>
                  <option value="ANY">Cả hai</option>
                </select>
              </td>
              <td><input className="text-input w-20" value={rule.debitAccount} onChange={(event) => update(rule.id, { debitAccount: event.target.value })} /></td>
              <td><input className="text-input w-20" value={rule.creditAccount} onChange={(event) => update(rule.id, { creditAccount: event.target.value })} /></td>
              <td>
                <select className="cell-select mb-1 w-full" value={rule.objectSource || 'FIXED'} onChange={(event) => update(rule.id, { objectSource: event.target.value as AccountingRule['objectSource'] })}>
                  <option value="FIXED">Mã cố định</option>
                  <option value="EMPLOYEE">Lấy từ danh sách nhân viên (người chuyển)</option>
                </select>
                {rule.objectSource !== 'EMPLOYEE' && <input className="text-input w-full" list="object-codes" value={rule.objectCode} onChange={(event) => update(rule.id, { objectCode: event.target.value })} />}
              </td>
              <td><input className="text-input w-full" value={rule.reason} placeholder="vd: Gửi tiền vào tài khoản ngân hàng" onChange={(event) => update(rule.id, { reason: event.target.value })} /></td>
              <td>
                <select className="cell-select" value={rule.voucherType || 'AUTO'} onChange={(event) => update(rule.id, { voucherType: event.target.value as AccountingRule['voucherType'] })}>
                  <option value="AUTO">Theo chiều tiền</option>
                  <option value="RECEIPT">Phiếu thu tiền gửi</option>
                  <option value="PAYMENT">Phiếu chi tiền gửi</option>
                  <option value="CASH_RECEIPT">Phiếu thu tiền mặt</option>
                  <option value="CASH_PAYMENT">Phiếu chi tiền mặt</option>
                </select>
              </td>
              <td><button className="icon-button danger-icon" onClick={() => setDraft(draft.filter((item) => item.id !== rule.id))} aria-label="Xóa quy tắc" type="button"><Trash2 size={15} /></button></td>
            </tr>
          ))}
        </tbody>
      </SheetTable>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="button button-ghost" onClick={() => setDraft([...draft, newRule()])} type="button"><Plus size={14} /> Thêm quy tắc</button>
        <button className="button button-secondary" onClick={() => fileInput.current?.click()} disabled={busy !== null} type="button">
          <Upload size={14} /> {busy === 'import' ? 'Đang đọc…' : 'Nhập từ Excel (.xlsx, .xls)'}
        </button>
        <button className="button button-secondary" onClick={exportFile} disabled={busy !== null} type="button" title="Tải các quy tắc đang có ra Excel (chưa có quy tắc thì tải file mẫu)">
          <Download size={14} /> {busy === 'export' ? 'Đang tải…' : 'Tải file Excel quy tắc / file mẫu'}
        </button>
        <input
          ref={fileInput}
          className="hidden"
          type="file"
          accept=".xlsx,.xls"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importFile(file);
            event.target.value = '';
          }}
        />
      </div>
      {message && <div className={`mt-2 text-xs ${message.error ? 'text-rose-700' : 'text-emerald-700'}`}>{message.text}</div>}
    </>
  );
  const save = async () => {
    const kept = draft.filter(isFilled);
    setMessage(null);
    try {
      const failed = await onSave(kept);
      setMessage(failed ? { error: true, text: `Chưa lưu được: ${failed}` } : { error: false, text: `Đã lưu ${kept.length.toLocaleString('vi-VN')} quy tắc.` });
    } catch (error) {
      setMessage({ error: true, text: `Chưa lưu được: ${error instanceof Error ? error.message : String(error)}` });
    }
  };
  const saveButton = (
    <button className="button button-primary" disabled={saving || (inline && !dirty)} onClick={() => void save()} type="button">
      {saving ? 'Đang lưu…' : 'Lưu & áp dụng'}
    </button>
  );

  if (inline) {
    return (
      <section className="card" ref={panelRef} id="rules-panel">
        <button className="section-heading w-full text-left" onClick={() => setOpen(!open)} aria-expanded={open} type="button">
          <div>
            <p className="eyebrow">QUY TẮC HẠCH TOÁN</p>
            <h2><BookOpen className="mr-2 inline text-slate-400" size={17} />{rules.length} quy tắc · áp dụng cho {[...matchCounts.values()].reduce((sum, count) => sum + count, 0).toLocaleString('vi-VN')} giao dịch</h2>
            <p className="muted mt-1">Rà bảng bên dưới, thấy giao dịch nào nên hạch toán giống nhau thì bấm <b>"+ Quy tắc"</b> ở dòng đó hoặc thêm ở đây. Lưu xong bảng tự gợi ý lại.</p>
          </div>
          <span className="flex items-center gap-2">
            {dirty && <span className="badge badge-warn">Có thay đổi chưa lưu</span>}
            {open ? <ChevronUp size={18} className="text-slate-400" /> : <ChevronDown size={18} className="text-slate-400" />}
          </span>
        </button>
        {open && (
          <div className="mt-4">
            <p className="muted mb-3 text-xs">{hint}</p>
            <div className="overflow-x-auto">{body}</div>
            <div className="mt-3 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button className="button button-ghost" disabled={!dirty} onClick={() => setDraft(rules)} type="button">Hoàn tác thay đổi</button>
              {saveButton}
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="preview-modal rules-modal" role="dialog" aria-modal="true" aria-label="Quy tắc hạch toán" onClick={(event) => event.stopPropagation()}>
        <div className="preview-header">
          <div>
            <div className="font-semibold text-slate-800">Quy tắc hạch toán</div>
            <div className="text-xs text-slate-500">{hint}</div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
            {searchBar}
            <SheetTable sheet="rules-default" className="transaction-table rules-table">
              <thead>
                <tr><th>Từ khóa trong diễn giải</th>{transactions && <th title="Số giao dịch đang áp dụng quy tắc này (quy tắc đầu tiên khớp thắng)">Khớp</th>}<th>Chiều tiền</th><th>TK Nợ</th><th>TK Có</th><th>Mã đối tượng (khi không có tên IN HOA)</th><th>Diễn giải lý do</th><th>Xuất vào file</th><th /></tr>
          <tr>
            {['keyword', ...(transactions ? ['count'] : []), 'direction', 'debitAccount', 'creditAccount', 'object', 'reason', 'voucherType', ''].map((name, index) => (
              <ExcelFilterCell key={index} name={name || undefined} rows={searched} state={excel} />
            ))}
          </tr>
              </thead>
              <tbody>
                {shownDraft.map((rule) => (
                  <tr key={rule.id}>
                    <td><input className="text-input w-full" value={rule.keyword} placeholder="vd: nop vj|nop vietjet — trống = mặc định" onChange={(event) => update(rule.id, { keyword: event.target.value })} /></td>
                    {transactions && (
                      <td className="whitespace-nowrap text-center">
                        <span className={`badge ${matchCounts.get(rule.id) ? 'badge-ok' : 'badge-neutral'}`}>{(matchCounts.get(rule.id) || 0).toLocaleString('vi-VN')} dòng</span>
                      </td>
                    )}
                    <td>
                      <select className="cell-select" value={rule.direction} onChange={(event) => update(rule.id, { direction: event.target.value as AccountingRule['direction'] })}>
                        <option value="IN">Tiền vào</option>
                        <option value="OUT">Tiền ra</option>
                        <option value="ANY">Cả hai</option>
                      </select>
                    </td>
                    <td><input className="text-input w-20" value={rule.debitAccount} onChange={(event) => update(rule.id, { debitAccount: event.target.value })} /></td>
                    <td><input className="text-input w-20" value={rule.creditAccount} onChange={(event) => update(rule.id, { creditAccount: event.target.value })} /></td>
                    <td>
                      <select className="cell-select mb-1 w-full" value={rule.objectSource || 'FIXED'} onChange={(event) => update(rule.id, { objectSource: event.target.value as AccountingRule['objectSource'] })}>
                        <option value="FIXED">Mã cố định</option>
                        <option value="EMPLOYEE">Lấy từ danh sách nhân viên (người chuyển)</option>
                      </select>
                      {rule.objectSource !== 'EMPLOYEE' && <input className="text-input w-full" list="object-codes" value={rule.objectCode} onChange={(event) => update(rule.id, { objectCode: event.target.value })} />}
                    </td>
                    <td><input className="text-input w-full" value={rule.reason} placeholder="vd: Gửi tiền vào tài khoản ngân hàng" onChange={(event) => update(rule.id, { reason: event.target.value })} /></td>
                    <td>
                      <select className="cell-select" value={rule.voucherType || 'AUTO'} onChange={(event) => update(rule.id, { voucherType: event.target.value as AccountingRule['voucherType'] })}>
                        <option value="AUTO">Theo chiều tiền</option>
                        <option value="RECEIPT">Phiếu thu tiền gửi</option>
                        <option value="PAYMENT">Phiếu chi tiền gửi</option>
                        <option value="CASH_RECEIPT">Phiếu thu tiền mặt</option>
                        <option value="CASH_PAYMENT">Phiếu chi tiền mặt</option>
                      </select>
                    </td>
                    <td><button className="icon-button danger-icon" onClick={() => setDraft(draft.filter((item) => item.id !== rule.id))} aria-label="Xóa quy tắc" type="button"><Trash2 size={15} /></button></td>
                  </tr>
                ))}
              </tbody>
            </SheetTable>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button className="button button-ghost" onClick={() => setDraft([...draft, newRule()])} type="button"><Plus size={14} /> Thêm quy tắc</button>
              <button className="button button-secondary" onClick={() => fileInput.current?.click()} disabled={busy !== null} type="button">
                <Upload size={14} /> {busy === 'import' ? 'Đang đọc…' : 'Nhập từ Excel (.xlsx, .xls)'}
              </button>
              <button className="button button-secondary" onClick={exportFile} disabled={busy !== null} type="button" title="Tải các quy tắc đang có ra Excel (chưa có quy tắc thì tải file mẫu)">
                <Download size={14} /> {busy === 'export' ? 'Đang tải…' : 'Tải file Excel quy tắc / file mẫu'}
              </button>
              <input
                ref={fileInput}
                className="hidden"
                type="file"
                accept=".xlsx,.xls"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importFile(file);
                  event.target.value = '';
                }}
              />
            </div>
            {message && <div className={`mt-2 text-xs ${message.error ? 'text-rose-700' : 'text-emerald-700'}`}>{message.text}</div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 p-3">
          <button className="button button-ghost" onClick={onClose} type="button">Hủy</button>
          {saveButton}
        </div>
      </div>
    </div>
  );
}
