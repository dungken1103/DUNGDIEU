import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Ban, Banknote, Check, CheckCheck, Columns3, FileSpreadsheet, FolderOpen, ListChecks, RefreshCw, RotateCcw, Unlink, Upload, X } from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { DateInput } from '../common/DateInput';
import { Pager } from '../common/Pager';
import { SearchInput } from '../common/SearchInput';
import { SearchSelect } from '../common/SearchSelect';
import { SheetTable } from '../common/SheetTable';
import { sessionTitle, type SessionSummary } from '../statement/SessionsPanel';
import { api, errorMessage, prepareFile, saveObjectUrl } from '../../lib/core/api';
import { formatMoney, matchesSearch } from '../../lib/core/text';
import type { Rows } from '../../lib/compare/compare';
import { DEFAULT_OPTIONS, internalReason, markCash, saleStatuses, type Decision, type Link, type MatchResult, type Receipt, type Sale, type SaleState } from '../../lib/debt/debtMatch';
import { dateRange, isoDate, mergeByKey, receiptsFromSession, salesFromPortal, shiftIso, stillFor, vnDate, yearGaps, yearsBetween, type PortalSale } from '../../lib/debt/sources';
import { readReceiptSheet, readSaleBook, type FileKind, type SheetForm } from '../../lib/debt/sheetForm';
import { useDebtMatch } from '../../lib/debt/useDebtMatch';
import { openInvoiceSession } from '../../lib/invoice/invoiceSessions';
import { confirmDialog } from '../../lib/ui/confirm';
import type { Company, CompanySummary, Transaction } from '../../types/transaction';
import { FormPanel } from './FormPanel';
import { SalePicker } from './SalePicker';

/** `file`: giữ để mở lại bảng chọn cột. */
interface ReceiptSource { id: string; label: string; receipts: Receipt[]; file?: File }
interface SaleFile { id: string; label: string; sales: Sale[]; cancelled: number; file: File }
/** File chưa nhận ra cột, chờ người dùng chỉ cột. */
interface Unread { file: File; kind: FileKind }
/** sample = file mẫu, chỉ để lập mẫu. */
interface Mapping extends Unread { sheets: { name: string; rows: Rows }[]; sample?: boolean }
/** Hóa đơn của một năm lấy từ phiên đồng bộ; null = công ty chưa có phiên năm đó. */
type YearInvoices = Record<number, PortalSale[] | null>;
type ReceiptState = 'sure' | 'review' | 'manual' | 'none' | 'skip';
interface ReceiptRow { receipt: Receipt; state: ReceiptState; why: string; sales: Sale[]; decided: boolean; inPeriod: boolean }
interface SaleRow { sale: Sale; state: SaleState; paid: number; reduced: number; left: number; receipts: Receipt[]; inPeriod: boolean }
/** Lựa chọn tay của người dùng, nhớ theo công ty trên máy này. */
interface Choices { decisions: Record<string, Decision>; cash: Record<string, boolean> }

const RECEIPT_STATES: [ReceiptState, string, string][] = [
  ['sure', 'Chắc', 'badge-ok'], ['review', 'Cần xem lại', 'badge-warn'], ['manual', 'Đã chọn tay', 'badge-info'], ['none', 'Chưa ghép', 'badge-error'], ['skip', 'Không phải tiền bán hàng', 'badge-neutral'],
];
const SALE_STATES: [SaleState, string, string][] = [
  ['paid', 'Đã thu', 'badge-ok'], ['partial', 'Thu một phần', 'badge-info'], ['review', 'Cần xem lại', 'badge-warn'],
  ['unpaid', 'Chưa thấy thu qua ngân hàng', 'badge-error'], ['cash', 'Đã thu tiền mặt', 'badge-info'], ['adjust', 'Điều chỉnh giảm', 'badge-neutral'],
];
const labelOf = <T extends string>(list: [T, string, string][], state: T) => list.find(([id]) => id === state)!;
const PAGE_SIZES = [50, 100, 200];
const SYNC_HASH = '#/dong-bo-hoa-don';
const PAGE_HASH = '#/doi-soat-cong-no';
/** Hóa đơn hay lập sau ngày thu vài ngày: cần có hóa đơn tới sau cuối kỳ chừng này ngày. */
const AFTER_PERIOD = 10;
const COMPANY_KEY = 'soSach.debt.company';
const choicesKey = (companyId: string) => `soSach.debt.choices.${companyId}`;
const NO_CHOICES: Choices = { decisions: {}, cash: {} };
const NO_RESULT: MatchResult = { links: [], unsearched: new Set() };
const NO_SALES: Sale[] = [];

const readStored = <T,>(key: string, fallback: T): T => {
  try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) || '{}') } as T; } catch { return fallback; }
};
const todayIso = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
const count = (value: number) => value.toLocaleString('vi-VN');
const total = <T,>(items: T[], pick: (item: T) => number) => items.reduce((sum, item) => sum + pick(item), 0);
const parseFile = async (file: File) => {
  const form = new FormData();
  form.append('file', file);
  return (await api.post<{ sheets: { name: string; rows: Rows }[] }>('/compare/parse', form)).data.sheets;
};

/** Đối soát công nợ: tiền vào ngân hàng ghép với hóa đơn bán ra → hóa đơn nào đã thu, chưa thu; khoản thu nào của khách nào. */
export function DebtPage({ onHome }: { onHome: () => void }) {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [customers, setCustomers] = useState<Company['customers']>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [receiptSources, setReceiptSources] = useState<ReceiptSource[]>([]);
  const [saleFiles, setSaleFiles] = useState<SaleFile[]>([]);
  const [saleMode, setSaleMode] = useState<'none' | 'portal' | 'file'>('none');
  const [years, setYears] = useState<YearInvoices>({});
  /** null = theo ngày đầu – cuối của tiền vào. */
  const [chosenPeriod, setChosenPeriod] = useState<{ from: string; to: string } | null>(null);
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [choices, setChoices] = useState<Choices>(NO_CHOICES);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [storeError, setStoreError] = useState('');
  const [tab, setTab] = useState<'receipts' | 'sales'>('receipts');
  const [picking, setPicking] = useState<Receipt | null>(null);
  const [unread, setUnread] = useState<Unread[]>([]);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  /** Mẫu cột đã lưu + mẫu chỉ dùng lần này (đứng trước). */
  const forms = useRef<SheetForm[]>([]);
  const formsReady = useRef<Promise<void>>(Promise.resolve());
  const [savedForms, setSavedForms] = useState<SheetForm[]>([]);
  /** Mẫu của riêng công ty `id`; đổi công ty khi đang tải thì bỏ kết quả. */
  const loadForms = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const { data } = await api.get<SheetForm[]>(`/debt/forms/${id}`);
      if (companyRef.current !== id) return;
      forms.current = [...forms.current.filter((form) => !form.id), ...data];
      setSavedForms(data);
    } catch { /* Không lấy được mẫu đã lưu: vẫn tự nhận cột như thường. */ }
  }, []);

  // ---------- Công ty ----------
  const companySeq = useRef(0);
  const loadCompany = useCallback(async (id: string) => {
    const seq = ++companySeq.current;
    setCustomers([]);
    if (!id) return;
    try {
      const { data } = await api.get<Company>(`/companies/${id}`);
      if (seq === companySeq.current) setCustomers(data.customers || []);
    } catch (requestError) {
      if (seq === companySeq.current) setError(await errorMessage(requestError, 'Không tải được danh mục khách hàng (mã khách sẽ để trống).'));
    }
  }, []);
  const loadSessions = useCallback(async () => {
    try {
      setSessions((await api.get<SessionSummary[]>('/sessions?limit=200')).data);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được danh sách phiên sao kê đã lưu.'));
    }
  }, []);
  useEffect(() => {
    void loadSessions();
    api.get<CompanySummary[]>('/companies').then(({ data }) => {
      setCompanies(data);
      const saved = localStorage.getItem(COMPANY_KEY) || '';
      if (data.some((company) => company.id === saved)) {
        setCompanyId(saved);
        setChoices(readStored(choicesKey(saved), NO_CHOICES));
        void loadCompany(saved);
      }
    }).catch(async (requestError) => setError(await errorMessage(requestError, 'Không tải được danh sách công ty.')));
  }, [loadCompany, loadSessions]);

  const saveChoices = (next: Choices, id = companyId) => {
    setChoices(next);
    if (!id) return;
    try {
      localStorage.setItem(choicesKey(id), JSON.stringify(next));
      setStoreError('');
    } catch {
      setStoreError('Bộ nhớ trình duyệt đã đầy: các lựa chọn vừa rồi sẽ mất khi tải lại trang. Hãy tải Excel để giữ kết quả.');
    }
  };

  const chooseCompany = async (id: string) => {
    const hasData = receiptSources.length > 0 || saleMode !== 'none';
    // Từ "chưa chọn" sang một công ty: giữ dữ liệu đang có (người dùng nạp file trước rồi mới chọn công ty).
    if (companyId && hasData && !(await confirmDialog({ title: 'Đổi công ty', message: 'Đổi công ty sẽ bỏ dữ liệu đang nạp trên trang (các lựa chọn tay của công ty cũ vẫn được nhớ).', confirmText: 'Đổi công ty' }))) return;
    setError('');
    if (companyId) {
      setReceiptSources([]);
      setUnread([]);
      setSaleFiles([]);
      setSaleMode('none');
      setChosenPeriod(null);
      setChoices(id ? readStored(choicesKey(id), NO_CHOICES) : NO_CHOICES);
    } else if (id) {
      const saved = readStored(choicesKey(id), NO_CHOICES);
      saveChoices({ decisions: { ...saved.decisions, ...choices.decisions }, cash: { ...saved.cash, ...choices.cash } }, id);
    }
    // Bỏ mẫu của công ty cũ; mẫu dùng tạm khi chưa chọn công ty thì giữ cho dữ liệu đang có.
    forms.current = companyId ? [] : forms.current.filter((form) => !form.id);
    setSavedForms([]);
    setMapping(null);
    setYears({});
    setCompanyId(id);
    localStorage.setItem(COMPANY_KEY, id);
    void loadCompany(id);
  };

  // Mẫu cột đi theo công ty đang chọn.
  useEffect(() => { formsReady.current = loadForms(companyId); }, [companyId, loadForms]);

  // ---------- Tiền vào ----------
  const merged = useMemo(() => mergeByKey(receiptSources.map((source) => source.receipts)), [receiptSources]);
  const companyName = companies.find((company) => company.id === companyId)?.name || '';
  // Sao kê không ghi chủ tài khoản thì nhận tiền công ty tự chuyển theo tên công ty đang chọn.
  const receipts = useMemo(() => merged.items.map((receipt) => {
    const skip = receipt.skip || internalReason(receipt.description, companyName);
    return skip === receipt.skip ? receipt : { ...receipt, skip };
  }), [merged, companyName]);
  const period = useMemo(() => chosenPeriod || dateRange(receipts), [chosenPeriod, receipts]);
  const validPeriod = !!period?.from && !!period.to && period.from <= period.to;

  const addSession = async (session: SessionSummary) => {
    const company = companyId;
    setBusy('session');
    setError('');
    try {
      const { data } = await api.get<{ data: { transactions?: Transaction[] } }>(`/sessions/${session.id}`);
      const found = receiptsFromSession(data.data.transactions || []);
      if (!stillFor(company, companyRef.current)) return;
      if (!found.length) setError(`Phiên "${sessionTitle(session)}" không có dòng tiền vào nào.`);
      else setReceiptSources((current) => [...current.filter((item) => item.id !== session.id), { id: session.id, label: sessionTitle(session), receipts: found }]);
    } catch (requestError) {
      if (stillFor(company, companyRef.current)) setError(await errorMessage(requestError, 'Không mở được phiên sao kê.'));
    } finally {
      setBusy('');
    }
  };
  const companyRef = useRef(companyId);
  companyRef.current = companyId;

  const readFiles = async (files: File[], kind: FileKind) => {
    if (!files.length) return;
    const company = companyId;
    setBusy(`file-${kind}`);
    setError('');
    const failed: string[] = [];
    const unknown: File[] = [];
    await formsReady.current;
    const ownName = companies.find((item) => item.id === company)?.name || '';
    /** File thả nhầm mục: sao kê ở mục hóa đơn, hoặc file bán hàng ở mục tiền vào. */
    const misplaced: string[] = [];
    const receiptFiles: ReceiptSource[] = [];
    const sales: SaleFile[] = [];
    for (const file of files) {
      try {
        const sheets = await parseFile(file);
        const id = `file:${file.name}`;
        if (kind === 'receipts') {
          const found = mergeByKey(sheets.flatMap((sheet) => { const list = readReceiptSheet(sheet.rows, forms.current, ownName); return list?.length ? [list] : []; })).items;
          if (found.length) receiptFiles.push({ id, label: file.name, receipts: found, file });
          else if (readSaleBook(sheets, forms.current)) misplaced.push(file.name);
          else unknown.push(file);
        } else {
          const found = readSaleBook(sheets, forms.current);
          if (found) sales.push({ id, label: file.name, ...found, file });
          else if (sheets.some((sheet) => readReceiptSheet(sheet.rows, forms.current)?.length)) misplaced.push(file.name);
          else unknown.push(file);
        }
      } catch (requestError) {
        failed.push(`${file.name}: ${await errorMessage(requestError, 'Không đọc được tệp.')}`);
      }
    }
    setBusy('');
    // Đổi công ty trong lúc đang đọc → file là của công ty cũ, không đưa vào trang của công ty mới.
    if (!stillFor(company, companyRef.current)) {
      setError(`Đã đổi công ty khi đang đọc file nên không dùng: ${files.map((file) => file.name).join(', ')}. Nếu file là của công ty đang chọn thì chọn lại file.`);
      return;
    }
    // Nạp lại file cùng tên = thay bản cũ của file đó.
    if (receiptFiles.length) setReceiptSources((current) => [...current.filter((item) => !receiptFiles.some((next) => next.id === item.id)), ...receiptFiles]);
    if (sales.length) {
      setSaleFiles((current) => [...current.filter((item) => !sales.some((next) => next.id === item.id)), ...sales]);
      setSaleMode('file');
    }
    if (misplaced.length) {
      const names = misplaced.slice(0, 3).join(', ') + (misplaced.length > 3 ? ` và ${misplaced.length - 3} file khác` : '');
      failed.unshift(kind === 'sales'
        ? `Chọn nhầm mục: ${names} là sao kê / file thu tiền. Hãy chọn lại ở mục 2 "Tiền vào ngân hàng".`
        : `Chọn nhầm mục: ${names} là danh sách bán hàng. Hãy chọn lại ở mục 3 "Hóa đơn bán ra".`);
    }
    if (failed.length) setError(failed.join(' · '));
    const names = new Set(files.map((file) => file.name));
    if (unknown.length) {
      // File nạp lại mà nay không đọc được (vừa xóa mẫu): bỏ số liệu cũ của file đó.
      const gone = new Set(unknown.map((file) => `file:${file.name}`));
      if (kind === 'receipts') setReceiptSources((current) => current.filter((item) => !gone.has(item.id)));
      else setSaleFiles((current) => current.filter((item) => !gone.has(item.id)));
    }
    setUnread((current) => [...current.filter((item) => item.kind !== kind || !names.has(item.file.name)), ...unknown.map((file) => ({ file, kind }))]);
  };
  const openMapping = async ({ file, kind }: Unread, sample = false) => {
    const company = companyId;
    setBusy('mapping');
    setError('');
    try {
      const [sheets] = await Promise.all([parseFile(file), loadForms(company)]);
      if (stillFor(company, companyRef.current)) setMapping({ file, kind, sheets, sample });
    } catch (requestError) {
      setError(`${file.name}: ${await errorMessage(requestError, 'Không đọc được tệp. Nếu file đã sửa hoặc dời chỗ thì chọn lại file.')}`);
    } finally {
      setBusy('');
    }
  };
  /** Đọc lại file vừa chỉ cột, cùng các file đang chờ (thường là cùng một ngân hàng). */
  const applyForm = ({ file, kind, sample }: Mapping, form: SheetForm | null, removed?: SheetForm) => {
    forms.current = [...(form ? [form] : []), ...forms.current.filter((item) => item.id !== removed?.id || !removed)
      .filter((item) => !form || item.kind !== form.kind || item.headers !== form.headers)];
    setSavedForms(forms.current.filter((item) => item.id));
    setMapping(null);
    const pending = unread.filter((item) => item.kind === kind && (sample || item.file.name !== file.name)).map((item) => item.file);
    void readFiles(sample ? pending : [file, ...pending], kind);
  };
  const removeForm = async (form: SheetForm) => {
    if (!(await confirmDialog({ title: 'Xóa mẫu đã lưu', message: `Xóa mẫu "${form.sampleName || 'không tên'}"? File kiểu này lần sau sẽ phải đọc mẫu lại, với mọi người làm công ty này.`, confirmText: 'Xóa mẫu' }))) return;
    try {
      await api.delete(`/debt/forms/${companyId}/${form.id}`);
      forms.current = forms.current.filter((item) => item.id !== form.id);
      setSavedForms((current) => current.filter((item) => item.id !== form.id));
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xóa được mẫu.'));
    }
  };
  /** Đưa file mẫu lên + các mẫu đã lưu của mục này. */
  const templates = (kind: FileKind) => {
    const list = savedForms.filter((form) => form.kind === kind);
    return (
      <div className="mt-3 text-sm" data-testid={`debt-templates-${kind}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className={`button button-secondary cursor-pointer ${busy || !companyId ? 'pointer-events-none opacity-50' : ''}`} title="Đưa một file Excel mẫu lên: chương trình tự đọc ra các cột, lưu lại để các file cùng kiểu tự đọc">
            {busy === 'mapping' ? <span className="spinner spinner-dark" /> : <FileSpreadsheet size={15} />} Tải file mẫu lên
            <input type="file" accept=".xlsx,.xls,.csv" className="sr-only" disabled={!!busy || !companyId} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void openMapping({ file, kind }, true); }} />
          </label>
          <span className="muted text-xs">{companyId ? 'Mỗi công ty có mẫu riêng: lưu một lần, các file sau cùng kiểu của công ty này tự đọc.' : 'Chọn công ty ở bước 1 để tải file mẫu của công ty đó.'}</span>
        </div>
        {list.length > 0 && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs font-semibold text-slate-700">Mẫu đã lưu của công ty này ({count(list.length)})</summary>
            <ul className="mt-1 divide-y divide-slate-100">
              {list.map((form) => (
                <li key={form.id} className="flex items-center gap-2 py-1">
                  <span className="min-w-0 flex-1 truncate" title={form.sampleName}>{form.sampleName || 'Không tên'}</span>
                  <span className="muted shrink-0 text-xs">{form.updatedBy}{form.updatedAt ? `, ${new Date(form.updatedAt).toLocaleDateString('vi-VN')}` : ''}</span>
                  <button className="icon-button" title="Xóa mẫu này" onClick={() => void removeForm(form)} type="button"><X size={14} /></button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    );
  };
  const waiting = (kind: FileKind) => unread.filter((item) => item.kind === kind).map((item) => (
    <div key={item.file.name} className="warning-banner mt-2 flex flex-wrap items-center gap-2" data-testid="debt-unread">
      <span className="min-w-0 flex-1 break-words"><b>{item.file.name}</b>: kiểu file mới. Bấm Đọc mẫu để chương trình tìm các cột, lần sau file cùng kiểu tự đọc.</span>
      <button className="button button-secondary" disabled={!!busy} onClick={() => void openMapping(item)} type="button">{busy === 'mapping' ? <span className="spinner spinner-dark" /> : <FileSpreadsheet size={15} />} Đọc mẫu</button>
      <button className="icon-button" title="Bỏ file này" onClick={() => setUnread((current) => current.filter((other) => other !== item))} type="button"><X size={14} /></button>
    </div>
  ));

  // ---------- Hóa đơn bán ra ----------
  const need = validPeriod ? { from: shiftIso(period!.from, -options.before), to: shiftIso(period!.to, options.after) } : null;
  const needYears = need ? yearsBetween(need.from, need.to < todayIso() ? need.to : [todayIso(), period!.to].sort()[1]) : [];
  const needKey = needYears.join(',');
  const loadYears = useCallback(async (company: string, list: number[]) => {
    if (!company || !list.length) return;
    setBusy('portal');
    setError('');
    try {
      for (const year of list) {
        const { job } = await openInvoiceSession<{ invoices: PortalSale[] }>(company, year);
        if (companyRef.current !== company) return;
        // Chỉ giữ hóa đơn bán ra: phiên cả năm kèm chi tiết hàng hóa có thể rất nặng.
        const sold = job ? job.invoices.filter((invoice) => invoice.kind === 'sold') : null;
        setYears((current) => ({ ...current, [year]: sold }));
      }
    } catch (requestError) {
      if (companyRef.current !== company) return;
      setSaleMode('none');
      setError(await errorMessage(requestError, 'Không mở được phiên hóa đơn của công ty.'));
    } finally {
      setBusy('');
    }
  }, []);
  const usePortal = () => { setSaleMode('portal'); void loadYears(companyId, needYears); };
  const gaps = useMemo(() => yearGaps(needKey.split(',').map(Number).filter(Boolean), years), [needKey, years]);
  // Đổi kỳ sang năm chưa mở → mở thêm phiên năm đó; đang bận việc khác thì chờ xong rồi mở (busy đổi là xét lại).
  useEffect(() => {
    if (saleMode === 'portal' && !busy && gaps.waiting.length) void loadYears(companyId, gaps.waiting);
  }, [saleMode, busy, gaps, companyId, loadYears]);

  // Sang trang Đồng bộ tải thêm rồi quay lại → lấy lại hóa đơn.
  const wentToSync = useRef(false);
  const refreshPortal = useRef<() => void>(() => undefined);
  refreshPortal.current = () => { if (saleMode === 'portal') void loadYears(companyId, needYears); };
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash !== PAGE_HASH) return;
      void loadSessions();
      if (wentToSync.current) { wentToSync.current = false; refreshPortal.current(); }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [loadSessions]);
  const goSync = () => {
    wentToSync.current = true;
    // Trang Đồng bộ mở sẵn đúng công ty + năm này.
    localStorage.setItem('soSach.invoiceSession', JSON.stringify({ companyId, year: Number(period?.to.slice(0, 4)) || new Date().getFullYear() }));
    window.location.hash = SYNC_HASH;
  };

  const portal = useMemo(() => {
    const lists = needKey.split(',').flatMap((year) => (years[Number(year)] ? [salesFromPortal(years[Number(year)]!, customers)] : []));
    return { sales: mergeByKey(lists.map((list) => list.sales)).items, cancelled: total(lists, (list) => list.cancelled), noAmount: total(lists, (list) => list.noAmount) };
  }, [years, needKey, customers]);
  const mergedFiles = useMemo(() => mergeByKey(saleFiles.map((file) => file.sales)), [saleFiles]);
  const allSales = saleMode === 'portal' ? portal.sales : saleMode === 'file' ? mergedFiles.items : NO_SALES;
  const cancelled = saleMode === 'portal' ? portal.cancelled : total(saleFiles, (file) => file.cancelled);
  const emptyYears = saleMode === 'portal' ? gaps.empty : [];
  const waitingYears = saleMode === 'portal' ? gaps.waiting : [];

  // ---------- Ghép ----------
  const sales = useMemo(() => markCash(allSales, choices.cash), [allSales, choices.cash]);
  const { result, pending, error: matchError } = useDebtMatch(receipts, allSales, options, choices.decisions, choices.cash);
  const { links, unsearched } = result || NO_RESULT;
  const { receiptRows, saleRows, linkOfSale, leftOfSale } = useMemo(() => {
    const [from, to] = validPeriod ? [period!.from, period!.to] : ['', ''];
    const inside = (date: string) => { const iso = isoDate(date); return !!from && iso >= from && iso <= to; };
    const { sales: statuses, surplus } = saleStatuses(receipts, sales, links);
    const linkOf = new Map(links.map((link) => [link.receipt, link]));
    const saleOf = new Map(sales.map((sale) => [sale.key, sale]));
    const receiptOf = new Map(receipts.map((receipt) => [receipt.key, receipt]));
    const amounts = new Set(sales.map((sale) => sale.amount));
    const describe = (receipt: Receipt, link?: Link): { state: ReceiptState; why: string } => {
      if (link) {
        const extra = surplus.get(link.receipt) || 0;
        return { state: link.level, why: extra > 0 ? `${link.why}, thu thừa ${formatMoney(extra)} ₫` : link.why };
      }
      const decision = choices.decisions[receipt.key];
      if (decision?.ignore) return { state: 'skip', why: 'Người dùng đánh dấu' };
      if (decision && !decision.sales.length) return { state: 'none', why: 'Người dùng bỏ ghép' };
      if (receipt.skip) return { state: 'skip', why: receipt.skip };
      if (unsearched.has(receipt.key)) return { state: 'none', why: 'Khách có nhiều hóa đơn / khoản thu nên chưa dò hết cách cộng, bấm Chọn hóa đơn để chọn tay' };
      return { state: 'none', why: amounts.has(receipt.amount) ? 'Hóa đơn cùng số tiền đã ghép khoản khác, đã thu tiền mặt hoặc quá xa ngày thu' : 'Không có hóa đơn nào đúng số tiền này' };
    };
    const byDate = <T extends { inPeriod: boolean }>(list: T[], date: (item: T) => string) => list
      .map((item, index) => ({ item, index, at: isoDate(date(item)) })).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.index - b.index)).map(({ item }) => item);
    const allReceipts = receipts.map((receipt): ReceiptRow => {
      const link = linkOf.get(receipt.key);
      return { receipt, ...describe(receipt, link), sales: (link?.sales || []).map((key) => saleOf.get(key)!), decided: receipt.key in choices.decisions, inPeriod: inside(receipt.date) };
    });
    const allRows = sales.map((sale): SaleRow => {
      const status = statuses.get(sale.key)!;
      const settled = status.state === 'cash' || status.state === 'adjust';
      const reduced = status.state === 'cash' ? 0 : status.reduced;
      return {
        sale, state: status.state, paid: status.state === 'cash' ? sale.amount : status.paid, reduced, left: settled ? 0 : sale.amount - status.paid - reduced,
        receipts: status.receipts.map((key) => receiptOf.get(key)!), inPeriod: inside(sale.date),
      };
    });
    return {
      // Dòng ngoài kỳ vẫn đem ghép, nhưng chỉ hiện khi dính tới dòng trong kỳ.
      receiptRows: byDate(allReceipts.filter((row) => row.inPeriod || row.sales.some((sale) => inside(sale.date))), (row) => row.receipt.date),
      saleRows: byDate(allRows.filter((row) => row.inPeriod || row.receipts.some((receipt) => inside(receipt.date))), (row) => row.sale.date),
      leftOfSale: new Map(allRows.map((row) => [row.sale.key, row.left])),
      linkOfSale: new Map(links.flatMap((link) => link.sales.map((key) => [key, link] as const))),
    };
  }, [receipts, sales, links, choices.decisions, period, validPeriod]);

  const decide = (entries: [string, Decision | null][]) => {
    const decisions = { ...choices.decisions };
    for (const [key, decision] of entries) { if (decision) decisions[key] = decision; else delete decisions[key]; }
    saveChoices({ ...choices, decisions });
  };
  const accept = (rows: ReceiptRow[]) => decide(rows.map((row) => [row.receipt.key, { sales: row.sales.map((sale) => sale.key) }]));
  const setCash = (sale: Sale, cash: boolean) => {
    const marks = { ...choices.cash };
    // Trùng với điều file bán hàng đã ghi thì không cần nhớ.
    if (!!allSales.find((item) => item.key === sale.key)?.cash === cash) delete marks[sale.key]; else marks[sale.key] = cash;
    saveChoices({ ...choices, cash: marks });
  };
  const acceptAll = async (rows: ReceiptRow[]) => {
    const ok = await confirmDialog({ title: 'Xác nhận các dòng cần xem lại', message: `Nhận ${count(rows.length)} khoản thu đang lọc (tổng ${formatMoney(total(rows, (row) => row.receipt.amount))} ₫) là ghép đúng?\nSau đó vẫn trả về tự ghép được từng dòng.`, confirmText: `Xác nhận ${count(rows.length)} dòng` });
    if (ok) accept(rows);
  };

  const loaded = receipts.length > 0 && sales.length > 0 && validPeriod;
  const ready = loaded && !!result;
  const listed = sessions.filter((session) => !companyId || session.companyId === companyId || !session.companyId);
  const lastSale = useMemo(() => dateRange(allSales)?.to || '', [allSales]);
  const wanted = validPeriod ? [shiftIso(period!.to, AFTER_PERIOD), todayIso()].sort()[0] : '';
  const short = loaded && lastSale < wanted;
  const decidedCount = Object.keys(choices.decisions).length + Object.keys(choices.cash).length;

  return (
    <main className="min-h-screen pb-12">
      <PageHeader title="Đối soát công nợ" onHome={onHome} />

      <div className="page-wide space-y-4 pt-4">
        {error && <div className="error-banner !mb-0 flex items-start justify-between gap-3"><span>{error}</span><button className="icon-button" title="Đóng thông báo" onClick={() => setError('')} type="button"><X size={14} /></button></div>}
        <section className="card">
          <h2 className="text-lg font-bold text-slate-900">1. Công ty và kỳ đối soát</h2>
          <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">
            <div>
              <span className="mb-1 block text-sm font-medium text-slate-600">Công ty</span>
              <SearchSelect className="w-full sm:w-[26rem]" value={companyId} onChange={(id) => void chooseCompany(id)} placeholder="Gõ để tìm công ty"
                options={[...(companyId ? [{ value: '', label: 'Bỏ chọn (chỉ dùng file Excel)' }] : []), ...companies.map((company) => ({ value: company.id, label: company.name, hint: company.taxCode }))]} />
            </div>
            <label className="block"><span className="mb-1 block text-sm font-medium text-slate-600">Từ ngày</span><DateInput className="text-input w-40" value={period?.from || ''} onChange={(from) => setChosenPeriod({ from, to: period?.to || '' })} /></label>
            <label className="block"><span className="mb-1 block text-sm font-medium text-slate-600">Đến ngày</span><DateInput className="text-input w-40" value={period?.to || ''} onChange={(to) => setChosenPeriod({ from: period?.from || '', to })} /></label>
            {chosenPeriod && <button className="link-button pb-2" onClick={() => setChosenPeriod(null)} type="button"><RotateCcw size={13} /> Theo ngày của tiền vào</button>}
            <details className="pb-2 text-sm text-slate-600">
              <summary className="cursor-pointer font-semibold text-teal-700">Khoảng ngày được ghép</summary>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                Hóa đơn lập trước ngày thu tối đa
                <input className="text-input w-20 text-right" type="number" min={0} max={730} value={options.before} aria-label="Số ngày hóa đơn lập trước ngày thu" onChange={(event) => setOptions({ ...options, before: Math.min(730, Math.max(0, Number(event.target.value) || 0)) })} /> ngày, lập sau tối đa
                <input className="text-input w-20 text-right" type="number" min={0} max={90} value={options.after} aria-label="Số ngày hóa đơn lập sau ngày thu" onChange={(event) => setOptions({ ...options, after: Math.min(90, Math.max(0, Number(event.target.value) || 0)) })} /> ngày
              </div>
            </details>
          </div>
          {chosenPeriod && !validPeriod && <p className="mt-2 text-sm font-medium text-amber-700">Kỳ chưa đúng: chọn đủ hai ngày, ngày đầu phải trước ngày cuối.</p>}
        </section>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="card" data-testid="debt-in">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">2. Tiền vào ngân hàng</h2>
              <FileButton label="Chọn file Excel" busy={busy === 'file-receipts'} disabled={!!busy} title="Sao kê Excel hoặc file thu tiền gửi xuất từ phần mềm kế toán" onFiles={(files) => void readFiles(files, 'receipts')} />
            </div>
            {templates('receipts')}
            {waiting('receipts')}
            {receiptSources.map((source, index) => (
              <SourceLine key={source.id} label={source.label} onColumns={source.file && !busy ? () => void openMapping({ file: source.file!, kind: 'receipts' }) : undefined} onRemove={() => setReceiptSources((current) => current.filter((item) => item.id !== source.id))}
                note={`${count(source.receipts.length)} khoản, ${formatMoney(total(source.receipts, (item) => item.amount))} ₫${merged.dropped[index] ? ` · đã bỏ ${count(merged.dropped[index])} dòng trùng với nguồn trên` : ''}`} />
            ))}
            <p className="mt-3 text-sm font-semibold text-slate-700">Phiên sao kê đã lưu của bạn{companyId ? '' : ' (chọn công ty để lọc)'}</p>
            {listed.length === 0 && <p className="muted mt-1 text-sm">Chưa có phiên nào của công ty này. Đọc sao kê ở trang "Sao kê ngân hàng", hoặc chọn file Excel.</p>}
            <ul className="mt-1 max-h-56 divide-y divide-slate-100 overflow-auto text-sm">
              {listed.map((session) => {
                const added = receiptSources.some((source) => source.id === session.id);
                return (
                  <li key={session.id} className="flex items-center gap-3 py-1.5">
                    <span className="min-w-0 flex-1"><span className="block truncate text-slate-800" title={sessionTitle(session)}>{sessionTitle(session)}</span>
                      <span className="muted text-xs">{count(session.transactionCount)} giao dịch · lưu {new Date(session.updatedAt).toLocaleDateString('vi-VN')}{companyId && !session.companyId ? ' · chưa gán công ty' : ''}</span></span>
                    <button className="button button-ghost shrink-0" disabled={!!busy} onClick={() => void addSession(session)} type="button">{added ? <><RefreshCw size={14} /> Lấy lại</> : <><FolderOpen size={14} /> Thêm</>}</button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="card" data-testid="debt-out">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">3. Hóa đơn bán ra</h2>
              <div className="flex flex-wrap gap-2">
                <button className={`button ${saleMode === 'none' && companyId ? 'button-primary' : 'button-secondary'}`} disabled={!!busy || !companyId || !needYears.length} onClick={usePortal} type="button"
                  title={!companyId ? 'Chọn công ty trước' : !needYears.length ? 'Nạp tiền vào hoặc chọn kỳ trước' : 'Lấy hóa đơn bán ra đã đồng bộ của công ty'}>
                  {busy === 'portal' ? <span className="spinner spinner-dark" /> : <RefreshCw size={15} />} {saleMode === 'portal' ? 'Lấy lại từ phiên đồng bộ' : 'Lấy từ phiên đồng bộ'}
                </button>
                <FileButton label="Chọn file Excel" busy={busy === 'file-sales'} disabled={!!busy} title="Danh sách bán hàng của phần mềm kế toán, bảng kê bán ra, danh sách hóa đơn tải từ cổng" onFiles={(files) => void readFiles(files, 'sales')} />
              </div>
            </div>
            {saleMode === 'none' && <p className="muted mt-2 text-sm">Dùng một trong hai nguồn: hóa đơn đã đồng bộ từ cổng thuế, hoặc file Excel danh sách bán hàng. {!companyId ? 'Muốn lấy hóa đơn đã đồng bộ thì chọn công ty ở bước 1.' : !needYears.length ? 'Nạp tiền vào (hoặc chọn kỳ) để biết cần hóa đơn năm nào.' : ''}</p>}
            {templates('sales')}
            {waiting('sales')}
            {saleMode === 'portal' && needYears.map((year) => (years[year] !== undefined && (
              <SourceLine key={year} label={`Phiên đồng bộ năm ${year}`} note={years[year] ? `${count(years[year]!.length)} hóa đơn bán ra` : 'chưa có phiên hóa đơn'} />
            )))}
            {waitingYears.length > 0 && <p className="mt-2 flex items-center gap-2 text-sm font-medium text-amber-700"><span className="spinner spinner-dark" /> Đang lấy hóa đơn năm {waitingYears.join(', ')}. Lấy xong kết quả bên dưới mới đủ.</p>}
            {saleMode === 'file' && saleFiles.map((file, index) => (
              <SourceLine key={file.id} label={file.label} onColumns={busy ? undefined : () => void openMapping({ file: file.file, kind: 'sales' })} note={`${count(file.sales.length)} hóa đơn, ${formatMoney(total(file.sales, (sale) => sale.amount))} ₫${mergedFiles.dropped[index] ? ` · đã bỏ ${count(mergedFiles.dropped[index])} hóa đơn trùng với file trên` : ''}`}
                onRemove={() => { const rest = saleFiles.filter((item) => item.id !== file.id); setSaleFiles(rest); if (!rest.length) setSaleMode('none'); }} />
            ))}
            {saleMode === 'portal' && saleFiles.length > 0 && <button className="link-button mt-2" onClick={() => setSaleMode('file')} type="button">Dùng lại {saleFiles.length} file Excel đã chọn thay cho phiên đồng bộ</button>}
            {(cancelled > 0 || (saleMode === 'portal' && portal.noAmount > 0)) && (
              <p className="muted mt-2 text-xs">{[cancelled > 0 && `Đã bỏ ${count(cancelled)} hóa đơn hủy / bị thay thế`, saleMode === 'portal' && portal.noAmount > 0 && `${count(portal.noAmount)} hóa đơn thiếu số tiền hoặc tỷ giá, chưa đưa vào`].filter(Boolean).join('; ')}.</p>
            )}
            {need && saleMode === 'portal' && busy !== 'portal' && !waitingYears.length && (emptyYears.length > 0 || !allSales.length || short) && (
              <div className="warning-banner mt-3">
                {!allSales.length ? 'Chưa có hóa đơn bán ra nào của công ty trong phiên đồng bộ.'
                  : short ? `Hóa đơn bán ra mới có đến ngày ${vnDate(lastSale)}. Khoản thu cuối kỳ hay có hóa đơn lập sau vài ngày, nên cần hóa đơn đến ${vnDate(wanted)}.`
                    : `Năm ${emptyYears.join(', ')} chưa có phiên hóa đơn: khoản trả cho hóa đơn cũ sẽ chưa ghép được.`}
                <div className="mt-1">Mở trang Đồng bộ hóa đơn, tab "Tải tổng hợp", tải <b>bán ra</b> từ <b>{vnDate(need.from)}</b> đến <b>{vnDate(need.to < todayIso() ? need.to : wanted)}</b>.</div>
                <button className="button button-secondary mt-2" onClick={goSync} type="button">Mở trang Đồng bộ hóa đơn</button>
              </div>
            )}
            {saleMode === 'file' && short && <div className="warning-banner mt-3">File bán hàng mới có đến ngày {vnDate(lastSale)}. Khoản thu cuối kỳ hay có hóa đơn lập sau vài ngày: nên thêm file có hóa đơn đến {vnDate(wanted)}.</div>}
          </section>
        </div>

        {loaded && matchError && <div className="error-banner !mb-0">Không ghép được: {matchError}. Tải lại trang rồi thử lại.</div>}
        {loaded && !ready && !matchError && <section className="card flex items-center gap-3 text-sm font-medium text-slate-700" role="status"><span className="spinner spinner-dark" /> Đang ghép {count(receipts.length)} khoản thu với {count(sales.length)} hóa đơn…</section>}
        {ready && <Totals receipts={receiptRows} sales={saleRows} />}
        {ready && (
          <section className="card overflow-hidden p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
              <div className="tab-switch pill-tabs" role="tablist">
                <button role="tab" aria-selected={tab === 'receipts'} className={tab === 'receipts' ? 'tab-active' : ''} onClick={() => setTab('receipts')} type="button">Theo khoản thu ({count(receiptRows.length)})</button>
                <button role="tab" aria-selected={tab === 'sales'} className={tab === 'sales' ? 'tab-active' : ''} onClick={() => setTab('sales')} type="button">Theo hóa đơn ({count(saleRows.length)})</button>
              </div>
              {pending && <span className="flex items-center gap-2 text-xs font-medium text-teal-700" role="status"><span className="spinner spinner-dark" /> Đang ghép lại các dòng khác…</span>}
              <p className="muted text-xs">{companyId ? `Lựa chọn tay của ${companyName || 'công ty'} chỉ nhớ trên máy này${decidedCount ? ` (${count(decidedCount)} lựa chọn)` : ''}.` : 'Chưa chọn công ty: lựa chọn tay sẽ mất khi tải lại trang.'}</p>
            </div>
            {storeError && <p className="px-4 pt-2 text-sm font-medium text-amber-700">{storeError}</p>}
            {/* Giữ cả hai bảng để đổi tab không mất ô tìm / bộ lọc đang dùng. */}
            <div hidden={tab !== 'receipts'}>
              <ReceiptTable rows={receiptRows} onAccept={(row) => accept([row])} onAcceptAll={(rows) => void acceptAll(rows)} onPick={setPicking}
                onIgnore={(receipt) => decide([[receipt.key, { sales: [], ignore: true }]])} onUnlink={(receipt) => decide([[receipt.key, { sales: [] }]])} onReset={(receipt) => decide([[receipt.key, null]])} />
            </div>
            <div hidden={tab !== 'sales'}><SaleTable rows={saleRows} onCash={setCash} /></div>
          </section>
        )}
        {!ready && receipts.length > 0 && !allSales.length && saleMode === 'none' && <p className="muted text-sm">Đã có tiền vào. Lấy thêm hóa đơn bán ra ở bước 3 để bắt đầu ghép.</p>}
      </div>

      {mapping && (
        <FormPanel fileName={mapping.file.name} sheets={mapping.sheets} kind={mapping.kind} forms={forms.current} company={companyName || ''} companyId={companyId} sample={mapping.sample}
          onUse={(form) => applyForm(mapping, form)} onDeleted={(form) => applyForm(mapping, null, form)} onClose={() => setMapping(null)} />
      )}

      {picking && (
        <SalePicker receipt={picking} sales={sales} initial={receiptRows.find((row) => row.receipt.key === picking.key)?.sales.map((sale) => sale.key) || []}
          noteOf={(sale) => {
            if (sale.cash) return { text: 'đã thu tiền mặt', hide: true };
            const link = linkOfSale.get(sale.key);
            if (!link || link.receipt === picking.key) return { text: '', hide: false };
            // Mới thu một phần thì vẫn cho hiện: khách có thể trả tiếp phần còn lại.
            const left = leftOfSale.get(sale.key) || 0;
            if (left > 0 && left < sale.amount) return { text: `mới thu một phần, còn ${formatMoney(left)} ₫`, hide: false };
            return { text: link.level === 'review' ? 'đang gợi ý cho khoản khác' : 'đã ghép khoản khác', hide: true };
          }}
          onClose={() => setPicking(null)} onSave={(keys) => { decide([[picking.key, { sales: keys }]]); setPicking(null); }} />
      )}
    </main>
  );
}

function FileButton({ label, title, busy, disabled, onFiles }: { label: string; title: string; busy: boolean; disabled: boolean; onFiles: (files: File[]) => void }) {
  return (
    <label className={`button button-secondary cursor-pointer ${disabled ? 'pointer-events-none opacity-50' : ''}`} title={title}>
      {busy ? <span className="spinner spinner-dark" /> : <Upload size={15} />} {label}
      <input type="file" multiple accept=".xlsx,.xls,.csv" className="sr-only" disabled={disabled} onChange={(event) => { onFiles(Array.from(event.target.files || [])); event.target.value = ''; }} />
    </label>
  );
}

/** Bảng cả năm hàng chục nghìn dòng tạo file mất hàng chục giây: nút phải cho thấy đang làm, lỗi báo ngay cạnh nút. */
function DownloadButton({ rows, onDownload }: { rows: number; onDownload: () => Promise<{ url: string; name: string }> }) {
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ url: string; name: string; rows: number } | null>(null);
  const [failed, setFailed] = useState('');
  const run = async () => {
    setBusy(true);
    setFailed('');
    setFile(null);
    try {
      const made = await onDownload();
      setFile({ ...made, rows });
      saveObjectUrl(made.url, made.name);
    } catch (requestError) {
      setFailed(await errorMessage(requestError, 'Không tải được file Excel.'));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  return (
    <div className="flex flex-col items-end gap-1">
      <button className="button button-primary" disabled={!rows || busy} onClick={() => void run()} type="button">
        {busy ? <span className="spinner" /> : <ArrowDownToLine size={15} />} {busy ? `Đang tạo file ${count(rows)} dòng…` : `Tải Excel (${count(rows)})`}
      </button>
      {busy && rows > 5000 && <small className="text-slate-600">Bảng lớn, có thể mất nửa phút.</small>}
      {/* Tạo file lâu quá 5 giây thì Chrome coi là trang tự tải và có thể chặn mà không báo cho trang → luôn để sẵn nút lưu. */}
      {file && <small className="text-right text-slate-600">Đã tạo xong file {count(file.rows)} dòng. Chưa thấy trong mục Tải xuống? <a className="font-semibold text-teal-700 underline" href={file.url} download={file.name}>Bấm để lưu file</a></small>}
      {failed && <small className="font-medium text-rose-700" role="alert">{failed}</small>}
    </div>
  );
}

function SourceLine({ label, note, onRemove, onColumns }: { label: string; note: string; onRemove?: () => void; onColumns?: () => void }) {
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm">
      <Check size={15} className="shrink-0 text-teal-700" />
      <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-slate-800" title={label}>{label}</span><span className="text-xs text-slate-600">{note}</span></span>
      {onColumns && <button className="link-button shrink-0" title="Xem file này đang đọc cột nào, sửa nếu sai" onClick={onColumns} type="button"><Columns3 size={14} /> Cột</button>}
      {onRemove && <button className="icon-button" title="Bỏ nguồn này" onClick={onRemove} type="button"><X size={14} /></button>}
    </div>
  );
}

/** Ô tổng: chỉ cộng dòng trong kỳ. */
function Totals({ receipts, sales }: { receipts: ReceiptRow[]; sales: SaleRow[] }) {
  const incoming = receipts.filter((row) => row.inPeriod);
  const minus = sales.filter((row) => row.inPeriod && row.state === 'adjust');
  const issued = sales.filter((row) => row.inPeriod && row.state !== 'adjust');
  const inState = (...states: ReceiptState[]) => incoming.filter((row) => states.includes(row.state));
  const card = (label: string, items: number, unit: string, amount: number, tone = '', note = '') => (
    <div className="stat-card bg-white" key={label}><span>{label}</span><strong className={`tabular-nums ${tone}`}>{formatMoney(amount)}</strong><small className="text-slate-500">{count(items)} {unit}{note}</small></div>
  );
  const money = (rows: ReceiptRow[]) => total(rows, (row) => row.receipt.amount);
  const [matched, review, none, skip] = [inState('sure', 'manual'), inState('review'), inState('none'), inState('skip')];
  const paid = issued.filter((row) => row.paid > 0);
  const cash = issued.filter((row) => row.state === 'cash');
  const unpaid = issued.filter((row) => row.left > 0 && row.state !== 'paid');
  // Tổng = đã thu + chưa thu + đã giảm trừ. Phần lệch rất ít mà người dùng đã nhận là thu đủ cũng nằm ở "đã giảm trừ".
  const cut = issued.map((row) => row.reduced + (row.state === 'paid' ? row.left : 0)).filter((value) => value > 0);
  const free = total(minus, (row) => -row.sale.amount - row.reduced);
  return (
    <div className={`grid grid-cols-1 gap-4 ${cut.length ? 'xl:grid-cols-2' : 'xl:grid-cols-[4fr_3fr]'}`} data-testid="debt-totals">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {card('Tổng thu trong kỳ', incoming.length, 'khoản', money(incoming), '', skip.length ? `, ${count(skip.length)} khoản không phải tiền hàng` : '')}
        {card('Đã ghép hóa đơn', matched.length, 'khoản', money(matched), 'text-teal-800')}
        {card('Cần xem lại', review.length, 'khoản', money(review), review.length ? 'text-amber-700' : '')}
        {card('Chưa ghép', none.length, 'khoản', money(none), none.length ? 'text-rose-700' : '')}
      </div>
      <div className={`grid gap-3 ${cut.length ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-3'}`}>
        {card('Tổng hóa đơn trong kỳ', issued.length, 'hóa đơn', total(issued, (row) => row.sale.amount), '', minus.length ? `, chưa kể ${count(minus.length)} điều chỉnh giảm ${formatMoney(total(minus, (row) => -row.sale.amount))} ₫${free > 0 ? ` (${free === total(minus, (row) => -row.sale.amount) ? '' : `${formatMoney(free)} ₫ `}chưa trừ vào hóa đơn nào)` : ''}` : '')}
        {card('Đã thu', paid.length, 'hóa đơn', total(paid, (row) => row.paid), 'text-teal-800', cash.length ? `, ${count(cash.length)} tiền mặt` : '')}
        {cut.length > 0 && card('Đã giảm trừ', cut.length, 'hóa đơn', total(cut, (value) => value), '', ', trừ điều chỉnh giảm hoặc lệch rất ít')}
        {card('Chưa thu', unpaid.length, 'hóa đơn', total(unpaid, (row) => row.left), unpaid.length ? 'text-rose-700' : '')}
      </div>
    </div>
  );
}

/** Lọc trạng thái + tìm + phân trang, dùng chung cho hai bảng. */
function useTable<Row, State extends string>(rows: Row[], stateOf: (row: Row) => State, values: (row: Row) => unknown[]) {
  const [filter, setFilter] = useState<State | 'all'>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const found = useMemo(() => (query.trim() ? rows.filter((row) => matchesSearch(query, ...values(row))) : rows), [rows, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (filter === 'all' ? found : found.filter((row) => stateOf(row) === filter)), [found, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, pages);
  return {
    filter, query, shown, found,
    pageRows: shown.slice((current - 1) * pageSize, current * pageSize),
    setFilter: (next: State | 'all') => { setFilter(next); setPage(1); },
    setQuery: (next: string) => { setQuery(next); setPage(1); },
    countOf: (state: State) => found.filter((row) => stateOf(row) === state).length,
    pager: shown.length > PAGE_SIZES[0] ? <div className="px-4"><Pager total={shown.length} page={current} pageSize={pageSize} onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} sizes={PAGE_SIZES} /></div> : null,
  };
}

function Filters<Row, State extends string>({ table, states, placeholder }: { table: ReturnType<typeof useTable<Row, State>>; states: [State, string, string][]; placeholder: string }) {
  return (
    <>
      <button className={`filter-chip ${table.filter === 'all' ? 'filter-chip-active' : ''}`} onClick={() => table.setFilter('all')} type="button">Tất cả ({count(table.found.length)})</button>
      {states.map(([id, label]) => {
        const items = table.countOf(id);
        return (items > 0 || table.filter === id) && <button key={id} className={`filter-chip ${table.filter === id ? 'filter-chip-active' : ''}`} onClick={() => table.setFilter(id)} type="button">{label} ({count(items)})</button>;
      })}
      <SearchInput className="w-64" value={table.query} onChange={table.setQuery} placeholder={placeholder} />
    </>
  );
}

const joined = (sales: Sale[], pick: (sale: Sale) => string) => [...new Set(sales.map(pick).filter(Boolean))].join(', ');
const numberOf = (sale: Sale) => sale.number || sale.voucher;
const OUTSIDE = 'Ngoài kỳ đang chọn, hiện vì ghép với dòng trong kỳ (không cộng vào ô tổng)';

function ReceiptTable({ rows, onAccept, onAcceptAll, onPick, onIgnore, onUnlink, onReset }: {
  rows: ReceiptRow[];
  onAccept: (row: ReceiptRow) => void;
  onAcceptAll: (rows: ReceiptRow[]) => void;
  onPick: (receipt: Receipt) => void;
  onIgnore: (receipt: Receipt) => void;
  /** Vẫn là tiền bán hàng nhưng không ghép với hóa đơn nào. */
  onUnlink: (receipt: Receipt) => void;
  onReset: (receipt: Receipt) => void;
}) {
  const table = useTable<ReceiptRow, ReceiptState>(rows, (row) => row.state, ({ receipt, sales }) => [
    receipt.date, receipt.voucher, receipt.amount, receipt.party, receipt.description, ...sales.flatMap((sale) => [sale.number, sale.series + sale.number, sale.code, sale.name, sale.taxCode]),
  ]);
  const review = table.shown.filter((row) => row.state === 'review');
  const download = async () => {
    const columns = [
      { key: 'date', header: 'Ngày thu', type: 'date', width: 12 }, { key: 'voucher', header: 'Số chứng từ', width: 20 }, { key: 'amount', header: 'Số tiền thu', type: 'number', width: 16 },
      { key: 'party', header: 'Người trả', width: 32 }, { key: 'description', header: 'Diễn giải', width: 60, wrap: true }, { key: 'numbers', header: 'Số hóa đơn', width: 18 },
      { key: 'saleDates', header: 'Ngày hóa đơn', width: 14 }, { key: 'saleAmount', header: 'Tiền hóa đơn', type: 'number', width: 16 }, { key: 'code', header: 'Mã khách', width: 14 },
      { key: 'name', header: 'Tên khách', width: 40 }, { key: 'state', header: 'Kết quả', width: 22 }, { key: 'why', header: 'Lý do', width: 50, wrap: true },
    ];
    const data = table.shown.map(({ receipt, sales, state, why }) => ({
      date: receipt.date, voucher: receipt.voucher, amount: receipt.amount, party: receipt.party, description: receipt.description,
      numbers: joined(sales, numberOf), saleDates: joined(sales, (sale) => sale.date), saleAmount: sales.length ? total(sales, (sale) => sale.amount) : null,
      code: joined(sales, (sale) => sale.code), name: joined(sales, (sale) => sale.name), state: labelOf(RECEIPT_STATES, state)[1], why,
    }));
    const fileName = 'Doi_soat_theo_khoan_thu.xlsx';
    return { url: await prepareFile('/export/rows', { rows: data, columns, sheetName: 'Theo khoản thu', fileName }), name: fileName };
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 p-4">
        <Filters table={table} states={RECEIPT_STATES} placeholder="Tìm tên, số tiền, số hóa đơn…" />
        <div className="ml-auto flex flex-wrap gap-2">
          {review.length > 0 && <button className="button button-secondary" onClick={() => onAcceptAll(review)} type="button"><CheckCheck size={15} /> Xác nhận {count(review.length)} dòng cần xem</button>}
          <DownloadButton rows={table.shown.length} onDownload={download} />
        </div>
      </div>
      <div className="table-scroll mx-3.5 mb-3.5 rounded-md border border-slate-300">
        <SheetTable sheet="debt-receipts" className="transaction-table">
          <thead><tr><th>Ngày</th><th>Số CT</th><th className="text-right">Số tiền</th><th>Người trả</th><th>Diễn giải</th><th>Số hóa đơn</th><th>Mã khách</th><th>Tên khách</th><th>Kết quả</th><th>Lý do</th><th>Chỉnh tay</th></tr></thead>
          <tbody>
            {table.pageRows.map((row) => {
              const { receipt, sales, state } = row;
              const [, label, tone] = labelOf(RECEIPT_STATES, state);
              return (
                <tr key={receipt.key} className={state === 'review' ? 'row-uncertain' : state === 'skip' ? 'row-excluded' : ''}>
                  <td className="whitespace-nowrap">{receipt.date}{!row.inPeriod && <div><span className="badge badge-neutral" title={OUTSIDE}>ngoài kỳ</span></div>}</td>
                  <td className="max-w-32 break-words">{receipt.voucher}</td>
                  <td className="whitespace-nowrap text-right font-semibold">{formatMoney(receipt.amount)}</td>
                  <td className="max-w-40">{receipt.party}</td>
                  <td className="max-w-64"><div className="truncate-2" title={receipt.description}>{receipt.description}</div></td>
                  <td className="max-w-40 font-medium" title={sales.map((sale) => `${sale.series} ${numberOf(sale)} ngày ${sale.date}: ${formatMoney(sale.amount)} ₫`).join('\n')}>{joined(sales, numberOf)}</td>
                  <td className="max-w-28 break-words">{joined(sales, (sale) => sale.code)}</td>
                  <td className="max-w-48">{joined(sales, (sale) => sale.name)}</td>
                  <td><span className={`badge ${tone}`}>{label}</span></td>
                  <td className="min-w-40 max-w-56 text-xs text-slate-600">{row.why}</td>
                  <td className="whitespace-nowrap">
                    <div className="flex flex-col items-start gap-1">
                      {state === 'review' && <button className="link-button" onClick={() => onAccept(row)} type="button"><Check size={13} /> Đúng</button>}
                      <div className="flex gap-3">
                        <button className="link-button" onClick={() => onPick(receipt)} type="button"><ListChecks size={13} /> {sales.length ? 'Chọn hóa đơn khác' : 'Chọn hóa đơn'}</button>
                        {sales.length > 0 && <button className="link-button" title="Vẫn là tiền bán hàng nhưng không ghép với hóa đơn nào" onClick={() => onUnlink(receipt)} type="button"><Unlink size={13} /> Bỏ ghép</button>}
                      </div>
                      {state !== 'skip' && <button className="link-button" onClick={() => onIgnore(receipt)} type="button"><Ban size={13} /> Không phải tiền bán hàng</button>}
                      {row.decided && <button className="link-button" onClick={() => onReset(receipt)} type="button"><RotateCcw size={13} /> Trở về tự ghép</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!table.shown.length && <tr><td className="empty-table" colSpan={11}>Không có khoản thu nào.</td></tr>}
          </tbody>
        </SheetTable>
      </div>
      {table.pager}
    </>
  );
}

function SaleTable({ rows, onCash }: { rows: SaleRow[]; onCash: (sale: Sale, cash: boolean) => void }) {
  const table = useTable<SaleRow, SaleState>(rows, (row) => row.state, ({ sale }) => [sale.date, sale.series + sale.number, sale.number, sale.voucher, sale.code, sale.name, sale.taxCode, sale.amount]);
  const paidOn = (row: SaleRow) => [...new Set(row.receipts.map((receipt) => receipt.date))].join(', ');
  const download = async () => {
    const columns = [
      { key: 'date', header: 'Ngày hóa đơn', type: 'date', width: 13 }, { key: 'series', header: 'Ký hiệu', width: 12 }, { key: 'number', header: 'Số hóa đơn', width: 14 }, { key: 'code', header: 'Mã khách', width: 14 },
      { key: 'name', header: 'Tên khách', width: 45 }, { key: 'taxCode', header: 'Mã số thuế', width: 16 }, { key: 'amount', header: 'Số tiền', type: 'number', width: 16 }, { key: 'paid', header: 'Đã thu', type: 'number', width: 16 },
      { key: 'reduced', header: 'Đã giảm trừ', type: 'number', width: 16 },
      { key: 'left', header: 'Còn lại', type: 'number', width: 16 }, { key: 'state', header: 'Trạng thái', width: 28 }, { key: 'paidOn', header: 'Ngày thu', width: 24 },
    ];
    const data = table.shown.map((row) => ({
      date: row.sale.date, series: row.sale.series, number: numberOf(row.sale), code: row.sale.code, name: row.sale.name, taxCode: row.sale.taxCode, amount: row.sale.amount,
      paid: row.paid, reduced: row.state === 'adjust' ? 0 : row.reduced, left: row.left, state: labelOf(SALE_STATES, row.state)[1], paidOn: paidOn(row),
    }));
    const fileName = 'Doi_soat_theo_hoa_don.xlsx';
    return { url: await prepareFile('/export/rows', { rows: data, columns, sheetName: 'Theo hóa đơn', fileName }), name: fileName };
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 p-4">
        <Filters table={table} states={SALE_STATES} placeholder="Tìm tên khách, số hóa đơn, số tiền…" />
        <div className="ml-auto"><DownloadButton rows={table.shown.length} onDownload={download} /></div>
      </div>
      <div className="table-scroll mx-3.5 mb-3.5 rounded-md border border-slate-300">
        <SheetTable sheet="debt-sales" className="transaction-table">
          <thead><tr><th>Ngày</th><th>Ký hiệu</th><th>Số</th><th>Mã khách</th><th>Tên khách</th><th className="text-right">Số tiền</th><th className="text-right">Đã thu</th><th className="text-right">Còn lại</th><th>Trạng thái</th><th>Ngày thu</th><th>Chỉnh tay</th></tr></thead>
          <tbody>
            {table.pageRows.map((row) => {
              const { sale, state } = row;
              const [, label, tone] = labelOf(SALE_STATES, state);
              return (
                <tr key={sale.key} className={state === 'review' ? 'row-uncertain' : state === 'adjust' ? 'row-excluded' : ''}>
                  <td className="whitespace-nowrap">{sale.date}{!row.inPeriod && <div><span className="badge badge-neutral" title={OUTSIDE}>ngoài kỳ</span></div>}</td>
                  <td>{sale.series}</td>
                  <td className="font-medium">{numberOf(sale)}</td>
                  <td className="max-w-28 break-words">{sale.code}</td>
                  <td className="max-w-80">{sale.name}</td>
                  <td className="whitespace-nowrap text-right font-semibold">{formatMoney(sale.amount)}</td>
                  <td className="whitespace-nowrap text-right">{row.paid ? formatMoney(row.paid) : ''}{row.reduced > 0 && <div className="text-xs text-slate-600">{state === 'adjust' ? 'đã trừ vào hóa đơn' : 'giảm trừ'} {formatMoney(row.reduced)}</div>}</td>
                  <td className={`whitespace-nowrap text-right ${row.left > 0 && state !== 'paid' ? 'font-semibold text-rose-700' : ''}`}>{row.left ? formatMoney(row.left) : ''}</td>
                  <td><span className={`badge ${tone}`}>{label}</span></td>
                  <td title={row.receipts.map((receipt) => `${receipt.date}: ${formatMoney(receipt.amount)} ₫ ${receipt.party || receipt.description}`).join('\n')}>{paidOn(row)}</td>
                  <td className="whitespace-nowrap">
                    {state === 'cash' && <button className="link-button" onClick={() => onCash(sale, false)} type="button"><RotateCcw size={13} /> Bỏ thu tiền mặt</button>}
                    {(state === 'unpaid' || state === 'review' || state === 'partial') && <button className="link-button" onClick={() => onCash(sale, true)} type="button"><Banknote size={13} /> Đã thu tiền mặt</button>}
                  </td>
                </tr>
              );
            })}
            {!table.shown.length && <tr><td className="empty-table" colSpan={11}>Không có hóa đơn nào.</td></tr>}
          </tbody>
        </SheetTable>
      </div>
      {table.pager}
    </>
  );
}
