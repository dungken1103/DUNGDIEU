import { abbreviates } from '../core/text';

/** So tên công ty trên cổng thuế với tên công ty trong hệ thống (khác dấu, hoa thường, "Công ty TNHH…", viết gọn…). */
const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Chữ viết tắt hay gặp trong tên công ty → bung ra trước khi so ("XNK" = "XUẤT NHẬP KHẨU").
const EXPAND: Record<string, string> = {
  xnk: 'xuat nhap khau', xd: 'xay dung', sx: 'san xuat', tm: 'thuong mai', dv: 'dich vu', dt: 'dau tu', kd: 'kinh doanh',
  ctcp: 'cong ty co phan', cty: 'cong ty', ct: 'cong ty', tmdv: 'thuong mai dich vu', sxtm: 'san xuat thuong mai',
  tmsx: 'thuong mai san xuat', vt: 'van tai', vlxd: 'vat lieu xay dung', ptnt: 'phat trien nong thon', cn: 'cong nghe',
};

// Từ chung của loại hình / ngành nghề, không giúp phân biệt hai công ty.
const COMMON = new Set([
  'cong', 'ty', 'co', 'phan', 'trach', 'nhiem', 'huu', 'han', 'tnhh', 'cp', 'mtv', 'mot', 'thanh', 'vien', 'hai', 'tm', 'dv', 'sx',
  'thuong', 'mai', 'dich', 'vu', 'san', 'xuat', 'va', 'xay', 'dung', 'dau', 'tu', 'chi', 'nhanh', 'tap', 'doan', 'doanh', 'nghiep', 'tu', 'nhan', 'hop', 'tac', 'xa',
]);

const tokens = (text: string) => plain(text).split(' ').flatMap((word) => (EXPAND[word] || word).split(' ')).filter((word) => word && !COMMON.has(word));

/** true = cùng một công ty (tên này nằm trọn trong tên kia sau khi bỏ từ chung); null = không đủ chữ để so. */
export function sameCompanyName(a: string, b: string): boolean | null {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.length || !right.length) return null;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  if (short.every((word) => long.includes(word))) return true;
  // Chữ viết tắt lạ (không có trong bảng trên): đọc theo chữ cái đầu các từ liền nhau ("HK" = HÀNG KHÔNG).
  return abbreviates(a, b) || abbreviates(b, a);
}
