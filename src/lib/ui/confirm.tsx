import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertTriangle, HelpCircle } from 'lucide-react';

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** Việc xóa / không hoàn tác được: nút xác nhận màu đỏ. */
  danger?: boolean;
}

function ConfirmDialog({ options, onDone }: { options: ConfirmOptions; onDone: (ok: boolean) => void }) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onDone(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onDone]);
  const Icon = options.danger ? AlertTriangle : HelpCircle;
  return (
    <div className="modal-backdrop confirm-backdrop" role="presentation" onClick={() => onDone(false)}>
      <section className="card confirm-dialog" role="alertdialog" aria-modal="true" aria-label={options.title || 'Xác nhận'} onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className={`confirm-icon ${options.danger ? 'confirm-icon-danger' : ''}`}><Icon size={20} /></span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">{options.title || 'Xác nhận'}</h2>
            <p className="mt-1.5 whitespace-pre-line text-sm text-slate-600">{options.message}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="button button-secondary" onClick={() => onDone(false)} type="button">{options.cancelText || 'Hủy'}</button>
          <button ref={confirmRef} className={`button ${options.danger ? 'button-danger' : 'button-primary'}`} onClick={() => onDone(true)} type="button">{options.confirmText || 'Đồng ý'}</button>
        </div>
      </section>
    </div>
  );
}

/**
 * Hộp xác nhận thay cho window.confirm: cùng giao diện / màu của hệ thống, dùng được ở bất kỳ đâu (không cần gắn component).
 * `if (!(await confirmDialog({ message: '…', danger: true }))) return;`
 */
export function confirmDialog(input: string | ConfirmOptions): Promise<boolean> {
  const options = typeof input === 'string' ? { message: input } : input;
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    let finished = false;
    const done = (ok: boolean) => {
      if (finished) return;
      finished = true;
      root.unmount();
      host.remove();
      resolve(ok);
    };
    root.render(<ConfirmDialog options={options} onDone={done} />);
  });
}
