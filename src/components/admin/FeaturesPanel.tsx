import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';

export interface FeatureRow { id: string; title: string }

/**
 * Bảng "Tính năng" (chỉ admin): bật / tắt giao diện của từng chức năng cho tài khoản admin.
 * Tắt = card biến khỏi trang chủ admin, code vẫn giữ nguyên. Khác với nút gạt trên card (quyết định người dùng thường có thấy card hay không).
 */
export function FeaturesPanel({ features, onClose, onChanged }: { features: FeatureRow[]; onClose: () => void; onChanged: (shown: Record<string, boolean>) => void }) {
  const [shown, setShown] = useState<Record<string, boolean> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<Record<string, boolean>>('/features/admin')
      .then(({ data }) => setShown(data))
      .catch(async (requestError) => setError(await errorMessage(requestError, 'Không tải được danh sách tính năng.')));
  }, []);

  const toggle = async (id: string, next: boolean) => {
    setSaving(true);
    setError('');
    try {
      const { data } = await api.put<Record<string, boolean>>(`/features/admin/${id}`, { visible: next });
      setShown(data);
      onChanged(data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được cài đặt.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="card panel-modal" role="dialog" aria-modal="true" aria-label="Tính năng" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Tính năng</h2>
            <p className="muted mt-1 text-sm">Bật / tắt giao diện từng chức năng cho tài khoản admin. Tắt thì ẩn khỏi giao diện, code vẫn giữ nguyên.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>
        {error && <div className="error-banner mt-3">{error}</div>}
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
              <th className="py-2 pr-4">Tính năng</th>
              <th className="py-2 text-right">Giao diện admin</th>
            </tr>
          </thead>
          <tbody>
            {features.map((feature) => (
              <tr key={feature.id} className="border-b border-slate-100">
                <td className="py-3 pr-4 font-medium text-slate-800">{feature.title}</td>
                <td className="py-3 text-right">
                  <label className="tile-switch" style={{ position: 'static', justifyContent: 'flex-end' }}>
                    <span>{shown?.[feature.id] ? 'Đang hiện' : 'Đang ẩn'}</span>
                    <input type="checkbox" role="switch" aria-label={`Hiện "${feature.title}" trên giao diện admin`} checked={!!shown?.[feature.id]} disabled={!shown || saving} onChange={(event) => void toggle(feature.id, event.target.checked)} />
                  </label>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
