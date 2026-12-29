import { quickPeriods } from '../../lib/invoice/periods';

/** Chọn nhanh kỳ: tháng này / trước, quý 1–4, cả năm. */
export function PeriodButtons({ from, to, disabled, onPick }: { from: string; to: string; disabled?: boolean; onPick: (from: string, to: string) => void }) {
  const today = new Date();
  const year = Math.min(Number(from.slice(0, 4)) || today.getFullYear(), today.getFullYear());
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chọn nhanh kỳ">
      {quickPeriods(today, year).map((period) => {
        const active = period.from === from && period.to === to;
        return (
          <button key={period.label} type="button" disabled={disabled} aria-pressed={active} className={`filter-chip ${active ? 'filter-chip-active' : ''}`}
            onClick={() => onPick(period.from, period.to)}>{period.label}</button>
        );
      })}
    </div>
  );
}
