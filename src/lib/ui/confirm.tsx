import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { AUTH_EXPIRED_EVENT } from '../core/api';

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
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.repeat) onDone(false); };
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
      window.removeEventListener(AUTH_EXPIRED_EVENT, expired);
      root.unmount();
      host.remove();
      resolve(ok);
    };
    // Hết hạn đăng nhập lúc đang hỏi: trang bên dưới đã đóng, không để hộp nằm đè lên màn đăng nhập.
    const expired = () => done(false);
    window.addEventListener(AUTH_EXPIRED_EVENT, expired);
    root.render(<ConfirmDialog options={options} onDone={done} />);
  });
}

export type ImportMode = 'append' | 'replace';

function ImportModeDialog({ unit, existing, onDone }: { unit: string; existing: number; onDone: (mode: ImportMode | null) => void }) {
  const appendRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    appendRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.repeat) onDone(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onDone]);
  return (
    <div className="modal-backdrop confirm-backdrop" role="presentation" onClick={() => onDone(null)}>
      <section className="card confirm-dialog" role="alertdialog" aria-modal="true" aria-label="Cách nhập file" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className="confirm-icon"><HelpCircle size={20} /></span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">Nhập file vào danh sách đang có?</h2>
            <p className="mt-1.5 text-sm text-slate-600">Đang có {existing.toLocaleString('vi-VN')} {unit}.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
              <li><b>Nhập thêm:</b> giữ danh sách cũ; dòng trùng mã thì cập nhật theo file, dòng mới thêm vào.</li>
              <li><b>Thay toàn bộ:</b> xóa danh sách cũ, chỉ còn các dòng trong file.</li>
            </ul>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button className="button button-secondary" onClick={() => onDone(null)} type="button">Hủy</button>
          <button className="button button-danger" onClick={() => onDone('replace')} type="button">Thay toàn bộ</button>
          <button ref={appendRef} className="button button-primary" onClick={() => onDone('append')} type="button">Nhập thêm</button>
        </div>
      </section>
    </div>
  );
}

/**
 * Hỏi cách nhập file danh mục / sổ: nhập thêm hay thay toàn bộ. Danh sách đang trống thì không hỏi (thay = thêm).
 * Trả null khi người dùng hủy.
 */
export function askImportMode(existing: number, unit: string): Promise<ImportMode | null> {
  if (!existing) return Promise.resolve('replace');
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    let finished = false;
    const done = (mode: ImportMode | null) => {
      if (finished) return;
      finished = true;
      root.unmount();
      host.remove();
      resolve(mode);
    };
    root.render(<ImportModeDialog unit={unit} existing={existing} onDone={done} />);
  });
}
