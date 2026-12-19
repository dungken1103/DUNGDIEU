import { useEffect, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import { EXTENSIONS, bundledVersions, isNewer, type Uploaded } from '../../lib/core/extensions';
import { confirmDialog } from '../../lib/ui/confirm';

/** Admin đẩy tệp .zip tiện ích bản mới lên web — người dùng tải được ngay, không phải cập nhật app. */
export function ExtensionsPanel({ onClose }: { onClose: () => void }) {
  const [uploaded, setUploaded] = useState<Uploaded | null>(null);
  const [bundled, setBundled] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    api.get<Uploaded>('/extensions')
      .then(({ data }) => setUploaded(data))
      .catch(async (requestError) => setError(await errorMessage(requestError, 'Không tải được danh sách tiện ích.')));
    void bundledVersions().then(setBundled);
  }, []);

  const run = async (action: () => Promise<{ data: Uploaded }>, done: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await action();
      setUploaded(data);
      setMessage(done);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không thực hiện được.'));
    } finally {
      setBusy(false);
    }
  };

  const upload = (slot: string, title: string, file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    void run(() => api.post<Uploaded>(`/extensions/${slot}`, form), `Đã đẩy bản mới của tiện ích ${title}.`);
  };

  return (
    <div className="admin-embed" role="presentation" onClick={onClose}>
      <section className="card panel-modal" role="dialog" aria-modal="true" aria-label="Tiện ích trình duyệt" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Tiện ích trình duyệt</h2>
            <p className="muted mt-1 text-sm">Đẩy tệp .zip của tiện ích lên đây, người dùng bấm "Tải tiện ích" là nhận bản mới nhất. Đồng bộ HĐĐT: đẩy zip tạo bằng "Dong goi tien ich.bat" (có chữ ký) thì mọi máy mở web là tự cập nhật ngay, không cần cài lại.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>
        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        {message && <p className="mt-3 text-sm font-semibold text-emerald-700" role="status">✓ {message}</p>}
        <div className="mt-4 space-y-3">
          {EXTENSIONS.map(({ slot, file, title }) => {
            const own = uploaded?.[slot];
            const base = bundled[file];
            const usingOwn = !!own && !isNewer(base, own.version);
            return (
              <div key={slot} className="rounded-lg border border-slate-200 p-3">
                <div className="font-semibold text-slate-800">{title}</div>
                <div className="mt-1 text-sm text-slate-600">
                  Đang phát: <b>{usingOwn ? `bản đẩy lên ${own.version}` : `bản đi kèm app${base ? ` ${base}` : ''}`}</b>
                </div>
                {own && (
                  <div className="text-xs text-slate-500">
                    Bản đã đẩy {own.version} · {new Date(own.uploadedAt).toLocaleString('vi-VN')} · {own.uploadedBy}
                    {!usingOwn && ' — cũ hơn bản đi kèm app nên không được dùng'}
                  </div>
                )}
                {slot === 'sync' && own && usingOwn && (own.signed
                  ? <div className="mt-1 text-sm font-medium text-brand-700">✓ Có chữ ký — các máy mở web tự cập nhật lên {own.version}.</div>
                  : <div className="mt-1 text-sm font-medium text-brand-red-700">Zip không có chữ ký: chỉ dùng để cài tay, các máy KHÔNG tự cập nhật. Tạo zip bằng "Dong goi tien ich.bat" rồi đẩy lại.</div>)}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className={`button button-secondary cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}>
                    <Upload size={15} /> Đẩy tệp .zip
                    <input type="file" accept=".zip" className="sr-only" disabled={busy} onChange={(event) => { upload(slot, title, event.target.files?.[0]); event.target.value = ''; }} />
                  </label>
                  {own && (
                    <button className="button button-ghost" disabled={busy} type="button" onClick={async () => { if (await confirmDialog({ title: 'Bỏ bản đã đẩy', message: 'Bỏ bản đã đẩy lên, dùng lại bản đi kèm app?', confirmText: 'Bỏ bản đã đẩy', danger: true })) void run(() => api.delete<Uploaded>(`/extensions/${slot}`), 'Đã dùng lại bản đi kèm app.'); }}>
                      Bỏ bản đã đẩy
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
