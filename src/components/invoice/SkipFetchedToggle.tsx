/**
 * Admin bật / tắt "bỏ qua hóa đơn đã lấy" (cài đặt chung trên máy chủ — trang Đồng bộ hóa đơn và máy chạy cùng theo).
 * Bật: hóa đơn phiên công ty đã có thì không lấy lại, chỉ cập nhật trạng thái / tiền… theo danh sách cổng và ghi lịch sử.
 * Tắt: lấy lại hết từ cổng (lâu hơn, cổng dễ chặn hơn).
 */
export function SkipFetchedToggle({ skip, onChange }: { skip: boolean; onChange: (skip: boolean) => void }) {
  return (
    <div className="flex w-full flex-wrap items-center gap-3">
      <span className="text-sm font-semibold text-slate-700">Hóa đơn đã lấy</span>
      <div className="flex rounded-full border border-slate-200 p-1">
        <button type="button" onClick={() => onChange(true)}
          className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${skip ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>
          Bỏ qua
        </button>
        <button type="button" onClick={() => onChange(false)}
          className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${!skip ? 'bg-amber-100 text-amber-800' : 'text-slate-600 hover:bg-slate-100'}`}>
          Lấy lại hết
        </button>
      </div>
      <span className="muted text-sm">
        {skip
          ? 'Hóa đơn phiên đã có thì không lấy lại; trạng thái (thay thế / điều chỉnh / hủy), kết quả kiểm tra, tiền… vẫn cập nhật theo cổng và ghi lịch sử thay đổi.'
          : 'Lấy lại toàn bộ hóa đơn từ cổng, kể cả hóa đơn đã có — lâu hơn, cổng dễ chặn hơn. Áp dụng từ lượt kế tiếp.'}
      </span>
    </div>
  );
}
