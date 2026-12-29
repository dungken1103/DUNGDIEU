import { AlertTriangle, Combine, RefreshCw } from 'lucide-react';

export type DetailMode = 'xml' | 'detail';

const CHOICES: { value: DetailMode; title: string; note: string }[] = [
  { value: 'xml', title: 'Tải XML', note: 'Chậm hơn xem chi tiết, có file XML gốc của từng hóa đơn.' },
  { value: 'detail', title: 'Chỉ xem chi tiết', note: 'Nhanh hơn tải XML, đủ dòng hàng và tiền thuế nhưng không có file XML.' },
];

/** Người dùng chọn cách lấy chi tiết cho từng phiên chạy. */
export function FetchChoice({ value, disabled, onChange }: { value: DetailMode; disabled?: boolean; onChange: (value: DetailMode) => void }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2" role="radiogroup" aria-label="Cách lấy chi tiết hóa đơn">
        {CHOICES.map((choice) => (
          <label key={choice.value} className={`flex items-start gap-3 rounded-lg border px-4 py-3 ${value === choice.value ? 'border-teal-500 bg-teal-50' : 'border-slate-200'} ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
            <input className="mt-1" type="radio" name="fetch-choice" checked={value === choice.value} disabled={disabled} onChange={() => onChange(choice.value)} />
            <span>
              <span className="block text-base font-semibold text-slate-800">{choice.title}</span>
              <span className="block text-sm text-slate-600">{choice.note}</span>
            </span>
          </label>
        ))}
      </div>
      {value === 'detail' && (
        <div className="warning-banner flex items-start gap-2" role="status">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <span><b>Lượt này không có file XML gốc.</b> Cần XML để lưu trữ thì phải chạy lại bằng Tải XML.</span>
        </div>
      )}
    </div>
  );
}

/**
 * Hai nút chạy, có ở cả hai tab. Chỉ một nút nổi bật (cũng là nút của phím Enter): phiên đã có hóa đơn → gộp phiên cũ,
 * phiên còn trống → tải mới.
 */
export function RunButtons({ list, blocked, disabled, preferMerge, onRun }: { list: boolean; /** Phiên đã có hóa đơn → nổi bật nút gộp. */ preferMerge?: boolean; /** Lý do chưa gộp được. */ blocked?: string; disabled?: boolean; onRun: (fresh: boolean) => void }) {
  return (
    <>
      <button className={`button ${preferMerge ? 'button-primary' : 'button-secondary'} h-12 px-5 text-base`} type="button" disabled={disabled || !!blocked} onClick={() => onRun(false)}
        title={blocked || (list ? 'Thêm hóa đơn mới vào phiên cũ và cập nhật trạng thái hóa đơn đã có.' : 'Hóa đơn phiên cũ đã lấy rồi thì bỏ qua, chỉ lấy phần còn thiếu rồi gộp vào.')}>
        <Combine size={18} /> Chạy gộp phiên cũ
      </button>
      <button className={`button ${preferMerge ? 'button-secondary' : 'button-primary'} h-12 px-5 text-base`} type="button" disabled={disabled} onClick={() => onRun(true)}
        title="Lấy lại từ đầu mọi hóa đơn của khoảng ngày này, kể cả hóa đơn đã có. Bản cũ vẫn giữ ở mục Các bản đã lấy.">
        <RefreshCw size={18} /> Tải mới
      </button>
    </>
  );
}
