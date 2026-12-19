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
  /** Loại phiếu do quy tắc chỉ định (bỏ trống = theo chiều tiền). */
  voucherType?: VoucherType;
  /** Khoản thu: mọi hóa đơn trong sổ bán hàng trùng số tiền, lệch ngày trong hạn (kể cả đã ghép khoản khác) — chế độ "Tất cả". */
  sameDayAmountAll?: string[];
  /** Các trường người dùng đã sửa tay — gợi ý tự động không ghi đè. */
  /** voucherType: người dùng bấm nút chuyển tiền gửi ↔ tiền mặt — giữ nguyên loại phiếu, không theo quy tắc. */
  manual: { object?: boolean; debitAccount?: boolean; creditAccount?: boolean; reason?: boolean; voucherType?: boolean; excluded?: boolean };
  /** Không xuất phiếu thu / chi (phí ngân hàng, lãi tiền gửi… theo từ khóa loại trừ, hoặc người dùng bấm "Loại trừ"). */
  excluded?: boolean;
  /** Từ khóa loại trừ đã khớp (để hiện lý do). */
  excludedBy?: string;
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
  /** Số tài khoản ngân hàng của BÊN KIA (cột "Số tài khoản đối ứng" nếu sao kê có) — không phải TK kế toán. */
  counterAccount?: string;
  /** Tên tài khoản của BÊN KIA (cột "Tên tài khoản đối ứng") — ưu tiên dùng để tìm mã trong danh mục KH / NCC. */
  counterName?: string;
  confirmed?: boolean;
  edited?: boolean;
  /** Phân loại GD chọn tay; trống thì dùng gợi ý theo từ khóa. */
  category?: string;
  accounting?: Accounting;
  /** Tên người thụ hưởng, lấy từ file lệnh chuyển tiền (Transfer…list…xlsx) đã ghép với dòng này. */
  beneficiary?: string;
  /** Tên người / công ty do người dùng sửa tay (nhiều tên cách nhau bằng xuống dòng); thắng tên tự tách từ diễn giải. */
  nameOverride?: string;
  /** Dòng này là phần PHÍ tách ra từ giao dịch có id này (ngân hàng gộp tiền + phí trên một dòng sao kê). */
  feeOf?: string;
  /** Trùng với giao dịch này (id) ở tệp sao kê khác cùng tài khoản — không xuất phiếu, không vào sao kê chi tiết. */
  duplicateOf?: string;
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

export type ObjectKind = 'CUSTOMER' | 'SUPPLIER' | 'EMPLOYEE';

export interface CatalogObject {
  code: string;
  name: string;
  address: string;
  taxCode: string;
  phone: string;
  kind: ObjectKind;
  isNew?: boolean;
}

/** Loại phiếu xuất ra (mỗi loại một file mẫu). */
export type VoucherType = 'RECEIPT' | 'PAYMENT' | 'CASH_RECEIPT' | 'CASH_PAYMENT';

export interface AccountingRule {
  id: string;
  keyword: string;
  direction: 'IN' | 'OUT' | 'ANY';
  debitAccount: string;
  creditAccount: string;
  objectCode: string;
  reason: string;
  /**
   * File xuất: AUTO = theo chiều tiền (vào → Phiếu thu tiền gửi, ra → Phiếu chi tiền gửi);
   * RECEIPT / PAYMENT = Phiếu thu / chi tiền gửi; CASH_RECEIPT / CASH_PAYMENT = Phiếu thu / chi tiền mặt.
   */
  voucherType?: 'AUTO' | VoucherType;
  /** FIXED = dùng mã đối tượng ghi trong quy tắc; EMPLOYEE = mã của nhân viên có tên trong diễn giải (người chuyển tiền). */
  objectSource?: 'FIXED' | 'EMPLOYEE';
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
  /** Cột "Khớp sổ bán hàng": STRICT = mỗi hóa đơn ghép một khoản, chặn mã đại lý khác; ALL = liệt kê mọi hóa đơn trùng tiền trong hạn ngày. */
  dayAmountColumnMode: 'STRICT' | 'ALL';
  /** Từ khóa loại trừ khỏi phiếu thu / chi (cách nhau bằng `|`), vd "thu phi|phi in sao ke|interest payment". */
  excludeKeywords?: string;
}

/** Tài khoản ngân hàng của chính công ty (file "Danh sách tài khoản ngân hàng" của phần mềm kế toán). */
export interface BankAccount {
  accountNumber: string;
  bankName: string;
  branch: string;
  owner: string;
  status: string;
}

/** Một dòng trong danh sách chứng từ Bán hàng / Mua hàng xuất từ phần mềm kế toán. */
export interface LedgerEntry {
  date: string;
  voucherNo: string;
  invoiceNo: string;
  name: string;
  /** Mã khách hàng / nhà cung cấp trong phần mềm (file có cột "Mã khách hàng" / "Mã nhà cung cấp"). */
  code?: string;
  total: number;
}

/** Viết tắt trong diễn giải → tên khách hàng / nhà cung cấp. */
export interface NameAlias {
  id: string;
  keyword: string;
  name: string;
  /** Chỉ áp cho tiền vào / tiền ra; bỏ trống = cả hai. */
  direction?: 'IN' | 'OUT';
}

export interface Company {
  id: string;
  name: string;
  customers: CatalogObject[];
  suppliers: CatalogObject[];
  /** Danh mục hàng hóa, dịch vụ (để gán mã hàng cho hóa đơn mua vào). */
  items?: { code: string; name: string; unit: string; altUnit: string }[];
  /** Danh sách nhân viên (công ty cũ có thể chưa có). */
  employees?: CatalogObject[];
  /** Tài khoản ngân hàng của công ty (công ty cũ có thể chưa có). */
  bankAccounts?: BankAccount[];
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
  /** MST của công ty (có thể trống). */
  taxCode?: string;
  createdAt?: string;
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
