/** Kỳ hay dùng khi lấy hóa đơn / tính thuế. Mọi ngày là ISO yyyy-mm-dd, không chọn quá hôm nay (cổng thuế không có hóa đơn ngày sau). */
export interface QuickPeriod { label: string; from: string; to: string }

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Ngày cuối tháng của một ngày; tháng chưa hết thì lấy hôm nay. */
export function monthEndOf(iso: string, today = new Date()): string {
  const [year, month] = iso.split('-').map(Number);
  const end = isoDay(new Date(year, month, 0)); // ngày 0 của tháng sau = ngày cuối tháng này
  const now = isoDay(today);
  return end < now ? end : now;
}

/**
 * Tháng này, tháng trước, quý 1–4, cả năm (quý và năm theo năm của khoảng đang chọn).
 * Quý chưa tới thì là quý đó của năm trước (đầu tháng 1 bấm Quý 4 để làm quý vừa xong); khác năm nay thì ghi kèm năm.
 */
export function quickPeriods(today = new Date(), year = today.getFullYear()): QuickPeriod[] {
  const now = isoDay(today);
  const [y, m] = [today.getFullYear(), today.getMonth()];
  const range = (label: string, start: Date, end: Date): QuickPeriod => {
    const last = isoDay(end);
    return { label, from: isoDay(start), to: last < now ? last : now };
  };
  return [
    range('Tháng này', new Date(y, m, 1), new Date(y, m + 1, 0)),
    range('Tháng trước', new Date(y, m - 1, 1), new Date(y, m, 0)),
    ...[0, 1, 2, 3].map((index) => {
      const at = isoDay(new Date(year, index * 3, 1)) > now ? year - 1 : year;
      return range(`Quý ${index + 1}${at === y ? '' : `/${at}`}`, new Date(at, index * 3, 1), new Date(at, index * 3 + 3, 0));
    }),
    range(`Cả năm ${year}`, new Date(year, 0, 1), new Date(year, 11, 31)),
  ];
}

/** MST của công ty → tên đăng nhập cổng thuế: 10 số, chi nhánh thêm -3 số; không đủ số thì ''. */
export function loginTaxCode(taxCode: string): string {
  const digits = taxCode.replace(/\D/g, '');
  if (digits.length === 10) return digits;
  return digits.length === 13 ? `${digits.slice(0, 10)}-${digits.slice(10)}` : '';
}

/** 10 số đầu của MST: chi nhánh (-001…) dùng chung MST gốc. */
export const taxRoot = (taxCode: string) => taxCode.replace(/\D/g, '').slice(0, 10);
/** Tài khoản đăng nhập có đúng MST công ty không (cùng quy tắc với máy chủ: push-target.ts). */
export const sameTaxCode = (login: string, company: string) => taxRoot(login).length === 10 && taxRoot(login) === taxRoot(company);
