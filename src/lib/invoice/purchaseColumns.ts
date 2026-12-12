/** Cột của chứng từ mua hàng theo từng phần mềm — phải khớp từng chữ với backend/src/export/purchase-template.ts (máy chủ kiểm tra tiêu đề khi điền file mẫu). */
export type ColType = 'text' | 'date' | 'number' | 'account';
export interface PurchaseColumn { key: string; header: string; type: ColType }

const t = (key: string, header: string): PurchaseColumn => ({ key, header, type: 'text' });
const d = (key: string, header: string): PurchaseColumn => ({ key, header, type: 'date' });
const m = (key: string, header: string): PurchaseColumn => ({ key, header, type: 'number' });
const a = (key: string, header: string): PurchaseColumn => ({ key, header, type: 'account' });

export const ASP_COLUMNS: PurchaseColumn[] = [
  t('purchaseType', 'Hình thức mua hàng'), t('paymentMethod', 'Phương thức thanh toán'), t('invoiceAttached', 'Nhận kèm hóa đơn'),
  d('postingDate', 'Ngày hạch toán (*)'), d('documentDate', 'Ngày chứng từ (*)'), t('receiptNo', 'Số phiếu nhập (*)'),
  t('voucherNo', 'Số chứng từ ghi nợ/Số chứng từ thanh toán'), t('invoiceNo', 'Số hóa đơn'), d('invoiceDate', 'Ngày hóa đơn'),
  t('supplierCode', 'Mã nhà cung cấp'), t('supplierName', 'Tên nhà cung cấp'), t('address', 'Địa chỉ'), t('taxCode', 'Mã số thuế'),
  t('deliverer', 'Người giao hàng'), t('paymentAccount', 'Số tài khoản chi'), t('description', 'Diễn giải'),
  t('itemCode', 'Mã hàng'), t('itemName', 'Tên hàng'), t('warehouse', 'Mã kho'),
  a('debitAccount', 'TK kho/TK chi phí (*)'), a('creditAccount', 'TK công nợ/TK tiền (*)'),
  t('unit', 'ĐVT'), m('quantity', 'Số lượng'), m('unitPrice', 'Đơn giá'), m('amount', 'Thành tiền'),
  m('discountRate', 'Tỷ lệ CK (%)'), m('discount', 'Tiền chiết khấu'), m('vatRate', '% thuế GTGT'), m('otherTaxRate', '% thuế suất KHAC'),
  m('vatAmount', 'Tiền thuế GTGT'), a('vatAccount', 'TK thuế GTGT'), m('fee', 'Phí hàng về kho/Chi phí mua hàng'), a('purchaseGroup', 'Nhóm HHDV mua vào'),
];

/** AMIS = ASP + cột "Tên ngân hàng chi" (bỏ vì công cụ không có dữ liệu) và "Mã hàng (*)". */
export const AMIS_COLUMNS: PurchaseColumn[] = ASP_COLUMNS.map((column) => (column.key === 'itemCode' ? t('itemCode', 'Mã hàng (*)') : column));

const SME_COMMON_HEAD = [
  t('purchaseType', 'Hình thức mua hàng'), t('paymentMethod', 'Phương thức thanh toán'), t('invoiceAttached', 'Nhận kèm hóa đơn'),
  d('postingDate', 'Ngày hạch toán (*)'), d('documentDate', 'Ngày chứng từ (*)'),
];

export const SME_STOCK_COLUMNS: PurchaseColumn[] = [
  ...SME_COMMON_HEAD,
  t('receiptNo', 'Số phiếu nhập (*)'), t('voucherNo', 'Số chứng từ thanh toán'), t('invoiceTemplate', 'Mẫu số HĐ'), t('invoiceSeries', 'Ký hiệu HĐ'),
  t('invoiceNo', 'Số hóa đơn'), d('invoiceDate', 'Ngày hóa đơn'), t('supplierCode', 'Mã nhà cung cấp'), t('supplierName', 'Tên nhà cung cấp'),
  t('deliverer', 'Người giao hàng'), t('description', 'Diễn giải'), t('currency', 'Loại tiền'), m('exchangeRate', 'Tỷ giá'),
  t('itemCode', 'Mã hàng (*)'), t('itemName', 'Tên hàng'), t('warehouse', 'Kho'), a('debitAccount', 'TK kho (*)'), a('creditAccount', 'TK công nợ/TK tiền (*)'),
  t('unit', 'ĐVT'), m('quantity', 'Số lượng'), m('unitPrice', 'Đơn giá'), m('amount', 'Thành tiền'), m('amountConverted', 'Thành tiền quy đổi'),
  m('discountRate', 'Tỷ lệ CK'), m('discount', 'Tiền chiết khấu'), m('discountConverted', 'Tiền chiết khấu quy đổi'), m('fee', 'Phí hàng về kho/Chi phí mua hàng'),
  m('vatRate', '% thuế GTGT'), m('otherTaxRate', 'Tỷ lệ tính thuế (Thuế suất KHAC)'), m('vatAmount', 'Tiền thuế GTGT'), m('vatConverted', 'Tiền thuế GTGT quy đổi'),
  a('taxCounterAccount', 'TKĐƯ thuế GTGT'), a('vatAccount', 'TK thuế GTGT'), a('purchaseGroup', 'Nhóm HHDV mua vào'),
];

export const SME_NO_STOCK_COLUMNS: PurchaseColumn[] = [
  ...SME_COMMON_HEAD,
  t('voucherNo', 'Số chứng từ (*)'), t('invoiceTemplate', 'Mẫu số HĐ'), t('invoiceSeries', 'Ký hiệu HĐ'), t('invoiceNo', 'Số hóa đơn'), d('invoiceDate', 'Ngày hóa đơn'),
  t('supplierCode', 'Mã nhà cung cấp'), t('supplierName', 'Tên nhà cung cấp'), t('description', 'Diễn giải'), t('currency', 'Loại tiền'), m('exchangeRate', 'Tỷ giá'),
  t('itemCode', 'Mã hàng (*)'), t('itemName', 'Tên hàng'), a('debitAccount', 'TK chi phí (*)'), a('creditAccount', 'TK công nợ/TK tiền (*)'),
  t('unit', 'ĐVT'), m('quantity', 'Số lượng'), m('unitPrice', 'Đơn giá'), m('amount', 'Thành tiền'), m('amountConverted', 'Thành tiền quy đổi'),
  m('discountRate', 'Tỷ lệ CK'), m('discount', 'Tiền chiết khấu'), m('discountConverted', 'Tiền chiết khấu quy đổi'), m('fee', 'Chi phí mua hàng'),
  m('vatRate', '% thuế GTGT'), m('otherTaxRate', 'Tỷ lệ tính thuế (Thuế suất KHAC)'), m('vatAmount', 'Tiền thuế GTGT'), m('vatConverted', 'Tiền thuế GTGT quy đổi'),
  a('taxCounterAccount', 'TKĐƯ thuế GTGT'), a('vatAccount', 'TK thuế GTGT'), a('purchaseGroup', 'Nhóm HHDV mua vào'),
];

export const DETAIL_COLUMNS: PurchaseColumn[] = [
  d('postingDate', 'Ngày'), t('invoiceSeries', 'Ký hiệu'), t('invoiceNo', 'Số hóa đơn'), t('supplierName', 'Người bán'), t('taxCode', 'MST'),
  t('itemCode', 'Mã hàng'), t('itemName', 'Tên hàng hóa, dịch vụ'), t('unit', 'ĐVT'), m('quantity', 'Số lượng'), m('unitPrice', 'Đơn giá'),
  m('amount', 'Thành tiền'), m('vatRate', '% thuế'), m('vatAmount', 'Tiền thuế'), t('receiptNo', 'Số phiếu nhập'), t('voucherNo', 'Số chứng từ'),
  a('debitAccount', 'TK Nợ'), a('creditAccount', 'TK Có'),
];

/** Tổng hợp: mỗi hóa đơn một dòng (cộng các dòng hàng của hóa đơn). */
export const SUMMARY_COLUMNS: PurchaseColumn[] = [
  d('postingDate', 'Ngày'), t('invoiceSeries', 'Ký hiệu'), t('invoiceNo', 'Số hóa đơn'), t('supplierCode', 'Mã NCC'), t('supplierName', 'Người bán'),
  t('taxCode', 'MST'), m('lineCount', 'Số dòng hàng'), m('amount', 'Thành tiền'), m('vatAmount', 'Tiền thuế'), m('total', 'Tổng thanh toán'),
  t('paymentMethod', 'Phương thức thanh toán'), t('receiptNo', 'Số phiếu nhập'), t('voucherNo', 'Số chứng từ'),
  a('debitAccount', 'TK Nợ'), a('creditAccount', 'TK Có'),
];

/** Hóa đơn bán ra — tab theo mẫu từng phần mềm (khớp backend/src/export/sales-template.ts; các cột bỏ trống không hiện trên web). */
const SALES_HEAD: PurchaseColumn[] = [
  d('postingDate', 'Ngày hạch toán (*)'), d('documentDate', 'Ngày chứng từ (*)'), t('voucherNo', 'Số chứng từ (*)'), t('stockOutNo', 'Số phiếu xuất'),
  t('invoiceTemplate', 'Mẫu số HĐ'), t('invoiceSeries', 'Ký hiệu HĐ'), t('invoiceNo', 'Số hóa đơn'), d('invoiceDate', 'Ngày hóa đơn'),
  t('customerCode', 'Mã khách hàng'), t('customerName', 'Tên khách hàng'), t('address', 'Địa chỉ'), t('taxCode', 'Mã số thuế'),
  t('description', 'Diễn giải/Lý do nộp'), t('stockReason', 'Lý do xuất'),
];
const SALES_TAIL: PurchaseColumn[] = [
  a('debitAccount', 'TK Tiền/Chi phí/Nợ (*)'), a('creditAccount', 'TK Doanh thu/Có (*)'), t('unit', 'ĐVT'), m('quantity', 'Số lượng'), m('unitPrice', 'Đơn giá'),
  m('amount', 'Thành tiền'), m('discountRate', 'Tỷ lệ CK (%)'), m('discount', 'Tiền chiết khấu'), a('discountAccount', 'TK chiết khấu'),
  t('vatRate', '% thuế GTGT'), m('otherTaxRate', '% thuế suất KHAC'), m('vatAmount', 'Tiền thuế GTGT'), a('vatAccount', 'TK thuế GTGT'),
  t('warehouse', 'Mã kho'), a('costAccount', 'TK giá vốn'), a('stockAccount', 'TK Kho'),
];
const SALES_ITEM: PurchaseColumn[] = [t('itemCode', 'Mã hàng'), t('itemName', 'Tên hàng'), t('promotion', 'Hàng khuyến mại')];
const SALES_KIND: PurchaseColumn[] = [t('saleType', 'Hình thức bán hàng'), t('paymentMethod', 'Phương thức thanh toán'), t('withStockOut', 'Kiêm phiếu xuất kho'), t('withInvoice', 'Lập kèm hóa đơn')];
export const SALES_ASP_COLUMNS: PurchaseColumn[] = [...SALES_KIND, t('cashRegister', 'Hóa đơn từ máy tính tiền'), t('invoiceMade', 'Đã lập hóa đơn'), ...SALES_HEAD, ...SALES_ITEM, ...SALES_TAIL];
export const SALES_AMIS_COLUMNS: PurchaseColumn[] = [...SALES_KIND, t('invoiceMade', 'Đã lập hóa đơn'), ...SALES_HEAD, ...SALES_ITEM, ...SALES_TAIL];
export const SALES_SME_COLUMNS: PurchaseColumn[] = [
  ...SALES_KIND, t('invoiceMade', 'Đã lập hóa đơn'), ...SALES_HEAD, t('currency', 'Loại tiền'), m('exchangeRate', 'Tỷ giá'), ...SALES_ITEM, ...SALES_TAIL,
  m('amountConverted', 'Thành tiền quy đổi'), m('discountConverted', 'Tiền chiết khấu quy đổi'), m('vatConverted', 'Tiền thuế GTGT quy đổi'),
];

export const SALES_DETAIL_COLUMNS: PurchaseColumn[] = [
  d('postingDate', 'Ngày'), t('invoiceSeries', 'Ký hiệu'), t('invoiceNo', 'Số hóa đơn'), t('customerCode', 'Mã KH'), t('taxCode', 'MST người mua'),
  t('itemCode', 'Mã hàng'), t('itemName', 'Tên hàng hóa, dịch vụ'), t('unit', 'ĐVT'), m('quantity', 'Số lượng'), m('unitPrice', 'Đơn giá'),
  m('amount', 'Thành tiền'), m('vatRate', '% thuế'), m('vatAmount', 'Tiền thuế'), t('voucherNo', 'Số chứng từ'), a('debitAccount', 'TK Nợ'), a('creditAccount', 'TK Có'),
];

export const SALES_SUMMARY_COLUMNS: PurchaseColumn[] = [
  d('postingDate', 'Ngày'), t('invoiceSeries', 'Ký hiệu'), t('invoiceNo', 'Số hóa đơn'), t('customerCode', 'Mã KH'), t('description', 'Diễn giải'),
  t('taxCode', 'MST người mua'), m('lineCount', 'Số dòng hàng'), m('amount', 'Thành tiền'), m('vatAmount', 'Tiền thuế'), m('total', 'Tổng thanh toán'),
  t('paymentMethod', 'Phương thức thanh toán'), t('voucherNo', 'Số chứng từ'), a('debitAccount', 'TK Nợ'), a('creditAccount', 'TK Có'),
];
