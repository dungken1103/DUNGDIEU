import type { Transaction } from '../../types/transaction';
import { directionOf } from './accounting';
import { normalizeText } from '../core/text';

/** Nhóm "Phân loại GD" theo file mẫu Sao_ke_tai_khoan (giữ đúng thứ tự trong danh sách chọn của mẫu). */
export const CATEGORIES = [
  'Chi chuyển khoản khác',
  'Chi phí văn phòng / Vận hành',
  'Lãi tiền gửi / Hoàn lãi',
  'Phí ngân hàng',
  'Thanh toán hãng / Báo cáo bán vé',
  'Thu chuyển khoản khác',
  'Thu tiền vé / Đại lý / Công nợ',
  'Tạm ứng / Chi nội bộ',
] as const;

export type Category = (typeof CATEGORIES)[number];

// Từ khóa so trên diễn giải đã bỏ dấu, viết hoa. Diễn giải ngân hàng hay gõ sai (noo, intet, xve) nên giữ cả biến thể.
const INTEREST = /\bINTEREST\b|\bLAI TIEN GUI\b|\bTRA LAI TIEN\b|\bHOAN LAI\b/;
const BANK_FEE = /\bPHI (IN SAO KE|QUAN LY|DICH VU|SMS|CHUYEN|DUY TRI|THUONG NIEN)|\bSMS BANKING\b|\bFEE\b|\bCHARGE\b|\bVAT PHI\b/;
const AIRLINE = /\bN[OA]?O?P (TIEN )?(VJ|VIETJET|BAMBOO|BANBOO|VNA|VN AIRLINES?|VIETRAVEL AIRLINES?|PACIFIC)\b|\bNOO (VJ|VIETJET)\b|\bMDL ?\d|\bFCVN\b|\bBAO CAO (BAN VE|KY)\b|\bKY BAO CAO\b|\bTHUONG VJ\b/;
const ADVANCE = /\bTAM UNG\b|\bUNG (TIEN|LUONG)\b|\bMUON\b|\bLUONG\b/;
const OFFICE = /\bRAM GIAY\b|\bMUC MAY IN\b|\bVAN PHONG PHAM\b|\bINTERNET\b|\bINTET\b|\bDT T\d|\bDIEN THOAI\b|\bDKKD\b|\bTIEP KHACH|\bTHUE VAN PHONG\b|\bTIEN NHA\b/;
const TICKET = /\bVE MAY BAY\b|\bVE MB\b|\bTIEN VE\b|\bMUA VE\b|\bTT VE\b|\b(THANH TOAN|TT) TIEN VE\b|^.*\bVE\b.*\bTHANG\b|\bDL ?\d{2,3}\b|\bDAI LY\b|\bCONG NO\b|\bHOAN TRA (DL|NA)\b/;

/** Gợi ý nhóm theo từ khóa; người dùng sửa được từng dòng ở bảng giao dịch. */
export function suggestCategory(transaction: Transaction): Category {
  const text = normalizeText(transaction.description);
  const out = directionOf(transaction) === 'OUT';
  if (INTEREST.test(text)) return 'Lãi tiền gửi / Hoàn lãi';
  if (out && BANK_FEE.test(text)) return 'Phí ngân hàng';
  if (out && AIRLINE.test(text)) return 'Thanh toán hãng / Báo cáo bán vé';
  if (out && ADVANCE.test(text)) return 'Tạm ứng / Chi nội bộ';
  if (out && OFFICE.test(text)) return 'Chi phí văn phòng / Vận hành';
  if (TICKET.test(text)) return 'Thu tiền vé / Đại lý / Công nợ';
  return out ? 'Chi chuyển khoản khác' : 'Thu chuyển khoản khác';
}

export const categoryOf = (transaction: Transaction): Category =>
  (CATEGORIES as readonly string[]).includes(transaction.category || '') ? (transaction.category as Category) : suggestCategory(transaction);
