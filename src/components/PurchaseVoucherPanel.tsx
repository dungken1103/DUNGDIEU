import { useEffect, useState } from 'react';
import { ArrowDownToLine, X } from 'lucide-react';
import { api, downloadFile, errorMessage } from '../lib/api';
import type { Company, CompanySummary } from '../types/transaction';

interface Options {
  companyId: string;
  purchaseType: string;
  paymentMethod: string;
  debitAccount: string;
  creditAccount: string;
  vatAccount: string;
  warehouse: string;
  purchaseGroup: string;
  numberPrefix: string;
  startNumber: string;
}

const STOCK = 'Mua hàng trong nước nhập kho';
const NO_STOCK = 'Mua hàng trong nước không qua kho';
const KEY = 'soSach.purchaseVoucher';
const DEFAULTS: Options = {
  companyId: '', purchaseType: STOCK, paymentMethod: 'Chưa thanh toán', debitAccount: '1561', creditAccount: '331',
  vatAccount: '1331', warehouse: '', purchaseGroup: '1', numberPrefix: 'NK', startNumber: '1',
};

const saved = (): Options => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULTS; }
};

/** Chọn thông tin áp cho mọi dòng rồi tải file "Mua hàng trong nước" để nhập vào phần mềm ASP. */
export function PurchaseVoucherPanel({ jobId, count, onClose }: { jobId: string; count: number; onClose: () => void }) {
  const [options, setOptions] = useState<Options>(saved);
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    api.get<CompanySummary[]>('/companies').then(({ data }) => setCompanies(data)).catch(() => undefined);
  }, []);

  const set = (patch: Partial<Options>) => setOptions((current) => ({ ...current, ...patch }));

  const download = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      try { localStorage.setItem(KEY, JSON.stringify(options)); } catch { /* bỏ qua */ }
      const supplierCodes: Record<string, string> = {};
      if (options.companyId) {
        const { data } = await api.get<Company>(`/companies/${options.companyId}`);
        for (const supplier of data.suppliers) {
          const tax = (supplier.taxCode || '').replace(/\D/g, '');
          if (tax && !supplierCodes[tax]) supplierCodes[tax] = supplier.code;
        }
        setNote(`Lấy mã nhà cung cấp theo MST từ danh mục (${Object.keys(supplierCodes).length} NCC có MST).`);
      }
      const { companyId: _companyId, startNumber, ...rest } = options;
      await downloadFile(`/tax-portal/sync/${jobId}/purchase-voucher`, { ...rest, startNumber: Number(startNumber) || 1, supplierCodes }, 'Mua_hang_trong_nuoc.xlsx');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được file chứng từ mua hàng.'));
    } finally {
      setBusy(false);
    }
  };

  const field = (label: string, key: keyof Options, width = 'w-28', title?: string) => (
    <label className="flex flex-col gap-1 text-xs text-slate-600" title={title}>
      {label}
      <input className={`text-input ${width}`} value={options[key]} onChange={(event) => set({ [key]: event.target.value } as Partial<Options>)} />
    </label>
  );

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="card panel-modal" role="dialog" aria-modal="true" aria-label="Chứng từ mua hàng" onClick={(event) => event.stopPropagation()}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">MẪU ASP KẾ TOÁN</p>
            <h2>Chứng từ mua hàng trong nước ({count} hóa đơn mua vào)</h2>
            <p className="muted mt-1">Mỗi dòng hàng một dòng, cùng hóa đơn dùng chung số phiếu. Các giá trị dưới đây áp cho mọi dòng, sửa trong Excel nếu cần.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-slate-600" title="Để lấy Mã nhà cung cấp theo MST; bỏ trống thì cột mã để trống">
            Công ty (lấy mã NCC)
            <select className="cell-select w-72" value={options.companyId} onChange={(event) => set({ companyId: event.target.value })}>
              <option value="">— Không lấy mã —</option>
              {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-600">
            Hình thức mua hàng
            <select className="cell-select w-64" value={options.purchaseType} onChange={(event) => {
              const stock = event.target.value === STOCK;
              set({ purchaseType: event.target.value, numberPrefix: stock ? 'NK' : 'MH', debitAccount: stock ? '1561' : '' });
            }}>
              <option>{STOCK}</option>
              <option>{NO_STOCK}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-600">
            Phương thức thanh toán
            <select className="cell-select w-44" value={options.paymentMethod} onChange={(event) => set({ paymentMethod: event.target.value })}>
              {['Chưa thanh toán', 'Tiền mặt', 'Ủy nhiệm chi', 'Séc chuyển khoản', 'Séc tiền mặt'].map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          {field('TK kho / chi phí (*)', 'debitAccount')}
          {field('TK công nợ / tiền (*)', 'creditAccount')}
          {field('TK thuế GTGT', 'vatAccount')}
          {options.purchaseType === STOCK && field('Mã kho', 'warehouse')}
          {field('Nhóm HHDV mua vào', 'purchaseGroup')}
          {field('Tiền tố số phiếu', 'numberPrefix', 'w-24')}
          {field('Số bắt đầu', 'startNumber', 'w-20')}
        </div>

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        {note && <p className="muted mt-3 text-xs">{note}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="button button-ghost" onClick={onClose} type="button">Đóng</button>
          <button className="button button-primary" disabled={busy || !options.debitAccount.trim() || !options.creditAccount.trim()} onClick={() => void download()} type="button">
            {busy ? <span className="spinner" /> : <ArrowDownToLine size={15} />} Tải file nhập mua hàng
          </button>
        </div>
      </section>
    </div>
  );
}
