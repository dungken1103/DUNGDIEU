import { useEffect, useRef, useState } from 'react';
import { BookOpen, Building2, Plus, Replace, Upload } from 'lucide-react';
import type { Company, CompanySettings, CompanySummary, NameAlias, ObjectKind } from '../types/transaction';

export type LedgerKind = 'sales' | 'purchases';

interface CompanyPanelProps {
  companies: CompanySummary[];
  company: Company | null;
  suggestedName: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onCreate: (name: string) => void;
  onImportCatalog: (kind: ObjectKind, file: File) => void;
  onImportLedger: (kind: LedgerKind, file: File) => void;
  onSaveAliases: (aliases: NameAlias[]) => void;
  onSaveSettings: (settings: CompanySettings) => void;
  onOpenRules: () => void;
}

const SETTING_FIELDS: [keyof Omit<CompanySettings, 'numbering' | 'amountOnlyMatch' | 'sameDayAmountToleranceDays'>, string, string][] = [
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
  onSaveAliases,
  onSaveSettings,
  onOpenRules,
}: CompanyPanelProps) {
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState<CompanySettings | null>(company?.settings || null);
  const customerInput = useRef<HTMLInputElement>(null);
  const supplierInput = useRef<HTMLInputElement>(null);
  const salesInput = useRef<HTMLInputElement>(null);
  const purchasesInput = useRef<HTMLInputElement>(null);
  const [aliasText, setAliasText] = useState<string | null>(null);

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
      accept=".xlsx"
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
      accept=".xlsx"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onImportLedger(kind, file);
        event.target.value = '';
      }}
    />
  );

  // Bảng viết tắt sửa dạng văn bản, mỗi dòng: "từ khóa 1 | từ khóa 2 => Tên khách hàng / nhà cung cấp".
  const aliasesToText = (aliases: NameAlias[]) => aliases.map((alias) => `${alias.keyword} => ${alias.name}`).join('\n');
  const saveAliasText = () => {
    if (aliasText === null || !company) return;
    const aliases = aliasText
      .split('\n')
      .map((line) => line.split('=>'))
      .filter((parts) => parts.length === 2 && parts[0].trim() && parts[1].trim())
      .map(([keyword, name], index) => ({ id: company.aliases[index]?.id || '', keyword: keyword.trim(), name: name.trim() }));
    onSaveAliases(aliases);
    setAliasText(null);
  };

  return (
    <section className="card" id="company-panel">
      <div className="section-heading">
        <div>
          <p className="eyebrow">CÔNG TY KHÁCH HÀNG</p>
          <h2>Danh mục & cài đặt hạch toán</h2>
          <p className="muted mt-1">Mỗi công ty có danh mục khách hàng / nhà cung cấp, quy tắc và cách đánh số chứng từ riêng.</p>
        </div>
        {company && (
          <button className="button button-secondary" onClick={onOpenRules} type="button"><BookOpen size={15} /> Quy tắc hạch toán ({company.rules.length})</button>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Building2 size={16} className="text-slate-400" />
        <select className="export-select min-w-64" value={company?.id || ''} onChange={(event) => event.target.value && onSelect(event.target.value)} disabled={busy}>
          <option value="">— Chọn công ty —</option>
          {companies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {creating ? (
          <>
            <input className="text-input min-w-64" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Tên công ty" autoFocus />
            <button className="button button-primary" disabled={!newName.trim() || busy} onClick={() => { onCreate(newName); setCreating(false); }} type="button">Tạo</button>
            <button className="button button-ghost" onClick={() => setCreating(false)} type="button">Hủy</button>
          </>
        ) : (
          <button className="button button-ghost" onClick={() => setCreating(true)} type="button"><Plus size={14} /> Công ty mới</button>
        )}
      </div>

      {company && settings && (
        <>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="info-field">
              <span>Danh sách khách hàng</span>
              <strong>{company.customers.length} khách hàng</strong>
              <button className="link-button" onClick={() => customerInput.current?.click()} disabled={busy} type="button"><Upload size={12} /> Nhập từ file .xlsx</button>
              {catalogInput('CUSTOMER', customerInput)}
            </div>
            <div className="info-field">
              <span>Danh sách nhà cung cấp</span>
              <strong>{company.suppliers.length} nhà cung cấp</strong>
              <button className="link-button" onClick={() => supplierInput.current?.click()} disabled={busy} type="button"><Upload size={12} /> Nhập từ file .xlsx</button>
              {catalogInput('SUPPLIER', supplierInput)}
            </div>
            <div className="info-field">
              <span>Đối tượng do công cụ tự thêm</span>
              <strong>{newObjectCount} đối tượng</strong>
              <span className="text-[10px]">Cần tạo trong phần mềm trước khi import phiếu.</span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="info-field">
              <span>Sổ bán hàng (thu tiền của ai)</span>
              <strong>{company.sales.length} chứng từ</strong>
              <button className="link-button" onClick={() => salesInput.current?.click()} disabled={busy} type="button"><Upload size={12} /> Nhập file Bán hàng .xlsx</button>
              {ledgerInput('sales', salesInput)}
            </div>
            <div className="info-field">
              <span>Sổ mua hàng (chi tiền cho ai)</span>
              <strong>{company.purchases.length} chứng từ</strong>
              <button className="link-button" onClick={() => purchasesInput.current?.click()} disabled={busy} type="button"><Upload size={12} /> Nhập file Mua hàng .xlsx</button>
              {ledgerInput('purchases', purchasesInput)}
            </div>
            <div className="info-field">
              <span>Viết tắt trong diễn giải</span>
              <strong>{company.aliases.length} dòng</strong>
              <button className="link-button" onClick={() => setAliasText(aliasesToText(company.aliases))} disabled={busy} type="button"><Replace size={12} /> Sửa bảng viết tắt</button>
            </div>
          </div>

          {aliasText !== null && (
            <div className="option-group mt-3">
              <div className="text-xs text-slate-600">
                Mỗi dòng: <code>từ khóa | từ khóa khác =&gt; Tên khách hàng / nhà cung cấp</code> (tên nên chép đúng như trong sổ để ghép được hóa đơn).
                Ví dụ: <code>nop vj | vietjet =&gt; CÔNG TY CỔ PHẦN HÀNG KHÔNG VIETJET</code>
              </div>
              <textarea className="text-input mt-2 h-32 w-full font-mono text-xs" value={aliasText} onChange={(event) => setAliasText(event.target.value)} />
              <div className="mt-2 flex gap-2">
                <button className="button button-primary" onClick={saveAliasText} disabled={busy} type="button">Lưu</button>
                <button className="button button-ghost" onClick={() => setAliasText(null)} type="button">Hủy</button>
              </div>
            </div>
          )}

          <fieldset className="option-group mt-3">
            <legend>Giao dịch chỉ khớp số tiền với sổ bán/mua hàng (diễn giải không có tên)</legend>
            <label>
              <input type="radio" checked={company.settings.amountOnlyMatch === 'SUGGEST'} onChange={() => onSaveSettings({ ...company.settings, amountOnlyMatch: 'SUGGEST' })} disabled={busy} />
              {' '}Chỉ gợi ý — tôi tự chọn đối tượng (an toàn hơn, vì có thể trùng tiền với khách khác)
            </label>
            <label>
              <input type="radio" checked={company.settings.amountOnlyMatch === 'AUTO'} onChange={() => onSaveSettings({ ...company.settings, amountOnlyMatch: 'AUTO' })} disabled={busy} />
              {' '}Tự điền đối tượng theo hóa đơn trùng số tiền
            </label>
          </fieldset>

          <label className="option-group mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            Cột "Khớp sổ bán hàng" của khoản thu: hóa đơn cùng số tiền, ngày hạch toán lệch tối đa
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
            ngày (0 = chỉ cùng ngày)
          </label>

          <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {SETTING_FIELDS.map(([key, label, hint]) => (
              <label className="info-field" key={key} title={hint}>
                <span>{label}</span>
                <input
                  value={settings[key]}
                  onChange={(event) => setSettings({ ...settings, [key]: event.target.value })}
                  onBlur={() => settings[key] !== company.settings[key] && onSaveSettings(settings)}
                  aria-label={label}
                />
              </label>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
