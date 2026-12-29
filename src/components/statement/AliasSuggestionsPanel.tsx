import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Sparkles, X } from 'lucide-react';
import { suggestAliases, type AliasSuggestion } from '../../lib/statement/aliasSuggest';
import type { Company, Transaction } from '../../types/transaction';
import { ExpandableText } from '../common/ExpandableText';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { SheetTable } from '../common/SheetTable';
import { useExcelFilter } from '../../lib/core/excelFilter';

interface AliasSuggestionsPanelProps {
  transactions: Transaction[];
  company: Company;
  ownNames: string[];
  busy: boolean;
  onAdd: (aliases: { keyword: string; name: string }[]) => void;
}

/** Giao dịch chưa xác định được đối tượng qua sổ / danh mục: tool chỉ dò viết tắt trên các dòng này. */
const isUnresolved = (transaction: Transaction) => {
  const accounting = transaction.accounting;
  if (!accounting || accounting.manual?.object) return false;
  return !accounting.ledgerRef || /chỉ khớp số tiền/.test(accounting.ledgerRef);
};

const ignoredKey = (companyId: string) => `ignoredAliasTokens:${companyId}`;
const readIgnored = (companyId: string) => {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(ignoredKey(companyId)) || '[]'));
  } catch {
    return new Set<string>();
  }
};

/**
 * Sau khi bóc tách: liệt kê các viết tắt lặp lại trong diễn giải chưa có trong bảng viết tắt, kèm đoán tên đơn vị.
 * Người dùng bấm Thêm (hoặc thêm tất cả gợi ý chắc chắn) — không tự thêm khi chưa xác nhận.
 */
export function AliasSuggestionsPanel({ transactions, company, ownNames, busy, onAdd }: AliasSuggestionsPanelProps) {
  const [suggestions, setSuggestions] = useState<AliasSuggestion[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [ignored, setIgnored] = useState(() => readIgnored(company.id));
  /** null = chưa bấm: chỉ tự mở khi có gợi ý chắc chắn để bấm thêm, còn lại thu gọn cho bảng giao dịch lên trên. */
  const [toggled, setToggled] = useState<boolean | null>(null);

  useEffect(() => setIgnored(readIgnored(company.id)), [company.id]);

  // Chỉ dò lại khi tập giao dịch chưa xác định / bảng viết tắt / sổ thay đổi (không chạy lại mỗi lần gõ).
  const signature = useMemo(
    () => [
      transactions.filter(isUnresolved).map((item) => item.id).join(','),
      company.aliases.map((alias) => alias.keyword).join('|'),
      company.sales.length,
      company.purchases.length,
      company.customers.length + company.suppliers.length,
    ].join('#'),
    [transactions, company],
  );

  useEffect(() => {
    const timer = setTimeout(() => setSuggestions(suggestAliases(transactions, company, ownNames, isUnresolved)), 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const visible = suggestions.filter((item) => !ignored.has(item.token));
  const nameOptions = useMemo(
    () => [...new Set([...company.purchases.map((entry) => entry.name), ...company.sales.map((entry) => entry.name), ...company.suppliers.map((item) => item.name), ...company.customers.map((item) => item.name)])],
    [company],
  );
  const chosenName = (item: AliasSuggestion) => choice[item.token] ?? (item.confident ? item.candidates[0].name : '');
  // Lọc kiểu Excel theo từng cột.
  const suggestionValues = useCallback((item: AliasSuggestion): Record<string, unknown> => {
    const name = choice[item.token] ?? (item.confident ? item.candidates[0].name : '');
    const candidate = item.candidates.find((entry) => entry.name === name);
    return {
      token: item.token,
      count: item.count,
      direction: item.direction === 'OUT' ? 'chi' : item.direction === 'IN' ? 'thu' : 'thu/chi',
      examples: item.examples,
      name,
      basis: candidate ? candidate.reasons.join('; ') : '',
    };
  }, [choice]);
  const excel = useExcelFilter(suggestionValues);
  const shownSuggestions = excel.apply(visible);
  const confident = visible.filter((item) => item.confident && chosenName(item));

  const ignore = (token: string) => {
    const next = new Set(ignored).add(token);
    setIgnored(next);
    try {
      localStorage.setItem(ignoredKey(company.id), JSON.stringify([...next]));
    } catch {
      // Không lưu được thì chỉ ẩn trong phiên này.
    }
  };

  if (!visible.length) return null;
  const open = toggled ?? confident.length > 0;

  return (
    <section className="card">
      <button className="section-heading w-full text-left" onClick={() => setToggled(!open)} aria-expanded={open} type="button">
        <div>
          <p className="eyebrow"><Sparkles size={12} className="mr-1 inline" />VIẾT TẮT CHƯA BIẾT</p>
          <h2>{visible.length} viết tắt chưa có trong bảng — {confident.length} gợi ý chắc chắn</h2>
          <p className="muted mt-1">Tool đoán từ các giao dịch chưa có đối tượng. Bấm <b>Thêm</b> để đưa vào bảng viết tắt của công ty, lần sau tự áp dụng.</p>
        </div>
        <ChevronDown className={open ? 'rotate-180 text-slate-400' : 'text-slate-400'} size={18} />
      </button>

      {open && (
        <>
          {confident.length > 0 && (
            <button
              className="button button-primary mt-4"
              disabled={busy}
              onClick={() => onAdd(confident.map((item) => ({ keyword: item.token.toLowerCase(), name: chosenName(item) })))}
              type="button"
            >
              <Check size={14} /> Thêm tất cả {confident.length} gợi ý chắc chắn
            </button>
          )}
          <datalist id="alias-name-options">
            {nameOptions.map((name) => <option key={name} value={name} />)}
          </datalist>
          <ExcelFilterStatus state={excel} shown={shownSuggestions.length} total={visible.length} />
          <div className="table-scroll mt-4">
            <SheetTable sheet="alias-suggest" className="transaction-table">
              <thead>
                <tr><th>Viết tắt</th><th>Số dòng</th><th>Ví dụ diễn giải</th><th>Là đơn vị nào</th><th>Căn cứ</th><th /></tr>
                <tr>
                  {['token', 'count', 'examples', 'name', 'basis', ''].map((name, index) => (
                    <ExcelFilterCell key={index} name={name || undefined} rows={visible} state={excel} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {shownSuggestions.map((item) => {
                  const name = chosenName(item);
                  const candidate = item.candidates.find((entry) => entry.name === name);
                  return (
                    <tr key={item.token} className={item.confident ? '' : 'row-uncertain'}>
                      <td className="font-mono font-semibold text-slate-700">{item.token}</td>
                      <td className="whitespace-nowrap">{item.count} {item.direction === 'OUT' ? 'chi' : item.direction === 'IN' ? 'thu' : 'thu/chi'}</td>
                      <td className="max-w-64"><ExpandableText className="text-xs" text={item.examples.join(' • ')} lines={2} /></td>
                      <td className="min-w-72">
                        <input
                          className="text-input w-full"
                          list="alias-name-options"
                          value={name}
                          placeholder={item.candidates.length ? 'Chọn hoặc gõ tên…' : 'Chưa đoán được — gõ / chọn tên'}
                          onChange={(event) => setChoice({ ...choice, [item.token]: event.target.value })}
                          aria-label={`Đơn vị của ${item.token}`}
                        />
                        {item.candidates.length > 1 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.candidates.slice(0, 3).map((entry) => (
                              <button key={entry.name} className="link-button text-[10px]" onClick={() => setChoice({ ...choice, [item.token]: entry.name })} type="button" title={entry.reasons.join('; ')}>
                                {entry.name.length > 40 ? `${entry.name.slice(0, 40)}…` : entry.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="max-w-56 text-[11px] text-slate-500">{candidate ? candidate.reasons.join('; ') : item.candidates.length ? '' : '—'}</td>
                      <td className="whitespace-nowrap">
                        <button className="button button-secondary" disabled={busy || !name.trim()} onClick={() => onAdd([{ keyword: item.token.toLowerCase(), name: name.trim() }])} type="button"><Check size={14} /> Thêm</button>
                        <button className="icon-button" onClick={() => ignore(item.token)} title="Bỏ qua viết tắt này (không hỏi lại)" type="button"><X size={15} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </SheetTable>
          </div>
        </>
      )}
    </section>
  );
}
