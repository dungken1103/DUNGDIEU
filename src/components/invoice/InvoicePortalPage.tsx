import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PurchaseVoucherPanel } from './PurchaseVoucherPanel';
import { SalesVoucherPanel } from './SalesVoucherPanel';
import { InvoiceCompanyBar } from './InvoiceCompanyBar';
import { InvoiceSessionBar } from './InvoiceSessionBar';
import { useAuth } from '../../lib/core/auth';
import {
  type InvoiceChange, type InvoiceSessionInfo, type SessionResult, type SyncMode, appendToInvoiceSession, deleteInvoiceSession, dropInvoiceSessionMonth,
  getInvoiceSessionKeepDays, getInvoiceSyncMode, openInvoiceSession, setInvoiceSessionKeepDays, setInvoiceSyncMode,
} from '../../lib/invoice/invoiceSessions';
import { ArrowDownToLine, Eye, FileArchive, LayoutGrid, UploadCloud, X } from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { AccountMenu } from '../account/AccountMenu';
import { api, errorMessage } from '../../lib/core/api';
import { confirmDialog } from '../../lib/ui/confirm';
import { sameCompanyName } from '../../lib/invoice/taxName';
import type { CompanySummary } from '../../types/transaction';
import { formatMoney, matchesSearch } from '../../lib/core/text';
import { SearchInput } from '../common/SearchInput';
import { ExcelFilterCell, ExcelFilterStatus } from '../common/ExcelFilter';
import { useExcelFilter } from '../../lib/core/excelFilter';
import { InvoiceDetailModal, type InvoiceView } from './InvoiceDetailModal';
import { ExpandableText } from '../common/ExpandableText';
import { PortalSyncBar, isSyncBusy, type SyncedList } from './PortalSyncBar';
import { ServerSyncPanel } from './ServerSyncPanel';
import { PdfBatchPanel } from './PdfBatchPanel';
import { SheetTable } from '../common/SheetTable';
import { ExtensionInstall } from './ExtensionInstall';
import { InvoiceChangesPanel } from './InvoiceChangesPanel';

type Kind = 'purchase' | 'sold';

type PortalInvoice = InvoiceView;
interface PortalJob {
  id: string;
  status: 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';
  phase: string;
  invoiceCount: number;
  invoices: PortalInvoice[];
  errors: string[];
  error?: string;
  xmlCount: number;
}

const STATUS_LABELS: Record<number, string> = {
  1: 'Mới', 2: 'Thay thế', 3: 'Điều chỉnh', 4: 'Đã bị thay thế', 5: 'Đã bị điều chỉnh', 6: 'Đã bị hủy',
};

/** Công ty + năm của phiên hóa đơn đang chọn, nhớ trên trình duyệt này. */
const SESSION_KEY = 'soSach.invoiceSession';
const rememberedSession = (): { companyId: string; year: number } => {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}') as { companyId?: string; year?: number };
    return { companyId: saved.companyId || '', year: Number(saved.year) || new Date().getFullYear() };
  } catch {
    return { companyId: '', year: new Date().getFullYear() };
  }
};

/** Tải file từ API bằng GET (bảng kê Excel, gói XML). */
async function downloadGet(url: string, fileName: string) {
  const response = await api.get(url, { responseType: 'blob' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(response.data);
  // Máy chủ đặt tên file (vd mua_chi_tiet_<từ>_<đến>_<MST>.xlsx) → dùng tên đó nếu đọc được.
  const disposition = String(response.headers['content-disposition'] || '');
  const named = /filename*=UTF-8''([^;]+)/i.exec(disposition)?.[1] || /filename="([^"]+)"/i.exec(disposition)?.[1];
  link.download = named ? decodeURIComponent(named) : fileName;
  link.click();
  URL.revokeObjectURL(link.href);
}

/**
 * Hóa đơn điện tử. Cổng hoadondientu.gdt.gov.vn chặn đăng nhập từ chương trình bên ngoài, nên:
 * người dùng tự đăng nhập cổng trên trình duyệt → tiện ích "Sổ Sách – Tải hóa đơn" tải hàng loạt thành 1 file .zip
 * → kéo file vào đây để ra bảng kê Excel (danh sách, chi tiết hàng hóa, thống kê) và gói XML.
 */
interface MstCheck { state: 'ok' | 'bad' | 'unknown'; text: string; typed: string; expected: string; company?: CompanySummary; lookupName?: string }

/** sync = trang thử nghiệm "Đồng bộ hóa đơn từ cổng thuế": thanh đồng bộ qua tiện ích thay cho phần kéo file. */
export function InvoicePortalPage({ onHome, sync = false }: { onHome: () => void; sync?: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [syncedRange, setSyncedRange] = useState(''); // khoảng ngày của lượt đồng bộ đang hiện
  const [job, setJob] = useState<PortalJob | null>(null);
  const [selected, setSelected] = useState<PortalInvoice | null>(null);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [voucherOpen, setVoucherOpen] = useState(false);
  const [voucherTab, setVoucherTab] = useState<'results' | 'purchase' | 'sold'>('results');
  const [companyId, setCompanyId] = useState(''); // công ty của lô hóa đơn đang xem → lấy mã KH / NCC khi xuất chứng từ
  const { isAdmin, isStaff } = useAuth();
  // Phiên hóa đơn gom nhiều tháng (một công ty + một năm). Chưa chọn công ty → chạy như cũ, không lưu.
  const [sessionCompany, setSessionCompany] = useState('');
  const [sessionYear, setSessionYear] = useState(() => new Date().getFullYear());
  const [session, setSession] = useState<InvoiceSessionInfo | null>(null);
  // Lịch sử thay đổi hóa đơn giữa các lần đồng bộ của phiên (máy chủ trả kèm mỗi lần mở / gộp / làm mới phiên).
  const [changes, setChanges] = useState<InvoiceChange[]>([]);
  const [keepDays, setKeepDays] = useState(5);
  // Chế độ lấy hóa đơn, admin chuyển: 'client' = tiện ích trên máy nhân viên; 'server' = máy chủ tự chạy.
  const [syncMode, setSyncMode] = useState<SyncMode>('client');
  // Hóa đơn của lượt đồng bộ vừa xong: tự tải PDF gốc chỉ cho lượt này, không tải lại các tháng trước của phiên.
  const [pdfInvoices, setPdfInvoices] = useState<PortalInvoice[] | null>(null);
  // Đồng bộ xong có hóa đơn mua vào → mở sẵn bảng Tổng hợp / Chi tiết / ASP / AMIS / SME để xem và sửa trước khi tải.
  const voucherJobId = job?.id;
  const hasInvoices = !!job?.invoices.length;
  useEffect(() => { if (sync && voucherJobId && hasInvoices) { setVoucherOpen(true); setVoucherTab('results'); } }, [sync, voucherJobId, hasInvoices]);
  const voucherCompany = sessionCompany || companyId;
  const [pdfAuto, setPdfAuto] = useState(false); // đồng bộ xong → tự mở bảng PDF và tự tải
  const [query, setQuery] = useState('');
  const invoiceValues = useCallback((invoice: PortalInvoice): Record<string, unknown> => ({
    kind: invoice.kind === 'purchase' ? 'Mua vào' : 'Bán ra',
    series: invoice.khmshdon + invoice.khhdon,
    number: invoice.shdon,
    date: invoice.issueDate,
    seller: invoice.sellerName,
    buyer: invoice.buyerName,
    before: invoice.amountBeforeTax,
    vat: invoice.vatAmount,
    total: invoice.totalAmount,
    status: invoice.statusText || STATUS_LABELS[invoice.status || 1],
    lines: invoice.detailError || invoice.lines.length,
    dates: invoice.dateWarnings,
  }), []);
  const excel = useExcelFilter(invoiceValues);
  // Gợi ý cụm chữ cho ô tìm: tên người bán / mua và tên hàng hóa.
  const searchSuggestions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const invoice of job?.invoices || []) {
      for (const text of [invoice.sellerName, invoice.buyerName, ...invoice.lines.map((line) => line.name)]) {
        if (text) counts.set(text, (counts.get(text) || 0) + 1);
      }
    }
    return [...counts.entries()].map(([value, count]) => ({ value, count }));
  }, [job?.invoices]);
  // Tìm theo số / ký hiệu / ngày / MST / tên người bán-mua / tên, mã hàng hóa / số tiền (chỉ lọc bảng, Excel vẫn đủ).
  const searchedInvoices = useMemo(
    () => (job?.invoices || []).filter((invoice) => matchesSearch(query, invoice.khmshdon + invoice.khhdon, invoice.shdon, invoice.issueDate, invoice.sellerTaxCode, invoice.sellerName,
      invoice.buyerTaxCode, invoice.buyerName, invoice.totalAmount, invoice.statusText, invoice.lines.map((line) => `${line.code || ''} ${line.name}`))),
    [job?.invoices, query],
  );
  const shownInvoices = useMemo(() => excel.apply(searchedInvoices), [excel, searchedInvoices]);
  // File đã đưa vào từng ô: ô trái = hóa đơn mua vào, ô phải = hóa đơn bán ra.
  const [files, setFiles] = useState<Record<Kind, File[]>>({ purchase: [], sold: [] });

  /** Kết quả phiên → bảng chung của cả phiên. */
  const applySession = (result: SessionResult<PortalJob>) => {
    setSession(result.session);
    setJob(result.job);
    setChanges(result.changes || []);
  };

  // Lần mở phiên mới nhất: đổi công ty / năm liên tiếp thì bỏ qua kết quả về muộn của lần trước
  // (máy chủ đã bỏ lượt cũ khỏi bộ nhớ → giữ lại sẽ tải không được).
  const openSeq = useRef(0);

  /** Chọn công ty / năm → mở phiên (chưa có thì bảng trống, lượt đầu tiên sẽ tạo phiên). */
  const chooseSession = async (nextCompany: string, nextYear: number) => {
    const seq = ++openSeq.current;
    setSessionCompany(nextCompany);
    setSessionYear(nextYear);
    setError('');
    try { localStorage.setItem(SESSION_KEY, JSON.stringify({ companyId: nextCompany, year: nextYear })); } catch { /* bỏ qua */ }
    if (!nextCompany) {
      setSession(null);
      setChanges([]);
      setJob(null);
      return;
    }
    setBusy(true);
    try {
      const result = await openInvoiceSession<PortalJob>(nextCompany, nextYear);
      if (seq === openSeq.current) applySession(result);
    } catch (requestError) {
      if (seq !== openSeq.current) return;
      setSession(null);
      setChanges([]);
      setJob(null);
      setError(await errorMessage(requestError, 'Không mở được phiên hóa đơn.'));
    } finally {
      if (seq === openSeq.current) setBusy(false);
    }
  };

  /**
   * Máy chạy vừa lưu thêm hóa đơn vào phiên → chỉ tải lại DỮ LIỆU bảng, ngầm: không hiện "Đang đọc…",
   * không xóa ô tìm / bộ lọc / thông báo. Đang mở bảng chứng từ (có thể đang sửa) thì để đóng rồi mới tải lại.
   */
  const staleSession = useRef(false);
  const refreshSessionData = async () => {
    if (!sessionCompany) return;
    if (voucherOpen) { staleSession.current = true; return; }
    staleSession.current = false;
    const seq = openSeq.current;
    const [company, year] = [sessionCompany, sessionYear];
    try {
      const result = await openInvoiceSession<PortalJob>(company, year);
      if (seq === openSeq.current) applySession(result); // đổi công ty / năm giữa chừng → bỏ kết quả cũ
    } catch { /* lần sau tải lại */ }
  };
  useEffect(() => {
    if (!voucherOpen && staleSession.current) void refreshSessionData();
  }, [voucherOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Lượt vừa đọc: có phiên → gộp vào phiên và hiện bảng chung; không → hiện lượt như cũ. */
  const showRead = async (read: PortalJob) => {
    if (!sessionCompany) {
      setJob(read);
      syncJobId.current = read.id;
      return read;
    }
    const result = await appendToInvoiceSession<PortalJob>(sessionCompany, sessionYear, read.id);
    applySession(result);
    return read;
  };

  useEffect(() => {
    getInvoiceSessionKeepDays().then(setKeepDays).catch(() => undefined);
    getInvoiceSyncMode().then(setSyncMode).catch(() => undefined);
    const saved = rememberedSession();
    if (saved.companyId) void chooseSession(saved.companyId, saved.year);
    else setSessionYear(saved.year);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Chế độ do admin chuyển trên MÁY KHÁC → trang đang mở sẵn phải tự hỏi lại, không thì cứ hiện chế độ cũ đến khi F5.
  useEffect(() => {
    // Đang đồng bộ (thanh đồng bộ chạy, có thể hàng giờ) thì KHÔNG đổi chế độ: đổi sang "máy chủ" là gỡ thanh đang chạy khỏi
    // trang giữa chừng (mất nút Dừng, cửa sổ cổng chạy mồ côi). Chạy xong lần hỏi kế tiếp sẽ cập nhật.
    const refresh = () => { if (!document.hidden && !busyRef.current && !isSyncBusy()) getInvoiceSyncMode().then(setSyncMode).catch(() => undefined); };
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const dropMonth = async (month: number) => {
    if (!session) return;
    setBusy(true);
    try {
      applySession(await dropInvoiceSessionMonth<PortalJob>(session.id, month));
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không bỏ được hóa đơn của tháng này.'));
    } finally {
      setBusy(false);
    }
  };

  const removeSession = async () => {
    if (!session) return;
    setBusy(true);
    try {
      await deleteInvoiceSession(session.id);
      setSession(null);
      setChanges([]);
      setJob(null);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xóa được phiên hóa đơn.'));
    } finally {
      setBusy(false);
    }
  };

  const saveKeepDays = async (days: number) => {
    try {
      setKeepDays(await setInvoiceSessionKeepDays(days));
      if (sessionCompany) await chooseSession(sessionCompany, sessionYear); // cập nhật ngày hết hạn
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được số ngày tự xóa phiên.'));
    }
  };

  const saveMode = async (mode: SyncMode) => {
    const previous = syncMode;
    setSyncMode(mode); // phản hồi ngay, lỗi thì trả lại
    try {
      setSyncMode(await setInvoiceSyncMode(mode));
    } catch (requestError) {
      setSyncMode(previous);
      setError(await errorMessage(requestError, 'Không chuyển được chế độ lấy hóa đơn.'));
    }
  };

  /** Đọc lại toàn bộ file của cả 2 ô → 1 kết quả (2 sheet Mua vào / Bán ra). */
  const upload = async (next: Record<Kind, File[]>) => {
    setFiles(next);
    if (!next.purchase.length && !next.sold.length) {
      // Có phiên: gỡ hết file không xóa hóa đơn đã gộp (chỉ Bỏ tháng / Xóa phiên mới xóa).
      if (!sessionCompany) setJob(null);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      next.purchase.forEach((file) => form.append('purchase', file));
      next.sold.forEach((file) => form.append('sold', file));
      await showRead((await api.post<PortalJob>('/tax-portal/import', form)).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không đọc được file hóa đơn.'));
    } finally {
      setBusy(false);
    }
  };
  const addFiles = (kind: Kind, list: File[]) => {
    const accepted = list.filter((file) => /\.(zip|xml|xlsx|xls)$/i.test(file.name));
    if (!accepted.length) {
      setError('Chỉ nhận file .zip / .xml hóa đơn và file danh sách hóa đơn .xlsx của cổng.');
      return;
    }
    const same = (a: File, b: File) => a.name === b.name && a.size === b.size;
    void upload({ ...files, [kind]: [...files[kind], ...accepted.filter((file) => !files[kind].some((old) => same(old, file)))] });
  };
  const removeFile = (kind: Kind, index: number) => void upload({ ...files, [kind]: files[kind].filter((_file, i) => i !== index) });

  /** Danh sách tiện ích đồng bộ gửi về → máy chủ đọc như data.json của tiện ích → hiện bảng. */
  const syncJobId = useRef<string | null>(null); // lần lấy đang hiện (không có phiên) — các đợt đẩy dần nối vào đây
  const syncedInvoices = useRef<PortalInvoice[]>([]);
  const pending = useRef<SyncedList[]>([]);
  const worker = useRef<Promise<void>>(Promise.resolve());
  /** Đưa các đợt đang chờ vào bảng, gom lại 1 lần nếu máy chủ chưa kịp xử lý đợt trước (không bao giờ dồn ứ). */
  const drain = () => {
    worker.current = worker.current.then(async () => {
      while (pending.current.length) {
        const lists = pending.current.splice(0);
        await postLists(lists);
      }
    }).catch(() => undefined);
    return worker.current;
  };
  /** Tiện ích vừa lấy xong 1 hóa đơn → đưa vào bảng ngay. */
  /** Hóa đơn của loại này đã có XML trong bảng → tiện ích bỏ qua khi chạy lại từ chỗ lỗi (chờ các đợt đang nhập xong đã). */
  const getSkip = async (kind: Kind, range?: { from: string; to: string }): Promise<string[]> => {
    await drain();
    const keys = (list: PortalInvoice[]) => list
      .filter((invoice) => invoice.kind === kind && !(invoice.detailError && /xml/i.test(invoice.detailError)))
      .map((invoice) => `${invoice.sellerTaxCode}|${invoice.khhdon}|${invoice.shdon}`);
    // Chạy lại (sau lỗi / tải lại hóa đơn lỗi / "Chạy lại từ chỗ lỗi"): bỏ qua cả hóa đơn PHIÊN đã có XML từ trước lượt này,
    // không chỉ phần lượt này lấy được — nếu không, tiện ích tải lại chúng, và hóa đơn tải lại hỏng sẽ gửi về dòng danh sách
    // trần (không XML) ghi đè bản đầy đủ trong phiên (mergeInvoices: bản mới cùng khóa thắng).
    if (!range) return keys(sessionCompany ? [...(job?.invoices || []), ...syncedInvoices.current] : syncedInvoices.current);
    // Đồng bộ mới: chỉ khi có phiên công ty (bảng được giữ lại); không có phiên thì bảng bị xóa mỗi lượt nên không có gì để bỏ qua.
    if (!sessionCompany) return [];
    const day = (dmy: string) => { const [d, m, y] = dmy.split('/').map(Number); return Date.UTC(y, m - 1, d); };
    const [from, to] = [Date.parse(range.from), Date.parse(range.to)];
    return keys((job?.invoices || []).filter((invoice) => { const at = day(invoice.issueDate); return at >= from && at <= to; }));
  };
  const importPartial = (list: SyncedList) => {
    pending.current.push(list);
    void drain();
  };
  const postLists = async (lists: SyncedList[]) => {
    try {
      const form = new FormData();
      for (const list of lists) {
        // listOnly: hóa đơn phiên đã có XML (tiện ích bỏ qua, không tải lại) — chỉ cập nhật trạng thái… và ghi lịch sử thay đổi.
        const data = { source: 'so-sach-extension', items: [
          ...list.rows.map((row) => ({ kind: list.kind, row, detail: list.details?.[`${row.nbmst}|${row.khhdon}|${row.shdon}`] })),
          ...(list.listOnly || []).map((row) => ({ kind: list.kind, row, listOnly: true })),
        ] };
        form.append(list.kind, new File([JSON.stringify(data)], `dong_bo_${list.kind}.json`, { type: 'application/json' }));
        // File XML từng hóa đơn → máy chủ bóc tách y như khi kéo file .zip / .xml vào thẻ Hóa đơn điện tử.
        for (const xml of list.xmls) {
          const bytes = Uint8Array.from(atob(xml.base64), (c) => c.charCodeAt(0));
          form.append(list.kind, new File([bytes], xml.name, { type: /\.zip$/i.test(xml.name) ? 'application/zip' : 'application/xml' }));
        }
      }
      const into = !sessionCompany && syncJobId.current ? `?into=${syncJobId.current}` : '';
      const synced = await showRead((await api.post<PortalJob>(`/tax-portal/import${into}`, form)).data);
      // Có phiên: mỗi đợt là 1 lần lấy riêng nên cộng dồn; không có phiên: lần lấy đã gộp sẵn tất cả.
      syncedInvoices.current = sessionCompany ? [...syncedInvoices.current, ...synced.invoices] : synced.invoices;
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không đọc được danh sách hóa đơn vừa đồng bộ.'));
    }
  };

  /** Danh sách tiện ích đồng bộ gửi về (phần còn lại sau khi đã đẩy dần) → hiện bảng. */
  const importSynced = async (lists: SyncedList[], range = '') => {
    setSyncedRange(range);
    setBusy(true);
    setError('');
    try {
      pending.current.push(...lists.filter((list) => list.rows.length || list.xmls.length || list.listOnly?.length));
      await drain();
      // Tự động tải luôn PDF gốc (nếu có hóa đơn có mã tra cứu) — chỉ hóa đơn của lượt vừa đồng bộ.
      if (syncedInvoices.current.some((invoice) => invoice.extra?.lookupCode)) { setPdfInvoices(syncedInvoices.current); setPdfAuto(true); setPdfOpen(true); }
    } finally {
      setBusy(false);
    }
  };

  /** Hóa đơn cổng không có XML để tải: chỉ liệt kê riêng, không coi là lỗi. */
  const noXmlInvoices = useMemo(() => (job?.invoices || []).filter((invoice) => invoice.detailError && /xml/i.test(invoice.detailError)), [job?.invoices]);

  const digits = (text: string) => text.replace(/\D/g, '').slice(0, 10);
  const companyList = useRef<{ list: CompanySummary[] } | null>(null);
  /**
   * Đối chiếu MST ở ô "Tài khoản HĐĐT" với công ty đang chọn. Chưa chọn công ty (không lưu phiên) hoặc chưa nhập đủ MST → null, không báo gì.
   * Công ty đã có MST → so thẳng; chưa có → tra tên doanh nghiệp theo MST (dữ liệu Cục Thuế) rồi so với tên công ty.
   */
  const inspectTaxCode = async (username: string, fresh = false): Promise<MstCheck | null> => {
    const typed = digits(username);
    if (!sessionCompany || typed.length < 10) return null;
    if (fresh || !companyList.current) {
      try { companyList.current = { list: (await api.get<CompanySummary[]>('/companies')).data }; } catch { return { state: 'unknown', text: 'Chưa tải được danh sách công ty để kiểm tra MST.', typed, expected: '' }; }
    }
    const company = companyList.current.list.find((item) => item.id === sessionCompany);
    if (!company) return null;
    const expected = digits(company.taxCode || '');
    if (expected) {
      return typed === expected
        ? { state: 'ok', text: `MST ${typed} khớp MST của công ty "${company.name}".`, typed, company, expected }
        : { state: 'bad', text: `MST ${typed} KHÁC MST của công ty "${company.name}" (${expected}).`, typed, company, expected };
    }
    let found: { found: boolean; name?: string; unavailable?: boolean } = { found: false, unavailable: true };
    try { found = (await api.get<{ found: boolean; name?: string; unavailable?: boolean }>(`/companies/tax-lookup/${typed}`)).data; } catch { /* không tra được */ }
    if (!found.found) {
      return { state: 'unknown', text: found.unavailable ? `Chưa tra được tên theo MST ${typed} (không kết nối được dịch vụ tra cứu) nên chưa kiểm tra được.` : `Không thấy MST ${typed} trong dữ liệu tra cứu của Cục Thuế (có thể doanh nghiệp mới) nên chưa kiểm tra được.`, typed, company, expected };
    }
    return sameCompanyName(found.name || '', company.name) === true
      ? { state: 'ok', text: `MST ${typed} là "${found.name}" — khớp công ty "${company.name}".`, typed, company, expected, lookupName: found.name }
      : { state: 'bad', text: `MST ${typed} là "${found.name}" — KHÁC công ty "${company.name}".`, typed, company, expected, lookupName: found.name };
  };

  /** Trước khi đồng bộ: MST không khớp công ty đang chọn thì chặn (admin / quản lý được xác nhận nếu là tên công ty viết khác). */
  const checkTaxCode = async (username: string): Promise<string | null> => {
    const check = await inspectTaxCode(username, true);
    if (!check || check.state === 'unknown') return null;
    const { company } = check;
    if (!company) return null;
    const bind = async () => {
      try { await api.put(`/companies/${company.id}/tax-code`, { taxCode: check.typed }); companyList.current = null; } catch { /* lần sau hỏi lại */ }
    };
    if (check.state === 'ok') {
      if (!check.expected && isStaff) await bind(); // tên khớp → nhớ MST cho công ty, lần sau so thẳng
      return null;
    }
    if (!isStaff) return `${check.text} Kiểm tra lại tên đăng nhập hoặc công ty đã chọn. Tên công ty trong hệ thống viết khác tên trên cổng thuế thì nhờ quản lý xác nhận một lần.`;
    const hard = !!check.expected;
    const ok = await confirmDialog({
      title: 'MST không khớp công ty',
      message: `${check.text}

Nếu chọn nhầm công ty thì bấm Hủy rồi chọn lại. ${hard ? 'Chỉ bấm "Vẫn đồng bộ" khi MST của công ty đang bị ghi sai (sẽ đổi sang MST này).' : 'Chỉ bấm "Vẫn đồng bộ" khi đúng là công ty này nhưng tên trong hệ thống viết khác (hệ thống nhớ MST này cho công ty).'}`,
      confirmText: 'Vẫn đồng bộ',
      danger: true,
    });
    if (!ok) return 'Đã hủy, chưa đồng bộ.';
    await bind();
    return null;
  };

  const summary = useMemo(() => {
    const invoices = job?.invoices || [];
    const by = (kind: Kind) => invoices.filter((invoice) => invoice.kind === kind);
    const sum = (list: PortalInvoice[]) => list.reduce((total, invoice) => total + (invoice.totalAmount || 0), 0);
    return {
      purchase: { count: by('purchase').length, total: sum(by('purchase')) },
      sold: { count: by('sold').length, total: sum(by('sold')) },
      special: invoices.filter((invoice) => (invoice.status || 1) !== 1).length,
      dateIssues: invoices.filter((invoice) => invoice.dateWarnings.length).length,
      lines: invoices.reduce((total, invoice) => total + invoice.lines.length, 0),
    };
  }, [job?.invoices]);

  return (
    <main className="min-h-screen pb-12">
      <header className="app-header">
        <div className="page-wide flex items-center justify-between gap-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="brand-mark"><BrandLogo /></div>
            <div className="font-bold tracking-tight text-slate-900">Dịch vụ kế toán <span className="font-normal text-slate-400">· {sync ? 'Đồng bộ hóa đơn (thử nghiệm)' : 'Hóa đơn điện tử'}</span></div>
          </div>
          <div className="flex items-center gap-2">
            <button className="button button-ghost" onClick={onHome} type="button"><LayoutGrid size={15} /> Trang chủ</button>
            <AccountMenu />
          </div>
        </div>
      </header>

      <div className="page-wide space-y-5 pt-6">
        <InvoiceSessionBar
          companyId={sessionCompany}
          year={sessionYear}
          session={session}
          keepDays={keepDays}
          isAdmin={isAdmin}
          busy={busy}
          dropHint={sync ? undefined : 'Gỡ file khỏi ô kéo thả không xóa hóa đơn đã gộp — dùng "Bỏ" tháng hoặc "Xóa phiên".'}
          onChange={(nextCompany, nextYear) => void chooseSession(nextCompany, nextYear)}
          onDropMonth={(month) => void dropMonth(month)}
          onDelete={() => void removeSession()}
          onKeepDays={(days) => void saveKeepDays(days)}
        />
        {sync && (
          <>
            {isAdmin && (
              <div className="card flex flex-wrap items-center gap-3">
                <span className="text-sm font-semibold text-slate-700">Chế độ lấy hóa đơn</span>
                <div className="flex rounded-full border border-slate-200 p-1">
                  <button type="button" onClick={() => void saveMode('client')}
                    className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${syncMode === 'client' ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                    Tiện ích trên máy
                  </button>
                  <button type="button" onClick={() => void saveMode('server')}
                    className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${syncMode === 'server' ? 'bg-teal-100 text-teal-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                    Máy chủ tự chạy
                  </button>
                </div>
                <span className="muted text-sm">
                  {syncMode === 'server'
                    ? 'Nhân viên đẩy lượt, máy chủ tự đăng nhập và lấy — không cần tiện ích trên máy.'
                    : 'Nhân viên bấm đồng bộ, tiện ích mở cổng trên máy của họ (cách đã chạy ổn).'}
                </span>
              </div>
            )}
            {syncMode === 'client' ? (
              <PortalSyncBar onSynced={importSynced} onPartial={importPartial} beforeStart={checkTaxCode} inspect={inspectTaxCode} inspectKey={sessionCompany} getSkip={getSkip} onStart={() => { if (!sessionCompany) setJob(null); syncJobId.current = null; syncedInvoices.current = []; pending.current = []; setSyncedRange(''); setError(''); setPdfOpen(false); }} />
            ) : (
              <ServerSyncPanel companyId={sessionCompany} year={sessionYear} onJobDone={() => {
                // Máy chủ đã tự lưu kết quả vào phiên của công ty → chỉ tải lại dữ liệu bảng, không tải lại cả trang.
                void refreshSessionData();
              }} />
            )}
            {busy && <div className="flex items-center justify-center gap-2 text-sm text-slate-600"><span className="spinner spinner-dark" /> Đang đọc hóa đơn…</div>}
            {error && <div className="error-banner" role="alert">{error}</div>}
          </>
        )}
        {!sync && (<>
        {/* ---- Cách lấy hóa đơn ---- */}
        <section className="card">
          <p className="eyebrow">CÁCH LẤY HÓA ĐƠN</p>
          <h2>Tải hàng loạt từ hoadondientu.gdt.gov.vn bằng tiện ích trình duyệt</h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
            <li>
              <b>Cài tiện ích một lần</b> trên mỗi máy (Chrome / Edge / Cốc Cốc):
              <div className="mt-2 rounded-lg border border-slate-200 p-3"><ExtensionInstall file="so-sach-hoa-don.zip" name="tải hóa đơn" /></div>
            </li>
            <li>Vào <a className="font-semibold text-teal-700 underline" href="https://hoadondientu.gdt.gov.vn" target="_blank" rel="noreferrer">hoadondientu.gdt.gov.vn</a> và <b>đăng nhập như bình thường</b>.</li>
            <li>Tra cứu trên cổng như bình thường: chọn ngày, gõ captcha, <b>Tìm kiếm</b>.</li>
            <li>Bấm nút <b>“⬇ Sổ Sách: Tải hóa đơn”</b> ở góc dưới bên phải trang cổng → <b>Tải XML tất cả hóa đơn trong bảng</b>. Tiện ích tự bấm từng hóa đơn, xong lưu 1 file <code>SoSach_HoaDon_….zip</code>.</li>
            <li>(Nên có) Trên cổng bấm nút xuất Excel để lấy file <b>DANH SÁCH HÓA ĐƠN.xlsx</b> — có trạng thái, kết quả kiểm tra của cổng.</li>
            <li>Kéo file của hóa đơn <b>mua vào</b> vào ô <b>bên trái</b>, của hóa đơn <b>bán ra</b> vào ô <b>bên phải</b> → tải <b>Bảng kê Excel</b> (đúng mẫu danh sách của cổng + đủ các cột trên hóa đơn).</li>
          </ol>
        </section>

        {/* ---- Đưa file vào ---- */}
        <section>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <DropBox kind="purchase" files={files.purchase} busy={busy} onAdd={(list) => addFiles('purchase', list)} onRemove={(index) => removeFile('purchase', index)} />
            <DropBox kind="sold" files={files.sold} busy={busy} onAdd={(list) => addFiles('sold', list)} onRemove={(index) => removeFile('sold', index)} />
          </div>
          {busy && <div className="mt-3 flex items-center justify-center gap-2 text-sm text-slate-600"><span className="spinner spinner-dark" /> Đang đọc hóa đơn…</div>}
          {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        </section>
        </>)}

        {sync && !sessionCompany && job && job.invoices.length > 0 && <InvoiceCompanyBar invoices={job.invoices} value={companyId} onChange={setCompanyId} />}

        {/* ---- Hóa đơn thay đổi so với lần đồng bộ trước (lịch sử của phiên; không có thay đổi thì ẩn) ---- */}
        {session && <InvoiceChangesPanel changes={changes} companyLabel={String(session.year)} />}

        {/* ---- Hóa đơn không có XML (nằm trên bảng kết quả; không phải lỗi) ---- */}
        {job && noXmlInvoices.length > 0 && (
          <section className="card overflow-hidden p-0">
            <div className="p-5 sm:p-6">
              <p className="eyebrow">KHÔNG CÓ XML</p>
              <h2>{noXmlInvoices.length.toLocaleString('vi-VN')} hóa đơn không có file XML để tải</h2>
              <p className="muted mt-1 text-sm">Cổng thuế không có XML cho các hóa đơn này (không phải lỗi). Hóa đơn vẫn nằm trong bảng kết quả bên dưới; dòng hàng chỉ có nếu lấy được ở màn xem hóa đơn của cổng.</p>
            </div>
            <div className="table-scroll max-h-80">
              <table className="transaction-table">
                <thead><tr><th>Loại</th><th>Ký hiệu</th><th>Số</th><th>Ngày lập</th><th>Người bán</th><th>Người mua</th><th className="text-right">Tổng</th><th>Ghi chú</th></tr></thead>
                <tbody>
                  {noXmlInvoices.map((invoice) => (
                    <tr key={`${invoice.kind}-${invoice.sellerTaxCode}-${invoice.khmshdon}${invoice.khhdon}-${invoice.shdon}`} className="cursor-pointer hover:bg-teal-50/60" onClick={() => setSelected(invoice)}>
                      <td className="whitespace-nowrap">{invoice.kind === 'purchase' ? 'Mua vào' : 'Bán ra'}</td>
                      <td>{invoice.khmshdon}{invoice.khhdon}</td>
                      <td>{invoice.shdon}</td>
                      <td className="whitespace-nowrap">{invoice.issueDate}</td>
                      <td className="max-w-64"><div className="truncate-2">{invoice.sellerName}</div><div className="muted text-[11px]">{invoice.sellerTaxCode}</div></td>
                      <td className="max-w-64"><div className="truncate-2">{invoice.buyerName}</div><div className="muted text-[11px]">{invoice.buyerTaxCode}</div></td>
                      <td className="text-right font-semibold">{formatMoney(invoice.totalAmount)}</td>
                      <td className="text-amber-700">{invoice.detailError}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ---- Kết quả ---- */}
        {job && job.invoices.length > 0 && (
          <section className="card overflow-hidden p-0">
            <div className="flex flex-wrap items-start justify-between gap-3 p-5 sm:p-6">
              <div>
                <p className="eyebrow">KẾT QUẢ</p>
                <h2>{job.invoices.length.toLocaleString('vi-VN')} hóa đơn</h2>
                {sync && syncedRange && <p className="mt-1 text-sm font-semibold text-teal-800">Đồng bộ ngày lập {syncedRange}</p>}
                {job.phase && <p className="mt-1 text-sm font-medium text-slate-700">{job.phase}</p>}
                <p className="muted mt-1 text-sm">
                  Mua vào {summary.purchase.count} ({formatMoney(summary.purchase.total)} ₫) · Bán ra {summary.sold.count} ({formatMoney(summary.sold.total)} ₫) ·{' '}
                  {summary.lines.toLocaleString('vi-VN')} dòng hàng hóa · {summary.special} hóa đơn điều chỉnh / thay thế / hủy · {summary.dateIssues} hóa đơn lệch ngày ký / cấp mã
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="button button-primary" title="Mỗi hóa đơn 1 dòng, mua và bán chung" onClick={() => void downloadGet(`/tax-portal/sync/${job.id}/overview?sheet=summary`, 'Tong_hop_hoa_don.xlsx').catch(async (e) => setError(await errorMessage(e, 'Không tải được bảng tổng hợp.')))} type="button">
                  <ArrowDownToLine size={15} /> Tải Tổng hợp
                </button>
                <button className="button button-primary" title="Mỗi dòng hàng 1 dòng, mua và bán chung" onClick={() => void downloadGet(`/tax-portal/sync/${job.id}/overview?sheet=detail`, 'Chi_tiet_hoa_don.xlsx').catch(async (e) => setError(await errorMessage(e, 'Không tải được bảng chi tiết.')))} type="button">
                  <ArrowDownToLine size={15} /> Tải Chi tiết
                </button>
                {(['purchase', 'sold'] as const).filter((kind) => summary[kind].count > 0).map((kind) => (
                  <button key={kind} className="button button-primary" title="49 cột theo mẫu mua_chi_tiet / ban_chi_tiet: mỗi dòng hàng 1 dòng" onClick={() => void downloadGet(`/tax-portal/sync/${job.id}/detail/${kind}`, `${kind === 'purchase' ? 'mua' : 'ban'}_chi_tiet.xlsx`).catch(async (e) => setError(await errorMessage(e, 'Không tải được file chi tiết.')))} type="button">
                    <ArrowDownToLine size={15} /> Chi tiết {kind === 'purchase' ? 'mua vào' : 'bán ra'} (.xlsx)
                  </button>
                ))}
                {sync && (summary.purchase.count > 0 || summary.sold.count > 0) && (
                  <button className="button button-secondary" title="Xem, sửa và xuất chứng từ mua hàng (ASP / AMIS / SME) và bán hàng (AMIS)" onClick={() => setVoucherOpen((open) => !open)} type="button">
                    <ArrowDownToLine size={15} /> Chứng từ mua / bán (sửa trước khi tải)
                  </button>
                )}
                {sync && (
                  <button className="button button-primary" title="Thử nghiệm: lấy PDF bản gốc từ trang tra cứu của nhà cung cấp hóa đơn (MISA, M-Invoice) theo mã tra cứu" onClick={() => { setPdfAuto(false); setPdfOpen(true); }} type="button">
                    <FileArchive size={15} /> Tải PDF gốc hàng loạt
                  </button>
                )}
                {job.xmlCount > 0 && (
                  <button className="button button-secondary" onClick={() => void downloadGet(`/tax-portal/sync/${job.id}/xml`, 'Hoa_don_XML.zip').catch(async (e) => setError(await errorMessage(e, 'Không tải được XML.')))} type="button">
                    <ArrowDownToLine size={15} /> {job.xmlCount} file XML (.zip)
                  </button>
                )}
              </div>
            </div>
            {job.errors.length > 0 && <div className="warning-banner mx-5 mb-4">{job.errors.length} hóa đơn không lấy được chi tiết / XML: {job.errors.slice(0, 3).join(' · ')}{job.errors.length > 3 ? '…' : ''}</div>}
            {(() => {
              const results = (
                <>
            <div className="px-5 pb-3">
              <SearchInput className="w-full sm:w-[28rem]" value={query} onChange={setQuery} placeholder="Tìm số HĐ, ký hiệu, MST, người bán / mua, tên hàng hóa, số tiền…" suggestFrom={searchSuggestions} count={shownInvoices.length} total={job.invoices.length} />
              <ExcelFilterStatus state={excel} shown={shownInvoices.length} total={searchedInvoices.length} />
            </div>
            <div className="table-scroll">
              <SheetTable sheet="portal-invoices" className="transaction-table">
                <thead>
                  <tr><th>Loại</th><th>Ký hiệu</th><th>Số</th><th>Ngày lập</th><th>Người bán</th><th>Người mua</th><th className="text-right">Chưa thuế</th><th className="text-right">Thuế</th><th className="text-right">Tổng</th><th>Trạng thái</th><th>Dòng hàng</th><th>Kiểm tra ngày</th></tr>
                  <tr>
                    {['kind', 'series', 'number', 'date', 'seller', 'buyer', 'before', 'vat', 'total', 'status', 'lines', 'dates'].map((name) => (
                      <ExcelFilterCell key={name} name={name} rows={searchedInvoices} state={excel} />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownInvoices.slice(0, 1000).map((invoice) => {
                    const key = `${invoice.kind}-${invoice.sellerTaxCode}-${invoice.khmshdon}${invoice.khhdon}-${invoice.shdon}`;

                    return (
                    <Fragment key={key}>
                    <tr className="cursor-pointer hover:bg-teal-50/60" onClick={() => setSelected(invoice)} title="Bấm để xem hóa đơn">
                      <td className="whitespace-nowrap"><Eye size={13} className="mr-1 inline text-teal-700" />{invoice.kind === 'purchase' ? 'Mua vào' : 'Bán ra'}</td>
                      <td>{invoice.khmshdon}{invoice.khhdon}</td>
                      <td>{invoice.shdon}</td>
                      <td className="whitespace-nowrap">{invoice.issueDate}</td>
                      <td className="max-w-64"><ExpandableText text={invoice.sellerName} lines={2} /><div className="muted text-[11px]">{invoice.sellerTaxCode}</div></td>
                      <td className="max-w-64"><ExpandableText text={invoice.buyerName} lines={2} /><div className="muted text-[11px]">{invoice.buyerTaxCode}</div></td>
                      <td className="text-right">{formatMoney(invoice.amountBeforeTax)}</td>
                      <td className="text-right">{formatMoney(invoice.vatAmount)}</td>
                      <td className="text-right font-semibold">{formatMoney(invoice.totalAmount)}</td>
                      <td><span className={`badge ${(invoice.status || 1) === 1 ? 'badge-ok' : invoice.status === 6 ? 'badge-error' : 'badge-warn'}`}>{STATUS_LABELS[invoice.status || 1] || invoice.status}</span></td>
                      <td>{invoice.detailError ? <span className="text-amber-700" title={invoice.detailError}>{invoice.detailError}</span> : invoice.lines.length}</td>
                      <td className="text-[11px] text-amber-700">{invoice.dateWarnings.join('; ')}</td>
                    </tr>
                    </Fragment>
                    );
                  })}
                </tbody>
              </SheetTable>
            </div>
            {shownInvoices.length > 1000 && <div className="table-footer">Hiện 1.000 hóa đơn đầu — gõ tìm để thu hẹp, hoặc tải Bảng kê Excel để xem đủ.</div>}
            {query.trim() && !shownInvoices.length && <div className="table-footer">Không có hóa đơn nào khớp "{query}".</div>}
                </>
              );
              if (!voucherOpen) return results;
              const tabs = [{ id: 'results' as const, label: 'Kết quả' }, ...(summary.purchase.count > 0 ? [{ id: 'purchase' as const, label: 'Mua vào' }] : []), ...(summary.sold.count > 0 ? [{ id: 'sold' as const, label: 'Bán ra' }] : [])];
              return (
                <>
                  <div className="flex items-center justify-between gap-3 px-5 pb-3">
                    <div className="tab-switch pill-tabs" role="tablist">
                      {tabs.map((item) => <button key={item.id} role="tab" aria-selected={voucherTab === item.id} className={voucherTab === item.id ? 'tab-active' : ''} onClick={() => setVoucherTab(item.id)} type="button">{item.label}</button>)}
                    </div>
                    <button className="icon-button" onClick={() => setVoucherOpen(false)} aria-label="Đóng" type="button"><X size={18} /></button>
                  </div>
                  <div hidden={voucherTab !== 'results'}>{results}</div>
                  {summary.purchase.count > 0 && <div hidden={voucherTab !== 'purchase'}><PurchaseVoucherPanel key={job.id} jobId={job.id} count={summary.purchase.count} companyId={voucherCompany} /></div>}
                  {summary.sold.count > 0 && <div hidden={voucherTab !== 'sold'}><SalesVoucherPanel key={job.id} jobId={job.id} count={summary.sold.count} companyId={voucherCompany} /></div>}
                </>
              );
            })()}
          </section>
        )}
        {job && !job.invoices.length && <div className="notice-banner">File không có hóa đơn nào.</div>}
      </div>
      {selected && <InvoiceDetailModal invoice={selected} onClose={() => setSelected(null)} />}
      {pdfOpen && job && <PdfBatchPanel invoices={pdfAuto && pdfInvoices ? pdfInvoices : job.invoices} autoStart={pdfAuto} onClose={() => { setPdfOpen(false); setPdfAuto(false); setPdfInvoices(null); }} />}
    </main>
  );
}

const BOX_TEXT: Record<Kind, { title: string; hint: string; tone: string }> = {
  purchase: { title: 'Hóa đơn MUA VÀO', hint: 'File tải ở mục "Tra cứu hóa đơn điện tử mua vào"', tone: 'drop-box-purchase' },
  sold: { title: 'Hóa đơn BÁN RA', hint: 'File tải ở mục "Tra cứu hóa đơn điện tử bán ra"', tone: 'drop-box-sold' },
};

/** Một ô kéo thả: mọi file đưa vào ô này đều được tính là đúng loại của ô (không tự đoán theo MST). */
function DropBox({ kind, files, busy, onAdd, onRemove }: { kind: Kind; files: File[]; busy: boolean; onAdd: (files: File[]) => void; onRemove: (index: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const text = BOX_TEXT[kind];
  return (
    <div
      className={`card drop-box ${text.tone} ${dragging ? 'drop-box-active' : ''}`}
      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => { event.preventDefault(); setDragging(false); if (!busy) onAdd(Array.from(event.dataTransfer.files)); }}
    >
      <div className="flex flex-col items-center gap-1.5 py-3 text-center">
        <UploadCloud size={30} />
        <div className="text-base font-bold">{text.title}</div>
        <div className="muted text-xs">{text.hint}</div>
        <div className="text-sm text-slate-700">Kéo thả file <b>.zip / .xml</b> của tiện ích và file <b>DANH SÁCH HÓA ĐƠN .xlsx</b> vào đây</div>
        <button className="button button-secondary mt-1" disabled={busy} onClick={() => inputRef.current?.click()} type="button"><FileArchive size={15} /> Chọn file</button>
        <input ref={inputRef} type="file" accept=".zip,.xml,.xlsx,.xls" multiple hidden onChange={(event) => { onAdd(Array.from(event.target.files || [])); event.target.value = ''; }} />
      </div>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-slate-200 pt-2 text-sm">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2">
              <span className="truncate" title={file.name}>{/\.xlsx?$/i.test(file.name) ? '📋' : '🗂️'} {file.name}</span>
              <button className="icon-button" disabled={busy} onClick={() => onRemove(index)} title="Bỏ file này" type="button"><X size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
