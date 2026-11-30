export type StepId = 'setup' | 'statement' | 'review' | 'accounting' | 'export';

export interface Step {
  id: StepId;
  label: string;
  /** Dòng nhỏ dưới tên bước (vd tên công ty, số lỗi). */
  hint?: string;
  state?: 'done' | 'error';
  disabled?: boolean;
}

/** Thanh 5 bước làm việc (dạng tab): mỗi lúc chỉ hiện nội dung của một bước. */
export function StepNav({ steps, active, onSelect }: { steps: Step[]; active: StepId; onSelect: (id: StepId) => void }) {
  return (
    <nav className="step-nav" aria-label="Các bước">
      <ol className="mx-auto flex w-max max-w-full items-stretch gap-1 overflow-x-auto px-4 sm:px-6 lg:px-8">
        {steps.map((step, index) => (
          <li key={step.id} className="flex flex-none items-center">
            {index > 0 && <span className="step-arrow" aria-hidden="true">›</span>}
            <button
              className={`step-item ${active === step.id ? 'step-active' : ''} ${step.state ? `step-${step.state}` : ''}`}
              disabled={step.disabled}
              onClick={() => onSelect(step.id)}
              aria-current={active === step.id ? 'step' : undefined}
              title={step.disabled ? 'Cần tải sao kê lên trước' : undefined}
              type="button"
            >
              <span className="step-number">{step.state === 'done' && active !== step.id ? '✓' : step.state === 'error' ? '!' : index + 1}</span>
              <span className="flex flex-col items-start leading-tight">
                <span>{step.label}</span>
                {step.hint && <small className="max-w-44 truncate">{step.hint}</small>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
