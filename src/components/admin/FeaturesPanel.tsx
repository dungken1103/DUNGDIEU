import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/core/api';

export interface FeatureRow { id: string; title: string }
/** staff = card trên trang chủ của mọi người (GET /features); admin = card trên trang chủ của quản trị viên (GET /features/admin). */
type Audience = 'staff' | 'admin';
const PATHS: Record<Audience, string> = { staff: '/features', admin: '/features/admin' };
const AUDIENCES: [Audience, string][] = [['staff', 'Nhân viên và quản lý thấy'], ['admin', 'Quản trị viên thấy']];

/**
 * Bảng "Tính năng" (chỉ admin): bật / tắt card của từng chức năng trên trang chủ, riêng cho nhân viên và cho quản trị viên.
 * Tắt = card không hiện trên trang chủ; ai có sẵn địa chỉ trang vẫn mở được.
 */
export function FeaturesPanel({ features }: { features: FeatureRow[] }) {
  const [shown, setShown] = useState<Record<Audience, Record<string, boolean> | null>>({ staff: null, admin: null });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    for (const [audience] of AUDIENCES) {
      api.get<Record<string, boolean>>(PATHS[audience])
        .then(({ data }) => setShown((current) => ({ ...current, [audience]: data })))
        .catch(async (requestError) => setError(await errorMessage(requestError, 'Không tải được danh sách tính năng.')));
    }
  }, []);

  const toggle = async (audience: Audience, id: string, next: boolean) => {
    setSaving(true);
    setError('');
    try {
      const { data } = await api.put<Record<string, boolean>>(`${PATHS[audience]}/${id}`, { visible: next });
      setShown((current) => ({ ...current, [audience]: data }));
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được cài đặt.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-embed">
      <section className="card panel-modal" aria-label="Tính năng">
        <p className="muted text-sm">Chọn chức năng nào hiện trên trang chủ. Tắt chỉ ẩn khỏi trang chủ, không xóa dữ liệu; ai có sẵn địa chỉ trang vẫn mở được.</p>
        {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-4">Tính năng</th>
              {AUDIENCES.map(([audience, label]) => <th key={audience} className="w-48 py-2 text-right">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {features.map((feature) => (
              <tr key={feature.id} className="border-b border-slate-100">
                <td className="py-3 pr-4 font-medium text-slate-800">{feature.title}</td>
                {AUDIENCES.map(([audience, label]) => {
                  const on = !!shown[audience]?.[feature.id];
                  return (
                    <td key={audience} className="py-3 text-right">
                      <label className="tile-switch">
                        <span>{!shown[audience] ? '…' : on ? 'Đang hiện' : 'Đang ẩn'}</span>
                        <input type="checkbox" role="switch" aria-label={`${label} "${feature.title}"`} checked={on} disabled={!shown[audience] || saving} onChange={(event) => void toggle(audience, feature.id, event.target.checked)} />
                      </label>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
