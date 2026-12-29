/**
 * Đếm cho câu tổng kết một lượt đồng bộ (logic thuần, không phụ thuộc React — để thử riêng bằng node).
 *
 * - fetched: hóa đơn lượt này lấy được (dòng danh sách gửi về cuối mỗi lần chạy + dòng gửi về giữa chừng "partial"), không trùng.
 * - skipped: hóa đơn ĐÃ CÓ TỪ TRƯỚC lượt này mà tiện ích bỏ qua (gửi về trong listOnly). Chỉ tính khóa nằm trong danh sách bỏ qua
 *   ở lần chạy ĐẦU của từng đợt (baseline). Lần chạy lại / vòng tải lại hóa đơn lỗi bỏ qua cả hóa đơn lượt này vừa lấy
 *   → những hóa đơn đó không phải "đã có từ trước", không đếm; hóa đơn đã nằm trong fetched cũng không đếm (không trùng).
 */
export type TallyKind = 'purchase' | 'sold';
export interface TallyList { kind: TallyKind; rows: Record<string, unknown>[]; listOnly?: Record<string, unknown>[] }

/** Khóa hóa đơn theo loại: "loại|MST bán|ký hiệu|số" — cùng dạng khóa bỏ qua của tiện ích (nbmst|khhdon|shdon). */
export const rowTallyKey = (kind: TallyKind, row: Record<string, unknown>) => `${kind}|${row.nbmst}|${row.khhdon}|${row.shdon}`;
/** Khóa bỏ qua web gửi tiện ích ("MST bán|ký hiệu|số") → khóa theo loại. */
export const skipTallyKey = (kind: TallyKind, key: string) => `${kind}|${key}`;

/** Phần đầu câu tổng kết sau chữ "Xong: ". Không có hóa đơn mới thì nói rõ, không ghi "0 hóa đơn". */
export function tallyText(fetched: number, skipped: number, got = ''): string {
  const old = skipped ? `${skipped} hóa đơn đã có từ trước (bỏ qua, chỉ cập nhật trạng thái)` : '';
  if (fetched) return `${fetched} hóa đơn${got}${old && `, ${old}`}`;
  return old ? `không có hóa đơn mới, ${old}` : 'cổng thuế không có hóa đơn nào trong khoảng ngày này';
}

export function tallySync(lists: TallyList[], partialKeys: Iterable<string>, baseline: ReadonlySet<string>) {
  const fetched = new Set<string>(partialKeys);
  for (const list of lists) for (const row of list.rows) fetched.add(rowTallyKey(list.kind, row));
  const skipped = new Set<string>();
  for (const list of lists) {
    for (const row of list.listOnly || []) {
      const key = rowTallyKey(list.kind, row);
      if (baseline.has(key) && !fetched.has(key)) skipped.add(key);
    }
  }
  return { fetched: fetched.size, skipped: skipped.size };
}
