import { useEffect, useRef, useState } from 'react';
import { BookOpen, Building2, Plus, Replace, Table2, Upload } from 'lucide-react';
import { matchesSearch } from '../../lib/core/text';
import { SearchInput } from '../common/SearchInput';
import { SearchSelect } from '../common/SearchSelect';
import { AliasEditor } from '../statement/AliasEditor';
import { ListTableEditor, type ListKind } from './ListTableEditor';
import type { AccountingRule, Company, CompanySettings, CompanySummary, NameAlias, ObjectKind } from '../../types/transaction';
import { confirmDialog } from '../../lib/ui/confirm';

export type LedgerKind = 'sales' | 'purchases';

interface CompanyPanelProps {
  companies: CompanySummary[];
  company: Company | null;
  suggestedName: string;
  busy: boolean;
  onSelect: (id: string) => void;
  /** Bỏ trống → ẩn nút "Công ty mới" (chỉ admin / quản lý được thêm công ty). */
  onCreate?: (name: string) => void;
  onImportCatalog: (kind: ObjectKind, file: File) => void;
  onImportLedger: (kind: LedgerKind, file: File) => void;
  onImportBankAccounts: (file: File) => void;
  onImportItems: (file: File) => void;
  /** Lưu danh mục sửa trên bảng; trả về lỗi (chuỗi) nếu không lưu được. */
  onSaveList: (kind: ListKind, rows: Record<string, string>[]) => Promise<string>;
  onSaveAliases: (aliases: NameAlias[]) => void;
  onSaveSettings: (settings: CompanySettings) => void;
  onOpenRules: () => void;
  /** Lưu lại danh sách quy tắc (dùng cho nút dọn quy tắc mặc định thừa). */
  onSaveRules?: (rules: AccountingRule[]) => void;
  /** Lần sửa cuối của công ty (từ nhật ký): ai, lúc nào, làm gì. */
  lastEdit?: { userEmail: string | null; at: string; summary: string } | null;
}

const SETTING_FIELDS: [keyof Omit<CompanySettings, 'numbering' | 'amountOnlyMatch' | 'sameDayAmountToleranceDays' | 'dayAmountColumnMode' | 'excludeKeywords'>, string, string][] = [
  ['bankAccountCode', 'TK ngân hàng', 'Phía Nợ của phiếu thu / phía Có của phiếu chi'],
  ['vatAccountCode', 'TK thuế GTGT', 'Dòng thuế khi giao dịch chi có hóa đơn'],
  ['paymentMethod', 'Phương thức thanh toán', 'Cột đầu tiên của phiếu chi'],
  ['purchaseGroup', 'Nhóm HHDV mua vào', 'Theo file mẫu MISA (1)'],
];

export function CompanyPanel({
  companies,
  company,
  suggestedName,
  busy,
  onSelect,
  onCreate,
  onImportCatalog,
  onImportLedger,
  onImportBankAccounts,
  onImportItems,
  onSaveList,
  onSaveAliases,
  onSaveSettings,
  onOpenRules,
  onSaveRules,
  lastEdit,
}: CompanyPanelProps) {
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState<CompanySettings | null>(company?.settings || null);
  const customerInput = useRef<HTMLInputElement>(null);
  const supplierInput = useRef<HTMLInputElement>(null);
  const employeeInput = useRef<HTMLInputElement>(null);
  const salesInput = useRef<HTMLInputElement>(null);
  const purchasesInput = useRef<HTMLInputElement>(null);
  const bankAccountInput = useRef<HTMLInputElement>(null);
  const itemsInput = useRef<HTMLInputElement>(null);
  const [editingList, setEditingList] = useState<ListKind | null>(null);
  const [editingAliases, setEditingAliases] = useState(false);
  // Từ khóa loại trừ: lưu dạng "a|b|c", sửa dạng mỗi dòng một từ khóa.
  const excludeText = (company?.settings.excludeKeywords || '').split('|').filter(Boolean).join('\n');
  const [excludeDraft, setExcludeDraft] = useState(excludeText);
  useEffect(() => setExcludeDraft(excludeText), [excludeText]);
  // Đổi công ty → bỏ mọi bản nháp đang sửa (bảng viết tắt, từ khóa loại trừ) của công ty trước,
  // tránh hiện / lưu nhầm dữ liệu công ty này sang công ty kia.
  useEffect(() => {
    setEditingAliases(false);
    setExcludeDraft(excludeText);
  }, [company?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [toleranceDraft, setToleranceDraft] = useState('5');

  useEffect(() => setSettings(company?.settings || null), [company]);
  useEffect(() => setToleranceDraft(String(company?.settings.sameDayAmountToleranceDays ?? 5)), [company]);

  /** Lưu khi rời ô nhập (không lưu mỗi lần gõ); giá trị không hợp lệ trả về số đã lưu, ngoài 0–60 thì bị cắt. */
  const saveTolerance = () => {
    if (!company) return;
    const days = Math.round(Number(toleranceDraft));
    const valid = toleranceDraft.trim() !== '' && Number.isFinite(days) ? Math.min(Math.max(days, 0), 60) : company.settings.sameDayAmountToleranceDays;
    setToleranceDraft(String(valid));
    if (valid !== company.settings.sameDayAmountToleranceDays) onSaveSettings({ ...company.settings, sameDayAmountToleranceDays: valid });
  };
  useEffect(() => {
    if (!newName && suggestedName) setNewName(suggestedName);
  }, [suggestedName, newName]);

  const newObjectCount = company ? [...company.customers, ...company.suppliers].filter((item) => item.isNew).length : 0;

  const catalogInput = (kind: ObjectKind, ref: React.RefObject<HTMLInputElement>) => (
    <input
      ref={ref}
      className="hidden"
      type="file"
      accept=".xlsx,.xls"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onImportCatalog(kind, file);
        event.target.value = '';
      }}
    />
  );

  const ledgerInput = (kind: LedgerKind, ref: React.RefObject<HTMLInputElement>) => (
    <input
      ref={ref}
      className="hidden"
      type="file"
      accept=".xlsx,.xls"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onImportLedger(kind, file);
        event.target.value = '';
      }}
    />
  );

  /** Một ô nhập file: tên danh mục, số dòng đã có, ghi chú, nút nhập. */
  const importCard = (label: string, count: string, hint: string, onPick: () => void, input: React.ReactNode, title?: string, table?: ListKind) => (
    <div className="import-card" title={title}>
      <span className="import-card-label">{label}</span>
      <strong>{count}</strong>
      <small>{hint}</small>
      <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1">
        {table && <button className="link-button" onClick={() => setEditingList(table)} disabled={busy} type="button"><Table2 size={13} /> Xem / sửa bảng</button>}
        <button className="link-button" onClick={onPick} disabled={busy} type="button"><Upload size={13} /> Nhập file Excel (.xlsx, .xls)</button>
      </div>
      {input}
    </div>
  );

  const voucherLabels: Record<string, string> = { PAYMENT: 'Phiếu chi tiền gửi', RECEIPT: 'Phiếu thu tiền gửi', CASH_PAYMENT: 'Phiếu chi tiền mặt', CASH_RECEIPT: 'Phiếu thu tiền mặt' };

  return (
    <section className="card" id="company-panel">
      <div className="section-heading">
        <div>
          <p className="eyebrow">CÔNG TY KHÁCH HÀNG</p>
          <h2>Công ty, danh mục & cài đặt hạch toán</h2>
          <p className="muted mt-1">Mỗi công ty có danh mục, quy tắc và cài đặt riêng — làm một lần, dùng lại cho mọi sao kê của công ty đó.</p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Building2 size={16} className="text-slate-400" />
        <SearchSelect
          className="min-w-72"
          options={companies.map((item) => ({ value: item.id, label: item.name }))}
          value={company?.id || ''}
          onChange={(id) => id && onSelect(id)}
          placeholder="— Chọn công ty —"
          disabled={busy}
        />
        {creating ? (
          <>
            <input className="text-input min-w-64" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Tên công ty" autoFocus />
            <button className="button button-primary" disabled={!newName.trim() || busy} onClick={() => { onCreate?.(newName); setCreating(false); }} type="button">Tạo</button>
            <button className="button button-ghost" onClick={() => setCreating(false)} type="button">Hủy</button>
          </>
        ) : (
          onCreate && <button className="button button-ghost" onClick={() => setCreating(true)} type="button"><Plus size={14} /> Công ty mới</button>
        )}
      </div>
      {!onCreate && !companies.length && (
        <p className="mt-2 text-sm text-amber-700">Bạn chưa được phân công ty nào. Nhờ quản lý hoặc quản trị viên phân quyền công ty cho tài khoản của bạn.</p>
      )}
      {company && lastEdit && (
        <p className="mt-2 text-xs text-slate-500" title={lastEdit.summary}>
          Sửa lần cuối: <b>{lastEdit.userEmail || '—'}</b> lúc {new Date(lastEdit.at).toLocaleString('vi-VN')} — {lastEdit.summary}
        </p>
      )}

      {company && settings && (
        <>
          {/* ---- 1. Dữ liệu từ phần mềm kế toán ---- */}
          <div className="settings-group">
            <h3><span className="group-number">1</span>Danh mục & sổ xuất từ phần mềm kế toán</h3>
            <p className="muted text-sm">Dùng để điền mã đối tượng và ghép hóa đơn. Nhập lại file mới sẽ thay danh sách cũ.</p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {importCard('Danh sách khách hàng', `${company.customers.length} khách hàng`, 'Đối tượng cho khoản thu.', () => customerInput.current?.click(), catalogInput('CUSTOMER', customerInput), undefined, 'customers')}
              {importCard('Danh sách nhà cung cấp', `${company.suppliers.length} nhà cung cấp`, 'Đối tượng cho khoản chi.', () => supplierInput.current?.click(), catalogInput('SUPPLIER', supplierInput), undefined, 'suppliers')}
              {importCard('Danh sách nhân viên', `${company.employees?.length || 0} nhân viên`, 'Cột "Mã nhân viên" + "Tên nhân viên" (hoặc "Họ và tên").', () => employeeInput.current?.click(), catalogInput('EMPLOYEE', employeeInput), undefined, 'employees')}
              {importCard(
                'Tài khoản ngân hàng của công ty',
                `${company.bankAccounts?.length || 0} tài khoản`,
                'Số TK và tên ngân hàng trên phiếu lấy theo danh sách này.',
                () => bankAccountInput.current?.click(),
                <input
                  ref={bankAccountInput}
                  className="hidden"
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) onImportBankAccounts(file);
                    event.target.value = '';
                  }}
                />,
                (company.bankAccounts || []).map((account) => `${account.accountNumber} — ${account.bankName}`).join('\n'),
                'bank-accounts',
              )}
              {importCard('Sổ bán hàng', `${company.sales.length} chứng từ`, 'File "Bán hàng" — biết thu tiền của ai.', () => salesInput.current?.click(), ledgerInput('sales', salesInput), undefined, 'sales')}
              {importCard('Sổ mua hàng', `${company.purchases.length} chứng từ`, 'File "Mua hàng hóa, dịch vụ" — biết chi tiền cho ai.', () => purchasesInput.current?.click(), ledgerInput('purchases', purchasesInput), undefined, 'purchases')}
              {importCard(
                'Hàng hóa, dịch vụ',
                `${company.items?.length || 0} mặt hàng`,
                'Gán mã hàng cho hóa đơn mua vào.',
                () => itemsInput.current?.click(),
                <input ref={itemsInput} className="hidden" type="file" accept=".xlsx,.xls" onChange={(event) => { const file = event.target.files?.[0]; if (file) onImportItems(file); event.target.value = ''; }} />,
                undefined,
                'items',
              )}
            </div>
            {newObjectCount > 0 && (
              <p className="warning-banner mt-3">
                Có <b>{newObjectCount} đối tượng do công cụ tự thêm</b> (chưa có trong phần mềm) — cần tạo trong phần mềm trước khi import phiếu
                (tải ở bước Xuất file → "Đối tượng mới").
              </p>
            )}
          </div>

          {editingList && (
            <ListTableEditor key={`${company.id}-${editingList}`} kind={editingList} company={company} busy={busy} onSave={(rows) => onSaveList(editingList, rows)} onClose={() => setEditingList(null)} />
          )}

          {/* ---- 2. Nhận diện giao dịch ---- */}
          <div className="settings-group">
            <h3><span className="group-number">2</span>Nhận diện giao dịch theo diễn giải</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="option-group">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="group-title">Quy tắc theo nội dung chuyển khoản ({company.rules.length})</div>
                    <p className="muted text-xs">Diễn giải chứa từ khóa → TK Nợ/Có, đối tượng, diễn giải lý do, loại phiếu. Dùng quy tắc đầu tiên khớp.</p>
                  </div>
                  <button className="button button-secondary flex-none" onClick={onOpenRules} disabled={busy} type="button"><BookOpen size={14} /> Sửa quy tắc</button>
                </div>
                <RuleSummary rules={company.rules} busy={busy} voucherLabels={voucherLabels} onOpenRules={onOpenRules} onSaveRules={onSaveRules} />
              </div>

              <div className={`option-group ${editingAliases ? 'lg:col-span-2' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="group-title">Bảng viết tắt ({company.aliases.length})</div>
                    <p className="muted text-xs">Chữ viết tắt trong diễn giải → tên khách hàng / NCC trong sổ, vd <code>nop vj</code> → Vietjet.</p>
                  </div>
                  {!editingAliases && (
                    <button className="button button-secondary flex-none" onClick={() => setEditingAliases(true)} disabled={busy} type="button"><Replace size={14} /> Sửa</button>
                  )}
                </div>
                {editingAliases && <AliasEditor key={company.id} company={company} busy={busy} onSave={onSaveAliases} onClose={() => setEditingAliases(false)} />}
              </div>

              <div className="option-group lg:col-span-2">
                <div className="group-title">Loại trừ khỏi phiếu thu / chi</div>
                <p className="muted text-xs">
                  Mỗi dòng một từ khóa (không phân biệt dấu / hoa thường). Giao dịch có diễn giải chứa từ khóa sẽ không xuất phiếu — vd phí ngân hàng,
                  lãi tiền gửi hạch toán riêng — nhưng vẫn có trong Sao kê chi tiết. Tránh từ quá chung như "lai" (trùng "trả lại tiền").
                </p>
                <textarea
                  className="text-input mt-2 h-24 w-full py-2 font-mono text-xs"
                  value={excludeDraft}
                  onChange={(event) => setExcludeDraft(event.target.value)}
                  disabled={busy}
                  placeholder={'vd:\nphi quan ly tai khoan\nthu phi sms'}
                  aria-label="Từ khóa loại trừ"
                />
                {excludeDraft !== excludeText && (
                  <div className="mt-2 flex gap-2">
                    <button
                      className="button button-primary"
                      disabled={busy}
                      onClick={() => onSaveSettings({ ...company.settings, excludeKeywords: excludeDraft.split('\n').map((line) => line.trim()).filter(Boolean).join('|') })}
                      type="button"
                    >
                      Lưu từ khóa loại trừ
                    </button>
                    <button className="button button-ghost" onClick={() => setExcludeDraft(excludeText)} type="button">Hủy</button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ---- 3. Ghép với sổ bán / mua hàng ---- */}
          <div className="settings-group">
            <h3><span className="group-number">3</span>Ghép với sổ bán / mua hàng</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
              <fieldset className="option-group">
                <legend>Diễn giải không có tên, chỉ trùng số tiền</legend>
                <label>
                  <input type="radio" checked={company.settings.amountOnlyMatch === 'SUGGEST'} onChange={() => onSaveSettings({ ...company.settings, amountOnlyMatch: 'SUGGEST' })} disabled={busy} />
                  Chỉ gợi ý — tôi tự chọn đối tượng (an toàn hơn)
                </label>
                <label>
                  <input type="radio" checked={company.settings.amountOnlyMatch === 'AUTO'} onChange={() => onSaveSettings({ ...company.settings, amountOnlyMatch: 'AUTO' })} disabled={busy} />
                  Tự điền đối tượng theo hóa đơn trùng số tiền
                </label>
              </fieldset>

              <fieldset className="option-group">
                <legend>Cột "Khớp sổ bán hàng" (khoản thu)</legend>
                <label>
                  Hóa đơn cùng số tiền, ngày lệch tối đa
                  <input
                    className="text-input w-16 text-center"
                    type="number"
                    min={0}
                    max={60}
                    step={1}
                    value={toleranceDraft}
                    onChange={(event) => setToleranceDraft(event.target.value)}
                    onBlur={saveTolerance}
                    onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                    disabled={busy}
                    aria-label="Số ngày lệch cho phép"
                  />
                  ngày (0 = cùng ngày)
                </label>
                <label>
                  <input type="radio" checked={company.settings.dayAmountColumnMode !== 'ALL'} onChange={() => onSaveSettings({ ...company.settings, dayAmountColumnMode: 'STRICT' })} disabled={busy} />
                  <span><b>Đã lọc</b> — mỗi hóa đơn ghép một khoản, ưu tiên cùng ngày, khác mã đại lý thì không ghép</span>
                </label>
                <label>
                  <input type="radio" checked={company.settings.dayAmountColumnMode === 'ALL'} onChange={() => onSaveSettings({ ...company.settings, dayAmountColumnMode: 'ALL' })} disabled={busy} />
                  <span><b>Tất cả</b> — mọi hóa đơn trùng tiền trong hạn ngày (tham khảo, có thể sai)</span>
                </label>
              </fieldset>
            </div>
          </div>

          {/* ---- 4. Mặc định trên phiếu ---- */}
          <div className="settings-group">
            <h3><span className="group-number">4</span>Tài khoản & giá trị mặc định trên phiếu</h3>
            <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {SETTING_FIELDS.map(([key, label, hint]) => (
                <label className="info-field" key={key}>
                  <span>{label}</span>
                  <input
                    className="settings-input"
                    value={settings[key]}
                    onChange={(event) => setSettings({ ...settings, [key]: event.target.value })}
                    onBlur={() => settings[key] !== company.settings[key] && onSaveSettings(settings)}
                    aria-label={label}
                  />
                  <small className="text-[11px] text-slate-400">{hint}</small>
                </label>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

const RULE_PREVIEW = 8;

/**
 * Tóm tắt quy tắc (không liệt kê hết khi có hàng trăm quy tắc): tìm nhanh, xem vài quy tắc đầu,
 * cảnh báo quy tắc mặc định (không từ khóa) bị thừa — chỉ quy tắc đầu tiên mỗi chiều có tác dụng.
 */
function RuleSummary({ rules, busy, voucherLabels, onOpenRules, onSaveRules }: {
  rules: AccountingRule[];
  busy: boolean;
  voucherLabels: Record<string, string>;
  onOpenRules: () => void;
  onSaveRules?: (rules: AccountingRule[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const directionLabel = (direction: AccountingRule['direction']) => (direction === 'IN' ? 'Tiền vào' : direction === 'OUT' ? 'Tiền ra' : 'Cả hai chiều');

  const defaults = rules.filter((rule) => !(rule.keyword || '').trim());
  const withKeyword = rules.length - defaults.length;
  // Quy tắc mặc định có tác dụng: cái đầu tiên cho mỗi chiều (ANY áp cả 2 chiều).
  const effective = new Set<string>();
  for (const direction of ['IN', 'OUT'] as const) {
    const first = defaults.find((rule) => rule.direction === direction || rule.direction === 'ANY');
    if (first) effective.add(first.id);
  }
  const unused = defaults.filter((rule) => !effective.has(rule.id));
  const effectiveWithObject = defaults.filter((rule) => effective.has(rule.id) && rule.objectCode && rule.objectSource !== 'EMPLOYEE');

  const needle = query.trim();
  const filtered = rules.filter((rule) => matchesSearch(query, rule.keyword || 'mặc định không từ khóa', rule.objectCode, rule.debitAccount, rule.creditAccount, rule.reason));
  const shown = showAll ? filtered.slice(0, 300) : filtered.slice(0, RULE_PREVIEW);

  if (!rules.length) return <p className="mt-2 text-xs text-slate-400">Chưa có quy tắc.</p>;
  return (
    <div className="mt-2 space-y-2">
      <p className="text-xs text-slate-600">
        <b>{withKeyword.toLocaleString('vi-VN')}</b> quy tắc theo từ khóa · <b>{defaults.length.toLocaleString('vi-VN')}</b> quy tắc mặc định (không từ khóa)
      </p>

      {(unused.length > 0 || effectiveWithObject.length > 0) && (
        <div className="warning-banner text-xs">
          {unused.length > 0 && (
            <p>
              <b>{unused.length.toLocaleString('vi-VN')} quy tắc không có từ khóa đang thừa</b> — quy tắc không từ khóa là quy tắc mặc định, mỗi chiều tiền
              chỉ dùng <b>quy tắc đầu tiên</b>; các quy tắc sau không bao giờ được áp.
            </p>
          )}
          {effectiveWithObject.map((rule) => (
            <p key={rule.id} className="mt-1">
              ⚠ Mọi dòng <b>{directionLabel(rule.direction).toLowerCase()}</b> chưa ghép được đối tượng đang bị gán mã <b>{rule.objectCode}</b> (quy tắc mặc định đầu tiên).
            </p>
          ))}
          {onSaveRules && (
            <div className="mt-2 flex flex-wrap gap-2">
              {unused.length > 0 && (
                <button
                  className="button button-secondary"
                  disabled={busy}
                  onClick={async () => (await confirmDialog({ title: 'Xóa quy tắc thừa', message: `Xóa ${unused.length} quy tắc mặc định không có tác dụng? (giữ quy tắc đầu tiên mỗi chiều)`, confirmText: 'Xóa', danger: true })) && onSaveRules(rules.filter((rule) => !unused.some((item) => item.id === rule.id)))}
                  type="button"
                >Xóa {unused.length.toLocaleString('vi-VN')} quy tắc thừa</button>
              )}
              <button
                className="button button-ghost text-rose-700"
                disabled={busy}
                onClick={async () => (await confirmDialog({ title: 'Xóa quy tắc không có từ khóa', message: `Xóa cả ${defaults.length} quy tắc không có từ khóa? Các quy tắc có từ khóa giữ nguyên.`, confirmText: 'Xóa', danger: true })) && onSaveRules(rules.filter((rule) => (rule.keyword || '').trim()))}
                type="button"
              >Xóa tất cả {defaults.length.toLocaleString('vi-VN')} quy tắc không từ khóa</button>
            </div>
          )}
        </div>
      )}

      {rules.length > RULE_PREVIEW && (
        <SearchInput className="w-full" value={query} onChange={setQuery} placeholder="Tìm theo từ khóa, mã đối tượng, tài khoản…" count={filtered.length} total={rules.length} />
      )}
      <ul className="rule-list">
        {shown.map((rule) => (
          <li key={rule.id} className={unused.some((item) => item.id === rule.id) ? 'opacity-50' : ''}>
            <code>{rule.keyword || '(mặc định — không từ khóa)'}</code>
            <span>{directionLabel(rule.direction)}</span>
            <span>→ {voucherLabels[rule.voucherType || ''] || 'theo chiều tiền'}</span>
            {(rule.debitAccount || rule.creditAccount) && <span>Nợ {rule.debitAccount || '—'} / Có {rule.creditAccount || '—'}</span>}
            {rule.objectSource === 'EMPLOYEE' ? <span>ĐT: mã nhân viên chuyển tiền</span> : rule.objectCode && <span>ĐT {rule.objectCode}</span>}
          </li>
        ))}
      </ul>
      {filtered.length > shown.length && (
        <p className="text-xs text-slate-500">
          Đang hiện {shown.length.toLocaleString('vi-VN')} / {filtered.length.toLocaleString('vi-VN')} quy tắc{needle ? ' khớp tìm kiếm' : ''}.{' '}
          {!showAll && <button className="font-semibold text-teal-700 underline" onClick={() => setShowAll(true)} type="button">Hiện thêm</button>}
          {' '}hoặc <button className="font-semibold text-teal-700 underline" onClick={onOpenRules} type="button">mở trình sửa quy tắc</button>.
        </p>
      )}
      {needle && !filtered.length && <p className="text-xs text-slate-400">Không có quy tắc nào khớp.</p>}
    </div>
  );
}
