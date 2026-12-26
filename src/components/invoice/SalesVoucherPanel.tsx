import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, RefreshCw } from 'lucide-react';
import { api, downloadFile, errorMessage } from '../../lib/core/api';
import type { Company } from '../../types/transaction';
import { Editable } from '../statement/TransactionTable';
import { VoucherTable } from './VoucherTable';
import { CatalogBar } from './CatalogBar';
import { applySalesCatalog, newEntries, type SalesMatchResult } from '../../lib/invoice/catalogMatch';
import { SALES_AMIS_COLUMNS, SALES_ASP_COLUMNS, SALES_DETAIL_COLUMNS, SALES_SME_COLUMNS, SALES_SUMMARY_COLUMNS, type PurchaseColumn } from '../../lib/invoice/purchaseColumns';

type Row = Record<string, string | number | null>;
type Tab = 'summary' | 'detail' | 'ASP' | 'AMIS' | 'SME';

interface Options {
  paymentMethod: string;
  withStockOut: string;
  creditAccount: string;
  discountAccount: string;
  warehouse: string;
  costAccount: string;
  stockAccount: string;
  numberPrefix: string;
  stockOutPrefix: string;
  startNumber: string;
}

const KEY = 'soSach.salesVoucher';
const DEFAULTS: Options = {
  paymentMethod: 'Chưa thu tiền', withStockOut: 'Có', creditAccount: '5111',
  discountAccount: '5211', warehouse: '', costAccount: '632', stockAccount: '1561',
  numberPrefix: 'BH', stockOutPrefix: 'XK', startNumber: '1',
};
const TABS: { id: Tab; label: string }[] = [{ id: 'summary', label: 'Tổng hợp' }, { id: 'detail', label: 'Chi tiết' }, { id: 'ASP', label: 'ASP' }, { id: 'AMIS', label: 'AMIS' }, { id: 'SME', label: 'SME' }];
/** Khớp DEBIT_ACCOUNTS của backend: đổi phương thức thanh toán thì TK Nợ đổi theo. */
const DEBIT_BY_METHOD: Record<string, string> = { 'Chưa thu tiền': '131', 'Tiền mặt': '1111', 'Chuyển khoản': '1121' };

const saved = (): Options => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULTS; }
};

const groupKey = (row: Row) => `${row.invoiceTemplate}${row.invoiceSeries}|${row.invoiceNo}`;
const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 });
const show = (value: string | number | null | undefined, type: PurchaseColumn['type']) =>
  type === 'number' ? (typeof value === 'number' ? numberFormat.format(value) : String(value ?? '')) : String(value ?? '');

/** "1.500.000" / "1500000" / "12,5" → số; trống → null; không đọc được → undefined (bỏ qua lần sửa). */
function parseNumber(text: string): number | null | undefined {
  const value = text.trim();
  if (!value) return null;
  const plain = value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : /^-?\d{1,3}(\.\d{3})+$/.test(value) ? value.replace(/\./g, '') : value;
  const number = Number(plain);
  return Number.isFinite(number) ? number : undefined;
}

/** Hóa đơn bán ra: các tab Tổng hợp / Chi tiết / AMIS xem và sửa trên cùng một bảng dòng; sửa ở tab nào thì các tab khác đổi theo. */
export function SalesVoucherPanel({ jobId, count, companyId }: { jobId: string; count: number; companyId: string }) {
  const [options, setOptions] = useState<Options>(saved);
  const [rows, setRows] = useState<Row[]>([]);
  const [tab, setTab] = useState<Tab>('summary');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [company, setCompany] = useState<Company | null>(null);
  const [catalog, setCatalog] = useState<{ suppliers: number; customers: number; items: number } | null>(null);
  const [matchStats, setMatchStats] = useState<SalesMatchResult['stats'] | null>(null);
  const [catalogFormat, setCatalogFormat] = useState<'ASP' | 'AMIS' | 'SME'>('ASP');

  const set = (patch: Partial<Options>) => setOptions((current) => ({ ...current, ...patch }));
  const stockOut = options.withStockOut === 'Có';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      try { localStorage.setItem(KEY, JSON.stringify(options)); } catch { /* bỏ qua */ }
      const customerCodes: Record<string, string> = {};
      let company: Company | null = null;
      if (companyId) {
        const { data } = await api.get<Company>(`/companies/${companyId}`);
        company = data;
        setCompany(data);
        setCatalog({ suppliers: data.suppliers.length, customers: data.customers.length, items: data.items?.length || 0 });
        // Danh mục khách hàng trước, thiếu thì lấy mã ở danh sách nhà cung cấp (đối tượng vừa mua vừa bán).
        for (const customer of [...data.customers, ...data.suppliers]) {
          const tax = (customer.taxCode || '').replace(/\D/g, '');
          if (tax && !customerCodes[tax]) customerCodes[tax] = customer.code;
        }
        setNote(`Lấy mã khách hàng theo MST từ danh mục khách hàng, rồi nhà cung cấp (${Object.keys(customerCodes).length} đối tượng có MST).`);
      } else {
        setNote('');
      }
      const { startNumber, ...rest } = options;
      const { data } = await api.post<{ rows: Row[] }>(`/tax-portal/sync/${jobId}/sales-rows`, { ...rest, startNumber: Number(startNumber) || 1, customerCodes });
      if (company) {
        // Mã khách hàng theo MST và mã hàng theo tên + đơn vị tính từ danh mục; không thấy thì tạo mã mới.
        const matched = applySalesCatalog(data.rows, company.customers, company.suppliers, company.items || []);
        setRows(matched.rows);
        setMatchStats(matched.stats);
      } else {
        setRows(data.rows);
        setMatchStats(null);
      }
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tạo được bảng chứng từ bán hàng.'));
    } finally {
      setLoading(false);
    }
  }, [companyId, jobId, options]);

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fresh = useMemo(() => newEntries(rows), [rows]);
  const newCustomers = fresh.customers.length;

  const downloadNewItems = async () => {
    setBusy(true);
    setError('');
    try {
      await downloadFile('/export/catalog-templates', { format: catalogFormat, suppliers: [], customers: fresh.customers, items: fresh.items }, `Danh_muc_moi_${catalogFormat}.zip`);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh mục mới.'));
    } finally {
      setBusy(false);
    }
  };

  const patchRow = (target: Row, patch: Row) => setRows((current) => current.map((row) => (row === target ? { ...row, ...patch } : row)));
  const patchGroup = (key: string, patch: Row) => setRows((current) => current.map((row) => (groupKey(row) === key ? { ...row, ...patch } : row)));
  /** Sửa ở mức hóa đơn (tab Tổng hợp) hoặc dòng; đổi phương thức thanh toán thì TK Nợ tự đổi theo. */
  const withMethod = (patch: Row): Row => (typeof patch.paymentMethod === 'string' && DEBIT_BY_METHOD[patch.paymentMethod] ? { ...patch, debitAccount: DEBIT_BY_METHOD[patch.paymentMethod] } : patch);

  const summaryRows = useMemo<Row[]>(() => {
    const groups = new Map<string, Row>();
    for (const row of rows) {
      const key = groupKey(row);
      const current = groups.get(key);
      const amount = Number(row.amount) || 0;
      const vat = Number(row.vatAmount) || 0;
      if (current) {
        current.lineCount = Number(current.lineCount) + 1;
        current.amount = Number(current.amount) + amount;
        current.vatAmount = Number(current.vatAmount) + vat;
        current.total = Number(current.amount) + Number(current.vatAmount);
      } else {
        groups.set(key, { ...row, lineCount: 1, amount, vatAmount: vat, total: amount + vat });
      }
    }
    return [...groups.values()];
  }, [rows]);

  const download = async () => {
    setBusy(true);
    setError('');
    try {
      if (tab === 'summary') await downloadFile('/export/rows', { rows: summaryRows, columns: SALES_SUMMARY_COLUMNS.map((c) => ({ ...c, width: 18 })), sheetName: 'Tổng hợp', fileName: 'Ban_hang_tong_hop.xlsx' }, 'Ban_hang_tong_hop.xlsx');
      else if (tab === 'detail') await downloadFile('/export/rows', { rows, columns: SALES_DETAIL_COLUMNS.map((c) => ({ ...c, width: 18 })), sheetName: 'Chi tiết', fileName: 'Ban_hang_chi_tiet.xlsx' }, 'Ban_hang_chi_tiet.xlsx');
      else await downloadFile('/export/sales-voucher', { rows, format: tab }, `Ban_hang_${tab}.xlsx`);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được file.'));
    } finally {
      setBusy(false);
    }
  };
  const downloadLabel = tab === 'summary' ? 'Tải Tổng hợp (.xlsx)' : tab === 'detail' ? 'Tải Chi tiết (.xlsx)' : `Tải file ${tab} bán hàng (.xlsx)`;

  const field = (label: string, key: keyof Options, width = 'w-28') => (
    <label className="flex flex-col gap-1 text-xs text-slate-600">
      {label}
      <input className={`text-input ${width}`} value={options[key]} onChange={(event) => set({ [key]: event.target.value } as Partial<Options>)} />
    </label>
  );

  const table = (columns: PurchaseColumn[], data: Row[], patch: (row: Row) => (p: Row) => void, keyPrefix: string, readOnly: string[] = []) => (
    <VoucherTable
      key={keyPrefix}
      columns={columns}
      data={data}
      renderCell={(column, row) => {
        if (readOnly.includes(column.key)) return <td key={column.key} className={`text-slate-600 ${column.type === 'number' ? 'text-right' : ''}`}>{show(row[column.key], column.type)}</td>;
        const isNewCode = (column.key === 'itemCode' && !!row.catalogNewItem) || (column.key === 'customerCode' && !!row.catalogNewCustomer);
        return (
          <td key={column.key} className={column.type === 'number' ? 'text-right' : ''}>
            <Editable
              value={show(row[column.key], column.type)}
              align={column.type === 'number' ? 'right' : undefined}
              highlight={isNewCode}
              placeholder="—"
              onChange={(text) => {
                const value = column.type === 'number' ? parseNumber(text) : text.trim();
                if (value !== undefined) patch(row)(withMethod({ [column.key]: value }));
              }}
            />
          </td>
        );
      }}
    />
  );

  return (
    <div className="px-5 pb-5">
      <p className="eyebrow">CHỨNG TỪ BÁN HÀNG · MẪU ASP / AMIS / SME</p>
      <h2 className="text-base font-bold">{count} hóa đơn bán ra · {rows.length} dòng hàng</h2>
      <p className="muted mt-1">Bấm vào ô để sửa; sửa ở tab nào thì các tab khác đổi theo. Hóa đơn đã hủy / đã bị thay thế không đưa vào. TK Nợ theo phương thức thanh toán (131 / 1111 / 1121), TK thuế GTGT 33311.</p>
      {!companyId && <p className="mt-1 text-sm font-medium text-amber-700">Chưa chọn công ty ở trang hóa đơn nên cột mã khách hàng để trống.</p>}

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Phương thức thanh toán
          <select className="cell-select w-44" value={options.paymentMethod} onChange={(event) => set({ paymentMethod: event.target.value })}>
            {['Chưa thu tiền', 'Tiền mặt', 'Chuyển khoản'].map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Kiêm phiếu xuất kho
          <select className="cell-select w-28" value={options.withStockOut} onChange={(event) => set({ withStockOut: event.target.value })}>
            <option>Có</option>
            <option>Không</option>
          </select>
        </label>
        {field('TK doanh thu (*)', 'creditAccount')}
        {field('TK chiết khấu', 'discountAccount')}
        {stockOut && field('Mã kho', 'warehouse')}
        {stockOut && field('TK giá vốn', 'costAccount')}
        {stockOut && field('TK kho', 'stockAccount')}
        {field('Tiền tố số chứng từ', 'numberPrefix', 'w-24')}
        {stockOut && field('Tiền tố phiếu xuất', 'stockOutPrefix', 'w-24')}
        {field('Số bắt đầu', 'startNumber', 'w-20')}
        <button className="button button-secondary" disabled={loading} onClick={() => void load()} title="Tính lại từ hóa đơn — mất các chỗ đã sửa" type="button">
          {loading ? <span className="spinner spinner-dark" /> : <RefreshCw size={15} />} Tạo lại bảng
        </button>
      </div>

      {companyId && (
        <CatalogBar companyId={companyId} company={company} kinds={['customers', 'items']} busy={busy || loading} onChanged={load} onError={setError}
          hint={`Nhập file "Danh sách …" xuất từ phần mềm (nhập thêm hoặc thay toàn bộ), hoặc bấm Sửa để sửa trực tiếp. Mã khách hàng lấy theo MST người mua, khách cá nhân theo số CCCD; mã hàng lấy khi trùng tên và đơn vị tính; không có thì tạo mã mới (KH = MST hoặc CCCD, hàng = VT_01, VT_02…).`} />
      )}
      {matchStats && (
        <p className="muted mt-2 text-xs">
          Khách hàng: {matchStats.customerFound} dòng có mã trong danh mục, {matchStats.customerNew} dòng mã mới (MST hoặc CCCD); người mua không có MST, CCCD giữ nguyên mã.
          {catalog && catalog.items > 0 ? ` Hàng hóa: ${matchStats.itemFound} dòng khớp danh mục, ${matchStats.itemNew} dòng mã mới VT_xx${matchStats.unitMismatch ? `, ${matchStats.unitMismatch} dòng trùng tên nhưng khác đơn vị tính` : ''}.` : ' Chưa nhập danh sách hàng hóa nên cột mã hàng giữ như hóa đơn.'}
          {' '}Ô mã mới được tô vàng.
        </p>
      )}
      {error && <div className="error-banner mt-3" role="alert">{error}</div>}
      {note && <p className="muted mt-2 text-xs">{note}</p>}
      {(fresh.items.length > 0 || newCustomers > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span>Cần thêm vào phần mềm: <strong>{newCustomers}</strong> khách hàng mới, <strong>{fresh.items.length}</strong> hàng hóa mới.</span>
          {(fresh.items.length > 0 || newCustomers > 0) && (
            <>
              <select className="cell-select w-24" value={catalogFormat} onChange={(event) => setCatalogFormat(event.target.value as 'ASP' | 'AMIS' | 'SME')} title="Phần mềm nhận file danh mục">
                <option>ASP</option><option>AMIS</option><option>SME</option>
              </select>
              <button className="button button-secondary" disabled={busy || loading} onClick={() => void downloadNewItems()} type="button"><ArrowDownToLine size={15} /> Tải file mẫu danh mục mới (.zip)</button>
            </>
          )}
        </div>
      )}
      {fresh.notes.length > 0 && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <p className="font-medium">Ghi chú hàng hóa ({fresh.notes.length}):</p>
          <ul className="mt-1 list-disc pl-5">{fresh.notes.map((text) => <li key={text}>{text}</li>)}</ul>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="tab-switch pill-tabs" role="tablist">
          {TABS.map((item) => (
            <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'tab-active' : ''} onClick={() => setTab(item.id)} type="button">{item.label}</button>
          ))}
        </div>
        <button className="button button-primary" disabled={busy || loading || !rows.length} onClick={() => void download()} type="button">
          {busy ? <span className="spinner" /> : <ArrowDownToLine size={15} />} {downloadLabel}
        </button>
      </div>

      {!rows.length && !loading && <p className="muted mt-4 text-sm">Chưa có dòng nào (không có hóa đơn bán ra hợp lệ).</p>}
      {rows.length > 0 && tab === 'summary' && table(SALES_SUMMARY_COLUMNS, summaryRows, (row) => (p) => patchGroup(groupKey(row), p), 's', ['lineCount', 'amount', 'vatAmount', 'total'])}
      {rows.length > 0 && tab === 'detail' && table(SALES_DETAIL_COLUMNS, rows, (row) => (p) => patchRow(row, p), 'd')}
      {rows.length > 0 && tab === 'ASP' && table(SALES_ASP_COLUMNS, rows, (row) => (p) => patchRow(row, p), 'asp')}
      {rows.length > 0 && tab === 'AMIS' && table(SALES_AMIS_COLUMNS, rows, (row) => (p) => patchRow(row, p), 'a')}
      {rows.length > 0 && tab === 'SME' && table(SALES_SME_COLUMNS, rows, (row) => (p) => patchRow(row, p), 'sme')}
    </div>
  );
}
