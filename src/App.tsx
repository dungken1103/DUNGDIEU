import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ArrowRight, Building2, Cloud, CloudOff, LoaderCircle, Pause, Play, RotateCcw, Save, X, LayoutGrid } from 'lucide-react';
import { BrandLogo } from './components/BrandLogo';
import { askImportMode, confirmDialog } from './lib/ui/confirm';
import { useLeaveGuard } from './lib/ui/leaveGuard';
import { AccountPanel } from './components/account/AccountPanel';
import { useAuth } from './lib/core/auth';
import { AliasCard } from './components/statement/AliasCard';
import { AliasSuggestionsPanel } from './components/statement/AliasSuggestionsPanel';
import { CompanyPanel, type LedgerKind } from './components/company/CompanyPanel';
import type { ListKind } from './components/company/ListTableEditor';
import { ExportPanel, hasTemplate, type ExportFormat, type ExportKind } from './components/statement/ExportPanel';
import { ImagePreviewModal } from './components/statement/ImagePreviewModal';
import { InvoicePanel } from './components/invoice/InvoicePanel';
import { KeysSummary } from './components/admin/KeysPanel';
import { LedgerReportPanel } from './components/statement/LedgerReportPanel';
import { ReconciliationPanel } from './components/statement/ReconciliationPanel';
import { RulesEditor } from './components/statement/RulesEditor';
import { UserMenu } from './components/account/UserMenu';
import { StepNav, type Step, type StepId } from './components/statement/StepNav';
import { SessionsPanel, sessionTitle, type SaveState, type SessionIssue, type SessionSummary } from './components/statement/SessionsPanel';
import { TransactionTable } from './components/statement/TransactionTable';
import { UploadZone, isInvoiceFile, isStatementFile, isTransferFile, type UploadFile } from './components/statement/UploadZone';
import { api, AUTH_EXPIRED_EVENT, downloadFile, errorMessage } from './lib/core/api';
import { collectNewObjects, suggestAccounting, suggestAccountingAsync } from './lib/statement/accounting';
import { autoMatchInvoices } from './lib/invoice/invoices';
import { applyTransfers, type TransferOrder } from './lib/statement/transfers';
import { CATEGORIES, PAYMENT_CATEGORIES, RECEIPT_CATEGORIES, categoryOf } from './lib/statement/categories';
import { reconcile } from './lib/statement/reconcile';
import { SessionSaver, sessionCompanyId, type OpenSession } from './lib/statement/sessionSaver';
import { nameKey } from './lib/core/text';
import { buildVouchers } from './lib/invoice/vouchers';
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
/** Đóng bản / đăng xuất: đợi lưu nốt tối đa chừng này rồi hỏi, không để người dùng chờ máy chủ treo. */
const LEAVE_WAIT_MS = 9000;
/** Một lượt lưu treo quá lâu thì coi là lỗi để nhịp tự lưu sau gửi lại. */
const SAVE_TIMEOUT_MS = 60_000;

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
  const distinct = (values: (string | null | undefined)[]) => [...new Set(values.map((value) => (value || '').trim()).filter(Boolean))];
  // Tên công ty · kỳ sao kê · TK số tài khoản (mỗi chi nhánh là một ngân hàng riêng nên không ghi chi nhánh)
  return sessionTitle({
    name: [header?.accountName || files[0]?.name || 'Sao kê', period].filter(Boolean).join(' · '),
    accountNumbers: distinct(files.map((file) => file.header.accountNumber)),
  });
};
const LAST_COMPANY_KEY = 'lastCompanyId';

/**
 * Quy tắc điền sẵn từ một dòng giao dịch: chiều tiền theo dòng, từ khóa = phần chữ của diễn giải (bỏ mã tham chiếu ở đầu,
 * vd "MBBIZ6052149884.050076.cty phan gia phat … tt cty Viet Au" → "cty phan gia phat … tt cty Viet Au") — người dùng rút gọn lại.
 */
const ruleFromTransaction = (transaction: Transaction): Partial<AccountingRule> => {
  const tokens = transaction.description.trim().split(/\s+/);
  // Mã tham chiếu dính liền phần chữ ở đầu ("MBBIZ.6052150055.6002BFTVG24V4N8J.cty"): chỉ giữ đoạn sau dấu chấm cuối nếu là chữ.
  if (tokens[0] && /\d/.test(tokens[0])) {
    const tail = tokens[0].split('.').pop() || '';
    tokens[0] = /[A-Za-z]/.test(tail) && !/\d{4,}/.test(tail) ? tail : '';
  }
  // Chỉ lấy đoạn chữ liền mạch đầu tiên (dừng ở mã số dài / dấu chấm): từ khóa phải xuất hiện nguyên cụm trong diễn giải mới khớp.
  const firstLong = tokens.findIndex((token, index) => index > 0 && /\d{5,}/.test(token));
  const text = (firstLong > 0 ? tokens.slice(0, firstLong) : tokens)
    .join(' ')
    .replace(/^[\s.\-–:]+/, '')
    .split('.')[0]
    .trim();
  // Tối đa ~60 ký tự, cắt ở ranh giới từ.
  const keyword = text.length <= 60 ? text : text.slice(0, 60).replace(/\s+\S*$/, '');
  return { keyword, direction: (transaction.creditAmount || 0) > 0 ? 'IN' : 'OUT' };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Thẻ "Hóa đơn đi kèm" đang ẩn (user bỏ khỏi giao diện); đặt true để hiện lại — code ghép hóa đơn vẫn còn nguyên. */
const SHOW_INVOICE_UPLOAD = false;

const NO_TRANSACTIONS: Transaction[] = [];

/** Màn hình Sao kê → MISA. onHome: nút quay về trang chủ (logo). */
export default function App({ onHome }: { onHome?: () => void } = {}) {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [company, setCompany] = useState<Company | null>(null);
  const [companyBusy, setCompanyBusy] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const { user, isAdmin, isStaff, logout } = useAuth();
  /** false = trang đã gỡ hoặc vừa hết hạn đăng nhập: việc chạy ngầm phải dừng, không hỏi, không ghi gì nữa (máy có thể đã sang tài khoản khác). */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const stop = () => { alive.current = false; };
    window.addEventListener(AUTH_EXPIRED_EVENT, stop);
    return () => {
      stop();
      window.removeEventListener(AUTH_EXPIRED_EVENT, stop);
    };
  }, []);
  // Bản mới nhất cho các việc chạy lâu (bóc tách vài phút): lúc xong phải dùng công ty / file đang chọn lúc đó, không phải lúc bấm nút.
  const companyRef = useRef<Company | null>(null);
  companyRef.current = company;
  /** Lần chọn công ty gần nhất: chọn nhanh A rồi B thì câu trả lời chậm của A không được đè lên B. */
  const companyRequest = useRef(0);
  /** Số thứ tự của bản đang làm: tăng mỗi lần mở bản khác / làm bản mới / có kết quả bóc tách. Việc chạy lâu so số này để không ghi kết quả vào nhầm bản. */
  const documentRef = useRef(0);
  /** Công ty nạp cùng lúc với một bản đã có hạch toán → không gợi ý lại khi vừa mở. */
  const companyWithDocument = useRef<Company | null>(null);

  const [statementFiles, setStatementFiles] = useState<UploadFile[]>([]);
  const [extractedFiles, setExtractedFiles] = useState<UploadFile[]>([]);
  const statementFilesRef = useRef(statementFiles);
  statementFilesRef.current = statementFiles;
  const extractedFilesRef = useRef(extractedFiles);
  extractedFilesRef.current = extractedFiles;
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
  // File lệnh chuyển tiền (Transfer…list…xlsx): ghép người thụ hưởng và tách dòng phí vào sao kê.
  const [transferFiles, setTransferFiles] = useState<UploadFile[]>([]);
  const [transfers, setTransfers] = useState<TransferOrder[]>([]);
  const [transferLoading, setTransferLoading] = useState(false);
  const transfersRef = useRef({ files: transferFiles, orders: transfers });
  transfersRef.current = { files: transferFiles, orders: transfers };
  const invoicesRef = useRef({ list: invoices, errors: invoiceErrors });
  invoicesRef.current = { list: invoices, errors: invoiceErrors };
  /** Đang bóc tách: mở bản khác giữa chừng thì cất file lệnh chuyển tiền / hóa đơn đi kèm vào đây, bóc xong vẫn dùng. */
  const extraction = useRef<{ kept: { transfers: typeof transfersRef.current; invoices: typeof invoicesRef.current } | null } | null>(null);

  const [mode, setMode] = useState<TableMode>('REVIEW');
  /** Đang gợi ý hạch toán (chạy từng đợt để trang không bị treo): đã xong / tổng số dòng. */
  const [suggesting, setSuggesting] = useState<{ done: number; total: number } | null>(null);
  const transactionsRef = useRef<Transaction[]>([]);
  /** Kết quả lần "Gợi ý lại" gần nhất, hiện cạnh nút rồi tự ẩn. */
  const [resuggestMessage, setResuggestMessage] = useState('');
  /** Quy tắc mới tạo từ một dòng giao dịch (bảng quy tắc trong tab Hạch toán). */
  const [ruleSeed, setRuleSeed] = useState<{ key: number; rule: Partial<AccountingRule> } | null>(null);
  transactionsRef.current = transactions;
  const [step, setStep] = useState<StepId>('statement');
  /** Chuyển bước (về đầu trang); Kiểm tra / Hạch toán đặt luôn chế độ của bảng giao dịch. */
  const goTo = useCallback((next: StepId) => {
    setStep(next);
    setFocus(undefined);
    if (next === 'review') setMode('REVIEW');
    if (next === 'accounting') setMode('ACCOUNTING');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  // Quy tắc điền sẵn chỉ dùng một lần: rời bước Hạch toán rồi quay lại không được thêm lặp dòng đó.
  useEffect(() => { if (step !== 'accounting') setRuleSeed(null); }, [step]);
  /** Dòng cần nhảy tới; key đổi mỗi lần bấm để bấm lại cùng một dòng vẫn nhảy. */
  const [focus, setFocus] = useState<{ id: string; key: number }>();
  const [preview, setPreview] = useState<{ file: UploadFile; page: number }>();
  const [override, setOverride] = useState(false);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  /** Phần mềm nhận file (ASP / AMIS / SME): chưa chọn thì chưa hiện nút xuất. */
  const [exportFormat, setExportFormat] = useState<ExportFormat | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [forceAi, setForceAi] = useState(false);
  const [session, setSession] = useState<{ id: string; name: string; note: string; companyId: string | null } | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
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

  /** Trả về true nếu đã chuyển sang công ty đó. */
  const selectCompany = useCallback(async (id: string) => {
    const request = ++companyRequest.current;
    const isLatest = () => request === companyRequest.current;
    setCompanyBusy(true);
    try {
      const { data } = await api.get<Company>(`/companies/${id}`);
      if (!isLatest()) return false;
      setCompany(data);
      companyRef.current = data;
      localStorage.setItem(LAST_COMPANY_KEY, id);
      return true;
    } catch (requestError) {
      const text = await errorMessage(requestError, 'Không tải được công ty.');
      if (isLatest()) setError(text);
      return false;
    } finally {
      if (isLatest()) setCompanyBusy(false);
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
    const base = transactionsRef.current;
    if (!company || !base.length || companyWithDocument.current === company) return;
    const startedFor = documentRef.current;
    let cancelled = false;
    void suggestAccountingAsync(base, company, ownNames, (done, total) => !cancelled && setSuggesting({ done, total })).then((next) => {
      if (cancelled) return;
      setSuggesting(null);
      // Đã mở bản khác trong lúc chờ → bản đó có hạch toán riêng, không đụng vào.
      if (documentRef.current !== startedFor) return;
      setTransactions((current) => (current === base ? next : suggestAccounting(current, company, ownNames)));
    }).catch(async (suggestError: unknown) => {
      if (cancelled) return;
      console.error('[Gợi ý hạch toán]', suggestError);
      setSuggesting(null);
      setError(`Gợi ý hạch toán bị lỗi: ${suggestError instanceof Error ? suggestError.message : String(suggestError)}`);
    });
    return () => {
      cancelled = true;
      setSuggesting(null);
    };
    // ownNames chỉ đổi khi bóc tách xong, lúc đó đã gợi ý trực tiếp.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company]);

  // Còn dòng chưa có hạch toán (vd phiên cũ, dòng mới tách từ file lệnh chuyển tiền) → gợi ý bù để có TK Nợ / Có mặc định.
  const missingAccounting = !!company && transactions.some((item) => !item.accounting);
  useEffect(() => {
    if (!missingAccounting || !company) return;
    setTransactions((current) => suggestAccounting(current, company, ownNames));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingAccounting, company]);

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
  // Id phiên và nội dung chụp cùng một lần vẽ nên luôn là của cùng một bản.
  const openRef = useRef<OpenSession | null>(null);
  openRef.current = session && {
    id: session.id,
    body: {
      name: session.name,
      note: session.note,
      companyId: sessionCompanyId(company?.id, session.companyId),
      issues: sessionIssues,
      data: { version: 1, statements, transactions, warnings, invoices, invoiceErrors } satisfies SessionData,
    },
  };
  const [saver] = useState(() => new SessionSaver({
    read: () => (alive.current ? openRef.current : null),
    put: async (id, body) => {
      await api.put(`/sessions/${id}`, body, { timeout: SAVE_TIMEOUT_MS });
      setSessionsVersion((value) => value + 1);
    },
    onState: (state) => {
      setSaveState(state);
      if (state === 'saved' || state === 'pending') setSavedAt(new Date());
    },
  }));
  // Lần chạy đầu sau khi tạo / mở phiên chỉ ghi nhận dữ liệu hiện tại, không đánh dấu là đã sửa.
  const sessionLoadedId = useRef<string | null>(null);

  useEffect(() => {
    if (!session) return;
    if (sessionLoadedId.current !== session.id) {
      sessionLoadedId.current = session.id;
      return;
    }
    saver.markDirty();
    setSaveState((state) => (state === 'saving' ? state : 'pending'));
  }, [saver, session, statements, transactions, warnings, invoices, invoiceErrors, company?.id]);

  /** Lượt tạo phiên đang chạy (POST chưa trả lời): đóng bản lúc này phải đợi, không thì bản vừa bóc tưởng là chưa lưu. */
  const creating = useRef<Promise<string> | null>(null);

  /** Tạo phiên làm việc mới từ dữ liệu đang có (sau khi bóc tách, hoặc bấm "Lưu bản này" khi lần tạo trước bị lỗi / bản cũ đã xóa). */
  const createSession = (payload: SessionData): Promise<string> => {
    const madeFor = documentRef.current;
    const companyId = companyRef.current?.id ?? null;
    const sameDocument = () => documentRef.current === madeFor;
    const work = async () => {
      setSaveState('saving');
      try {
        const { data: created } = await api.post<SessionSummary>('/sessions', { name: defaultSessionName(payload.statements), companyId, data: payload });
        // Đã chuyển sang bản khác trong lúc chờ: phiên mới nằm trong danh sách, không gắn vào bản đang mở.
        if (sameDocument()) {
          // Có sửa trong lúc đang tạo phiên → nhịp tự lưu kế tiếp lưu nốt.
          saver.dirty = transactionsRef.current !== payload.transactions || (companyRef.current?.id ?? null) !== companyId;
          // Vẽ ngay để lượt lưu nốt đang đợi thấy phiên vừa tạo.
          flushSync(() => {
            setSession({ id: created.id, name: created.name, note: '', companyId });
            setSavedAt(new Date());
            setSaveState(saver.dirty ? 'pending' : 'saved');
          });
        }
        setSessionsVersion((value) => value + 1);
        return '';
      } catch (sessionError) {
        if (sameDocument()) setSaveState('error');
        return errorMessage(sessionError, 'Không lưu được phiên làm việc.');
      }
    };
    const running = work().finally(() => { if (creating.current === running) creating.current = null; });
    creating.current = running;
    return running;
  };

  /**
   * Trước khi đóng bản đang mở LÚC NÀY (mở bản khác, làm bản mới, đăng xuất, có kết quả bóc tách): lưu nốt phần sửa chưa kịp tự lưu.
   * Không lưu được thì hỏi lại — trả về false nghĩa là người dùng chọn ở lại.
   */
  const flushSession = async (): Promise<boolean> => {
    const save = async () => {
      if (creating.current) await creating.current;
      return !!sessionRef.current && saver.flush();
    };
    const saved = await Promise.race([save(), sleep(LEAVE_WAIT_MS).then(() => 'slow' as const)]);
    // Trang đã gỡ / hết hạn đăng nhập trong lúc chờ: không còn bản nào để "Ở lại" → không hỏi.
    if (!alive.current) return false;
    if (saved === true) return true;
    const unsaved = !sessionRef.current;
    if (unsaved && !transactionsRef.current.length) return true;
    return confirmDialog({
      title: 'Bản sao kê đang làm chưa được lưu',
      message: unsaved ? 'Bản đang làm chưa lưu thành phiên nào nên đóng lại là mất.' : saved === 'slow' ? 'Máy chủ chưa trả lời nên các chỗ vừa sửa có thể chưa được lưu. Vẫn đóng?' : 'Không lưu được các chỗ vừa sửa. Bỏ phần sửa chưa lưu?',
      confirmText: 'Vẫn đóng',
      cancelText: 'Ở lại',
      danger: true,
    });
  };
  // Đăng xuất từ bất kỳ trang nào (màn hình này vẫn mở ngầm).
  useLeaveGuard(async () => {
    if (loading && !(await confirmDialog({
      title: 'Đang bóc tách sao kê',
      message: 'Đăng xuất lúc này thì kết quả đang bóc tách không được lưu thành bản làm việc; đăng nhập lại phải tải tệp lên và bấm "Bóc tách dữ liệu" lần nữa.',
      confirmText: 'Vẫn đăng xuất',
      cancelText: 'Ở lại',
      danger: true,
    }))) return false;
    return flushSession();
  });

  // Rời màn hình sao kê (về trang chủ, sang quản trị…) thì lưu luôn, không đợi tới nhịp tự lưu.
  useEffect(() => {
    const flush = () => { if (saver.dirty) void saver.save(); };
    window.addEventListener('hashchange', flush);
    return () => window.removeEventListener('hashchange', flush);
  }, [saver]);

  // Đóng / tải lại trang khi còn thay đổi chưa lưu, đang bóc tách, hoặc bản chưa lưu thành phiên → trình duyệt hỏi lại.
  const unsafeToLeave = useRef(false);
  unsafeToLeave.current = loading || (!session && transactions.length > 0);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!saver.dirty && !saver.saving && !unsafeToLeave.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saver]);

  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => {
      if (saver.dirty && !saver.saving) void saver.save();
    }, AUTOSAVE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [session?.id, saver]); // eslint-disable-line react-hooks/exhaustive-deps

  const invoicesById = useMemo(() => new Map(invoices.map((invoice) => [invoice.id, invoice])), [invoices]);
  const bankNames = useMemo(() => new Map(statements.map((file) => [file.index, file.header.bankName || ''])), [statements]);
  const fileNames = useMemo(() => new Map(statements.map((file) => [file.index, file.name])), [statements]);

  const extract = async () => {
    setLoading(true);
    setError('');
    setNotice('');
    // Bản xem trước riêng: xóa tệp khỏi ô tải lên sau đó vẫn xem lại được trang sao kê gốc.
    const snapshot = statementFiles.map((item) => ({ ...item, previewUrl: URL.createObjectURL(item.file) }));
    let kept = false;
    const waiting: NonNullable<typeof extraction.current> = { kept: null };
    extraction.current = waiting;
    try {
      const data = new FormData();
      snapshot.forEach(({ file }) => data.append('files', file));
      if (forceAi) data.append('force', 'true');
      const { data: started } = await api.post<{ jobId: string; totalChunks: number; cachedChunks: number; excelFiles?: number }>('/statement/extract', data);
      if (!alive.current) return;
      setProgress({ done: 0, total: started.totalChunks, jobId: started.jobId, paused: false });

      let failures = 0;
      let job: ExtractionJob | undefined;
      const finished = (status?: ExtractionJob['status']) => status === 'DONE' || status === 'FAILED' || status === 'CANCELLED';
      while (!job || !finished(job.status)) {
        await sleep(POLL_INTERVAL_MS);
        if (!alive.current) return;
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

      if (!alive.current) return;
      const result = job.result;
      // Đã mở bản khác trong lúc chờ → dùng file lệnh chuyển tiền / hóa đơn của lần bóc tách này (cất lại lúc đóng bản cũ), không lấy của bản đang mở.
      const transferSource = waiting.kept?.transfers ?? transfersRef.current;
      let transferList = transferSource.orders;
      if (!transferList.length && transferSource.files.length) {
        // Có file lệnh chuyển tiền nhưng chưa bấm đọc → đọc luôn tại đây.
        const form = new FormData();
        transferSource.files.forEach(({ file }) => form.append('files', file));
        transferList = (await api.post<{ transfers: TransferOrder[] }>('/statement/transfers', form)).data.transfers;
        if (!waiting.kept) setTransfers(transferList);
      }
      // Gợi ý theo công ty đang chọn LÚC NÀY; đổi công ty giữa chừng thì gợi ý lại theo công ty mới.
      const suggest = async (list: Transaction[]) => {
        for (;;) {
          const current = companyRef.current;
          const names = [...result.files.map((file) => file.header.accountName || ''), current?.name || ''].filter(Boolean);
          const suggested = await suggestAccountingAsync(list, current, names, (done, total) => setSuggesting({ done, total }));
          if (companyRef.current?.id === current?.id) return suggested;
        }
      };
      let next: Transaction[];
      let transferNote = '';
      let used: Company | null;
      let attached: typeof invoicesRef.current;
      do {
        used = companyRef.current;
        attached = waiting.kept?.invoices ?? invoicesRef.current;
        next = await suggest(result.transactions);
        if (attached.list.length) next = autoMatchInvoices(next, attached.list);
        if (transferList.length) {
          const merged = applyTransfers(next, transferList);
          next = await suggest(merged.transactions);
          transferNote = transferSummary(merged);
        }
        // Lưu bản đang mở NGAY TRƯỚC khi thay bằng kết quả mới (gợi ý chạy vài giây, người dùng vẫn sửa được trong lúc đó).
        const closed = await flushSession();
        if (!alive.current) return;
        if (!closed) {
          // Mở bản khác đã dọn ô tải lên → trả tệp (cả file lệnh chuyển tiền) về để bấm lại được ngay.
          if (!statementFilesRef.current.length) {
            setStatementFiles(snapshot);
            kept = true;
            if (waiting.kept && !transfersRef.current.files.length && !transfersRef.current.orders.length) {
              setTransferFiles(waiting.kept.transfers.files.map((item) => ({ ...item, previewUrl: URL.createObjectURL(item.file) })));
              setTransfers(transferList);
            }
          }
          setNotice('Đã bóc tách xong nhưng giữ lại bản đang làm. Bấm "Bóc tách dữ liệu" lần nữa để lấy kết quả (không tốn thêm lượt AI).');
          return;
        }
        // Đổi công ty / sửa quy tắc đúng lúc đang lưu → gợi ý lại theo bản mới nhất. Từ đây tới lúc hiện kết quả không chờ gì nữa.
      } while (companyRef.current !== used);
      extractedFilesRef.current.forEach((item) => item && URL.revokeObjectURL(item.previewUrl));
      documentRef.current += 1;
      extraction.current = null;
      setExtractedFiles(snapshot);
      kept = true;
      saver.clear();
      sessionLoadedId.current = null;
      setSession(null);
      setStatements(result.files);
      setWarnings(result.warnings);
      setInvoices(attached.list);
      setInvoiceErrors(attached.errors);
      setTransactions(next);
      goTo('review');
      setOverride(false);
      setFocus(undefined);
      // Thông báo phần nào không tốn lượt gọi AI: tệp Excel đọc thẳng, phần PDF/ảnh đã có kết quả lưu.
      const excel = started.excelFiles || 0;
      const aiChunks = started.totalChunks - excel;
      const aiCalls = aiChunks - started.cachedChunks;
      const notes = [
        excel ? `Đọc trực tiếp ${excel} tệp Excel — không dùng AI` : '',
        started.cachedChunks ? `${started.cachedChunks}/${aiChunks} phần PDF/ảnh lấy từ kết quả đã lưu` : '',
        aiCalls > 0 && (excel || started.cachedChunks) ? `chỉ gọi AI cho ${aiCalls} phần` : '',
        aiCalls === 0 ? 'không tốn lượt gọi AI nào' : '',
      ].filter(Boolean);
      const extractNote = excel || started.cachedChunks ? `${notes.join(' · ')}.` : '';
      // Đặt cả khi trống: bỏ thông báo "Đã mở phiên…" / lỗi của bản vừa được thay.
      setNotice([extractNote, transferNote].filter(Boolean).join(' '));
      setError('');

      // Mỗi lần bóc tách tạo một phiên làm việc mới (tự lưu các lần sửa sau đó).
      const failed = await createSession({ version: 1, statements: result.files, transactions: next, warnings: result.warnings, invoices: attached.list, invoiceErrors: attached.errors });
      if (failed) setError(`Bóc tách xong nhưng chưa lưu được: ${failed} Bấm "Lưu bản này" ở đầu trang để thử lại.`);
    } catch (requestError) {
      setError(await errorMessage(requestError, requestError instanceof Error ? requestError.message : 'Đã xảy ra lỗi khi bóc tách sao kê.'));
    } finally {
      if (extraction.current === waiting) extraction.current = null;
      if (!kept) snapshot.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      setSuggesting(null);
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

  const transferSummary = (merged: ReturnType<typeof applyTransfers>) => {
    const parts = [`Lệnh chuyển tiền: ghép ${merged.matched} lệnh`];
    if (merged.split) parts.push(`tách ${merged.split} dòng phí`);
    if (merged.skipped) parts.push(`bỏ qua ${merged.skipped} lệnh không thành công`);
    if (merged.unmatched.length) parts.push(`${merged.unmatched.length} lệnh không thấy dòng sao kê khớp (${merged.unmatched.slice(0, 3).map((order) => order.beneficiary).join('; ')}${merged.unmatched.length > 3 ? '…' : ''})`);
    return `${parts.join(' · ')}.`;
  };

  /** Đọc file lệnh chuyển tiền; nếu đã có sao kê thì ghép luôn (chưa có thì ghép khi bóc tách xong). */
  const readTransfers = async () => {
    setTransferLoading(true);
    setError('');
    const startedFor = documentRef.current;
    const moved = () => documentRef.current !== startedFor;
    const movedNote = 'Bản đang làm đã đổi trong lúc đọc nên chưa ghép lệnh chuyển tiền vào bản đang mở. Muốn ghép thì chọn lại file và bấm "Đọc lệnh chuyển tiền".';
    try {
      const data = new FormData();
      transferFiles.forEach(({ file }) => data.append('files', file));
      const { data: result } = await api.post<{ transfers: TransferOrder[]; errors: string[] }>('/statement/transfers', data);
      if (moved()) {
        setNotice(movedNote);
        return;
      }
      setTransfers(result.transfers);
      const problems = result.errors.length ? ` ${result.errors.join(' ')}` : '';
      const base = transactionsRef.current;
      if (!base.length) {
        setNotice(`Đã đọc ${result.transfers.length} lệnh chuyển tiền — sẽ ghép vào sao kê khi bóc tách.${problems}`);
        return;
      }
      const merged = applyTransfers(base, result.transfers);
      const next = await suggestAccountingAsync(merged.transactions, companyRef.current, ownNames, (done, total) => setSuggesting({ done, total }));
      if (moved()) {
        setNotice(movedNote);
        return;
      }
      // Có sửa trong lúc chờ → ghép lại trên bản mới nhất, không đè mất chỗ vừa sửa.
      setTransactions((current) => (current === base ? next : suggestAccounting(applyTransfers(current, result.transfers).transactions, companyRef.current, ownNames)));
      setNotice(`${transferSummary(merged)}${problems}`);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không đọc được file lệnh chuyển tiền.'));
    } finally {
      setSuggesting(null);
      setTransferLoading(false);
    }
  };

  const extractInvoices = async () => {
    setInvoiceLoading(true);
    setError('');
    const startedFor = documentRef.current;
    try {
      const data = new FormData();
      invoiceFiles.forEach(({ file }) => data.append('files', file));
      const { data: result } = await api.post<{ invoices: Invoice[]; errors: string[] }>('/invoices/extract', data);
      if (documentRef.current !== startedFor) {
        setNotice('Bản đang làm đã đổi trong lúc đọc nên chưa ghép hóa đơn. Bấm "Đọc hóa đơn" lại nếu cần.');
        return;
      }
      setInvoices(result.invoices);
      setInvoiceErrors(result.errors);
      const cleared = transactionsRef.current.map((transaction) =>
        transaction.accounting ? { ...transaction, accounting: { ...transaction.accounting, invoiceIds: [] } } : transaction,
      );
      setTransactions(autoMatchInvoices(cleared, result.invoices));
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không đọc được hóa đơn.'));
    } finally {
      setInvoiceLoading(false);
    }
  };

  // Lần sửa cuối của công ty đang chọn (ai, lúc nào) — tải lại mỗi khi dữ liệu công ty đổi.
  const [companyLastEdit, setCompanyLastEdit] = useState<{ userEmail: string | null; at: string; summary: string } | null>(null);
  useEffect(() => {
    if (!company?.id) {
      setCompanyLastEdit(null);
      return;
    }
    // Nhật ký được ghi ngay sau khi lưu; chờ một chút rồi mới đọc.
    const timer = setTimeout(() => {
      api.get('/audit/last', { params: { entityType: 'company', entityId: company.id } })
        .then(({ data }) => setCompanyLastEdit(data || null))
        .catch(() => setCompanyLastEdit(null));
    }, 500);
    return () => clearTimeout(timer);
  }, [company]);

  /** Trả về '' nếu thành công, ngược lại là câu báo lỗi (để chỗ gọi hiện ngay cạnh nút bấm). */
  const withCompany = async (action: (current: Company) => Promise<Company>, failure: string): Promise<string> => {
    if (!company) return 'Chưa chọn công ty.';
    setCompanyBusy(true);
    setError('');
    try {
      const updated = await action(company);
      // Đã chuyển sang công ty khác trong lúc chờ thì không kéo về công ty cũ.
      if (companyRef.current?.id === updated.id) setCompany(updated);
      await refreshCompanies().catch(() => undefined);
      return '';
    } catch (requestError) {
      const text = await errorMessage(requestError, failure);
      setError(text);
      return text;
    } finally {
      setCompanyBusy(false);
    }
  };

  const createCompany = async (name: string) => {
    setCompanyBusy(true);
    try {
      const { data } = await api.post<Company>('/companies', { name });
      companyRequest.current += 1;
      setCompany(data);
      localStorage.setItem(LAST_COMPANY_KEY, data.id);
      await refreshCompanies();
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không tạo được công ty.'));
    } finally {
      setCompanyBusy(false);
    }
  };

  /** Nhập file vào danh sách đang có: hỏi nhập thêm / thay toàn bộ (danh sách trống thì không hỏi); hủy thì thôi. */
  const importCatalog = async (kind: ObjectKind, file: File) => {
    const key = kind === 'CUSTOMER' ? 'customers' : kind === 'SUPPLIER' ? 'suppliers' : 'employees';
    const mode = await askImportMode(company?.[key]?.length || 0, kind === 'CUSTOMER' ? 'khách hàng' : kind === 'SUPPLIER' ? 'nhà cung cấp' : 'nhân viên');
    if (!mode) return;
    return withCompany(async (current) => {
      const data = new FormData();
      data.append('file', file);
      data.append('mode', mode);
      const { data: updated } = await api.post<Company>(`/companies/${current.id}/catalog/${key}`, data);
      setNotice(`${mode === 'append' ? 'Đã nhập thêm, nay có' : 'Đã nhập'} ${kind === 'CUSTOMER' ? updated.customers.length + ' khách hàng' : kind === 'SUPPLIER' ? updated.suppliers.length + ' nhà cung cấp' : (updated.employees?.length || 0) + ' nhân viên'}.`);
      return updated;
    }, 'Không nhập được danh mục.');
  };

  const importItems = async (file: File) => {
    const mode = await askImportMode(company?.items?.length || 0, 'mặt hàng');
    if (!mode) return;
    return withCompany(async (current) => {
      const data = new FormData();
      data.append('file', file);
      data.append('mode', mode);
      const { data: updated } = await api.post<Company>(`/companies/${current.id}/catalog-items`, data);
      setNotice(`${mode === 'append' ? 'Đã nhập thêm, nay có' : 'Đã nhập'} ${updated.items?.length || 0} mặt hàng.`);
      return updated;
    }, 'Không nhập được danh sách hàng hóa, dịch vụ.');
  };

  const saveList = (kind: ListKind, rows: Record<string, string>[]) =>
    withCompany(async (current) => {
      const { data: updated } = await api.put<Company>(`/companies/${current.id}/lists/${kind}`, { rows });
      setNotice('Đã lưu danh sách.');
      return updated;
    }, 'Không lưu được danh sách.');

  const importBankAccounts = async (file: File) => {
    const mode = await askImportMode(company?.bankAccounts?.length || 0, 'tài khoản ngân hàng');
    if (!mode) return;
    return withCompany(async (current) => {
      const data = new FormData();
      data.append('file', file);
      data.append('mode', mode);
      const { data: updated } = await api.post<Company>(`/companies/${current.id}/bank-accounts`, data);
      setNotice(`${mode === 'append' ? 'Đã nhập thêm, nay có' : 'Đã nhập'} ${updated.bankAccounts?.length || 0} tài khoản ngân hàng.`);
      return updated;
    }, 'Không nhập được danh sách tài khoản ngân hàng.');
  };

  const importLedger = async (kind: LedgerKind, file: File) => {
    const mode = await askImportMode(company?.[kind]?.length || 0, kind === 'sales' ? 'dòng sổ bán hàng' : 'dòng sổ mua hàng');
    if (!mode) return;
    return withCompany(async (current) => {
      const data = new FormData();
      data.append('file', file);
      data.append('mode', mode);
      const { data: updated } = await api.post<Company>(`/companies/${current.id}/ledger/${kind}`, data);
      const verb = mode === 'append' ? 'Đã nhập thêm, nay có' : 'Đã nhập';
      setNotice(kind === 'sales' ? `${verb} ${updated.sales.length} chứng từ bán hàng.` : `${verb} ${updated.purchases.length} chứng từ mua hàng.`);
      return updated;
    }, 'Không nhập được file.');
  };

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
      const existing = next.find((alias) => !alias.direction && nameKey(alias.name) === nameKey(name));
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
    const failed = await withCompany(async (current) => (await api.put<Company>(`/companies/${current.id}/rules`, { rules })).data, 'Không lưu được quy tắc.');
    if (!failed) setRulesOpen(false);
    return failed;
  };

  /** Lưu đối tượng mới vào danh mục công ty (bỏ qua mã đã có). */
  const persistNewObjects = async (current: Company, objects: CatalogObject[]) => {
    if (!objects.length) return;
    const { data } = await api.post<Company>(`/companies/${current.id}/objects`, { objects });
    // Đã chuyển sang công ty khác trong lúc chờ thì không kéo về công ty cũ.
    if (companyRef.current?.id === data.id) setCompany(data);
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
      receiptCategories: [...RECEIPT_CATEGORIES],
      paymentCategories: [...PAYMENT_CATEGORIES],
      transactions: transactions.filter((transaction) => !transaction.duplicateOf).map((transaction) => ({
        date: transaction.transactionDate,
        documentNo: transaction.documentNo,
        category: categoryOf(transaction),
        debit: transaction.debitAmount,
        credit: transaction.creditAmount,
        description: transaction.description,
        beneficiary: transaction.beneficiary || '',
      })),
    };
  };

  const runExport = async (kind: ExportKind) => {
    // Sao kê chi tiết và danh sách đối tượng mới không phụ thuộc phần mềm nhận file.
    if (!exportFormat && kind !== 'statement' && kind !== 'new-objects') return;
    const format = exportFormat || 'ASP';
    // Mẫu ASP giữ tên file cũ; AMIS / SME thêm đuôi tên phần mềm (giống tên máy chủ đặt).
    const voucherFile = (name: string) => `${name}${format === 'ASP' ? '' : `_${format}`}.xlsx`;
    setExporting(kind);
    setError('');
    try {
      if (kind === 'all') {
        // Phiếu thu/chi chỉ đưa vào khi không còn lỗi chặn (hoặc đã xác nhận vẫn xuất), giống nút xuất lẻ.
        const vouchersAllowed = !!company && !!build && (!blockingIssues.length || override);
        if (company && (vouchersAllowed || newObjectsForExport.length)) await persistNewObjects(company, pendingNewObjects);
        await downloadFile('/export/all', {
          format,
          statement: statementReport(),
          receipts: vouchersAllowed ? build!.receipts : undefined,
          payments: vouchersAllowed && hasTemplate(format, 'payments') ? build!.payments : undefined,
          cashReceipts: vouchersAllowed ? build!.cashReceipts : undefined,
          cashPayments: vouchersAllowed ? build!.cashPayments : undefined,
          newObjects: company ? newObjectsForExport : undefined,
        }, 'Sao_ke_va_chung_tu.zip');
      } else if (kind === 'statement') {
        await downloadFile('/export/statement', statementReport(), 'Sao_ke_tai_khoan.xlsx');
      } else if (kind === 'new-objects') {
        if (company) await persistNewObjects(company, pendingNewObjects);
        await downloadFile('/export/new-objects', { objects: newObjectsForExport }, 'Danh_sach_doi_tuong_moi.xlsx');
      } else if (company && build) {
        await persistNewObjects(company, pendingNewObjects);
        const outputs = {
          receipts: [build.receipts, voucherFile('Phieu_thu_tien_gui')],
          payments: [build.payments, voucherFile('Phieu_chi_tien_gui')],
          'cash-receipts': [build.cashReceipts, voucherFile('Phieu_thu_tien_mat')],
          'cash-payments': [build.cashPayments, voucherFile('Phieu_chi_tien_mat')],
        } as const;
        const [rows, fileName] = outputs[kind];
        await downloadFile(`/export/${kind}`, { rows, format }, fileName);
      }
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không thể xuất file Excel.'));
    } finally {
      setExporting(null);
    }
  };

  /** Xem trang sao kê gốc; tệp gốc không còn thì báo rõ thay vì bấm không có gì xảy ra. */
  const openSource = (fileIndex: number, page: number) => {
    const file = extractedFiles[fileIndex];
    if (file) setPreview({ file, page });
    else setError(`Không có tệp gốc "${statements.find((item) => item.index === fileIndex)?.name || ''}" để xem (tệp chưa tải lại được từ máy chủ).`);
  };

  const openIssue = (issue: Issue, targetMode: TableMode) => {
    if (issue.transactionId) {
      setStep(targetMode === 'REVIEW' ? 'review' : 'accounting');
      setMode(targetMode);
      setFocus({ id: issue.transactionId, key: Date.now() });
      // Bảng giao dịch chỉ có sau khi bước mới hiển thị.
      setTimeout(() => document.getElementById('transactions')?.scrollIntoView({ behavior: 'smooth' }), 50);
    } else if (issue.fileIndex !== undefined) openSource(issue.fileIndex, issue.page || 1);
  };

  const reset = () => {
    documentRef.current += 1;
    if (extraction.current && !extraction.current.kept) extraction.current.kept = { transfers: transfersRef.current, invoices: invoicesRef.current };
    [...statementFiles, ...invoiceFiles, ...transferFiles, ...extractedFiles].forEach((item) => item && URL.revokeObjectURL(item.previewUrl));
    setStatementFiles([]);
    setTransferFiles([]);
    setTransfers([]);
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
    saver.clear();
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
      // Nạp công ty của bản lưu TRƯỚC khi đóng bản đang mở: từ lúc lưu nốt tới lúc hiện bản mới không chờ gì nữa.
      let nextCompany = companyRef.current;
      let companyError = '';
      if (saved.companyId && saved.companyId !== nextCompany?.id) {
        try {
          nextCompany = (await api.get<Company>(`/companies/${saved.companyId}`)).data;
        } catch (requestError) {
          // Đã xóa / hết quyền / lỗi mạng → bỏ chọn, tránh hạch toán theo nhầm công ty đang chọn. Bản lưu vẫn giữ công ty cũ.
          nextCompany = null;
          companyError = await errorMessage(requestError, 'Không tải được công ty.');
        }
      }
      if (!(await flushSession())) return;
      reset();
      const openedAs = documentRef.current;
      // Lần chọn công ty đang chờ trả lời (nếu có) không được đè lên công ty của bản vừa mở.
      companyRequest.current += 1;
      setCompanyBusy(false);
      if (companyRef.current?.id !== nextCompany?.id) {
        companyWithDocument.current = nextCompany;
        companyRef.current = nextCompany;
        setCompany(nextCompany);
        if (nextCompany) localStorage.setItem(LAST_COMPANY_KEY, nextCompany.id);
      }
      setStatements(data.statements || []);
      setTransactions(data.transactions || []);
      setWarnings(data.warnings || []);
      setInvoices(data.invoices || []);
      setInvoiceErrors(data.invoiceErrors || []);
      goTo('review');
      setSession({ id: saved.id, name: saved.name, note: saved.note, companyId: saved.companyId });
      if (companyError) setError(`Không mở được công ty của bản này: ${companyError} Bản lưu vẫn giữ công ty cũ; muốn hạch toán tiếp thì chọn công ty ở bước "Công ty & danh mục".`);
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
      ).catch(() => { if (documentRef.current === openedAs) setNotice('Đã mở phiên nhưng không tải lại được tệp sao kê gốc để xem trang.'); });
      if (documentRef.current === openedAs) setExtractedFiles(files);
      else files.forEach((item) => item && URL.revokeObjectURL(item.previewUrl));
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không mở được phiên làm việc.'));
    } finally {
      setOpeningSession(false);
    }
  };

  const steps: Step[] = [
    { id: 'setup', label: 'Công ty & danh mục', hint: company ? company.name : 'Chưa chọn công ty', state: company ? 'done' : undefined },
    {
      id: 'statement',
      label: 'Tải sao kê',
      hint: transactions.length ? `${transactions.length} giao dịch` : loading ? 'Đang bóc tách…' : 'Tải lên / mở bản đã lưu',
      state: transactions.length ? 'done' : undefined,
    },
    {
      id: 'review',
      label: 'Kiểm tra số liệu',
      disabled: !transactions.length,
      hint: transactions.length ? (reconciliation.errorCount ? `${reconciliation.errorCount} chỗ lệch` : 'Khớp sao kê') : undefined,
      state: !transactions.length ? undefined : reconciliation.errorCount ? 'error' : 'done',
    },
    {
      id: 'accounting',
      label: 'Hạch toán',
      disabled: !transactions.length,
      hint: transactions.length ? (build?.issues.length ? `${build.issues.length} lỗi` : company ? 'Đủ thông tin' : 'Chưa chọn công ty') : undefined,
      state: !transactions.length ? undefined : build?.issues.length || !company ? 'error' : 'done',
    },
    { id: 'export', label: 'Xuất file', disabled: !transactions.length, hint: transactions.length ? (blockingIssues.length ? `${blockingIssues.length} lỗi chặn` : 'Sẵn sàng') : undefined },
  ];
  /** Người dùng tự chuyển bước: bỏ thông báo xanh của bước trước. */
  const moveTo = (next: StepId) => { setNotice(''); goTo(next); };
  const stepIndex = steps.findIndex((item) => item.id === step);
  const previousStep = steps[stepIndex - 1];
  const nextStep = steps[stepIndex + 1];

  return (
    <main className="min-h-screen pb-12">
      <header className="app-header">
        <div className="page-wide flex items-center justify-between gap-4 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button className="brand-mark brand-home" onClick={onHome} disabled={!onHome} title="Về trang chủ" aria-label="Về trang chủ" type="button"><BrandLogo /></button>
            <div className="min-w-0">
              <div className="font-bold tracking-tight text-slate-900">Dịch vụ kế toán <span className="font-normal text-slate-400">· Sao kê → MISA</span></div>
              {/* Bản đang làm + trạng thái lưu: thấy ở mọi bước. */}
              {session ? (
                <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500">
                  <span className="truncate" title={session.name}>{session.name}</span>
                  <span className="session-save-state">
                    {saveState === 'saving' ? <><LoaderCircle size={13} className="animate-spin" /> Đang lưu…</>
                      : saveState === 'pending' ? <><LoaderCircle size={13} /> Có thay đổi</>
                      : saveState === 'error' ? <><CloudOff size={13} className="text-rose-600" /> Chưa lưu được</>
                        : savedAt ? <><Cloud size={13} className="text-emerald-600" /> Đã lưu {savedAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</> : null}
                  </span>
                  {(saveState === 'pending' || saveState === 'error') && (
                    <button className="link-button" onClick={() => void saver.save()} type="button"><Save size={12} /> Lưu ngay</button>
                  )}
                </div>
              ) : (
                transactions.length > 0 && !loading
                  ? <div className="flex items-center gap-2 text-xs text-rose-700"><CloudOff size={13} /> Bản này chưa được lưu
                      <button className="link-button" disabled={saveState === 'saving'} onClick={async () => { const failed = await createSession({ version: 1, statements, transactions, warnings, invoices, invoiceErrors }); setError(failed); }} type="button"><Save size={12} /> Lưu bản này</button>
                    </div>
                  : <div className="text-xs text-slate-500">{company?.name || 'Chưa mở bản làm việc nào'}</div>
              )}
            </div>
          </div>
          <div className="flex flex-none items-center gap-2">
            {onHome && (
              <button className="button button-ghost" onClick={onHome} title="Về trang chủ (bản đang làm vẫn giữ nguyên)" type="button">
                <LayoutGrid size={15} /> <span className="hidden sm:inline">Trang chủ</span>
              </button>
            )}
            {transactions.length > 0 && (
              <button className="button button-secondary" disabled={loading || openingSession} onClick={async () => { if (await flushSession()) { reset(); goTo('statement'); } }} title="Đóng bản đang làm (đã tự lưu) để tải sao kê khác" type="button">
                <RotateCcw size={15} /> <span className="hidden sm:inline">Làm bản mới</span>
              </button>
            )}
            <UserMenu
              name={user?.name || ''}
              email={user?.email || ''}
              isAdmin={isAdmin}
              isStaff={isStaff}
              onAccount={() => setAccountOpen(true)}
              onLogout={() => void logout()}
            />
          </div>
        </div>
        <StepNav steps={steps} active={step} onSelect={moveTo} />
      </header>

      <div className="page-wide pt-6">
        {error && <div className="error-banner" ref={errorRef} role="alert">{error}</div>}
        {notice && <div className="notice-banner" role="status">{notice}</div>}
        {suggesting && (
          <div className="notice-banner" role="status">
            Đang gợi ý hạch toán… {suggesting.done.toLocaleString('vi-VN')}/{suggesting.total.toLocaleString('vi-VN')} dòng
            <div className="progress-track mt-2"><div className="progress-bar" style={{ width: `${suggesting.total ? (suggesting.done / suggesting.total) * 100 : 0}%` }} /></div>
          </div>
        )}

        <div className="space-y-5">
          {/* ---------- 1. Công ty & danh mục ---------- */}
          {step === 'setup' && (
            <>
              <CompanyPanel
                companies={companies}
                company={company}
                suggestedName={statements[0]?.header.accountName || ''}
                busy={companyBusy}
                onSelect={selectCompany}
                onCreate={isStaff ? createCompany : undefined}
                onImportCatalog={importCatalog}
                onImportLedger={importLedger}
                onImportBankAccounts={importBankAccounts}
                onImportItems={importItems}
                onSaveList={saveList}
                onSaveAliases={saveAliases}
                onSaveSettings={saveSettings}
                onOpenRules={() => setRulesOpen(true)}
                onSaveRules={(rules) => void saveRules(rules)}
                lastEdit={companyLastEdit}
              />
            </>
          )}

          {/* ---------- 2. Tải sao kê ---------- */}
          {step === 'statement' && (
            <>
              {!company && (
                <div className="warning-banner flex flex-wrap items-center justify-between gap-2">
                  <span>Chưa chọn <b>công ty khách hàng</b> — vẫn bóc tách được, nhưng cần chọn công ty để hạch toán và xuất phiếu.</span>
                  <button className="button button-secondary" onClick={() => goTo('setup')} type="button"><Building2 size={14} /> Chọn công ty</button>
                </div>
              )}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <UploadZone
                  files={statementFiles}
                  onFilesChange={(list) => {
                    // File lệnh chuyển tiền (Transferpresent_list…) thả nhầm vào ô sao kê → tự chuyển sang ô Lệnh chuyển tiền.
                    const moved = list.filter((item) => /transfer/i.test(item.file.name));
                    if (moved.length) {
                      setTransferFiles((current) => [...current, ...moved.filter((item) => !current.some((existing) => existing.file.name === item.file.name))]);
                      setNotice(`Đã chuyển ${moved.length} file lệnh chuyển tiền sang ô "Lệnh chuyển tiền" — bấm "Bóc tách dữ liệu" là tự ghép luôn.`);
                    }
                    setStatementFiles(list.filter((item) => !/transfer/i.test(item.file.name)));
                  }}
                  onExtract={extract}
                  loading={loading}
                  eyebrow="SAO KÊ NGÂN HÀNG"
                  title="Tải lên sao kê"
                  hint="Excel tải từ internet banking (đọc thẳng, không tốn AI) hoặc PDF scan / ảnh (đọc bằng AI). Tối đa 20 tệp, nhiều kỳ được tự sắp xếp."
                  formats="EXCEL (.xlsx, .xls) · PDF, JPG, PNG, WEBP"
                  accept=".xlsx,.xls,.jpg,.jpeg,.png,.webp,.pdf"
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
                    <div className="mt-4">
                      <label className="flex items-center gap-2 text-xs text-slate-600" title="Mặc định tệp đã từng bóc tách sẽ dùng lại kết quả đã lưu, không tốn lượt gọi AI.">
                        <input type="checkbox" checked={forceAi} onChange={(event) => setForceAi(event.target.checked)} />
                        Đọc lại bằng AI (bỏ qua kết quả đã lưu của tệp đã từng bóc tách)
                      </label>
                      <KeysSummary />
                    </div>
                  )}
                  storageNote="Tệp gốc được lưu trên máy chủ để mở lại bản này và xem trang gốc."
                />
                <UploadZone
                  files={transferFiles}
                  onFilesChange={setTransferFiles}
                  onExtract={readTransfers}
                  loading={transferLoading}
                  eyebrow="TÙY CHỌN"
                  title="Lệnh chuyển tiền (file transfer)"
                  hint="File Excel Transfer…list…xlsx tải từ Vietcombank. Chỉ lệnh trạng thái Thành công được dùng: thêm cột Người thụ hưởng và tách giao dịch có phí thành 2 dòng (số tiền giao dịch / số tiền phí). Đọc thẳng, không dùng AI."
                  formats="EXCEL (.xlsx, .xls)"
                  accept=".xlsx,.xls"
                  isAccepted={isTransferFile}
                  maxFiles={10}
                  actionLabel="Đọc lệnh chuyển tiền"
                  loadingLabel="Đang đọc..."
                />
                {SHOW_INVOICE_UPLOAD && <UploadZone
                  files={invoiceFiles}
                  onFilesChange={setInvoiceFiles}
                  onExtract={extractInvoices}
                  loading={invoiceLoading}
                  eyebrow="TÙY CHỌN"
                  title="Hóa đơn đi kèm"
                  hint="Hóa đơn điện tử XML hoặc .zip tải từ cổng hoadondientu.gdt.gov.vn (đọc chính xác, không dùng AI); PDF/ảnh được đọc bằng AI và cần kiểm tra."
                  formats="ZIP, XML, PDF, JPG, PNG, WEBP"
                  accept=".zip,.xml,.pdf,.jpg,.jpeg,.png,.webp"
                  isAccepted={isInvoiceFile}
                  maxFiles={100}
                  actionLabel="Đọc hóa đơn"
                  loadingLabel="Đang đọc..."
                />}
              </div>
              <SessionsPanel
                companyId={company?.id ?? null}
                companyNames={new Map(companies.map((item) => [item.id, item.name]))}
                current={session}
                issues={sessionIssues}
                refreshKey={sessionsVersion}
                opening={openingSession}
                onOpen={(id) => void openSession(id)}
                onChange={(patch) => setSession((current) => (current ? { ...current, ...patch } : current))}
                onDeleted={(id) => { if (sessionRef.current?.id === id) { saver.clear(); setSession(null); setSaveState('idle'); setSavedAt(null); } }}
              />
            </>
          )}

          {/* ---------- 3. Kiểm tra số liệu ---------- */}
          {step === 'review' && transactions.length > 0 && (
            <ReconciliationPanel reconciliation={reconciliation} warnings={warnings} onOpenPage={openSource} onGoToRow={(issue) => openIssue(issue, 'REVIEW')} />
          )}

          {/* ---------- 4. Hạch toán ---------- */}
          {step === 'accounting' && transactions.length > 0 && (
            <>
              {!company && (
                <div className="warning-banner flex flex-wrap items-center justify-between gap-2">
                  <span>Chọn <b>công ty khách hàng</b> để có danh mục đối tượng, quy tắc hạch toán và sổ bán / mua hàng.</span>
                  <button className="button button-secondary" onClick={() => goTo('setup')} type="button"><Building2 size={14} /> Chọn công ty</button>
                </div>
              )}
              {company && (
                <AliasSuggestionsPanel
                  transactions={transactions}
                  company={company}
                  ownNames={ownNames}
                  busy={companyBusy}
                  key={company.id}
                  onAdd={(additions) => void addAliases(additions)}
                />
              )}
            </>
          )}
          {/* Giữ nguyên (chỉ ẩn) khi sang bước khác để không mất viết tắt / quy tắc đang sửa dở. */}
          {company && transactions.length > 0 && (
            <div className="tool-grid" hidden={step !== 'accounting'}>
              <AliasCard key={`alias-${company.id}`} company={company} busy={companyBusy} onSave={saveAliases} />
              <RulesEditor key={`rules-${company.id}`} inline rules={company.rules} saving={companyBusy} onSave={saveRules} transactions={step === 'accounting' ? transactions : NO_TRANSACTIONS} seed={ruleSeed} />
            </div>
          )}

          {(step === 'review' || step === 'accounting') && transactions.length > 0 && (
            <div id="transactions" className="step-anchor">
              <TransactionTable
                transactions={transactions}
                fileNames={fileNames}
                bankNames={bankNames}
                checks={reconciliation.rows}
                voucherNos={build?.voucherNoById || new Map()}
                invoicesById={invoicesById}
                company={company}
                ownNames={ownNames}
                mode={mode}
                onChange={setTransactions}
                onPreview={openSource}
                suggesting={suggesting}
                resuggestMessage={resuggestMessage}
                onResuggest={() => {
                  const base = transactions;
                  const startedFor = documentRef.current;
                  setResuggestMessage('');
                  setSuggesting({ done: 0, total: base.length });
                  void suggestAccountingAsync(base, company, ownNames, (done, total) => setSuggesting({ done, total })).then((next) => {
                    setSuggesting(null);
                    // Đã mở bản khác trong lúc chờ → kết quả này không còn dùng.
                    if (documentRef.current !== startedFor) return;
                    // Đếm dòng thay đổi đối tượng / TK / loại phiếu để báo cho người dùng.
                    const key = (item: Transaction) => {
                      const a = item.accounting;
                      return a ? [a.objectCode, a.debitAccount, a.creditAccount, a.voucherType || '', a.excluded ? 1 : 0].join('|') : '';
                    };
                    const changed = next.filter((item, index) => key(item) !== key(base[index])).length;
                    setResuggestMessage(
                      `Đã gợi ý lại ${next.length.toLocaleString('vi-VN')} dòng · ${changed ? `${changed.toLocaleString('vi-VN')} dòng thay đổi` : 'không có dòng nào thay đổi'}`,
                    );
                    setTimeout(() => setResuggestMessage(''), 10000);
                    setTransactions((current) => (current === base ? next : suggestAccounting(current, companyRef.current, ownNames)));
                  }).catch((suggestError: unknown) => {
                    // Trước đây lỗi ở đây làm nút kẹt mãi ở "đang gợi ý" → giờ mở lại nút và báo lỗi.
                    console.error('[Gợi ý lại]', suggestError);
                    setSuggesting(null);
                    setResuggestMessage(`Gợi ý lại bị lỗi: ${suggestError instanceof Error ? suggestError.message : String(suggestError)}`);
                  });
                }}
                onPreferCode={(name, code) => void preferCode(name, code)}
                onCreateRule={company ? (transaction) => setRuleSeed({ key: Date.now(), rule: ruleFromTransaction(transaction) }) : undefined}
                focus={focus}
              />
            </div>
          )}

          {step === 'accounting' && transactions.length > 0 && (
            <>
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
              {company && <LedgerReportPanel transactions={transactions} company={company} ownNames={ownNames} />}
            </>
          )}

          {/* ---------- 5. Xuất file ---------- */}
          {step === 'export' && transactions.length > 0 && (
            company ? (
              <ExportPanel
                format={exportFormat}
                onFormatChange={setExportFormat}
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
            ) : (
              <section className="card">
                <p className="eyebrow">XUẤT FILE</p>
                <h2>Xuất file import phần mềm kế toán</h2>
                <div className="warning-banner mt-3">
                  Để tải <b>Phiếu thu / Phiếu chi</b> (ASP, MISA AMIS, MISA SME) cần chọn hoặc tạo <b>công ty khách hàng</b> và nhập danh mục khách hàng /
                  nhà cung cấp (để điền mã đối tượng). Sao kê chi tiết thì tải được ngay.
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className="button button-primary" onClick={() => goTo('setup')} type="button">Chọn / tạo công ty</button>
                  <button className="button button-secondary" disabled={exporting !== null} onClick={() => runExport('statement')} type="button">Tải sao kê chi tiết (Excel)</button>
                </div>
              </section>
            )
          )}

          {/* Chuyển bước: luôn ở cuối nội dung. */}
          <div className="step-footer">
            {previousStep ? (
              <button className="button button-ghost" onClick={() => moveTo(previousStep.id)} type="button"><ArrowLeft size={15} /> {previousStep.label}</button>
            ) : <span />}
            {nextStep && (
              <button className="button button-primary" disabled={nextStep.disabled} onClick={() => moveTo(nextStep.id)} title={nextStep.disabled ? 'Cần tải sao kê lên trước' : undefined} type="button">
                Tiếp: {nextStep.label} <ArrowRight size={15} />
              </button>
            )}
          </div>
        </div>
        <footer className="page-footer">Công cụ hỗ trợ nghiệp vụ kế toán · Dữ liệu AI là gợi ý; vui lòng đối chiếu trước khi hạch toán.</footer>
      </div>
      <ImagePreviewModal file={preview?.file} page={preview?.page} onClose={() => setPreview(undefined)} />
      {accountOpen && <AccountPanel onClose={() => setAccountOpen(false)} />}
      {rulesOpen && company && (
        <RulesEditor
          rules={company.rules}
          saving={companyBusy}
          onSave={saveRules}
          onClose={() => setRulesOpen(false)}
          objects={[...company.customers, ...company.suppliers, ...(company.employees || [])]}
        />
      )}
    </main>
  );
}
