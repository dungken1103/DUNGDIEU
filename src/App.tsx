import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, Landmark, LogOut, Pause, Play, RotateCcw, Sparkles, UserRound, Users, X } from 'lucide-react';
import { UsersPanel } from './components/UsersPanel';
import { useAuth } from './lib/auth';
import { AliasSuggestionsPanel } from './components/AliasSuggestionsPanel';
import { CompanyPanel, type LedgerKind } from './components/CompanyPanel';
import { ExportPanel, type ExportKind } from './components/ExportPanel';
import { ImagePreviewModal } from './components/ImagePreviewModal';
import { InvoicePanel } from './components/InvoicePanel';
import { KeysPanel } from './components/KeysPanel';
import { LedgerReportPanel } from './components/LedgerReportPanel';
import { ReconciliationPanel } from './components/ReconciliationPanel';
import { RulesEditor } from './components/RulesEditor';
import { SessionsPanel, type SaveState, type SessionIssue, type SessionSummary } from './components/SessionsPanel';
import { TransactionTable } from './components/TransactionTable';
import { UploadZone, isInvoiceFile, isStatementFile, type UploadFile } from './components/UploadZone';
import { api, downloadFile, errorMessage } from './lib/api';
import { collectNewObjects, suggestAccounting } from './lib/accounting';
import { autoMatchInvoices } from './lib/invoices';
import { CATEGORIES, categoryOf } from './lib/categories';
import { reconcile } from './lib/reconcile';
import { nameKey } from './lib/text';
import { buildVouchers } from './lib/vouchers';
import type {
  AccountingRule,
  CatalogObject,
  Company,
  CompanySettings,
  CompanySummary,
  ExtractionJob,
  Invoice,
  Issue,
  NameAlias,
  NumberingSettings,
  ObjectKind,
  StatementFile,
  StatementHeader,
  TableMode,
  Transaction,
} from './types/transaction';

const POLL_INTERVAL_MS = 2000;
/** Có chỉnh sửa thì cứ 5 giây tự lưu phiên làm việc một lần. */
const AUTOSAVE_INTERVAL_MS = 5000;

/** Dữ liệu lưu trong phiên làm việc (đủ để mở lại mà không bóc tách lại). */
interface SessionData {
  version: 1;
  statements: StatementFile[];
  transactions: Transaction[];
  warnings: string[];
  invoices: Invoice[];
  invoiceErrors: string[];
}

const defaultSessionName = (files: StatementFile[]) => {
  const header = files[0]?.header;
  const period = [files[0]?.header.periodFrom, files[files.length - 1]?.header.periodTo].filter(Boolean).join(' – ');
  return [header?.accountName || files[0]?.name || 'Sao kê', period].filter(Boolean).join(' · ');
};
const LAST_COMPANY_KEY = 'lastCompanyId';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function App() {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [company, setCompany] = useState<Company | null>(null);
  const [companyBusy, setCompanyBusy] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [usersOpen, setUsersOpen] = useState(false);
  const { user, isAdmin, logout } = useAuth();

  const [statementFiles, setStatementFiles] = useState<UploadFile[]>([]);
  const [extractedFiles, setExtractedFiles] = useState<UploadFile[]>([]);
  const [statements, setStatements] = useState<StatementFile[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; jobId: string; paused: boolean } | null>(null);
  const [controlling, setControlling] = useState(false);

  const [invoiceFiles, setInvoiceFiles] = useState<UploadFile[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoiceErrors, setInvoiceErrors] = useState<string[]>([]);
  const [invoiceLoading, setInvoiceLoading] = useState(false);

  const [mode, setMode] = useState<TableMode>('REVIEW');
  const [focusId, setFocusId] = useState<string>();
  const [preview, setPreview] = useState<{ file: UploadFile; page: number }>();
  const [override, setOverride] = useState(false);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [forceAi, setForceAi] = useState(false);
  const [session, setSession] = useState<{ id: string; name: string; note: string } | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [sessionsVersion, setSessionsVersion] = useState(0);
  const [openingSession, setOpeningSession] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  // Thông báo lỗi nằm đầu trang, người dùng thường đang ở xa phía dưới.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [error]);

  const ownNames = useMemo(
    () => [...statements.map((file) => file.header.accountName || ''), company?.name || ''].filter(Boolean),
    [statements, company?.name],
  );

  const refreshCompanies = useCallback(async () => {
    const { data } = await api.get<CompanySummary[]>('/companies');
    setCompanies(data);
    return data;
  }, []);

  const selectCompany = useCallback(async (id: string) => {
    setCompanyBusy(true);
    try {
      const { data } = await api.get<Company>(`/companies/${id}`);
      setCompany(data);
      localStorage.setItem(LAST_COMPANY_KEY, id);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tải được công ty.'));
    } finally {
      setCompanyBusy(false);
    }
  }, []);

  useEffect(() => {
    refreshCompanies()
      .then((list) => {
        const lastId = localStorage.getItem(LAST_COMPANY_KEY);
        if (lastId && list.some((item) => item.id === lastId)) void selectCompany(lastId);
      })
      .catch(async (requestError) => setError(await errorMessage(requestError, 'Không kết nối được máy chủ.')));
  }, [refreshCompanies, selectCompany]);

  // Danh mục / quy tắc / cài đặt thay đổi → gợi ý hạch toán lại (giữ nguyên các trường đã sửa tay).
  useEffect(() => {
    setTransactions((previous) => suggestAccounting(previous, company, ownNames));
    // ownNames chỉ đổi khi bóc tách xong, lúc đó đã gợi ý trực tiếp.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company]);

  const reconciliation = useMemo(() => reconcile(statements, transactions), [statements, transactions]);
  const build = useMemo(
    () => (company && transactions.length ? buildVouchers(transactions, statements, invoices, company) : null),
    [company, transactions, statements, invoices],
  );
  const pendingNewObjects = useMemo(() => collectNewObjects(transactions, company), [transactions, company]);
  const newObjectsForExport = useMemo(() => {
    const saved = company ? [...company.customers, ...company.suppliers].filter((item) => item.isNew) : [];
    const codes = new Set(saved.map((item) => item.code.toUpperCase()));
    return [...saved, ...pendingNewObjects.filter((item) => !codes.has(item.code.toUpperCase()))];
  }, [company, pendingNewObjects]);
  const blockingIssues = useMemo(
    () => [
      ...reconciliation.issues.filter((issue) => issue.level === 'error'),
      ...(build?.issues || []),
      ...(company ? [] : [{ level: 'error', message: 'Chưa chọn công ty khách hàng.' } as Issue]),
    ],
    [reconciliation, build, company],
  );
  // Lưu ý cần sửa chụp lại cùng phiên làm việc (lỗi đối chiếu, ô AI không chắc, lỗi hạch toán…).
  const sessionIssues = useMemo<SessionIssue[]>(() => {
    const rowOf = (id?: string) => (id ? transactions.findIndex((item) => item.id === id) + 1 || null : null);
    return [...reconciliation.issues, ...(build?.issues || [])].map((issue) => ({
      level: issue.level,
      message: issue.message,
      row: rowOf(issue.transactionId),
    }));
  }, [reconciliation, build, transactions]);

  // Lưu phiên: có chỉnh sửa thì cứ AUTOSAVE_INTERVAL_MS tự lưu một lần, hoặc bấm "Lưu ngay".
  const latestSnapshot = useRef<() => object>(() => ({}));
  latestSnapshot.current = () => ({
    name: session?.name,
    note: session?.note,
    companyId: company?.id ?? null,
    issues: sessionIssues,
    data: { version: 1, statements, transactions, warnings, invoices, invoiceErrors } satisfies SessionData,
  });
  const dirty = useRef(false);
  const saving = useRef(false);
  // Lần chạy đầu sau khi tạo / mở phiên chỉ ghi nhận dữ liệu hiện tại, không đánh dấu là đã sửa.
  const sessionLoadedId = useRef<string | null>(null);

  useEffect(() => {
    if (!session) return;
    if (sessionLoadedId.current !== session.id) {
      sessionLoadedId.current = session.id;
      return;
    }
    dirty.current = true;
    setSaveState((state) => (state === 'saving' ? state : 'pending'));
  }, [session, statements, transactions, warnings, invoices, invoiceErrors, company?.id]);

  const saveSession = useCallback(async () => {
    if (!session || saving.current) return;
    saving.current = true;
    dirty.current = false;
    setSaveState('saving');
    try {
      await api.put(`/sessions/${session.id}`, latestSnapshot.current());
      setSaveState(dirty.current ? 'pending' : 'saved');
      setSavedAt(new Date());
      setSessionsVersion((value) => value + 1);
    } catch {
      dirty.current = true;
      setSaveState('error');
    } finally {
      saving.current = false;
    }
  }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Đóng / tải lại trang khi còn thay đổi chưa lưu → trình duyệt hỏi lại.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty.current && !saving.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => {
      if (dirty.current) void saveSession();
    }, AUTOSAVE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [session?.id, saveSession]); // eslint-disable-line react-hooks/exhaustive-deps

  const invoicesById = useMemo(() => new Map(invoices.map((invoice) => [invoice.id, invoice])), [invoices]);
  const fileNames = useMemo(() => new Map(statements.map((file) => [file.index, file.name])), [statements]);

  const extract = async () => {
    setLoading(true);
    setError('');
    setNotice('');
    const snapshot = [...statementFiles];
    try {
      const data = new FormData();
      snapshot.forEach(({ file }) => data.append('files', file));
      if (forceAi) data.append('force', 'true');
      const { data: started } = await api.post<{ jobId: string; totalChunks: number; cachedChunks: number }>('/statement/extract', data);
      setProgress({ done: 0, total: started.totalChunks, jobId: started.jobId, paused: false });

      let failures = 0;
      let job: ExtractionJob | undefined;
      const finished = (status?: ExtractionJob['status']) => status === 'DONE' || status === 'FAILED' || status === 'CANCELLED';
      while (!job || !finished(job.status)) {
        await sleep(POLL_INTERVAL_MS);
        try {
          job = (await api.get<ExtractionJob>(`/statement/extract/${started.jobId}`)).data;
          failures = 0;
          setProgress({ done: job.doneChunks, total: job.totalChunks, jobId: started.jobId, paused: job.status === 'PAUSED' });
        } catch (pollError) {
          failures += 1;
          if (failures >= 3) throw pollError;
        }
      }
      if (job.status === 'CANCELLED') {
        setNotice(job.error || 'Đã hủy bóc tách.');
        return;
      }
      if (job.status === 'FAILED' || !job.result) throw new Error(job.error || 'Bóc tách thất bại.');

      const result = job.result;
      const names = [...result.files.map((file) => file.header.accountName || ''), company?.name || ''].filter(Boolean);
      let next = suggestAccounting(result.transactions, company, names);
      if (invoices.length) next = autoMatchInvoices(next, invoices);
      setExtractedFiles(snapshot);
      setStatements(result.files);
      setWarnings(result.warnings);
      setTransactions(next);
      setMode('REVIEW');
      setOverride(false);
      setFocusId(undefined);
      if (started.cachedChunks) {
        setNotice(
          started.cachedChunks === started.totalChunks
            ? `Đã dùng kết quả đọc đã lưu cho cả ${started.totalChunks} phần — không gọi AI.`
            : `${started.cachedChunks}/${started.totalChunks} phần lấy từ kết quả đã lưu, chỉ gọi AI cho ${started.totalChunks - started.cachedChunks} phần còn lại.`,
        );
      }

      // Mỗi lần bóc tách tạo một phiên làm việc mới (tự lưu các lần sửa sau đó).
      try {
        const payload: SessionData = { version: 1, statements: result.files, transactions: next, warnings: result.warnings, invoices, invoiceErrors };
        const { data: created } = await api.post<SessionSummary>('/sessions', {
          name: defaultSessionName(result.files),
          companyId: company?.id ?? null,
          data: payload,
        });
        setSession({ id: created.id, name: created.name, note: '' });
        setSessionsVersion((value) => value + 1);
      } catch (sessionError) {
        setError(await errorMessage(sessionError, 'Bóc tách xong nhưng không lưu được phiên làm việc.'));
      }
    } catch (requestError) {
      setError(await errorMessage(requestError, requestError instanceof Error ? requestError.message : 'Đã xảy ra lỗi khi bóc tách sao kê.'));
    } finally {
      setLoading(false);
      setProgress(null);
    }
  };

  /** Tạm dừng / tiếp tục / hủy bóc tách: phần chưa gửi AI không bị tính lượt gọi. */
  const controlExtraction = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!progress) return;
    setControlling(true);
    try {
      const { data: job } = await api.post<ExtractionJob>(`/statement/extract/${progress.jobId}/${action}`);
      setProgress({ done: job.doneChunks, total: job.totalChunks, jobId: progress.jobId, paused: job.status === 'PAUSED' });
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không điều khiển được tiến trình bóc tách.'));
    } finally {
      setControlling(false);
    }
  };

  const extractInvoices = async () => {
    setInvoiceLoading(true);
    setError('');
    try {
      const data = new FormData();
      invoiceFiles.forEach(({ file }) => data.append('files', file));
      const { data: result } = await api.post<{ invoices: Invoice[]; errors: string[] }>('/invoices/extract', data);
      setInvoices(result.invoices);
      setInvoiceErrors(result.errors);
      const cleared = transactions.map((transaction) =>
        transaction.accounting ? { ...transaction, accounting: { ...transaction.accounting, invoiceIds: [] } } : transaction,
      );
      setTransactions(autoMatchInvoices(cleared, result.invoices));
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không đọc được hóa đơn.'));
    } finally {
      setInvoiceLoading(false);
    }
  };

  const withCompany = async (action: (current: Company) => Promise<Company>, failure: string) => {
    if (!company) return;
    setCompanyBusy(true);
    setError('');
    try {
      setCompany(await action(company));
      await refreshCompanies();
    } catch (requestError) {
      setError(await errorMessage(requestError, failure));
    } finally {
      setCompanyBusy(false);
    }
  };

  const createCompany = async (name: string) => {
    setCompanyBusy(true);
    try {
      const { data } = await api.post<Company>('/companies', { name });
      setCompany(data);
      localStorage.setItem(LAST_COMPANY_KEY, data.id);
      await refreshCompanies();
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tạo được công ty.'));
    } finally {
      setCompanyBusy(false);
    }
  };

  const importCatalog = (kind: ObjectKind, file: File) =>
    withCompany(async (current) => {
      const data = new FormData();
      data.append('file', file);
      const { data: updated } = await api.post<Company>(
        `/companies/${current.id}/catalog/${kind === 'CUSTOMER' ? 'customers' : 'suppliers'}`,
        data,
      );
      setNotice(`Đã nhập ${kind === 'CUSTOMER' ? updated.customers.length + ' khách hàng' : updated.suppliers.length + ' nhà cung cấp'}.`);
      return updated;
    }, 'Không nhập được danh mục.');

  const importLedger = (kind: LedgerKind, file: File) =>
    withCompany(async (current) => {
      const data = new FormData();
      data.append('file', file);
      const { data: updated } = await api.post<Company>(`/companies/${current.id}/ledger/${kind}`, data);
      setNotice(kind === 'sales' ? `Đã nhập ${updated.sales.length} chứng từ bán hàng.` : `Đã nhập ${updated.purchases.length} chứng từ mua hàng.`);
      return updated;
    }, 'Không nhập được file.');

  /** Nhớ mã đã chọn cho tên khớp nhiều mã → các dòng cùng tên (và lần sau) tự dùng mã này. */
  const preferCode = (objectName: string, code: string) =>
    withCompany(
      async (current) => (await api.put<Company>(`/companies/${current.id}/preferred-codes`, { nameKey: nameKey(objectName), code })).data,
      'Không ghi nhớ được lựa chọn đối tượng.',
    );

  const saveAliases = (aliases: NameAlias[]) =>
    withCompany(async (current) => (await api.put<Company>(`/companies/${current.id}/aliases`, { aliases })).data, 'Không lưu được bảng viết tắt.');

  /** Thêm viết tắt từ khung gợi ý: cùng tên đơn vị đã có trong bảng thì nối thêm từ khóa vào dòng đó. */
  const addAliases = (additions: { keyword: string; name: string }[]) => {
    if (!company) return;
    const next = company.aliases.map((alias) => ({ ...alias }));
    for (const { keyword, name } of additions) {
      const existing = next.find((alias) => nameKey(alias.name) === nameKey(name));
      if (!existing) next.push({ id: '', keyword, name });
      else if (!existing.keyword.split('|').some((item) => item.trim().toLowerCase() === keyword)) existing.keyword = `${existing.keyword}|${keyword}`;
    }
    return saveAliases(next);
  };

  const saveSettings = (settings: CompanySettings) =>
    withCompany(async (current) => (await api.put<Company>(`/companies/${current.id}/settings`, { settings })).data, 'Không lưu được cài đặt.');

  const saveNumbering = (numbering: NumberingSettings) => {
    if (!company) return;
    const settings = { ...company.settings, numbering };
    setCompany({ ...company, settings });
    void api.put(`/companies/${company.id}/settings`, { settings }).catch(async (requestError) =>
      setError(await errorMessage(requestError, 'Không lưu được cách đánh số.')),
    );
  };

  const saveRules = async (rules: AccountingRule[]) => {
    await withCompany(async (current) => (await api.put<Company>(`/companies/${current.id}/rules`, { rules })).data, 'Không lưu được quy tắc.');
    setRulesOpen(false);
  };

  /** Lưu đối tượng mới vào danh mục công ty (bỏ qua mã đã có). */
  const persistNewObjects = async (current: Company, objects: CatalogObject[]) => {
    if (!objects.length) return;
    const { data } = await api.post<Company>(`/companies/${current.id}/objects`, { objects });
    setCompany(data);
    await refreshCompanies();
  };

  /** Dữ liệu cho file sao kê theo mẫu Sao_ke_tai_khoan: thông tin đầu lấy từ tệp đầu tiên, "Đến ngày" từ tệp cuối. */
  const statementReport = () => {
    const first = statements[0]?.header;
    const pick = (key: keyof StatementHeader) =>
      String(statements.map((file) => file.header[key]).find((value) => value !== null && value !== '') ?? '');
    return {
      bankName: pick('bankName'),
      branch: pick('branch'),
      accountName: pick('accountName'),
      address: pick('address'),
      accountNumber: pick('accountNumber'),
      cif: pick('cif'),
      currency: pick('currency'),
      statementDate: pick('statementDate'),
      periodFrom: first?.periodFrom || '',
      periodTo: statements[statements.length - 1]?.header.periodTo || '',
      openingBalance: first?.openingBalance ?? null,
      categories: [...CATEGORIES],
      transactions: transactions.map((transaction) => ({
        date: transaction.transactionDate,
        documentNo: transaction.documentNo,
        category: categoryOf(transaction),
        debit: transaction.debitAmount,
        credit: transaction.creditAmount,
        description: transaction.description,
      })),
    };
  };

  const runExport = async (kind: ExportKind) => {
    setExporting(kind);
    setError('');
    try {
      if (kind === 'all') {
        // Phiếu thu/chi chỉ đưa vào khi không còn lỗi chặn (hoặc đã xác nhận vẫn xuất), giống nút xuất lẻ.
        const vouchersAllowed = !!company && !!build && (!blockingIssues.length || override);
        if (company && (vouchersAllowed || newObjectsForExport.length)) await persistNewObjects(company, pendingNewObjects);
        await downloadFile('/export/all', {
          statement: statementReport(),
          receipts: vouchersAllowed ? build!.receipts : undefined,
          payments: vouchersAllowed ? build!.payments : undefined,
          newObjects: company ? newObjectsForExport : undefined,
        }, 'Sao_ke_va_chung_tu.zip');
      } else if (kind === 'statement') {
        await downloadFile('/export/statement', statementReport(), 'Sao_ke_tai_khoan.xlsx');
      } else if (kind === 'new-objects') {
        if (company) await persistNewObjects(company, pendingNewObjects);
        await downloadFile('/export/new-objects', { objects: newObjectsForExport }, 'Danh_sach_doi_tuong_moi.xlsx');
      } else if (company && build) {
        await persistNewObjects(company, pendingNewObjects);
        const rows = kind === 'receipts' ? build.receipts : build.payments;
        await downloadFile(`/export/${kind}`, { rows }, kind === 'receipts' ? 'Phieu_thu_tien_gui.xlsx' : 'Phieu_chi_tien_gui.xlsx');
      }
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không thể xuất file Excel.'));
    } finally {
      setExporting(null);
    }
  };

  const openIssue = (issue: Issue, targetMode: TableMode) => {
    if (issue.transactionId) {
      setMode(targetMode);
      setFocusId(issue.transactionId);
      document.getElementById('transactions')?.scrollIntoView({ behavior: 'smooth' });
    } else if (issue.fileIndex !== undefined && extractedFiles[issue.fileIndex]) {
      setPreview({ file: extractedFiles[issue.fileIndex], page: issue.page || 1 });
    }
  };

  const reset = () => {
    [...statementFiles, ...invoiceFiles].forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
    setStatementFiles([]);
    setExtractedFiles([]);
    setInvoiceFiles([]);
    setStatements([]);
    setWarnings([]);
    setTransactions([]);
    setInvoices([]);
    setInvoiceErrors([]);
    setOverride(false);
    setError('');
    setNotice('');
    // Phiên đã lưu vẫn còn trong danh sách, chỉ đóng lại.
    dirty.current = false;
    sessionLoadedId.current = null;
    setSession(null);
    setSaveState('idle');
    setSavedAt(null);
  };

  /** Mở lại phiên đã lưu: dữ liệu từ CSDL, tệp sao kê gốc tải lại từ máy chủ để xem trang. */
  const openSession = async (id: string) => {
    setOpeningSession(true);
    setError('');
    try {
      const { data: saved } = await api.get<SessionSummary & { data: SessionData }>(`/sessions/${id}`);
      const data = saved.data;
      reset();
      if (saved.companyId && saved.companyId !== company?.id) await selectCompany(saved.companyId);
      setStatements(data.statements || []);
      setTransactions(data.transactions || []);
      setWarnings(data.warnings || []);
      setInvoices(data.invoices || []);
      setInvoiceErrors(data.invoiceErrors || []);
      setMode('REVIEW');
      setSession({ id: saved.id, name: saved.name, note: saved.note });
      setSavedAt(new Date(saved.updatedAt));
      setSaveState('saved');
      setNotice(
        saved.errorCount || saved.warningCount
          ? `Đã mở phiên "${saved.name}" — còn ${saved.errorCount} lỗi, ${saved.warningCount} lưu ý cần sửa.${saved.note ? ` Ghi chú: ${saved.note}` : ''}`
          : `Đã mở phiên "${saved.name}".`,
      );

      const files: UploadFile[] = [];
      await Promise.all(
        (data.statements || []).filter((file) => file.hash).map(async (file) => {
          const response = await api.get<Blob>(`/statement/files/${file.hash}`, { responseType: 'blob' });
          const restored = new File([response.data], file.name, { type: response.data.type });
          files[file.index] = { id: `${file.hash}-${file.index}`, file: restored, previewUrl: URL.createObjectURL(restored) };
        }),
      ).catch(() => setNotice('Đã mở phiên nhưng không tải lại được tệp sao kê gốc để xem trang.'));
      setExtractedFiles(files);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không mở được phiên làm việc.'));
    } finally {
      setOpeningSession(false);
    }
  };

  return (
    <main className="min-h-screen pb-12">
      <header className="app-header">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="brand-mark"><Landmark size={21} /></div>
            <div><div className="font-bold tracking-tight text-slate-900">Sổ Sách</div><div className="text-xs text-slate-500">Bank statement assistant</div></div>
          </div>
          <div className="flex items-center gap-3">
            {transactions.length > 0 && <button className="button button-ghost" onClick={async () => { if (dirty.current) await saveSession(); reset(); }} type="button"><RotateCcw size={15} /> Làm mới</button>}
            {isAdmin && <button className="button button-ghost" onClick={() => setUsersOpen(true)} type="button"><Users size={15} /> Người dùng</button>}
            <span className="user-chip" title={user?.email}>
              <UserRound size={14} /> {user?.name || user?.email}
              {isAdmin && <span className="badge badge-info">Admin</span>}
            </span>
            <button className="button button-ghost" onClick={() => void logout()} type="button"><LogOut size={15} /> Đăng xuất</button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8">
        <section className="hero">
          <div className="hero-copy">
            <div className="hero-kicker"><Sparkles size={14} /> AI-POWERED RECONCILIATION</div>
            <h1>Sao kê → Phiếu thu, chi<br /><span>đúng mẫu MISA.</span></h1>
            <p>Bóc tách từng trang sao kê, đối chiếu với số in trên sao kê, ghép hóa đơn, hạch toán và xuất file import.</p>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
            <div className="hero-card"><Landmark size={25} /><div className="hero-line" /><div className="hero-line short" /><div className="hero-amount">+ 12.450.000 ₫</div></div>
            <div className="hero-check"><CircleCheck size={19} /></div>
          </div>
        </section>

        {error && <div className="error-banner" ref={errorRef} role="alert">{error}</div>}
        {notice && <div className="notice-banner" role="status">{notice}</div>}

        <div className="space-y-5">
          <KeysPanel />

          <CompanyPanel
            companies={companies}
            company={company}
            suggestedName={statements[0]?.header.accountName || ''}
            busy={companyBusy}
            onSelect={selectCompany}
            onCreate={createCompany}
            onImportCatalog={importCatalog}
            onImportLedger={importLedger}
            onSaveAliases={saveAliases}
            onSaveSettings={saveSettings}
            onOpenRules={() => setRulesOpen(true)}
          />

          <SessionsPanel
            current={session}
            saveState={saveState}
            savedAt={savedAt}
            issues={sessionIssues}
            refreshKey={sessionsVersion}
            opening={openingSession}
            onOpen={(id) => void openSession(id)}
            onChange={(patch) => setSession((current) => (current ? { ...current, ...patch } : current))}
            onSaveNow={() => void saveSession()}
            onDeleted={(id) => session?.id === id && setSession(null)}
          />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <UploadZone
              files={statementFiles}
              onFilesChange={setStatementFiles}
              onExtract={extract}
              loading={loading}
              eyebrow="BƯỚC 1"
              title="Tải lên sao kê"
              hint="PDF scan hoặc ảnh, tối đa 20 tệp. Nhiều kỳ sao kê được tự sắp xếp theo kỳ."
              formats="PDF, JPG, PNG, WEBP"
              accept=".jpg,.jpeg,.png,.webp,.pdf"
              isAccepted={isStatementFile}
              maxFiles={20}
              actionLabel="Bóc tách dữ liệu"
              loadingLabel="Đang bóc tách..."
              progress={progress ? (
                <div className="mt-4">
                  <div className="progress-track"><div className="progress-bar" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="muted text-xs">
                      {progress.paused ? 'Đã tạm dừng — ' : ''}Đã đọc {progress.done}/{progress.total} phần (mỗi phần vài trang)…
                    </div>
                    <div className="flex gap-2">
                      {progress.paused ? (
                        <button className="button button-secondary" disabled={controlling} onClick={() => void controlExtraction('resume')} type="button"><Play size={14} /> Tiếp tục</button>
                      ) : (
                        <button className="button button-secondary" disabled={controlling} onClick={() => void controlExtraction('pause')} type="button"><Pause size={14} /> Tạm dừng</button>
                      )}
                      <button className="button button-ghost text-rose-700" disabled={controlling} onClick={() => void controlExtraction('cancel')} type="button"><X size={14} /> Hủy</button>
                    </div>
                  </div>
                </div>
              ) : (
                <label className="mt-4 flex items-center gap-2 text-xs text-slate-600" title="Mặc định tệp đã từng bóc tách sẽ dùng lại kết quả đã lưu, không tốn lượt gọi AI.">
                  <input type="checkbox" checked={forceAi} onChange={(event) => setForceAi(event.target.checked)} />
                  Đọc lại bằng AI (bỏ qua kết quả đã lưu của tệp đã từng bóc tách)
                </label>
              )}
            />
            <UploadZone
              files={invoiceFiles}
              onFilesChange={setInvoiceFiles}
              onExtract={extractInvoices}
              loading={invoiceLoading}
              eyebrow="TÙY CHỌN"
              title="Hóa đơn đi kèm"
              hint="Hóa đơn điện tử XML đọc chính xác tuyệt đối; PDF/ảnh được đọc bằng AI và cần kiểm tra."
              formats="XML, PDF, JPG, PNG, WEBP"
              accept=".xml,.pdf,.jpg,.jpeg,.png,.webp"
              isAccepted={isInvoiceFile}
              maxFiles={100}
              actionLabel="Đọc hóa đơn"
              loadingLabel="Đang đọc..."
            />
          </div>

          {transactions.length > 0 && (
            <>
              <ReconciliationPanel reconciliation={reconciliation} warnings={warnings} onOpenIssue={(issue) => openIssue(issue, 'REVIEW')} />

              {company && <LedgerReportPanel transactions={transactions} company={company} ownNames={ownNames} />}

              {company && (
                <AliasSuggestionsPanel
                  transactions={transactions}
                  company={company}
                  ownNames={ownNames}
                  busy={companyBusy}
                  onAdd={(additions) => void addAliases(additions)}
                />
              )}

              <div id="transactions">
                <TransactionTable
                  transactions={transactions}
                  fileNames={fileNames}
                  checks={reconciliation.rows}
                  voucherNos={build?.voucherNoById || new Map()}
                  invoicesById={invoicesById}
                  company={company}
                  ownNames={ownNames}
                  mode={mode}
                  onModeChange={setMode}
                  onChange={setTransactions}
                  onPreview={(fileIndex, page) => extractedFiles[fileIndex] && setPreview({ file: extractedFiles[fileIndex], page })}
                  onResuggest={() => setTransactions(suggestAccounting(transactions, company, ownNames))}
                  onPreferCode={(name, code) => void preferCode(name, code)}
                  focusId={focusId}
                />
              </div>

              {invoices.length > 0 && (
                <InvoicePanel
                  invoices={invoices}
                  transactions={transactions}
                  errors={invoiceErrors}
                  onChange={setTransactions}
                  onAutoMatch={() => setTransactions(autoMatchInvoices(transactions, invoices))}
                  onFocus={(id) => openIssue({ level: 'warning', message: '', transactionId: id }, 'ACCOUNTING')}
                />
              )}

              {company && (
                <ExportPanel
                  numbering={company.settings.numbering}
                  onNumberingChange={saveNumbering}
                  build={build}
                  blockingIssues={blockingIssues}
                  newObjectCount={newObjectsForExport.length}
                  override={override}
                  onOverrideChange={setOverride}
                  exporting={exporting}
                  onExport={runExport}
                  onOpenIssue={(issue) => openIssue(issue, build?.issues.includes(issue) ? 'ACCOUNTING' : 'REVIEW')}
                />
              )}
              {!company && (
                <section className="card">
                  <p className="eyebrow">BƯỚC 4</p>
                  <h2>Xuất file import (mẫu MISA)</h2>
                  <div className="warning-banner mt-3">
                    Để tải <b>Phiếu thu / Phiếu chi</b> theo mẫu MISA cần chọn hoặc tạo <b>công ty khách hàng</b> và nhập danh mục khách hàng /
                    nhà cung cấp (để điền mã đối tượng). Sao kê chi tiết thì tải được ngay.
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button className="button button-primary" onClick={() => document.getElementById('company-panel')?.scrollIntoView({ behavior: 'smooth' })} type="button">Chọn / tạo công ty</button>
                    <button className="button button-secondary" disabled={exporting !== null} onClick={() => runExport('statement')} type="button">Tải sao kê chi tiết (Excel)</button>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
        <footer className="page-footer">Công cụ hỗ trợ nghiệp vụ kế toán · Dữ liệu AI là gợi ý; vui lòng đối chiếu trước khi hạch toán.</footer>
      </div>
      <ImagePreviewModal file={preview?.file} page={preview?.page} onClose={() => setPreview(undefined)} />
      {usersOpen && isAdmin && <UsersPanel onClose={() => setUsersOpen(false)} />}
      {rulesOpen && company && (
        <RulesEditor rules={company.rules} saving={companyBusy} onSave={saveRules} onClose={() => setRulesOpen(false)} />
      )}
    </main>
  );
}
