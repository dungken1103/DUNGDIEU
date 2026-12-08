import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/core/api';
import { SearchSelect } from '../common/SearchSelect';
import type { CompanySummary } from '../../types/transaction';

const KEY = 'soSach.invoiceCompany'; // MST của doanh nghiệp trên hóa đơn → công ty đã chọn

interface OwnInvoice { kind: 'purchase' | 'sold'; sellerTaxCode: string; sellerName: string; buyerTaxCode: string; buyerName: string }

const remembered = (): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
};
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Chọn công ty một lần cho cả lô hóa đơn; lần sau đồng bộ cùng MST thì tự chọn lại. */
export function InvoiceCompanyBar({ invoices, value, onChange }: { invoices: OwnInvoice[]; value: string; onChange: (id: string) => void }) {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  useEffect(() => {
    api.get<CompanySummary[]>('/companies').then(({ data }) => setCompanies(data)).catch(() => undefined);
  }, []);

  // Doanh nghiệp mình = người mua trên hóa đơn mua vào, người bán trên hóa đơn bán ra.
  const own = useMemo(() => {
    const counts = new Map<string, { count: number; name: string }>();
    for (const invoice of invoices) {
      const [tax, name] = invoice.kind === 'purchase' ? [invoice.buyerTaxCode, invoice.buyerName] : [invoice.sellerTaxCode, invoice.sellerName];
      if (tax) counts.set(tax, { count: (counts.get(tax)?.count || 0) + 1, name: counts.get(tax)?.name || name });
    }
    const top = [...counts].sort((a, b) => b[1].count - a[1].count)[0];
    return { taxCode: top?.[0] || '', name: top?.[1].name || '' };
  }, [invoices]);

  useEffect(() => {
    if (!companies.length) return;
    const saved = remembered()[own.taxCode];
    const byName = own.name ? companies.find((company) => plain(company.name) === plain(own.name))?.id : '';
    onChange(companies.some((company) => company.id === saved) ? saved : byName || '');
  }, [companies, own.taxCode, own.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (id: string) => {
    onChange(id);
    if (own.taxCode) try { localStorage.setItem(KEY, JSON.stringify({ ...remembered(), [own.taxCode]: id })); } catch { /* bỏ qua */ }
  };

  return (
    <section className="card flex flex-wrap items-center gap-3">
      <span className="text-sm font-semibold text-slate-700">Công ty</span>
      <SearchSelect
        className="w-full sm:w-[28rem]"
        options={[{ value: '', label: '— Không lấy mã —' }, ...companies.map((company) => ({ value: company.id, label: company.name }))]}
        value={value}
        onChange={choose}
        placeholder="— Gõ để tìm công ty —"
      />
      <span className="muted text-xs">Dùng để lấy mã khách hàng / nhà cung cấp khi xuất chứng từ{own.taxCode ? `; nhớ theo MST ${own.taxCode}` : ''}.</span>
    </section>
  );
}
