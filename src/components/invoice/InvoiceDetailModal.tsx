import { useEscape } from '../../lib/ui/useEscape';
import { X } from 'lucide-react';
import { formatMoney } from '../../lib/core/text';
import type { InvoiceLink } from '../../lib/invoice/invoiceLinks';
import { ExcelTable } from '../common/ExcelTable';

export interface InvoiceLineView {
  stt?: number | null;
  nature?: string;
  specialType?: string;
  code?: string;
  name: string;
  unit?: string;
  quantity?: number | null;
  unitPrice?: number | null;
  discountRate?: number | null;
  discount?: number | null;
  amount?: number | null;
  vatRate?: string;
  vatAmount?: number | null;
  totalWithVat?: number | null;
  note?: string;
}

export interface InvoiceExtraView {
  invoiceName?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  exchangeRate?: number | null;
  providerTaxCode?: string;
  lookupCode?: string;
  lookupUrl?: string;
  secretCode?: string;
  signerName?: string;
  listNo?: string;
  listDate?: string;
  sellerAddress?: string;
  sellerPhone?: string;
  sellerFax?: string;
  sellerEmail?: string;
  sellerWebsite?: string;
  sellerBankAccount?: string;
  sellerBank?: string;
  sellerStore?: string;
  buyerAddress?: string;
  buyerCode?: string;
  buyerPerson?: string;
  buyerPhone?: string;
  buyerEmail?: string;
  buyerBankAccount?: string;
  buyerBank?: string;
  buyerIdNumber?: string;
  tradeDiscount?: number | null;
  feeTotal?: number | null;
  fees?: string;
  specialTax?: number | null;
  nonTaxable?: number | null;
  otherAmount?: number | null;
  amountInWords?: string;
  vatSummary?: { rate: string; amount: number | null; vat: number | null }[];
  relatedInvoice?: string;
  otherInfo?: string;
}

export interface InvoiceView {
  kind: 'purchase' | 'sold';
  khmshdon: string;
  khhdon: string;
  shdon: string;
  issueDate: string;
  signDate: string;
  codeDate: string;
  taxAuthorityCode: string;
  sellerTaxCode: string;
  sellerName: string;
  buyerTaxCode: string;
  buyerName: string;
  amountBeforeTax: number | null;
  vatAmount: number | null;
  totalAmount: number | null;
  currency: string;
  status: number | null;
  statusText?: string;
  checkText?: string;
  feeTotal?: number | null;
  dateWarnings: string[];
  lines: InvoiceLineView[];
  detailError?: string;
  hasXml?: boolean;
  /** Đã lấy chi tiết ở màn "Xem hóa đơn" của cổng (không có XML). */
  detailFetched?: boolean;
  extra?: InvoiceExtraView;
}

const STATUS_LABELS: Record<number, string> = {
  1: 'Hóa đơn mới', 2: 'Hóa đơn thay thế', 3: 'Hóa đơn điều chỉnh', 4: 'Hóa đơn đã bị thay thế', 5: 'Hóa đơn đã bị điều chỉnh', 6: 'Hóa đơn đã bị hủy',
};

/** Một dòng "Nhãn: giá trị" — bỏ qua khi không có giá trị. */
function Field({ label, value, strong }: { label: string; value?: string | number | null; strong?: boolean }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <div className="invoice-field">
      <span className="invoice-label">{label}:</span> <span className={strong ? 'font-bold' : ''}>{value}</span>
    </div>
  );
}

const money = (value?: number | null) => (value === undefined || value === null ? '' : formatMoney(value));

/** Xem 1 hóa đơn theo bố cục tờ hóa đơn điện tử: đầu hóa đơn, người bán, người mua, bảng hàng hóa, tổng hợp thuế suất, tổng tiền. */
/** Hóa đơn này thay thế / điều chỉnh hóa đơn nào, hoặc bị hóa đơn nào thay thế / điều chỉnh. */
export function InvoiceLinkList({ links }: { links?: InvoiceLink[] }) {
  return <>{links?.map((link) => (
    <div key={link.text} className={`mt-1 text-[11px] leading-snug ${link.missing ? 'text-slate-500' : 'text-slate-700'}`} data-testid="invoice-link">
      {link.text}{link.amount !== undefined && <> ({link.amount > 0 ? '+' : ''}{formatMoney(link.amount)} ₫)</>}{link.note && <span className="text-slate-500">. Lý do: {link.note}</span>}
    </div>
  ))}</>;
}

export function InvoiceDetailModal({ invoice, links, onClose }: { invoice: InvoiceView; links?: InvoiceLink[]; onClose: () => void }) {
  const x = invoice.extra || {};
  const [day, month, year] = invoice.issueDate.split('/');

  useEscape(onClose);

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="invoice-modal" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
        <div className="preview-header">
          <div className="text-sm font-semibold text-slate-800">
            {invoice.kind === 'purchase' ? 'Hóa đơn mua vào' : 'Hóa đơn bán ra'} · {invoice.khmshdon}{invoice.khhdon} số {invoice.shdon}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        <div className="invoice-sheet">
          {/* Đầu hóa đơn */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
            <div className="text-center">
              <div className="text-lg font-bold uppercase text-rose-800">{x.invoiceName || 'Hóa đơn'}</div>
              {day && <div className="italic">Ngày {day} tháng {month} năm {year}</div>}
              {invoice.taxAuthorityCode && <div className="mt-1 text-xs">Mã của cơ quan thuế: <b>{invoice.taxAuthorityCode}</b></div>}
            </div>
            <div className="text-sm">
              <Field label="Ký hiệu mẫu số" value={invoice.khmshdon} />
              <Field label="Ký hiệu" value={invoice.khhdon} strong />
              <Field label="Số" value={invoice.shdon} strong />
            </div>
          </div>

          {/* Người bán */}
          <div className="invoice-block">
            <Field label="Tên người bán" value={invoice.sellerName} strong />
            <Field label="Mã số thuế" value={invoice.sellerTaxCode} strong />
            <Field label="Địa chỉ" value={x.sellerAddress} />
            <div className="flex flex-wrap gap-x-6">
              <Field label="Điện thoại" value={x.sellerPhone} />
              <Field label="Fax" value={x.sellerFax} />
              <Field label="Email" value={x.sellerEmail} />
              <Field label="Website" value={x.sellerWebsite} />
            </div>
            <Field label="Số tài khoản" value={[x.sellerBankAccount, x.sellerBank].filter(Boolean).join(' - ')} />
            <Field label="Cửa hàng" value={x.sellerStore} />
          </div>

          {/* Người mua */}
          <div className="invoice-block">
            <Field label="Họ tên người mua hàng" value={x.buyerPerson} />
            <Field label="Tên người mua" value={invoice.buyerName} strong />
            <Field label="Mã số thuế" value={invoice.buyerTaxCode} strong />
            <Field label="Địa chỉ" value={x.buyerAddress} />
            <div className="flex flex-wrap gap-x-6">
              <Field label="Mã khách hàng" value={x.buyerCode} />
              <Field label="Điện thoại" value={x.buyerPhone} />
              <Field label="Email" value={x.buyerEmail} />
              <Field label="CCCD / định danh" value={x.buyerIdNumber} />
            </div>
            <Field label="Số tài khoản" value={[x.buyerBankAccount, x.buyerBank].filter(Boolean).join(' - ')} />
            <div className="flex flex-wrap gap-x-6">
              <Field label="Hình thức thanh toán" value={x.paymentMethod} />
              <Field label="Đơn vị tiền tệ" value={invoice.currency} />
              {x.exchangeRate && x.exchangeRate !== 1 ? <Field label="Tỷ giá" value={x.exchangeRate.toLocaleString('vi-VN')} /> : null}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap justify-between gap-x-6 text-sm">
            <div><span className="invoice-label">Số bảng kê:</span> {x.listNo || ''}</div>
            <div><span className="invoice-label">Ngày bảng kê:</span> {x.listDate || ''}</div>
          </div>

          {/* Chỉ cảnh báo khi THẬT SỰ chưa có chi tiết (chỉ có dòng danh sách của cổng). Đã có XML hoặc đã xem chi tiết ở
              cổng thì hiện đủ như màn "Xem hóa đơn", kể cả hóa đơn không có dòng hàng nào (vd phí ngân hàng). */}
          {!invoice.lines.length && !invoice.hasXml && !invoice.detailFetched && (
            <div className="warning-banner mt-3">Chưa có chi tiết hóa đơn — mới có thông tin trong danh sách của cổng. Chạy lại Đồng bộ để lấy chi tiết (hoặc đưa file XML của hóa đơn này vào).</div>
          )}

          {/* Bảng hàng hóa — luôn hiện như tờ hóa đơn, không có dòng thì ghi rõ */}
          <div className="mt-2 overflow-x-auto">
              <ExcelTable
                className="invoice-table"
                empty={invoice.hasXml || invoice.detailFetched ? 'Hóa đơn không có dòng hàng hóa, dịch vụ.' : 'Chưa có chi tiết hàng hóa.'}
                rows={invoice.lines}
                rowKey={(_line, index) => String(index)}
                columns={[
                  { key: 'stt', header: 'STT', value: (line) => line.stt, className: 'text-center' },
                  { key: 'nature', header: 'Tính chất', value: (line) => line.nature },
                  { key: 'specialType', header: 'Loại hàng hoá đặc trưng', value: (line) => line.specialType },
                  { key: 'code', header: 'Mã hàng', value: (line) => line.code },
                  { key: 'name', header: 'Tên hàng hóa, dịch vụ', value: (line) => line.name, render: (line) => <>{line.name}{line.note && <div className="text-[11px] text-slate-500">{line.note}</div>}</> },
                  { key: 'unit', header: 'Đơn vị tính', value: (line) => line.unit },
                  { key: 'quantity', header: 'Số lượng', value: (line) => line.quantity, render: (line) => line.quantity?.toLocaleString('vi-VN'), className: 'text-center' },
                  { key: 'unitPrice', header: 'Đơn giá', value: (line) => line.unitPrice, render: (line) => money(line.unitPrice), className: 'text-right' },
                  { key: 'discount', header: 'Chiết khấu', value: (line) => line.discount ?? 0, render: (line) => (line.discount ? money(line.discount) : line.discountRate ? `${line.discountRate}%` : '0'), className: 'text-center' },
                  { key: 'vatRate', header: 'Thuế suất', value: (line) => line.vatRate, className: 'text-center' },
                  { key: 'amount', header: 'Thành tiền chưa có thuế GTGT', value: (line) => line.amount, render: (line) => money(line.amount), className: 'text-right' },
                ]}
              />
          </div>
          {invoice.detailFetched && !invoice.hasXml && (
            <div className="mt-1 text-xs text-slate-500">Chi tiết lấy từ màn "Xem hóa đơn" của cổng thuế (không có file XML gốc).</div>
          )}

          {/* Tổng hợp theo thuế suất + tổng tiền */}
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              {x.vatSummary && x.vatSummary.length > 0 && (
                <ExcelTable
                  className="invoice-table"
                  rows={x.vatSummary}
                  rowKey={(_row, index) => String(index)}
                  columns={[
                    { key: 'rate', header: 'Thuế suất', value: (row) => row.rate, className: 'text-center' },
                    { key: 'amount', header: 'Tổng tiền chưa thuế', value: (row) => row.amount, render: (row) => money(row.amount), className: 'text-right' },
                    { key: 'vat', header: 'Tổng tiền thuế', value: (row) => row.vat, render: (row) => money(row.vat), className: 'text-right' },
                  ]}
                />
              )}
            </div>
            <table className="invoice-table">
              <tbody>
                <tr><td>Tổng tiền chưa thuế (Tổng cộng thành tiền chưa có thuế)</td><td className="text-right">{money(invoice.amountBeforeTax)}</td></tr>
                <tr><td>Tổng tiền thuế (Tổng cộng tiền thuế)</td><td className="text-right">{money(invoice.vatAmount)}</td></tr>
                {(invoice.feeTotal ?? x.feeTotal) ? <tr><td>Tổng tiền phí{x.fees ? ` (${x.fees})` : ''}</td><td className="text-right">{money(invoice.feeTotal ?? x.feeTotal)}</td></tr> : null}
                {x.tradeDiscount ? <tr><td>Tổng tiền chiết khấu thương mại</td><td className="text-right">{money(x.tradeDiscount)}</td></tr> : null}
                {x.nonTaxable ? <tr><td>Tổng tiền không chịu thuế</td><td className="text-right">{money(x.nonTaxable)}</td></tr> : null}
                {x.specialTax ? <tr><td>Tổng tiền thuế tiêu thụ đặc biệt</td><td className="text-right">{money(x.specialTax)}</td></tr> : null}
                {x.otherAmount ? <tr><td>Tổng giá trị khác</td><td className="text-right">{money(x.otherAmount)}</td></tr> : null}
                <tr className="font-bold"><td>Tổng tiền thanh toán bằng số</td><td className="text-right">{money(invoice.totalAmount)}</td></tr>
                {x.amountInWords && <tr><td colSpan={2}><span className="invoice-label">Tổng tiền thanh toán bằng chữ:</span> <i>{x.amountInWords}</i></td></tr>}
              </tbody>
            </table>
          </div>

          {/* Chữ ký / trạng thái / thông tin khác */}
          <div className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div className="invoice-block mt-0">
              <Field label="Người bán ký ngày" value={invoice.signDate} />
              <Field label="Đơn vị ký" value={x.signerName} />
              <Field label="CQT cấp mã ngày" value={invoice.codeDate} />
              <Field label="Mã tra cứu" value={x.lookupCode} strong />
              <Field label="Mã số bí mật" value={x.secretCode} />
              <Field label="MST đơn vị cung cấp giải pháp HĐĐT" value={x.providerTaxCode} />
            </div>
            <div className="invoice-block mt-0">
              <Field label="Trạng thái hóa đơn" value={invoice.statusText || STATUS_LABELS[invoice.status ?? -1]} strong />
              <Field label="Kết quả kiểm tra" value={invoice.checkText} />
              <Field label="Trạng thái thanh toán" value={x.paymentStatus} />
              {links?.length ? <div><span className="font-semibold">Hóa đơn liên quan:</span><InvoiceLinkList links={links} /></div> : <Field label="Hóa đơn liên quan" value={x.relatedInvoice} />}
              <Field label="Thông tin khác" value={x.otherInfo} />
              {invoice.dateWarnings.length > 0 && <div className="text-amber-700">⚠ {invoice.dateWarnings.join('; ')}</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
