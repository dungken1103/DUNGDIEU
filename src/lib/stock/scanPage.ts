/**
 * Nhận ra trang PDF là ẢNH CHỤP / SCAN (phải nhờ AI nhìn ảnh) hay là trang có chữ thật do phần mềm in ra (đọc theo mẫu, không AI).
 * App quét (CamScanner, Adobe Scan…) thường chèn một lớp chữ ẨN tự nhận dạng, sai nhiều — nên không thể chỉ đếm chữ:
 * trang là ảnh khi có ảnh phủ gần hết trang mà chữ NHÌN THẤY ĐƯỢC (không ẩn, không bị ảnh đè lên) gần như không có.
 */

/** Các mã lệnh vẽ cần dùng của pdf.js (pdfjs.OPS). */
export type PdfOps = Record<string, number>;
export interface PageLook { /** Phần trang bị ảnh lớn nhất chiếm (0–1). */ cover: number; /** Số ký tự nhìn thấy được. */ visible: number; /** Số ký tự ẩn hoặc bị ảnh che. */ hidden: number }

/** Ảnh phủ từ mức này trở lên coi là ảnh cả trang. */
const FULL_COVER = 0.5;
/** Ảnh cả trang mà chữ nhìn thấy chỉ chừng này (vd dòng "Scanned with CamScanner", số trang) thì vẫn là ảnh chụp. */
const FEW_CHARS = 80;
/** Trang gần như không có chữ nào: có ảnh vừa phải cũng coi là ảnh chụp (vd ảnh nhỏ đặt giữa trang A4). */
const SMALL_COVER = 0.15;

type Matrix = [number, number, number, number, number, number];
const multiply = (a: Matrix, b: ArrayLike<number>): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

/** Lần theo danh sách lệnh vẽ của trang: ảnh to cỡ nào, chữ nào nhìn thấy được. */
export function lookAtPage(list: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }, ops: PdfOps, size: { width: number; height: number }): PageLook {
  const area = Math.max(1, size.width * size.height);
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  let mode = 0;
  const stack: { matrix: Matrix; mode: number }[] = [];
  // Ảnh có thể bị cắt thành nhiều dải: cộng diện tích các mảnh lớn.
  let pieces = 0;
  const look: PageLook = { cover: 0, visible: 0, hidden: 0 };
  for (let index = 0; index < list.fnArray.length; index += 1) {
    const fn = list.fnArray[index];
    const args = list.argsArray[index] as unknown[] | null;
    if (fn === ops.save) stack.push({ matrix, mode });
    else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) {
      const last = stack.pop();
      if (last) ({ matrix, mode } = last);
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push({ matrix, mode });
      const own = args?.[0] as ArrayLike<number> | null | undefined;
      if (own && own.length === 6) matrix = multiply(matrix, own);
    } else if (fn === ops.transform) matrix = multiply(matrix, args as unknown as ArrayLike<number>);
    else if (fn === ops.setTextRenderingMode) mode = Number(args?.[0]) || 0;
    else if (fn === ops.showText) {
      const glyphs = Array.isArray(args?.[0]) ? (args[0] as unknown[]) : [];
      const count = glyphs.filter((glyph) => glyph && typeof glyph === 'object' && String((glyph as { unicode?: string }).unicode ?? '').trim()).length;
      // 3 = chữ vẽ ẩn, 7 = chỉ dùng để cắt hình.
      if (mode === 3 || mode === 7) look.hidden += count;
      else look.visible += count;
    } else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject || fn === ops.paintImageMaskXObject) {
      const part = Math.min(1, Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) / area);
      if (part >= 0.03) pieces = Math.min(1, pieces + part);
      const before = look.cover;
      look.cover = Math.max(look.cover, part, pieces);
      // Ảnh cả trang vẽ SAU chữ thì che mất chữ đó (mặt nạ 1 màu thường trong suốt, không tính).
      if (fn !== ops.paintImageMaskXObject && (part >= FULL_COVER || (before < FULL_COVER && look.cover >= FULL_COVER))) {
        look.hidden += look.visible;
        look.visible = 0;
      }
    }
  }
  return look;
}

export const isScanLook = (look: PageLook) =>
  (look.cover >= FULL_COVER && look.visible <= FEW_CHARS) || (look.cover >= SMALL_COVER && look.visible + look.hidden < 10);
