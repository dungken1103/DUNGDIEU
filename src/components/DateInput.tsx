import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Ô ngày LUÔN là ngày / tháng / năm (dd/mm/yyyy) + lịch tiếng Việt, bất kể ngôn ngữ máy / trình duyệt
 * (ô <input type="date"> có sẵn đổi thứ tự theo ngôn ngữ máy: tiếng Anh mm/dd/yyyy, tiếng Trung yyyy/mm/dd…).
 * Dùng như ô ngày quen thuộc: bấm vào phần ngày gõ ngày, phần tháng gõ tháng, phần năm gõ năm;
 * đủ số tự nhảy sang phần sau; ↑ ↓ tăng giảm; ← → chuyển phần; Backspace ở phần trống lùi về phần trước.
 * Giá trị vào / ra vẫn là ISO yyyy-mm-dd.
 */
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
type Part = 'd' | 'm' | 'y';
const PARTS: Part[] = ['d', 'm', 'y'];
const MAX: Record<Part, number> = { d: 2, m: 2, y: 4 };
const PLACEHOLDER: Record<Part, string> = { d: 'dd', m: 'mm', y: 'yyyy' };
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

const partsOf = (iso: string): Record<Part, string> => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? { d: m[3], m: m[2], y: m[1] } : { d: '', m: '', y: '' };
};
/** Đủ 3 phần và là ngày có thật → ISO, không thì ''. */
function isoFromParts(p: Record<Part, string>): string {
  if (p.d.length < 1 || p.m.length < 1 || p.y.length !== 4) return '';
  const [d, m, y] = [Number(p.d), Number(p.m), Number(p.y)];
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? isoOf(y, m, d) : '';
}

export function DateInput({ value, onChange, disabled, className = '' }: { value: string; onChange: (iso: string) => void; disabled?: boolean; className?: string }) {
  const [parts, setPartsState] = useState(() => partsOf(value));
  // Giá trị MỚI NHẤT, cập nhật ngay khi gõ: gõ số thứ 2 → nhảy sang tháng → rời ô ngày xảy ra liền trong 1 lần bấm;
  // đọc state (bản cũ) ở đó từng ghi đè 31 thành 03.
  const latest = useRef(parts);
  const setParts = (next: Record<Part, string>) => { latest.current = next; setPartsState(next); };
  const [open, setOpen] = useState(false);
  const today = new Date();
  const thisYear = today.getFullYear();
  const [yearNote, setYearNote] = useState(''); // cảnh báo năm vượt năm hiện tại
  const [view, setView] = useState(() => {
    const [y, m] = (value || isoOf(today.getFullYear(), today.getMonth() + 1, 1)).split('-').map(Number);
    return { y, m };
  });
  const box = useRef<HTMLDivElement>(null);
  // Phần vừa được chọn: số gõ đầu tiên THAY số cũ, các số sau GHÉP thêm (không phụ thuộc vị trí con trỏ).
  const fresh = useRef<Record<Part, boolean>>({ d: true, m: true, y: true });
  const refs = { d: useRef<HTMLInputElement>(null), m: useRef<HTMLInputElement>(null), y: useRef<HTMLInputElement>(null) };

  // Giá trị từ ngoài đổi (chọn lịch, "Hôm nay"…) → hiện lại 3 phần.
  useEffect(() => {
    if (isoFromParts(latest.current) !== value) setParts(partsOf(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bấm ra ngoài → đóng lịch.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const focusPart = (part: Part | undefined) => { if (part) { refs[part].current?.focus(); refs[part].current?.select(); } };
  const commit = (next: Record<Part, string>) => {
    setParts(next);
    const iso = isoFromParts(next);
    if (iso) { onChange(iso); setView({ y: Number(next.y), m: Number(next.m) }); }
    // Đủ ngày / tháng / năm nhưng KHÔNG có thật (vd 31/04) → coi như chưa chọn, không chạy theo ngày cũ.
    else if (next.d && next.m && next.y.length === 4) onChange('');
  };
  const typePart = (part: Part, raw: string) => {
    let digits = raw.replace(/\D/g, '').slice(0, MAX[part]);
    // Năm không được sau năm hiện tại → đưa về năm hiện tại + cảnh báo.
    if (part === 'y' && digits.length === 4 && Number(digits) > thisYear) {
      digits = String(thisYear);
      setYearNote(`Năm không được sau năm ${thisYear} — đã đổi về ${thisYear}.`);
    } else setYearNote(''); // gõ tiếp (bất kỳ phần nào) → ẩn cảnh báo năm cũ
    commit({ ...latest.current, [part]: digits });
    // Đủ số (hoặc ngày > 3, tháng > 1 — không thể có số thứ hai hợp lệ) → sang phần sau, như ô ngày có sẵn.
    const done = digits.length === MAX[part] || (part === 'd' && Number(digits) > 3) || (part === 'm' && Number(digits) > 1);
    if (done && part !== 'y') focusPart(PARTS[PARTS.indexOf(part) + 1]);
  };
  const onKey = (part: Part, event: KeyboardEvent<HTMLInputElement>) => {
    const index = PARTS.indexOf(part);
    const input = event.currentTarget;
    if (/^\d$/.test(event.key)) {
      // Tự ghép số như ô ngày có sẵn: vừa chọn (hoặc đã đủ số) → bắt đầu lại; không thì nối thêm. 3 rồi 1 → 31.
      event.preventDefault();
      const current = latest.current[part];
      let next = fresh.current[part] || current.length >= MAX[part] ? event.key : current + event.key;
      // Ngày tối đa 31, tháng tối đa 12: ghép ra số lớn hơn → số vừa gõ là đầu số mới (3 rồi 5 → 05).
      if ((part === 'd' && Number(next) > 31) || (part === 'm' && Number(next) > 12)) next = event.key;
      fresh.current[part] = false;
      typePart(part, next);
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const step = event.key === 'ArrowUp' ? 1 : -1;
      const limit = part === 'd' ? 31 : part === 'm' ? 12 : 9999;
      const now = latest.current;
      const base = Number(now[part]) || (part === 'y' ? today.getFullYear() : part === 'm' ? today.getMonth() + 1 : today.getDate());
      let next = now[part] ? base + step : base;
      if (part !== 'y') next = ((next - 1 + limit) % limit) + 1;
      else next = Math.min(next, thisYear); // năm không vượt năm hiện tại
      commit({ ...now, [part]: part === 'y' ? String(next) : pad(next) });
      requestAnimationFrame(() => input.select());
    } else if (event.key === 'ArrowLeft' && input.selectionStart === 0 && input.selectionEnd !== input.value.length) {
      event.preventDefault(); focusPart(PARTS[index - 1]);
    } else if (event.key === 'ArrowLeft' && input.selectionStart === 0) {
      event.preventDefault(); focusPart(PARTS[index - 1]);
    } else if (event.key === 'ArrowRight' && input.selectionEnd === input.value.length) {
      event.preventDefault(); focusPart(PARTS[index + 1]);
    } else if (event.key === 'Backspace' && !input.value) {
      event.preventDefault(); focusPart(PARTS[index - 1]);
    } else if (event.key === '/' || event.key === '-' || event.key === '.') {
      event.preventDefault(); focusPart(PARTS[index + 1]);
    }
  };
  // Rời ô: ngày / tháng 1 số → thêm số 0 (1 → 01).
  const onBlurPart = (part: Part) => {
    const now = latest.current;
    if (part !== 'y' && now[part].length === 1 && Number(now[part]) > 0) commit({ ...now, [part]: pad(Number(now[part])) });
  };

  const pick = (d: number) => { onChange(isoOf(view.y, view.m, d)); setOpen(false); };
  const move = (delta: number) => setView(({ y, m }) => { const t = new Date(y, m - 1 + delta, 1); return { y: t.getFullYear(), m: t.getMonth() + 1 }; });

  const first = new Date(view.y, view.m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // Thứ 2 đứng đầu
  const days = new Date(view.y, view.m, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_v, i) => i + 1)];
  const complete = parts.d && parts.m && parts.y.length === 4;
  const invalid = !!complete && !isoFromParts(parts);
  // Cảnh báo dưới ô: ngày không có trong tháng (31/04, 30/02, 29/02 năm không nhuận…).
  const daysInMonth = (m: number, y: number) => new Date(y, m, 0).getDate();
  const dayNote = (() => {
    if (!invalid) return '';
    const [d, m, y] = [Number(parts.d), Number(parts.m), Number(parts.y)];
    if (!d || d > 31) return 'Ngày phải từ 1 đến 31.';
    if (!m || m > 12) return 'Tháng phải từ 1 đến 12.';
    return `Tháng ${m} năm ${y} chỉ có ${daysInMonth(m, y)} ngày — không có ngày ${d}.`;
  })();

  return (
    <div className="relative" ref={box}>
      <div
        className={`${className} flex items-center pr-10 ${invalid ? 'border-red-500' : ''} ${disabled ? 'opacity-60' : ''}`}
        onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); focusPart(parts.d ? (parts.m ? 'y' : 'm') : 'd'); } }}
        title="Ngày / tháng / năm"
      >
        {PARTS.map((part, index) => (
          <span key={part} className="flex items-center">
            {index > 0 && <span className="px-0.5 text-slate-400">/</span>}
            <input
              ref={refs[part]}
              value={parts[part]}
              placeholder={PLACEHOLDER[part]}
              inputMode="numeric"
              disabled={disabled}
              aria-label={part === 'd' ? 'Ngày' : part === 'm' ? 'Tháng' : 'Năm'}
              className={`bg-transparent p-0 text-center outline-none placeholder:text-slate-400 focus:rounded focus:bg-teal-100 ${part === 'y' ? 'w-[4.2ch]' : 'w-[2.4ch]'}`}
              onFocus={(event) => { fresh.current[part] = true; event.currentTarget.select(); }}
              onMouseUp={(event) => { event.preventDefault(); event.currentTarget.select(); }}
              onChange={(event) => typePart(part, event.target.value)}
              onKeyDown={(event) => onKey(part, event)}
              onBlur={() => onBlurPart(part)}
            />
          </span>
        ))}
      </div>
      <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-teal-700" disabled={disabled} onClick={() => setOpen((o) => !o)} title="Chọn trên lịch">
        <CalendarDays size={18} />
      </button>
      {(dayNote || yearNote) && <div className="mt-1 text-sm font-medium text-red-600">{dayNote || yearNote}</div>}
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className="icon-button" onClick={() => move(-1)} title="Tháng trước"><ChevronLeft size={16} /></button>
            <span className="font-semibold">Tháng {view.m} năm {view.y}</span>
            <button type="button" className="icon-button" onClick={() => move(1)} title="Tháng sau"><ChevronRight size={16} /></button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-slate-500">{WEEKDAYS.map((w) => <div key={w}>{w}</div>)}</div>
          <div className="mt-1 grid grid-cols-7 gap-1 text-center text-sm">
            {cells.map((d, index) => {
              if (!d) return <div key={`e${index}`} />;
              const iso = isoOf(view.y, view.m, d);
              const selected = iso === value;
              const isToday = iso === isoOf(today.getFullYear(), today.getMonth() + 1, today.getDate());
              return (
                <button key={iso} type="button" onClick={() => pick(d)}
                  className={`rounded py-1 ${selected ? 'bg-teal-600 font-semibold text-white' : isToday ? 'border border-teal-500 text-teal-700' : 'hover:bg-slate-100'}`}>
                  {d}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between text-xs">
            <button type="button" className="text-teal-700 hover:underline" onClick={() => { onChange(isoOf(today.getFullYear(), today.getMonth() + 1, today.getDate())); setOpen(false); }}>Hôm nay</button>
            <span className="text-slate-400">ngày / tháng / năm</span>
          </div>
        </div>
      )}
    </div>
  );
}
