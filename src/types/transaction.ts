export interface StatementHeader {
  bankName: string | null;
  branch: string | null;
  accountNumber: string | null;
  accountName: string | null;
  address: string | null;
  cif: string | null;
  currency: string | null;
  /** Ngày thực hiện / ngày in sao kê. */
  statementDate: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  openingBalance: number | null;
  closingBalance: number | null;
  totalDebit: number | null;
  totalCredit: number | null;
}

export interface StatementFile {
  /** Vị trí tệp theo thứ tự tải lên (khớp với danh sách tệp ở giao diện). */
  index: number;
  name: string;
  pageCount: number;
  /** SHA-256 của tệp gốc đã lưu trên máy chủ. */
  hash?: string;
  header: StatementHeader;
  failedPages: { startPage: number; endPage: number; error: string }[];
}

export type ObjectStatus = 'MATCHED' | 'LEDGER' | 'AMBIGUOUS' | 'NEW' | 'RULE' | 'MANUAL' | 'NONE';

export interface Accounting {
  /** Tên người/công ty IN HOA tách từ diễn giải. */
  objectName: string;
  objectCode: string;
  objectStatus: ObjectStatus;
  candidates: string[];
  debitAccount: string;
  creditAccount: string;
  reason: string;
  ruleId?: string;
  /** Căn cứ khi đối tượng lấy từ sổ bán hàng / mua hàng (hóa đơn khớp hoặc lý do). */
  ledgerRef?: string;
  /** Khớp được hóa đơn trong sổ bán / mua hàng → tên khách hàng / NCC nguyên văn trong sổ, ghi vào cột "Đối tượng" của phiếu thu / chi. */
  exportName?: string;
  /** Khoản thu: khách hàng trong sổ bán hàng có hóa đơn cùng ngày và cùng số tiền (nhiều khách thì cách nhau "; "). Chỉ để đối chiếu, không dùng làm đối tượng. */
  sameDayAmountObject?: string;
  /** Các trường người dùng đã sửa tay — gợi ý tự động không ghi đè. */
  manual: { object?: boolean; debitAccount?: boolean; creditAccount?: boolean; reason?: boolean };
  invoiceIds: string[];
}

export interface Transaction {
  id: string;
  transactionDate: string;
  documentNo: string;
  description: string;
  /** null = chưa đọc được, bắt buộc nhập tay. */
  debitAmount: number | null;
  creditAmount: number | null;
  /** null = ô số dư trống trên sao kê. */
  balance: number | null;
  pageNumber: number;
  sourceFileIndex: number;
  uncertainFields: string[];
  confirmed?: boolean;
  edited?: boolean;
  /** Phân loại GD chọn tay; trống thì dùng gợi ý theo từ khóa. */
  category?: string;
  accounting?: Accounting;
}

export interface ExtractionResult {
  files: StatementFile[];
  transactions: Transaction[];
  warnings: string[];
}

export interface ExtractionJob {
  id: string;
  /** WAITING: chờ vài giây trước khi gửi AI (giao diện hiển thị như đang chạy). */
  status: 'WAITING' | 'RUNNING' | 'PAUSED' | 'CANCELLED' | 'DONE' | 'FAILED';
  totalChunks: number;
  doneChunks: number;
  cachedChunks?: number;
  result?: ExtractionResult;
  error?: string;
}

export interface Invoice {
  id: string;
  fileName: string;
  source: 'XML' | 'AI';
  invoiceNo: string | null;
  invoiceSeries: string | null;
  invoiceDate: string | null;
  sellerName: string | null;
  sellerTaxCode: string | null;
  buyerName: string | null;
  buyerTaxCode: string | null;
  amountBeforeTax: number | null;
  vatRate: number | null;
  vatAmount: number | null;
  totalAmount: number | null;
  uncertainFields: string[];
  notes: string[];
}

export type ObjectKind = 'CUSTOMER' | 'SUPPLIER';

export interface CatalogObject {
  code: string;
  name: string;
  address: string;
  taxCode: string;
  phone: string;
  kind: ObjectKind;
  isNew?: boolean;
}

export interface AccountingRule {
  id: string;
  keyword: string;
  direction: 'IN' | 'OUT' | 'ANY';
  debitAccount: string;
  creditAccount: string;
  objectCode: string;
  reason: string;
}

export interface NumberingSettings {
  startMode: 'FROM_ONE' | 'CUSTOM';
  receiptStart: number;
  paymentStart: number;
  resetMode: 'CONTINUOUS' | 'MONTHLY';
}

export interface CompanySettings {
  bankAccountCode: string;
  vatAccountCode: string;
  paymentMethod: string;
  purchaseGroup: string;
  numbering: NumberingSettings;
  /** Giao dịch chỉ khớp số tiền với sổ bán/mua hàng: SUGGEST = gợi ý để chọn, AUTO = tự điền. */
  amountOnlyMatch: 'SUGGEST' | 'AUTO';
  /** Cột "Khớp sổ bán hàng" của khoản thu: hóa đơn cùng số tiền, ngày hạch toán lệch tối đa bấy nhiêu ngày (0 = cùng ngày). */
  sameDayAmountToleranceDays: number;
}

/** Một dòng trong danh sách chứng từ Bán hàng / Mua hàng xuất từ phần mềm kế toán. */
export interface LedgerEntry {
  date: string;
  voucherNo: string;
  invoiceNo: string;
  name: string;
  total: number;
}

/** Viết tắt trong diễn giải → tên khách hàng / nhà cung cấp. */
export interface NameAlias {
  id: string;
  keyword: string;
  name: string;
}

export interface Company {
  id: string;
  name: string;
  customers: CatalogObject[];
  suppliers: CatalogObject[];
  rules: AccountingRule[];
  settings: CompanySettings;
  sales: LedgerEntry[];
  purchases: LedgerEntry[];
  aliases: NameAlias[];
  /** Mã đã chọn cho tên khớp nhiều mã: nameKey(tên) → mã. */
  preferredCodes?: Record<string, string>;
}

export interface CompanySummary {
  id: string;
  name: string;
  customerCount: number;
  supplierCount: number;
  newObjectCount: number;
  ruleCount: number;
}

export interface Issue {
  level: 'error' | 'warning';
  message: string;
  transactionId?: string;
  fileIndex?: number;
  page?: number;
}

export type TableMode = 'REVIEW' | 'ACCOUNTING';
