import type { Transaction } from '../../types/transaction';
import { directionOf } from './accounting';
import { normalizeText } from '../core/text';

/** Loại thu / loại chi theo danh sách chọn của phần mềm kế toán (giữ đúng tên và thứ tự). */
export const RECEIPT_CATEGORIES = [
  '1. Thu tiền khách hàng',
  '2. Thu hoàn ứng nhân viên',
  '3. Thu lãi đầu tư tài chính',
  '4. Thu tiền vay qua ngân hàng',
  '5. Thu hoàn thuế GTGT',
  '6. Thu khác',
] as const;

export const PAYMENT_CATEGORIES = [
  '1. Trả tiền nhà cung cấp',
  '2. Trả gốc vay',
  '3. Trả lãi vay',
  '4. Tạm ứng cho nhân viên',
  '5. Chi mua ngoài có hóa đơn',
  '6. Chi khác',
  '7. Phí ngân hàng',
] as const;

export const CATEGORIES = [...RECEIPT_CATEGORIES, ...PAYMENT_CATEGORIES] as const;

export type Category = (typeof CATEGORIES)[number];

export const categoriesFor = (direction: 'IN' | 'OUT'): readonly Category[] =>
  direction === 'IN' ? RECEIPT_CATEGORIES : PAYMENT_CATEGORIES;

// Từ khóa so trên diễn giải đã bỏ dấu, viết hoa. Diễn giải ngân hàng hay gõ sai (noo, intet, xve) nên giữ cả biến thể.
const INTEREST = /\bINTEREST\b|\bLAI TIEN GUI\b|\bTRA LAI TIEN\b|\bHOAN LAI\b/;
const BANK_FEE = /\bPHI QLTK\b|\bPHI (IN SAO KE|QUAN LY|DICH VU|SMS|CHUYEN|DUY TRI|THUONG NIEN)|\bSMS BANKING\b|\bFEE\b|\bCHARGE\b|\bVAT PHI\b/;
const ADVANCE = /\bTAM UNG\b|\bUNG (TIEN|LUONG)\b|\bMUON\b|\bLUONG\b/;
const ADVANCE_REFUND = /\bHOAN (TAM )?UNG\b|\bTRA (TAM )?UNG\b|\bNOP LAI TAM UNG\b/;
const LOAN_IN = /\bGIAI NGAN\b|\bNHAN TIEN VAY\b|\bVAY VON\b/;
const LOAN_INTEREST_OUT = /\bTRA LAI (VAY|NGAN HANG|KHE UOC)\b|\bLAI VAY\b|\bTHU LAI\b|\bLAI KHE UOC\b/;
const LOAN_PRINCIPAL_OUT = /\bTRA (NO )?(GOC|VAY)\b|\bTAT TOAN\b|\bTRA NO NGAN HANG\b/;
const VAT_REFUND = /\bHOAN THUE\b|\bKBNN HOAN\b/;
const BUY_INVOICE = /\bRAM GIAY\b|\bMUC MAY IN\b|\bVAN PHONG PHAM\b|\bINTERNET\b|\bINTET\b|\bDT T\d|\bDIEN THOAI\b|\bDKKD\b|\bTIEP KHACH|\bTHUE VAN PHONG\b|\bTIEN NHA\b|\bHOA DON\b|\bHD ?\d+/;

/** Gợi ý loại thu / chi theo từ khóa; người dùng sửa được từng dòng ở bảng giao dịch. */
export function suggestCategory(transaction: Transaction): Category {
  const text = normalizeText(transaction.description);
  if (directionOf(transaction) === 'IN') {
    if (INTEREST.test(text)) return RECEIPT_CATEGORIES[2];
    if (VAT_REFUND.test(text)) return RECEIPT_CATEGORIES[4];
    if (LOAN_IN.test(text)) return RECEIPT_CATEGORIES[3];
    if (ADVANCE_REFUND.test(text)) return RECEIPT_CATEGORIES[1];
    return RECEIPT_CATEGORIES[0];
  }
  if (BANK_FEE.test(text)) return PAYMENT_CATEGORIES[6];
  if (LOAN_INTEREST_OUT.test(text)) return PAYMENT_CATEGORIES[2];
  if (LOAN_PRINCIPAL_OUT.test(text)) return PAYMENT_CATEGORIES[1];
  if (ADVANCE.test(text)) return PAYMENT_CATEGORIES[3];
  if (BUY_INVOICE.test(text)) return PAYMENT_CATEGORIES[4];
  return PAYMENT_CATEGORIES[0];
}

/** Loại đã chọn nếu còn nằm trong danh sách đúng chiều tiền; không (kể cả tên loại cũ đã lưu) → gợi ý lại. */
export const categoryOf = (transaction: Transaction): Category =>
  (categoriesFor(directionOf(transaction)) as readonly string[]).includes(transaction.category || '')
    ? (transaction.category as Category)
    : suggestCategory(transaction);

/** TK đối ứng tự điền theo loại (phía kia là TK ngân hàng). Loại không có trong bảng → người dùng tự nhập. */
const COUNTER_ACCOUNT: Record<string, string> = {
  [RECEIPT_CATEGORIES[0]]: '131',
  [RECEIPT_CATEGORIES[2]]: '515',
  [RECEIPT_CATEGORIES[3]]: '341',
  [PAYMENT_CATEGORIES[0]]: '331',
  [PAYMENT_CATEGORIES[1]]: '341',
  [PAYMENT_CATEGORIES[2]]: '635',
  [PAYMENT_CATEGORIES[6]]: '6422',
};

export const counterAccountOf = (category: string) => COUNTER_ACCOUNT[category] || '';

/** Lãi đầu tư (thu) và phí ngân hàng (chi): cột "Tên người / công ty" hiện tên ngân hàng xuất sao kê. */
export const usesSourceBankName = (category: string) => category === RECEIPT_CATEGORIES[2] || category === PAYMENT_CATEGORIES[6];
