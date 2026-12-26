import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/core/api';
import type { User } from '../../lib/core/auth';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { SheetTable } from '../common/SheetTable';
import { useExcelFilter } from '../../lib/core/excelFilter';

export interface AuditRow {
  id: number;
  at: string;
  userId: number | null;
  userEmail: string | null;
  action: string;
  summary: string;
  entityType: string | null;
  entityId: string | null;
  ip: string | null;
  /** MAC + tên thiết bị (tra theo IP trong mạng nội bộ) + hệ điều hành · trình duyệt. Dòng cũ: trống. */
  mac?: string | null;
  device?: string | null;
  success: boolean;
  count: number;
}

const GROUPS: [string, string][] = [
  ['', 'Tất cả thao tác'],
  ['auth', 'Đăng nhập / tài khoản'],
  ['user', 'Quản lý người dùng'],
  ['company', 'Công ty, danh mục, quy tắc'],
  ['statement', 'Bóc tách sao kê'],
  ['invoice', 'Đọc hóa đơn'],
  ['taxportal', 'Cổng thuế / đồng bộ hóa đơn'],
  ['export', 'Xuất file'],
  ['session', 'Phiên làm việc'],
  ['key', 'API key'],
  ['invoice_session', 'Phiên hóa đơn'],
  ['feature', 'Ẩn / hiện card'],
];

const formatTime = (value: string) => new Date(value).toLocaleString('vi-VN');

/** Dòng nhật ký cũ (trước 02/12/2026) chỉ ghi đường dẫn API: đổi sang chữ khi hiển thị. */
const LEGACY_ROUTES: [RegExp, string][] = [
  [/^POST \/tax-portal\/import/, 'Nhập hóa đơn tải từ cổng thuế'],
  [/^POST \/tax-portal\/pdf-zip/, 'Tải gói PDF hóa đơn gốc (Hoa_don_PDF_goc.zip)'],
  [/^POST \/tax-portal\/login/, 'Đăng nhập cổng hóa đơn điện tử'],
  [/^POST \/tax-portal\/logout/, 'Đăng xuất cổng hóa đơn điện tử'],
  [/^POST \/tax-portal\/sync\/[^/]+\/cancel/, 'Hủy đồng bộ hóa đơn'],
  [/^POST \/tax-portal\/sync/, 'Đồng bộ hóa đơn từ cổng thuế'],
  [/^POST \/export\/all/, 'Xuất file Sao_ke_va_chung_tu.zip (sao kê + chứng từ)'],
  [/^POST \/export\/receipts/, 'Xuất file Phieu_thu_tien_gui.xlsx'],
  [/^POST \/export\/payments/, 'Xuất file Phieu_chi_tien_gui.xlsx'],
  [/^POST \/export\/cash-receipts/, 'Xuất file Phieu_thu_tien_mat.xlsx'],
  [/^POST \/export\/cash-payments/, 'Xuất file Phieu_chi_tien_mat.xlsx'],
  [/^POST \/export\/new-objects/, 'Xuất file Danh_sach_doi_tuong_moi.xlsx'],
  [/^POST \/export\/statement/, 'Xuất file Sao_ke_tai_khoan.xlsx'],
];

function readableSummary(row: AuditRow) {
  if (row.action !== 'other') return row.summary;
  const raw = row.summary.replace(/^Thao tác khác: /, '');
  const match = LEGACY_ROUTES.find(([pattern]) => pattern.test(raw));
  // Giữ phần "— THẤT BẠI: …" của dòng gốc.
  return match ? `${match[1]}${raw.replace(/^\S+ \S+/, '')}` : row.summary;
}

const PAGE_SIZE = 100;

/** Nhật ký thao tác (admin): ai làm gì, lúc nào, thành công hay thất bại. */
export function AuditPanel({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [userId, setUserId] = useState('');
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');
  const [companies, setCompanies] = useState<Map<string, string>>(new Map());
  const companyOf = useCallback((row: AuditRow) => (row.entityType === 'company' && row.entityId ? companies.get(row.entityId) || '(công ty đã xóa)' : ''), [companies]);
  const auditValues = useCallback(
    (row: AuditRow): Record<string, unknown> => ({ at: formatTime(row.at), user: row.userEmail, company: companyOf(row), summary: readableSummary(row), count: row.count, ip: row.ip, mac: row.mac || '', device: row.device || '' }),
    [companyOf],
  );
  const excel = useExcelFilter(auditValues);
  const [failedOnly, setFailedOnly] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // Đổi bộ lọc → về trang 1.
  useEffect(() => { setPage(1); }, [userId, action, search, failedOnly]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ rows: AuditRow[]; total: number }>('/audit', {
        params: { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, userId: userId || undefined, action: action || undefined, search: search.trim() || undefined, failed: failedOnly ? 1 : undefined },
      });
      setRows(data.rows);
      setTotal(data.total);
      setError('');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được nhật ký.'));
    } finally {
      setLoading(false);
    }
  }, [userId, action, search, failedOnly, page]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 300);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    api.get<User[]>('/auth/users').then(({ data }) => setUsers(data)).catch(() => undefined);
    api.get<{ id: string; name: string }[]>('/companies').then(({ data }) => setCompanies(new Map(data.map((item) => [item.id, item.name])))).catch(() => undefined);
  }, []);

  const visible = rows;
  const pager = (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
      <span>{total.toLocaleString('vi-VN')} dòng · trang {page.toLocaleString('vi-VN')} / {pages.toLocaleString('vi-VN')} ({PAGE_SIZE} dòng mỗi trang, mới nhất trước)</span>
      <span className="ml-auto flex items-center gap-1">
        <button className="button button-ghost text-xs" type="button" disabled={loading || page <= 1} onClick={() => setPage(1)}>« Đầu</button>
        <button className="button button-ghost text-xs" type="button" disabled={loading || page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹ Trước</button>
        <input className="text-input w-16 py-1 text-center text-xs" type="number" min={1} max={pages} value={page} aria-label="Trang"
          onChange={(event) => { const value = Math.floor(Number(event.target.value)); if (value >= 1 && value <= pages) setPage(value); }} />
        <button className="button button-ghost text-xs" type="button" disabled={loading || page >= pages} onClick={() => setPage((value) => Math.min(pages, value + 1))}>Sau ›</button>
        <button className="button button-ghost text-xs" type="button" disabled={loading || page >= pages} onClick={() => setPage(pages)}>Cuối »</button>
      </span>
    </div>
  );

  return (
    <div className="admin-embed" role="dialog" aria-modal="true">
      <section className="card panel-modal">
        <div className="section-heading">
          <div>
            <p className="eyebrow">QUẢN TRỊ</p>
            <h2>Nhật ký thao tác</h2>
            <p className="muted mt-1">Ai làm gì, lúc nào. Tự lưu phiên làm việc được gộp thành một dòng (cột "Số lần", giờ là lần sửa cuối). Lưu 365 ngày.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={18} /></button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <select className="cell-select" value={userId} onChange={(event) => setUserId(event.target.value)} aria-label="Người dùng">
            <option value="">Mọi người dùng</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.email}</option>)}
          </select>
          <select className="cell-select" value={action} onChange={(event) => setAction(event.target.value)} aria-label="Loại thao tác">
            {GROUPS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <input className="text-input min-w-56" placeholder="Tìm theo nội dung / email…" value={search} onChange={(event) => setSearch(event.target.value)} />
          <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={failedOnly} onChange={(event) => setFailedOnly(event.target.checked)} /> Chỉ thao tác thất bại</label>
          <button className="button button-ghost ml-auto" disabled={loading} onClick={() => void load()} type="button"><RefreshCw size={14} /> Tải lại</button>
        </div>

        {error && <div className="error-banner mt-3" role="alert">{error}</div>}

        {pager}
        <ExcelFilterStatus state={excel} shown={excel.apply(visible).length} total={visible.length} />
        <div className="table-scroll mt-4">
          <SheetTable sheet="audit" className="transaction-table">
            <thead>
              <tr><th>Thời gian</th><th>Người dùng</th><th>Công ty</th><th>Thao tác</th><th>Số lần</th><th>IP</th><th>MAC</th><th>Thiết bị</th></tr>
              <tr>
                {['at', 'user', 'company', 'summary', 'count', 'ip', 'mac', 'device'].map((name) => <ExcelFilterCell key={name} name={name} rows={visible} state={excel} />)}
              </tr>
            </thead>
            <tbody>
              {!visible.length && <tr><td className="empty-table" colSpan={8}>{loading ? 'Đang tải…' : 'Chưa có thao tác nào.'}</td></tr>}
              {excel.apply(visible).map((row) => (
                <tr key={row.id} className={row.success ? '' : 'row-error'}>
                  <td className="whitespace-nowrap text-xs">{formatTime(row.at)}</td>
                  <td className="text-xs">{row.userEmail || '—'}</td>
                  <td className="max-w-48 text-xs">{companyOf(row)}</td>
                  <td className="text-sm">{readableSummary(row)}</td>
                  <td className="text-xs">{row.count > 1 ? row.count : ''}</td>
                  <td className="text-[11px] text-slate-500">{row.ip || ''}</td>
                  <td className="whitespace-nowrap font-mono text-[11px] text-slate-500">{row.mac || ''}</td>
                  <td className="text-[11px] text-slate-500">{row.device || ''}</td>
                </tr>
              ))}
            </tbody>
          </SheetTable>
        </div>
        {total > PAGE_SIZE && pager}
        <p className="muted mt-1 text-xs">Lọc ở dòng dưới tiêu đề cột chỉ lọc trong trang đang xem; muốn tìm trong toàn bộ nhật ký thì dùng ô tìm / chọn người dùng / loại thao tác ở trên.</p>
      </section>
    </div>
  );
}
