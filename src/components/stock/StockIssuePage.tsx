import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bot, FileSpreadsheet, ClipboardCopy, ClipboardPaste, ChevronDown, ChevronRight, Download, FileText, FolderOpen, Pencil, RefreshCw, Save, Trash2, Upload, X } from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { SearchSelect } from '../common/SearchSelect';
import { FormRuleEditor } from './FormRuleEditor';
import { DocPreview, DocResults, DocRuleEditor } from './DocRuleViews';
import { ScanReview, ScanSample } from './ScanReview';
import { PURCHASE_LIST_RULE, SCAN_BATCH, type ScanData, type ScanPage, isScanOnly, scanData, scanSpec, scanToDoc, scanToSlip } from '../../lib/stock/scanRead';
import { type DocRule, type ExcelSample, autoFixDocRule, checkDocSample, cleanDocRule, isDocRule } from '../../lib/stock/docRule';
import { api, downloadFile, errorMessage } from '../../lib/core/api';
import { useAuth } from '../../lib/core/auth';
import { confirmDialog } from '../../lib/ui/confirm';
import { useLeaveGuard } from '../../lib/ui/leaveGuard';
import { copyText } from '../../lib/ui/copyText';
import { readPdfFile, shrinkPhoto } from '../../lib/stock/pdfText';
import { type PickedFile, pickedFromDrop, pickedFromList } from '../../lib/stock/dropFiles';
import { GEMINI_PROMPT, parseGeminiAnswer } from '../../lib/stock/geminiPrompt';
import { type ExcelLayout, type FormRule, type IssueSlip, type PdfDoc, cleanRule, docLines, guessRule, hasText, orderSlips, readSlips, textForAi } from '../../lib/stock/stockIssue';
import type { CompanySummary } from '../../types/transaction';
import { SheetTable } from '../common/SheetTable';

type AnyRule = FormRule | DocRule;
const cleanAny = (rule: unknown): AnyRule => (isDocRule(rule) ? cleanDocRule(rule) : cleanRule(rule));

interface StoredForm {
  companyId: string;
  /** Mẫu đọc bảng hàng (phiếu kho) hoặc mẫu tổng quát (giấy tờ bất kỳ, AI lập từ PDF mẫu + Excel mẫu). */
  rule: AnyRule;
  sampleName: string;
  source: 'auto' | 'ai' | 'manual' | 'copy';
  updatedBy: string;
  updatedAt: string;
}

const COMPANY_KEY = 'stockIssue.company';
/** Các bản AI đã làm mà chưa lưu (giữ qua lần tải lại trang), theo công ty. */
const VERSIONS_KEY = (companyId: string) => `stockIssue.aiVersions.${companyId}`;
const MAX_VERSIONS = 8;
interface AiVersion { rule: DocRule; problems: number; label: string; at: string }
const loadVersions = (companyId: string): AiVersion[] => {
  try {
    const list = JSON.parse(localStorage.getItem(VERSIONS_KEY(companyId)) || '[]') as AiVersion[];
    return Array.isArray(list) ? list.map((item) => ({ ...item, rule: cleanDocRule(item.rule) })) : [];
  } catch { return []; }
};
const storeVersions = (companyId: string, list: AiVersion[]) => {
  try {
    if (list.length) localStorage.setItem(VERSIONS_KEY(companyId), JSON.stringify(list.slice(-MAX_VERSIONS)));
    else localStorage.removeItem(VERSIONS_KEY(companyId));
  } catch { /* bỏ qua */ }
};
const sameRule = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const SOURCE_NAMES: Record<StoredForm['source'], string> = { auto: 'tự đoán từ phiếu mẫu', ai: 'AI đọc phiếu mẫu', manual: 'sửa tay', copy: 'chép từ công ty khác' };
const EMPTY_RULE: FormRule = { version: 1, title: 'PHIẾU XUẤT KHO', fields: {}, columns: [], tableEnd: ['Cộng'], decimal: ',', ignore: [] };

const qty = (value: number | null) => (value === null ? '' : value.toLocaleString('vi-VN', { maximumFractionDigits: 4 }));
const slipKey = (slip: IssueSlip) => `${slip.file}#${slip.page}`;
const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
/** Ảnh chụp giấy tờ đưa thẳng vào (không nằm trong PDF): coi như một trang ảnh. */
const isPhoto = (file: File) => /\.(jpe?g|png|webp)$/i.test(file.name) && /^image\/(jpeg|png|webp)$/.test(file.type);
/** Từ chừng này trang ảnh trở lên thì hỏi trước khi gọi AI (tốn lượt). */
const ASK_FROM = 21;
const isPdf = (file: File) => /\.pdf$/i.test(file.name) || file.type === 'application/pdf';

/** Nhật ký một lượt AI backend trả kèm (/stock-issue/learn-doc). */
interface LearnAiInfo { model: string | null; seconds: number; calls: { model: string; attempt: number; ms: number; result: 'ok' | 'quá tải' | 'lỗi khác'; code?: number | string; key?: string }[] }
/** "(gemini-3.5-flash trả lời; gemini-3.6-flash quá tải 2 lần)" — rỗng nếu backend không gửi nhật ký. */
function describeAi(ai: LearnAiInfo | undefined) {
  if (!ai || !Array.isArray(ai.calls)) return '';
  const failed = new Map<string, number>();
  for (const call of ai.calls) {
    if (call.result === 'ok') continue;
    const label = call.result === 'quá tải' ? `${call.model} quá tải` : `${call.model} lỗi${call.code !== undefined ? ` ${call.code}` : ''}`;
    failed.set(label, (failed.get(label) ?? 0) + 1);
  }
  const parts = [...(ai.model ? [`${ai.model} trả lời`] : []), ...[...failed].map(([label, count]) => `${label} ${count} lần`)];
  return parts.length ? ` (${parts.join('; ')})` : '';
}

/** Bảng dòng hàng của một phiếu (xem thử phiếu mẫu / mở rộng một phiếu). */
function LinesTable({ slip }: { slip: IssueSlip }) {
  return (
    <div className="table-scroll" style={{ maxHeight: 420 }}>
      <SheetTable sheet="stock-lines" className="transaction-table" style={{ minWidth: 760 }}>
        <thead><tr><th>TT</th><th>Tên vật tư, hàng hóa</th><th>Mã hiệu</th><th>ĐVT</th><th className="text-right">Đơn giá</th><th className="text-right">Số lượng</th><th className="text-right">K.Mại</th><th className="text-right">Thành tiền</th></tr></thead>
        <tbody>
          {slip.lines.length === 0 && <tr><td className="empty-table" colSpan={8}>Không đọc được dòng hàng nào.</td></tr>}
          {slip.lines.map((line, index) => (
            <tr key={index}>
              <td>{line.stt ?? ''}</td><td>{line.ten}</td><td className="whitespace-nowrap">{line.ma}</td><td>{line.dvt}</td>
              <td className="text-right">{qty(line.donGia)}</td><td className="text-right font-semibold">{qty(line.soLuong)}</td><td className="text-right">{qty(line.chietKhau)}</td><td className="text-right">{qty(line.thanhTien)}</td>
            </tr>
          ))}
          {slip.total && (
            <tr className="font-semibold"><td /><td>Cộng (in trên phiếu)</td><td /><td /><td /><td className="text-right">{qty(slip.total.soLuong)}</td><td className="text-right">{qty(slip.total.chietKhau)}</td><td className="text-right">{qty(slip.total.thanhTien)}</td></tr>
          )}
        </tbody>
      </SheetTable>
    </div>
  );
}

function Warnings({ slip }: { slip: IssueSlip }) {
  if (!slip.warnings.length) return null;
  return <>{slip.warnings.map((warning, index) => <div key={index} className="flex items-start gap-1 text-xs text-amber-700"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {warning}</div>)}</>;
}

/** Thử nghiệm: phiếu PDF → Excel theo "mẫu đọc" riêng từng công ty. Trang có chữ thật đọc tại chỗ, không AI; chỉ trang là ảnh chụp mới gửi AI. */
export function StockIssuePage({ onHome, active = true }: { onHome: () => void; /** Đang hiện trên màn hình (về trang chủ thì chỉ ẩn). */ active?: boolean }) {
  const { isStaff } = useAuth();
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [companyId, setCompanyId] = useState(() => { try { return localStorage.getItem(COMPANY_KEY) || ''; } catch { return ''; } });
  /** undefined = đang tải; null = công ty chưa có mẫu đọc. */
  const [form, setForm] = useState<StoredForm | null | undefined>(undefined);
  const [forms, setForms] = useState<StoredForm[]>([]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<AnyRule | null>(null);
  /** File Excel mẫu (để AI đọc cùng PDF mẫu) và dữ liệu của nó (để so kết quả đọc). */
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [excelSample, setExcelSample] = useState<ExcelSample[] | null>(null);
  /** Trạng thái khi đang chờ AI: đang làm gì + giờ bắt đầu (để đếm giây). */
  const [aiStatus, setAiStatus] = useState<{ text: string; since: number; steps: string[] } | null>(null);
  /** Tăng khi đổi công ty: lượt đọc file đang chạy của công ty trước tự dừng. */
  const readTurn = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!aiStatus) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [aiStatus]);
  const [draftSource, setDraftSource] = useState<StoredForm['source']>('auto');
  const [versions, setVersions] = useState<AiVersion[]>([]);
  const pushVersions = (added: AiVersion[]) => setVersions((current) => {
    const next = [...current, ...added].slice(-MAX_VERSIONS);
    storeVersions(companyId, next);
    return next;
  });
  const [sample, setSample] = useState<PdfDoc | null>(null);
  /** Phiếu mẫu là ảnh chụp: ảnh tối đa 2 trang đầu, và giá trị AI đọc thử được trên trang đầu. */
  const [sampleScan, setSampleScan] = useState<{ name: string; pages: number; blobs: Blob[]; url: string; read?: { fields: Record<string, string>; items: Record<string, string>[] } } | null>(null);
  useEffect(() => { const url = sampleScan?.url; return () => { if (url) URL.revokeObjectURL(url); }; }, [sampleScan?.url]);
  const [docs, setDocs] = useState<PdfDoc[]>([]);
  /** Các trang là ảnh chụp (AI đọc). */
  const [scans, setScans] = useState<ScanPage[]>([]);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const scanUrls = useRef<string[]>([]);
  const dropScans = () => { scanUrls.current.forEach((url) => URL.revokeObjectURL(url)); scanUrls.current = []; setScans([]); setScanProgress(null); };
  const [failed, setFailed] = useState<{ name: string; reason: string }[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState<'' | 'sample' | 'excel' | 'learn' | 'save' | 'export'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dragging, setDragging] = useState(false);
  const [perSlipSheets, setPerSlipSheets] = useState(true);
  const [geminiAnswer, setGeminiAnswer] = useState('');
  /** Lời nhắc đang dùng: có PDF mẫu → lời dặn mẫu tổng quát + chữ của PDF mẫu; chưa có → lời nhắc phiếu kho cũ. */
  const [promptText, setPromptText] = useState(GEMINI_PROMPT);
  const [view, setView] = useState<'all' | 'warn'>('all');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const sampleInput = useRef<HTMLInputElement>(null);
  const excelInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const loadForms = () => api.get<StoredForm[]>('/stock-issue/forms').then(({ data }) => setForms(data)).catch(() => undefined);
  // Mở lại trang thì lấy lại danh sách: có thể vừa thêm / đổi tên công ty ở Quản trị.
  useEffect(() => {
    if (!active) return;
    api.get<CompanySummary[]>('/companies').then(({ data }) => setCompanies(data)).catch(async (requestError) => setError(await errorMessage(requestError, 'Không tải được danh sách công ty.')));
    void loadForms();
  }, [active]);

  useEffect(() => {
    try { localStorage.setItem(COMPANY_KEY, companyId); } catch { /* bỏ qua */ }
    setEditing(false); setDraft(null); setSample(null); setSampleScan(null); setExcelFile(null); setExcelSample(null); setNotice(''); setError(''); setPromptText(GEMINI_PROMPT);
    setVersions(companyId ? loadVersions(companyId) : []);
    // Phiếu đã đưa vào là của công ty trước: đổi công ty thì bỏ (kể cả lượt đang đọc dở), không đọc nhầm bằng mẫu của công ty khác.
    readTurn.current += 1;
    setDocs([]); dropScans(); setFailed([]); setSkipped(0); setProgress(null); setRemoved(new Set()); setExpanded(new Set());
    if (!companyId) { setForm(undefined); return; }
    let live = true;
    setForm(undefined);
    api.get<StoredForm | { companyId: string; rule: null }>(`/stock-issue/forms/${encodeURIComponent(companyId)}`)
      .then(({ data }) => {
        if (!live) return;
        const stored = data.rule ? { ...(data as StoredForm), rule: cleanAny(data.rule) } : null;
        setForm(stored);
        // Công ty có bố cục Excel riêng thì theo lựa chọn "mỗi phiếu một sheet" của bố cục đó.
        setPerSlipSheets(stored && !isDocRule(stored.rule) && stored.rule.excel ? stored.rule.excel.perSlipSheets : true);
        if (!stored) setEditing(true);
      })
      .catch(async (requestError) => { if (live) { setForm(null); setError(await errorMessage(requestError, 'Không tải được mẫu đọc của công ty.')); } });
    return () => { live = false; };
  }, [companyId]);

  const company = companies.find((item) => item.id === companyId);
  const companyName = (id: string) => companies.find((item) => item.id === id)?.name || id;
  const copyChoices = forms.filter((item) => item.companyId !== companyId && companies.some((other) => other.id === item.companyId));

  // ---------- lập mẫu đọc ----------
  /** File Excel tổng hợp mẫu của công ty → bố cục Excel xuất ra (backend đoán theo tiêu đề cột, không dùng AI). */
  const pickExcel = async (file: File | undefined) => {
    if (!file) return;
    setExcelFile(file); setExcelSample(null); setError(''); setNotice('');
    // Dữ liệu ô của Excel mẫu (không AI): để so ngay mẫu dán từ Gemini / mẫu sửa tay với Excel mẫu.
    const sampleBody = new FormData();
    sampleBody.append('file', file);
    void api.post<ExcelSample[]>('/stock-issue/excel-sample', sampleBody).then(({ data }) => setExcelSample(data)).catch(() => undefined);
    const hint = `Đã chọn Excel mẫu "${file.name}". Bấm "Nhờ AI đọc PDF mẫu + Excel mẫu" để AI tự lập cách đọc và bố cục Excel giống file này (1–2 lượt AI).`;
    // Phiếu kho dạng bảng hàng: thử lấy bố cục cột ngay (không AI); giấy tờ khác thì để AI làm.
    const current = draft || form?.rule || null;
    if (current && isDocRule(current)) { setNotice(hint); return; }
    setBusy('excel');
    try {
      const data = new FormData();
      data.append('file', file);
      const { data: guessed } = await api.post<{ layout: ExcelLayout; unmatched: string[]; otherSheets: number }>('/stock-issue/excel-layout', data);
      setDraft((previous) => ({ ...((previous && !isDocRule(previous) ? previous : null) || (form?.rule && !isDocRule(form.rule) ? form.rule : null) || { ...EMPTY_RULE }), excel: guessed.layout }));
      setDraftSource('manual');
      const missing = guessed.unmatched.length ? ` Chưa nhận ra cột: ${guessed.unmatched.join(', ')}.` : '';
      setNotice(`Đã lấy bố cục Excel từ "${file.name}" theo kiểu phiếu kho: sheet "${guessed.layout.sheetName}", ${guessed.layout.columns.length} cột.${missing} Giấy tờ không phải phiếu kho dạng bảng hàng thì bấm "Nhờ AI đọc PDF mẫu + Excel mẫu".`);
    } catch {
      setNotice(hint);
    } finally {
      setBusy('');
    }
  };

  /** Tự đoán chỉ biết cách đọc phiếu: giữ lại bố cục Excel đã lấy từ file Excel mẫu. */
  const keepExcel = (guessed: FormRule): FormRule => (draft && !isDocRule(draft) && draft.excel ? { ...guessed, excel: draft.excel } : guessed);
  const guessAgain = () => {
    const guessed = sample && guessRule(sample);
    if (!guessed) { setError('Không tự nhận ra bảng hàng của mẫu phiếu này — bấm "Nhờ AI đọc phiếu mẫu" hoặc sửa tay.'); return; }
    setDraft(keepExcel(guessed)); setDraftSource('auto'); setError('');
    setNotice('Đã tự đoán lại mẫu đọc từ phiếu mẫu. Xem thử bên dưới rồi bấm Lưu.');
  };

  const pickSample = async (file: File | undefined) => {
    if (!file) return;
    setBusy('sample'); setError(''); setNotice('');
    try {
      const photo = isPhoto(file) ? await shrinkPhoto(file) : null;
      const read = photo ? null : await readPdfFile(file);
      const blobs = photo ? [photo] : read!.scans.map((page) => page.blob);
      if (!read || !hasText(read.doc)) {
        if (!blobs.length) throw new Error('File này không có chữ, cũng không có ảnh nào để đọc.');
        setSample(null);
        setSampleScan({ name: file.name, pages: blobs.length, blobs: blobs.slice(0, 2), url: URL.createObjectURL(blobs[0]) });
        setNotice(`"${file.name}" là ảnh chụp / scan. ${excelFile ? '' : 'Muốn Excel theo kiểu riêng thì chọn thêm Excel mẫu, rồi '}${excelFile ? 'Bấm' : 'bấm'} "Nhờ AI đọc phiếu mẫu": AI nhìn ảnh, tự lập danh sách thông tin và các cột Excel (1 lượt AI).`);
        return;
      }
      const { doc } = read;
      setSampleScan(null);
      setSample(doc);
      // Mẫu đang sửa / dán từ Gemini / chép từ công ty khác: phiếu mẫu chỉ để xem thử, không đoán đè lên.
      const started = !!draft && (isDocRule(draft) || draft.columns.length > 0);
      if (started && draftSource !== 'auto') {
        setNotice('Đang xem thử mẫu đọc hiện có trên phiếu này. Muốn tool tự đoán lại từ đầu thì bấm "Tự đoán lại".');
        return;
      }
      const guessed = guessRule(doc);
      if (guessed) {
        setDraft(keepExcel(guessed)); setDraftSource('auto');
        setNotice('Đã tự đoán mẫu đọc từ phiếu mẫu (không tốn AI). Xem thử bên dưới: đúng thì bấm Lưu; chưa đúng thì sửa ô tương ứng hoặc bấm "Nhờ AI đọc phiếu mẫu".');
      } else {
        setDraft((current) => current || { ...EMPTY_RULE }); setDraftSource('manual');
        setNotice('Không tự nhận ra bảng hàng của mẫu phiếu này — bấm "Nhờ AI đọc phiếu mẫu" hoặc tự điền tiêu đề cột bên dưới.');
      }
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : 'Không đọc được file PDF.');
    } finally {
      setBusy('');
    }
  };

  const learnDoc = async () => {
    if (!sample || !excelFile) return;
    setBusy('learn'); setError(''); setNotice('');
    try {
      let feedback: { rule: unknown; problems: string[] } | undefined;
      let best: { rule: DocRule; problems: string[] } | null = null;
      const made: AiVersion[] = [];
      const previousBest = versions.reduce<AiVersion | null>((found, item) => (!found || item.problems < found.problems ? item : found), null);
      let calls = 0;
      const steps: string[] = [];
      const started = Date.now();
      const seconds = () => Math.round((Date.now() - started) / 1000);
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        setAiStatus({ text: attempt === 1 ? 'Lượt AI 1/2: AI đang đọc chữ của PDF mẫu và file Excel mẫu, lập cách đọc + bố cục Excel…' : 'Lượt AI 2/2: AI đang sửa các chỗ chưa khớp Excel mẫu…', since: Date.now(), steps: [...steps] });
        const body = new FormData();
        body.append('excel', excelFile);
        body.append('lines', JSON.stringify(docLines(sample)));
        if (feedback) body.append('feedback', JSON.stringify(feedback));
        const { data } = await api.post<{ rule: unknown; excel: ExcelSample[]; ai?: LearnAiInfo }>('/stock-issue/learn-doc', body);
        calls += 1;
        // Lỗi hay gặp (quên checks, cột ghép 2 giá trị ghi sai key…) web tự sửa trước, không tốn thêm lượt AI.
        const { rule, fixes } = autoFixDocRule(sample, cleanDocRule(data.rule), data.excel);
        const problems = checkDocSample(sample, rule, data.excel);
        setExcelSample(data.excel);
        steps.push(`Lượt ${attempt} xong sau ${seconds()} giây${describeAi(data.ai)}.`);
        if (fixes.length) steps.push(`Web tự sửa: ${fixes.join('; ')}.`);
        steps.push(problems.length ? `So với Excel mẫu còn ${problems.length} chỗ lệch${attempt < 2 ? ' → gửi lại cho AI sửa' : ''}.` : 'Kết quả khớp Excel mẫu.');
        made.push({ rule, problems: problems.length, label: `AI lượt ${attempt}${fixes.length ? ' + web tự sửa' : ''}`, at: new Date().toISOString() });
        if (!best || problems.length <= best.problems.length) best = { rule, problems };
        if (!problems.length) break;
        // Gửi AI bản đã tự sửa: AI chỉ phải sửa phần còn lệch.
        feedback = { rule, problems };
      }
      pushVersions(made);
      // Lần này AI làm kém hơn một bản trước (chưa lưu) → giữ bản trước, bản mới vẫn có trong danh sách.
      if (previousBest && previousBest.problems < best!.problems.length) {
        setDraft(previousBest.rule); setDraftSource('ai');
        setNotice(`${steps.join(' ')} Lần này AI làm kém hơn: còn ${best!.problems.length} chỗ lệch, bản trước chỉ ${previousBest.problems} chỗ — đang giữ bản trước. Muốn xem bản mới thì chọn trong "Các bản AI đã làm".`);
        return;
      }
      setDraft(best!.rule); setDraftSource('ai');
      setNotice(`${steps.join(' ')} AI đã đọc PDF mẫu + Excel mẫu (${calls} lượt AI)${best!.problems.length ? `, còn ${best!.problems.length} chỗ chưa khớp — xem bên dưới` : ', kết quả khớp Excel mẫu — bấm Lưu mẫu cho công ty ngay để không mất'}.`);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'AI chưa đọc được PDF mẫu + Excel mẫu.'));
    } finally {
      setBusy(''); setAiStatus(null);
    }
  };

  /** Phiếu mẫu là ảnh: AI nhìn ảnh (và Excel mẫu nếu có) lập mẫu, đọc thử luôn trang đầu — một lượt AI. */
  const learnScan = async () => {
    if (!sampleScan) return;
    setBusy('learn'); setError(''); setNotice('');
    setAiStatus({ text: 'AI đang nhìn ảnh phiếu mẫu, lập danh sách thông tin và các cột Excel…', since: Date.now(), steps: [] });
    const turn = readTurn.current;
    try {
      const body = new FormData();
      sampleScan.blobs.forEach((blob, index) => body.append('files', blob, `mau-${index}.jpg`));
      if (excelFile) body.append('excel', excelFile);
      const { data } = await api.post<{ rule: unknown; sample: { fields: Record<string, string>; items: Record<string, string>[] } }>('/stock-issue/learn-scan', body);
      if (turn !== readTurn.current) return;
      const rule = cleanDocRule(data.rule);
      setDraft(rule); setDraftSource('ai');
      setSampleScan((current) => current && { ...current, read: data.sample });
      setNotice(`AI đã lập mẫu "${rule.name}" từ ảnh (1 lượt AI): ${rule.fields.length} thông tin chung, ${rule.items?.fields.length ?? 0} cột trong bảng. Xem bên dưới, đúng thì bấm "Lưu mẫu cho công ty".`);
    } catch (requestError) {
      if (turn === readTurn.current) setError(await errorMessage(requestError, 'AI chưa đọc được phiếu mẫu.'));
    } finally {
      setBusy(''); setAiStatus(null);
    }
  };

  const askAi = async () => {
    if (sampleScan) { await learnScan(); return; }
    if (!sample) return;
    if (excelFile) {
      if (draft && isDocRule(draft) && excelSample && !docProblems.length && !(await confirmDialog({
        message: 'Bản hiện tại đã khớp Excel mẫu nhưng CHƯA LƯU. Chạy AI lại tốn thêm 1–2 lượt AI và có thể ra bản kém hơn (bản hiện tại vẫn được giữ trong "Các bản AI đã làm"). Vẫn chạy lại?',
        confirmText: 'Vẫn chạy lại',
      }))) return;
      await learnDoc();
      return;
    }
    setBusy('learn'); setError(''); setNotice('');
    try {
      const { data } = await api.post<FormRule>('/stock-issue/learn', { lines: textForAi(sample) });
      setDraft(cleanRule(data)); setDraftSource('ai');
      setNotice('AI đã đọc phiếu mẫu (1 lượt AI). Xem thử bên dưới rồi bấm Lưu.');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'AI chưa đọc được phiếu mẫu.'));
    } finally {
      setBusy('');
    }
  };

  const copyPrompt = async () => {
    let text = GEMINI_PROMPT;
    if (sample) {
      // Máy chủ dựng lời nhắc bằng CÙNG hàm với lời nhắc web gửi Gemini (chữ PDF đánh số dòng + nội dung Excel mẫu
      // + bảng đối chiếu tính sẵn) — không gọi AI. Chưa chọn Excel mẫu thì lời nhắc ghi rõ không có bảng, dặn đính kèm file.
      try {
        const body = new FormData();
        if (excelFile) body.append('excel', excelFile);
        body.append('lines', JSON.stringify(docLines(sample)));
        body.append('pdfName', sample.name);
        const { data } = await api.post<{ prompt: string }>('/stock-issue/doc-prompt', body);
        text = data.prompt;
      } catch (requestError) {
        setError(await errorMessage(requestError, 'Không dựng được lời nhắc từ máy chủ.'));
        return;
      }
    }
    setPromptText(text);
    if (await copyText(text)) {
      setError('');
      setNotice(sample && excelFile
        ? `Đã chép lời nhắc (đã kèm chữ của PDF mẫu "${sample.name}", nội dung Excel mẫu "${excelFile.name}" và bảng đối chiếu, ${Math.round(text.length / 1000)} nghìn ký tự). Mở Gemini, dán lời nhắc rồi gửi — không cần đính kèm file.`
        : sample
          ? `Đã chép lời nhắc (đã kèm chữ của PDF mẫu "${sample.name}", ${Math.round(text.length / 1000)} nghìn ký tự). Mở Gemini, đính kèm FILE EXCEL MẪU, dán lời nhắc rồi gửi. Chọn Excel mẫu trên web trước khi chép thì lời nhắc kèm sẵn bảng đối chiếu, Gemini làm đúng hơn.`
          : 'Đã chép lời nhắc kiểu phiếu kho dạng bảng. Giấy tờ khác (hóa đơn, biên lai…) thì chọn PDF mẫu trước rồi chép lại để lời nhắc kèm chữ của PDF.');
    } else {
      setError('Trình duyệt không cho chép tự động — mở mục "Xem lời nhắc" rồi bôi đen chép tay.');
    }
  };

  const useGeminiAnswer = () => {
    try {
      const parsed = parseGeminiAnswer(geminiAnswer);
      // Mẫu tổng quát + đã có PDF mẫu và Excel mẫu: web tự sửa các lỗi hay gặp trước khi hiện.
      const fixed = isDocRule(parsed) && sample && excelSample ? autoFixDocRule(sample, parsed, excelSample) : null;
      const rule = fixed ? fixed.rule : parsed;
      setDraft(rule); setDraftSource('ai'); setError('');
      if (isDocRule(rule)) {
        const fixNote = fixed?.fixes.length ? ` Web tự sửa: ${fixed.fixes.join('; ')}.` : '';
        setNotice(`Đã nhận mẫu tổng quát từ Gemini: ${rule.fields.length} thông tin, ${rule.sheets.length} sheet Excel.${fixNote} ${sample ? 'Xem thử bên dưới' : 'Chọn 1 PDF mẫu để xem thử'} rồi bấm Lưu.`);
        return;
      }
      const excel = rule.excel ? `Excel ${rule.excel.columns.length} cột (sheet "${rule.excel.sheetName}")` : 'Excel theo bố cục mặc định';
      setNotice(`Đã nhận định dạng từ Gemini: ${rule.columns.length} cột trên phiếu, ${excel}. Chọn 1 phiếu mẫu để xem thử rồi bấm Lưu.`);
    } catch (parseError) {
      setError(parseError instanceof Error ? parseError.message : 'Không đọc được câu trả lời của Gemini.');
    }
  };

  const save = async () => {
    if (!draft || !companyId) return;
    setBusy('save'); setError('');
    try {
      const { data } = await api.put<StoredForm>(`/stock-issue/forms/${encodeURIComponent(companyId)}`, { rule: draft, sampleName: sample?.name || sampleScan?.name || form?.sampleName || '', source: draftSource });
      setForm({ ...data, rule: cleanAny(data.rule) });
      setEditing(false); setDraft(null); setSample(null); setSampleScan(null); setExcelFile(null); setExcelSample(null);
      setVersions([]); storeVersions(companyId, []);
      setNotice(isScanOnly(draft) ? 'Đã lưu mẫu đọc cho công ty. Mẫu này lập từ ảnh nên phiếu đưa vào Bước 2 sẽ do AI đọc.' : 'Đã lưu mẫu đọc cho công ty. Từ giờ phiếu PDF có chữ đưa vào là đọc ngay, không cần AI; chỉ trang ảnh chụp mới nhờ AI.');
      void loadForms();
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không lưu được mẫu đọc.'));
    } finally {
      setBusy('');
    }
  };

  /** Lưu lựa chọn "Tách Excel theo" vào mẫu tổng quát của công ty. */
  const saveGroupBy = async (groupBy: string) => {
    if (!form || !isDocRule(form.rule)) return;
    const { data } = await api.put<StoredForm>(`/stock-issue/forms/${encodeURIComponent(companyId)}`, { rule: { ...form.rule, groupBy }, sampleName: form.sampleName, source: form.source });
    setForm({ ...data, rule: cleanAny(data.rule) });
  };

  const removeForm = async () => {
    if (!form || !(await confirmDialog({ message: `Xóa mẫu đọc phiếu xuất kho của ${company?.name || 'công ty này'}? Lần sau phải lập lại từ phiếu mẫu.`, danger: true, confirmText: 'Xóa mẫu' }))) return;
    try {
      await api.delete(`/stock-issue/forms/${encodeURIComponent(companyId)}`);
      setForm(null); setEditing(true); setDraft(null);
      void loadForms();
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xóa được mẫu đọc.'));
    }
  };

  /** Mẫu đang lập khác bản đã lưu: đổi công ty / bấm Thôi là mất nên hỏi trước. */
  const unsaved = editing && !!draft && JSON.stringify(draft) !== JSON.stringify(form?.rule ?? EMPTY_RULE);
  const editedScans = scans.some((page) => page.edited);
  const dropEdits = async () => !editedScans || confirmDialog({ title: 'Trang ảnh đã sửa', message: 'Các ô bạn đã sửa ở trang ảnh chụp sẽ mất (và phải tốn lượt AI đọc lại). Vẫn bỏ?', confirmText: 'Bỏ', cancelText: 'Ở lại', danger: true });
  const dropDraft = async () => !unsaved || confirmDialog({ title: 'Mẫu đọc chưa lưu', message: 'Mẫu đọc đang lập chưa bấm "Lưu mẫu cho công ty". Bỏ mẫu này?', confirmText: 'Bỏ mẫu', cancelText: 'Ở lại', danger: true });
  const leave = async () => (await dropDraft()) && (await dropEdits());
  useLeaveGuard(leave);
  const startEdit = () => { setDraft(form?.rule || { ...EMPTY_RULE }); setDraftSource('manual'); setEditing(true); setNotice(''); };
  const cancelEdit = async () => { if (!(await dropDraft())) return; setEditing(false); setDraft(null); setSample(null); setSampleScan(null); setExcelFile(null); setExcelSample(null); setNotice(''); };
  const preview = useMemo(() => (sample && draft && !isDocRule(draft) ? readSlips(sample, draft) : []), [sample, draft]);
  /** Mẫu tổng quát: so lại với Excel mẫu mỗi khi sửa mẫu. */
  const docProblems = useMemo(() => (sample && draft && isDocRule(draft) && excelSample ? checkDocSample(sample, draft, excelSample) : []), [sample, draft, excelSample]);
  const sampleText = useMemo(() => (sample ? textForAi(sample) : []), [sample]);

  // ---------- đọc phiếu ----------
  const spec = useMemo(() => (form ? scanSpec(form.rule) : null), [form]);
  const specKey = useMemo(() => JSON.stringify(spec), [spec]);
  const patchScans = (ids: string[], patch: (page: ScanPage) => ScanPage) => setScans((current) => current.map((page) => (ids.includes(page.id) ? patch(page) : page)));

  /** Gửi các trang ảnh cho AI, mỗi lượt SCAN_BATCH trang. Lô nào lỗi thì báo ở trang đó, đọc lại được. */
  const readScans = async (pages: ScanPage[]) => {
    if (!pages.length || !spec) return;
    const turn = readTurn.current;
    setScanProgress({ done: 0, total: pages.length });
    for (let start = 0; start < pages.length; start += SCAN_BATCH) {
      const batch = pages.slice(start, start + SCAN_BATCH);
      const ids = batch.map((page) => page.id);
      patchScans(ids, (page) => ({ ...page, status: 'reading', error: undefined }));
      try {
        const body = new FormData();
        body.append('companyId', companyId);
        body.append('spec', specKey);
        batch.forEach((page, index) => body.append('files', page.blob, `trang-${index}.jpg`));
        const { data } = await api.post<{ pages: { index: number; found: boolean; fields: Record<string, unknown>; items: Record<string, unknown>[]; uncertain: string[] }[] }>('/stock-issue/read-scan', body);
        if (turn !== readTurn.current) return;
        patchScans(ids, (page) => {
          const read = data.pages[ids.indexOf(page.id)];
          return read?.found
            ? { ...page, status: 'done', data: scanData(read, spec), specKey, edited: false }
            : { ...page, status: 'error', data: undefined, edited: false, error: 'AI không thấy loại giấy tờ này trên trang (trang bìa, trang trắng, hoặc ảnh quá mờ).' };
        });
      } catch (requestError) {
        const message = await errorMessage(requestError, 'AI chưa đọc được trang này.');
        if (turn !== readTurn.current) return;
        patchScans(ids, (page) => ({ ...page, status: 'error', data: undefined, error: message }));
      }
      setScanProgress({ done: Math.min(pages.length, start + SCAN_BATCH), total: pages.length });
    }
    setScanProgress(null);
  };
  const rereadScans = async (ids: string[]) => {
    const pages = scans.filter((page) => ids.includes(page.id));
    if (pages.some((page) => page.edited) && !(await confirmDialog({ message: 'Đọc lại sẽ bỏ các ô bạn đã sửa ở trang này. Vẫn đọc lại?', confirmText: 'Đọc lại' }))) return;
    await readScans(pages);
  };

  /** Đưa file vào (kể cả cả thư mục nhiều tầng): lấy PDF và ảnh chụp, đọc lần lượt, file nào đọc xong hiện ngay. */
  const addFiles = async (picked: PickedFile[]) => {
    const pdfItems = picked.filter((item) => isPdf(item.file) || isPhoto(item.file));
    const pdfs = pdfItems
      .filter((item) => ![...docs, ...scans.map((page) => ({ name: page.file, folder: page.folder }))].some((doc) => doc.name === item.file.name && (doc.folder || '') === item.folder))
      .sort((a, b) => `${a.folder}/${a.file.name}`.localeCompare(`${b.folder}/${b.file.name}`, 'vi', { numeric: true }));
    setSkipped((count) => count + picked.length - pdfItems.length);
    if (!pdfs.length) {
      if (picked.length) setNotice(pdfItems.length ? 'Các file này đã có trong danh sách.' : 'Không thấy file PDF hay ảnh nào trong các file vừa đưa vào.');
      return;
    }
    const turn = readTurn.current;
    setError(''); setNotice('');
    setProgress({ done: 0, total: pdfs.length });
    const found: ScanPage[] = [];
    let photos = 0;
    const addScan = (file: File, folder: string, page: number, blob: Blob) => {
      const url = URL.createObjectURL(blob);
      scanUrls.current.push(url);
      const scan: ScanPage = { id: `${folder}/${file.name}#${page}`, file: file.name, folder, page, blob, url, status: 'wait' };
      found.push(scan);
      setScans((current) => [...current, scan]);
    };
    for (const [index, { file, folder }] of pdfs.entries()) {
      const where = folder ? `${folder}/${file.name}` : file.name;
      try {
        if (isPhoto(file)) {
          const blob = await shrinkPhoto(file);
          if (turn !== readTurn.current) return;
          photos += 1;
          addScan(file, folder, 1, blob);
          setProgress({ done: index + 1, total: pdfs.length });
          continue;
        }
        const { doc, scans: scanPages } = await readPdfFile(file, isScanOnly(form?.rule));
        if (turn !== readTurn.current) return;
        if (folder) doc.folder = folder;
        scanPages.forEach((page) => addScan(file, folder, page.page, page.blob));
        if (hasText(doc)) setDocs((current) => [...current, doc]);
        else if (!scanPages.length) setFailed((current) => [...current, { name: where, reason: 'không có chữ, cũng không có ảnh' }]);
      } catch (readError) {
        if (turn !== readTurn.current) return;
        setFailed((current) => [...current, { name: where, reason: readError instanceof Error ? readError.message : 'không mở được' }]);
      }
      setProgress({ done: index + 1, total: pdfs.length });
    }
    if (!found.length) return;
    // Đọc ít trang thì chạy luôn; nhiều trang, hoặc có ảnh rời (dễ lẫn ảnh không liên quan) thì hỏi trước vì tốn lượt AI.
    if ((found.length >= ASK_FROM || photos > 0) && !(await confirmDialog({
      message: `Có ${found.length} trang là ảnh chụp${photos ? ` (gồm ${photos} file ảnh rời)` : ''}, cần AI nhìn ảnh để đọc: khoảng ${Math.ceil(found.length / SCAN_BATCH)} lượt AI. Đọc luôn?`,
      confirmText: 'Đọc bằng AI', cancelText: 'Để sau',
    }))) return;
    if (turn !== readTurn.current) return;
    await readScans(found);
  };
  const clearFiles = async () => {
    if (!(await dropEdits())) return;
    readTurn.current += 1;
    dropScans();
    setDocs([]); setFailed([]); setSkipped(0); setProgress(null); setRemoved(new Set()); setExpanded(new Set());
  };

  const formRule = form && !isDocRule(form.rule) ? form.rule : null;
  const docRule = form && isDocRule(form.rule) ? form.rule : null;
  /** Trang ảnh đã đọc xong bằng đúng mẫu hiện tại. */
  const readyScans = useMemo(() => scans.filter((page) => page.status === 'done' && page.data && page.specKey === specKey), [scans, specKey]);
  const scanDocs = useMemo(() => (docRule && spec ? readyScans.map((page) => scanToDoc(page, docRule, spec)) : []), [readyScans, docRule, spec]);
  const result = useMemo(() => (formRule && spec ? orderSlips([...docs.flatMap((doc) => readSlips(doc, formRule)), ...readyScans.map((page) => scanToSlip(page, formRule, spec))]) : { slips: [], duplicates: [] }), [docs, formRule, readyScans, spec]);
  const slips = result.slips.filter((slip) => !removed.has(slipKey(slip)));
  const warned = slips.filter((slip) => slip.warnings.length);
  const shown = view === 'warn' ? warned : slips;
  const lineCount = slips.reduce((sum, slip) => sum + slip.lines.length, 0);
  const fileReading = !!progress && progress.done < progress.total;
  const reading = fileReading || !!scanProgress;
  const sourceCount = new Set([...docs.map((doc) => `${doc.folder || ''}/${doc.name}`), ...scans.map((page) => `${page.folder}/${page.file}`)]).size;

  const exportExcel = async () => {
    if (!slips.length) return;
    if (warned.length && !(await confirmDialog({ message: `Còn ${warned.length} phiếu có cảnh báo (bấm tab "Cần xem" để xem). Vẫn xuất Excel?`, confirmText: 'Vẫn xuất' }))) return;
    setBusy('export'); setError('');
    try {
      const months = [...new Set(slips.map((slip) => slip.ngay.slice(3)).filter(Boolean))];
      const period = months.length === 1 ? `_T${months[0].replace('/', '-')}` : '';
      const fileName = `Phieu_Xuat_Kho_${plain(company?.name || 'cong_ty').slice(0, 60)}${period}.xlsx`;
      const payload = slips.map(({ soPhieu, ngay, fields, mauSo, banHanh, ngayIn, noiKy, lines }) => ({ soPhieu, ngay, fields, mauSo, banHanh, ngayIn, noiKy, lines }));
      await downloadFile('/stock-issue/export', { slips: payload, perSlipSheets, fileName, layout: formRule?.excel }, fileName);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xuất được file Excel.'));
    } finally {
      setBusy('');
    }
  };

  const toggle = (set: Set<string>, key: string) => { const next = new Set(set); if (next.has(key)) next.delete(key); else next.add(key); return next; };

  return (
    <main className="min-h-screen pb-12">
      <PageHeader title="Phiếu xuất kho PDF → Excel (thử nghiệm)" onHome={onHome} />

      <div className="page-wide space-y-5 pt-6">
        <section className="card">
          <p className="eyebrow">BƯỚC 1 · CÔNG TY</p>
          <h2 className="mt-1 text-lg font-bold text-slate-900">Chọn công ty có phiếu xuất kho</h2>
          <p className="muted mt-1 text-sm">Mỗi công ty (mỗi phần mềm in phiếu) có mẫu phiếu khác nhau: lập <b>mẫu đọc</b> một lần từ 1 phiếu PDF mẫu, các lần sau tool tự đọc theo mẫu đó, không tốn lượt AI.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <SearchSelect className="w-full sm:w-[28rem]" options={companies.map((item) => ({ value: item.id, label: item.name, hint: item.taxCode }))} value={companyId} disabled={!!busy} onChange={(id) => void leave().then((ok) => { if (ok) setCompanyId(id); })} placeholder="— Gõ để tìm công ty —" />
            {companyId && form === undefined && <span className="flex items-center gap-1 text-sm text-slate-500"><span className="spinner spinner-dark" /> Đang tải mẫu đọc…</span>}
          </div>
          {form && !editing && (
            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <span className="badge badge-ok">Đã có mẫu đọc</span>
              <span className="text-slate-600">
                {SOURCE_NAMES[form.source]}{form.sampleName ? ` (phiếu mẫu ${form.sampleName})` : ''} · {form.updatedBy || '—'} · {new Date(form.updatedAt).toLocaleString('vi-VN')}
                {' · '}{isDocRule(form.rule)
                  ? `${form.rule.name || 'mẫu tổng quát'}: ${form.rule.fields.length} thông tin, ${form.rule.sheets.length} sheet Excel`
                  : `${form.rule.columns.filter((column) => column.field !== 'bo').length} cột, ${Object.keys(form.rule.fields).length} thông tin đầu phiếu`}
              </span>
              {isStaff && (
                <span className="ml-auto flex gap-2">
                  <button className="button button-secondary text-sm" type="button" onClick={startEdit}><Pencil size={14} /> Sửa / lập lại mẫu</button>
                  <button className="button button-ghost text-sm" type="button" onClick={() => void removeForm()}><Trash2 size={14} /> Xóa mẫu</button>
                </span>
              )}
            </div>
          )}
          {form === null && !isStaff && <div className="error-banner mt-3">Công ty này chưa có mẫu đọc phiếu xuất kho. Nhờ quản trị viên / quản lý lập mẫu trước.</div>}
          {notice && <div className="mt-3 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-800">{notice}</div>}
          {error && <div className="error-banner mt-3" role="alert">{error}</div>}
        </section>

        {companyId && editing && isStaff && (
          <section className="card">
            <p className="eyebrow">LẬP MẪU ĐỌC · MỘT LẦN CHO {company?.name ? company.name.toUpperCase() : 'CÔNG TY NÀY'}</p>
            <h2 className="mt-1 text-lg font-bold text-slate-900">Đưa 1 phiếu mẫu (PDF hoặc ảnh chụp)</h2>
            <p className="muted mt-1 text-sm">
              Tool tự đoán nhãn và cột của mẫu phiếu (không tốn AI). Công ty muốn file Excel kiểu riêng thì bấm <b>Chọn Excel mẫu</b> (file tổng hợp công ty gửi) để lấy đúng các cột. Đoán chưa đúng thì bấm <b>Nhờ AI đọc phiếu mẫu</b> (1 lượt AI, chỉ gửi phần chữ của phiếu, không gửi file),
              hoặc sửa tay các ô bên dưới — phần <b>Xem thử</b> đọc lại ngay. Đúng rồi thì bấm <b>Lưu mẫu</b>. Phiếu mẫu là <b>ảnh chụp / viết tay</b> thì AI nhìn ảnh để lập mẫu.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button className="button button-secondary" type="button" disabled={!!busy} onClick={() => sampleInput.current?.click()}>
                {busy === 'sample' ? <span className="spinner spinner-dark" /> : <FileText size={15} />} {sample || sampleScan ? 'Đổi phiếu mẫu' : 'Chọn phiếu mẫu (PDF / ảnh)'}
              </button>
              <input ref={sampleInput} type="file" hidden accept=".pdf,application/pdf,.jpg,.jpeg,.png,.webp" onChange={(event) => { void pickSample(event.target.files?.[0]); event.target.value = ''; }} />
              <button className="button button-secondary" type="button" disabled={!!busy} onClick={() => excelInput.current?.click()} title="File Excel tổng hợp công ty muốn nhận: tool lấy tên sheet, tiêu đề và thứ tự cột, độ rộng cột">
                {busy === 'excel' ? <span className="spinner spinner-dark" /> : <FileSpreadsheet size={15} />} {excelFile ? 'Đổi Excel mẫu' : 'Chọn Excel mẫu'}
              </button>
              <input ref={excelInput} type="file" hidden accept=".xlsx,.xls" onChange={(event) => { void pickExcel(event.target.files?.[0]); event.target.value = ''; }} />
              {(sample || sampleScan || excelFile) && <span className="text-sm text-slate-600">{[sample && `${sample.name} · ${sample.pages.length} trang`, sampleScan && `${sampleScan.name} · ${sampleScan.pages} trang ảnh`, excelFile?.name].filter(Boolean).join(' + ')}</span>}
              <button className={`button ${sampleScan || (excelFile && sample) ? 'button-primary' : 'button-secondary'}`} type="button" disabled={(!sample && !sampleScan) || !!busy} onClick={() => void askAi()}
                title={sampleScan ? 'Gửi ảnh phiếu mẫu (và Excel mẫu nếu có) cho AI để lập mẫu đọc (1 lượt AI)' : excelFile ? 'Gửi chữ của PDF mẫu + file Excel mẫu cho AI: AI tự lập cách đọc và bố cục Excel, web so kết quả với Excel mẫu (1–2 lượt AI)' : 'Gửi phần chữ của phiếu mẫu cho AI để lập mẫu đọc (1 lượt gọi AI)'}>
                {busy === 'learn' ? <span className="spinner spinner-dark" /> : <Bot size={15} />} {excelFile ? 'Nhờ AI đọc PDF mẫu + Excel mẫu' : 'Nhờ AI đọc phiếu mẫu'}
              </button>
              {sample && draft && !isDocRule(draft) && draftSource !== 'auto' && <button className="button button-ghost" type="button" disabled={!!busy} onClick={guessAgain}><RefreshCw size={15} /> Tự đoán lại</button>}
              <button className="button button-secondary" type="button" disabled={!!busy} title="Bảng kê thu mua hàng hóa, dịch vụ không có hóa đơn: đủ các cột của mẫu, không cần phiếu mẫu, không tốn AI"
                onClick={() => { setDraft(cleanDocRule(PURCHASE_LIST_RULE)); setSampleScan(null); setDraftSource('manual'); setError(''); setNotice('Đã lấy mẫu có sẵn "Bảng kê thu mua 02/TNDN". Bấm "Lưu mẫu cho công ty", rồi đưa bảng kê (kể cả ảnh chụp viết tay) vào Bước 2.'); }}>
                <FileText size={15} /> Dùng mẫu có sẵn 02/TNDN
              </button>
              {copyChoices.length > 0 && (
                <select className="text-input" value="" disabled={!!busy} onChange={(event) => {
                  const chosen = copyChoices.find((item) => item.companyId === event.target.value);
                  if (chosen) { setDraft(chosen.rule); setDraftSource('copy'); setNotice(`Đã chép mẫu đọc của ${companyName(chosen.companyId)}. Nên chọn 1 phiếu mẫu của công ty này để xem thử trước khi lưu.`); }
                }}>
                  <option value="">Chép mẫu của công ty khác (cùng phần mềm)…</option>
                  {copyChoices.map((item) => <option key={item.companyId} value={item.companyId}>{companyName(item.companyId)}</option>)}
                </select>
              )}
              <span className="ml-auto flex gap-2">
                {form && <button className="button button-ghost" type="button" onClick={() => void cancelEdit()} disabled={!!busy}><X size={15} /> Thôi</button>}
                <button className="button button-primary" type="button" onClick={() => void save()} disabled={!draft || !!busy}>
                  {busy === 'save' ? <span className="spinner" /> : <Save size={15} />} Lưu mẫu cho công ty
                </button>
              </span>
            </div>

            {aiStatus && (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900" role="status">
                {aiStatus.steps.map((step, index) => <div key={index} className="text-blue-700">✓ {step}</div>)}
                <div className="flex items-center gap-2">
                  <span className="spinner spinner-dark" /> {aiStatus.text} <b>{Math.max(0, Math.round((now - aiStatus.since) / 1000))} giây</b>
                </div>
                <div className="mt-1 text-xs text-blue-700">Thường mất 30 giây – 2 phút mỗi lượt (lâu hơn khi Gemini đông, máy chủ tự thử lại / đổi key). Đừng tải lại trang.</div>
              </div>
            )}

            {versions.length > 0 && (
              <details className="mt-4 rounded-lg border border-slate-200 p-3 text-sm" open={!draft}>
                <summary className="cursor-pointer font-semibold text-slate-700">Các bản AI đã làm, chưa lưu ({versions.length}) — giữ cả khi tải lại trang</summary>
                <div className="mt-2 space-y-1">
                  {[...versions].reverse().map((item, index) => {
                    const current = !!draft && sameRule(draft, item.rule);
                    return (
                      <div key={`${item.at}-${index}`} className={`flex flex-wrap items-center gap-2 rounded px-2 py-1 ${current ? 'bg-blue-50' : ''}`}>
                        <span className="text-slate-500">{new Date(item.at).toLocaleString('vi-VN')}</span>
                        <span>{item.label}</span>
                        <span className={item.problems ? 'text-amber-700' : 'font-semibold text-teal-700'}>{item.problems ? `lệch ${item.problems} chỗ` : 'khớp Excel mẫu'}</span>
                        {current ? <span className="text-xs text-blue-700">(đang xem)</span> : (
                          <button className="button button-ghost text-xs" type="button" disabled={!!busy} onClick={() => { setDraft(item.rule); setDraftSource('ai'); setNotice(`Đang xem bản "${item.label}" lúc ${new Date(item.at).toLocaleTimeString('vi-VN')}.${sample && excelSample ? '' : ' Chọn PDF mẫu + Excel mẫu để so lại.'}`); }}>Dùng bản này</button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </details>
            )}

            <details className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <summary className="cursor-pointer font-semibold text-slate-700">Dùng Gemini của bạn để lập mẫu đọc + bố cục Excel (không tốn lượt AI của web)</summary>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-slate-600">
                <li><b>Chọn PDF mẫu</b> ở trên trước (lời nhắc sẽ kèm chữ của PDF đúng như chương trình đọc — Gemini viết cách đọc theo đúng chữ này), nên chọn cả <b>Excel mẫu</b> để web so kết quả.</li>
                <li>Bấm <b>Chép lời nhắc</b> (cùng lời dặn AI của web, có sẵn các lỗi AI hay mắc và ví dụ đúng).</li>
                <li>Mở Gemini, đính kèm <b>file Excel mẫu</b> của công ty, dán lời nhắc rồi gửi.</li>
                <li>Chép nguyên câu trả lời của Gemini (khối JSON) dán vào ô dưới, bấm <b>Dùng định dạng này</b> — phần Xem thử báo ngay chỗ lệch so với Excel mẫu; lệch thì dán danh sách lệch cho Gemini sửa. Khớp rồi bấm <b>Lưu</b>.</li>
              </ol>
              <button className="button button-secondary mt-3" type="button" onClick={() => void copyPrompt()}><ClipboardCopy size={15} /> Chép lời nhắc</button>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-slate-500">Xem lời nhắc</summary>
                <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-xs text-slate-700">{promptText}</pre>
              </details>
              <textarea className="text-input mt-3 h-32 w-full py-2 font-mono text-xs" value={geminiAnswer} placeholder="Dán câu trả lời của Gemini vào đây (khối JSON bắt đầu bằng dấu {)" onChange={(event) => setGeminiAnswer(event.target.value)} />
              <button className="button button-primary mt-2" type="button" disabled={!geminiAnswer.trim() || !!busy} onClick={useGeminiAnswer}><ClipboardPaste size={15} /> Dùng định dạng này</button>
            </details>

            {sampleScan && (
              <div className="mt-4 overflow-auto rounded-lg border border-slate-200 bg-slate-100" style={{ maxHeight: 360 }}>
                <img src={sampleScan.url} alt="Ảnh phiếu mẫu" className="mx-auto max-w-full" style={{ maxHeight: 340 }} />
              </div>
            )}

            {draft && isDocRule(draft) && (
              <div className="mt-5 grid gap-5 xl:grid-cols-2">
                <div>
                  <div className="mb-2 text-sm font-bold text-slate-800">Mẫu đọc</div>
                  <DocRuleEditor rule={draft} disabled={!!busy} onChange={(next) => { setDraft(next); setDraftSource('manual'); }} />
                </div>
                <div>
                  <div className="mb-2 text-sm font-bold text-slate-800">Xem thử trên PDF mẫu</div>
                  {sampleScan ? <ScanSample rule={draft} read={sampleScan.read} /> : <DocPreview doc={sample} rule={draft} problems={docProblems} />}
                </div>
              </div>
            )}

            {draft && !isDocRule(draft) && (
              <div className="mt-5 grid gap-5 xl:grid-cols-2">
                <div>
                  <div className="mb-2 text-sm font-bold text-slate-800">Mẫu đọc</div>
                  <FormRuleEditor rule={draft} disabled={!!busy} onChange={(next) => { setDraft(next); setDraftSource('manual'); }} />
                </div>
                <div>
                  <div className="mb-2 text-sm font-bold text-slate-800">Xem thử trên phiếu mẫu</div>
                  {!sample && <p className="muted text-sm">Chọn 1 phiếu mẫu PDF để xem thử mẫu đọc.</p>}
                  {preview.map((slip) => (
                    <div key={slipKey(slip)} className="mb-4 space-y-2">
                      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                        <span className="text-slate-500">Số phiếu</span><b className={slip.soPhieu ? '' : 'text-red-600'}>{slip.soPhieu || 'không tìm thấy'}</b>
                        <span className="text-slate-500">Ngày phiếu</span><b className={slip.ngay ? '' : 'text-red-600'}>{slip.ngay || 'không tìm thấy'}</b>
                        {Object.entries(slip.fields).filter(([key]) => key !== 'soPhieu' && key !== 'ngay').map(([key, field]) => (
                          <Fragment key={key}><span className="text-slate-500">{field.label}</span><span>{field.value || <i className="text-slate-400">trống</i>}</span></Fragment>
                        ))}
                      </div>
                      <Warnings slip={slip} />
                      <LinesTable slip={slip} />
                    </div>
                  ))}
                  {sample && (
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-slate-600">Chữ đọc được trong phiếu mẫu ({sampleText.length} dòng) — để chép đúng nhãn / tiêu đề cột</summary>
                      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{sampleText.join('\n')}</pre>
                    </details>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {form && !editing && (
          <section className="card">
            <p className="eyebrow">BƯỚC 2 · PHIẾU XUẤT KHO PDF</p>
            <h2 className="mt-1 text-lg font-bold text-slate-900">Đưa các file PDF / ảnh chụp của {company?.name || 'công ty'}</h2>
            <p className="muted mt-1 text-sm">Kéo cả thư mục tháng vào (mỗi file một hay nhiều phiếu đều được). PDF in từ phần mềm đọc ngay trên máy này, <b>không dùng AI</b>. Web tự nhận ra trang nào là <b>ảnh chụp / scan / viết tay</b> và chỉ gửi những trang đó cho AI đọc ({SCAN_BATCH} trang một lượt).</p>
            <div
              className={`mt-4 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center ${dragging ? 'border-teal-500 bg-teal-50' : 'border-slate-300'}`}
              onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => { event.preventDefault(); setDragging(false); if (!reading) void pickedFromDrop(event.dataTransfer).then(addFiles); }}
            >
              <Upload size={26} className="text-slate-400" />
              <div className="text-sm text-slate-600">Kéo thả file PDF, ảnh JPG / PNG <b>hoặc cả thư mục</b> (vd "Tháng 1", có thư mục con bên trong) vào đây — tool tự tìm, bỏ qua file khác. Hoặc</div>
              <div className="flex flex-wrap justify-center gap-2">
                <button className="button button-ghost" onClick={() => fileInput.current?.click()} disabled={reading} type="button"><Upload size={14} /> Chọn tệp</button>
                <button className="button button-ghost" onClick={() => folderInput.current?.click()} disabled={reading} type="button"><FolderOpen size={14} /> Chọn thư mục</button>
              </div>
              <input ref={fileInput} type="file" multiple hidden accept=".pdf,application/pdf,.jpg,.jpeg,.png,.webp" onChange={(event) => { void addFiles(pickedFromList(event.target.files)); event.target.value = ''; }} />
              <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(event) => { void addFiles(pickedFromList(event.target.files)); event.target.value = ''; }} />
            </div>
            {progress && (
              <div className="mt-3">
                <div className="progress-track"><div className="progress-bar" style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} /></div>
                <div className="muted mt-1 text-xs">{fileReading ? `Đang đọc ${progress.done} / ${progress.total} file…` : `Đã đọc ${progress.total} file.`}</div>
              </div>
            )}
            {(skipped > 0 || failed.length > 0) && (
              <div className="mt-3 space-y-1 text-xs text-amber-700">
                {skipped > 0 && <div>Bỏ qua {skipped} tệp không phải PDF / ảnh.</div>}
                {failed.length > 0 && <div title={failed.map((item) => `${item.name}: ${item.reason}`).join('\n')}>{failed.length} file không đọc được: {failed.slice(0, 5).map((item) => `${item.name} (${item.reason})`).join(', ')}{failed.length > 5 ? '…' : ''}</div>}
              </div>
            )}
          </section>
        )}

        {form && spec && !editing && scans.length > 0 && (
          <ScanReview pages={scans} spec={spec} specKey={specKey} reading={scanProgress} onRead={(ids) => void rereadScans(ids)}
            onChange={(id, data: ScanData) => patchScans([id], (page) => ({ ...page, data, edited: true }))}
            onRemove={(id) => setScans((current) => current.filter((page) => page.id !== id))} />
        )}

        {docRule && !editing && (docs.length > 0 || scanDocs.length > 0) && (
          <DocResults docs={docs} scans={scanDocs} fileCount={sourceCount} rule={docRule} companyName={company?.name || ''} onClear={() => void clearFiles()} reading={reading} onGroupBy={isStaff ? saveGroupBy : undefined} />
        )}

        {formRule && !editing && (docs.length > 0 || readyScans.length > 0) && (
          <section className="card">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow">BƯỚC 3 · KIỂM TRA VÀ XUẤT EXCEL</p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">{slips.length} phiếu · {lineCount.toLocaleString('vi-VN')} dòng hàng</h2>
                <p className="muted mt-1 text-sm">
                  Từ {sourceCount} file.{result.duplicates.length > 0 && <b className="text-amber-700"> Bỏ {result.duplicates.length} phiếu in trùng số ({[...new Set(result.duplicates.map((item) => item.slip.soPhieu))].slice(0, 5).join(', ')}).</b>}
                  {warned.length > 0 ? <b className="text-amber-700"> {warned.length} phiếu cần xem lại.</b> : ' Mọi phiếu đọc khớp dòng cộng in trên phiếu.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-sm text-slate-700" title="Như file mẫu: mỗi phiếu một sheet trình bày như phiếu in, cuối file là sheet tổng hợp">
                  <input type="checkbox" checked={perSlipSheets} onChange={(event) => setPerSlipSheets(event.target.checked)} /> Kèm mỗi phiếu một sheet
                </label>
                <button className="button button-ghost" type="button" onClick={() => void clearFiles()} disabled={reading}><Trash2 size={14} /> Xóa hết file</button>
                <button className="button button-primary" type="button" onClick={() => void exportExcel()} disabled={!slips.length || reading || busy === 'export'}>
                  {busy === 'export' ? <span className="spinner" /> : <Download size={15} />} Tải Excel
                </button>
              </div>
            </div>
            <div className="mt-4 tab-switch pill-tabs" role="tablist">
              <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'tab-active' : ''} onClick={() => setView('all')} type="button">Tất cả ({slips.length})</button>
              <button role="tab" aria-selected={view === 'warn'} className={view === 'warn' ? 'tab-active' : ''} onClick={() => setView('warn')} type="button">Cần xem ({warned.length})</button>
            </div>
            <div className="table-scroll mt-3">
              <SheetTable sheet="stock-slips" className="transaction-table" style={{ minWidth: 980 }}>
                <thead>
                  <tr><th style={{ width: 34 }} /><th>STT</th><th>Số phiếu</th><th>Ngày</th><th>Khách hàng</th><th>Mã KH</th><th className="text-right">Số dòng</th><th className="text-right">Cộng SL</th><th>File</th><th>Ghi chú</th><th style={{ width: 40 }} /></tr>
                </thead>
                <tbody>
                  {shown.length === 0 && <tr><td className="empty-table" colSpan={11}>{view === 'warn' ? 'Không có phiếu nào cần xem.' : 'Chưa có phiếu nào.'}</td></tr>}
                  {shown.map((slip, index) => {
                    const key = slipKey(slip);
                    const open = expanded.has(key);
                    return (
                      <Fragment key={key}>
                        <tr className={slip.warnings.length ? 'row-uncertain' : ''}>
                          <td><button className="icon-button" type="button" title={open ? 'Thu gọn' : 'Xem các dòng hàng'} onClick={() => setExpanded((set) => toggle(set, key))}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                          <td className="text-slate-400">{index + 1}</td>
                          <td className="whitespace-nowrap font-semibold">{slip.soPhieu || <span className="text-red-600">?</span>}</td>
                          <td className="whitespace-nowrap">{slip.ngay || <span className="text-red-600">?</span>}</td>
                          <td>{slip.fields.tenKhach?.value || ''}</td>
                          <td className="whitespace-nowrap">{slip.fields.maKhach?.value || ''}</td>
                          <td className="text-right">{slip.lines.length}</td>
                          <td className="text-right">{qty(slip.lines.reduce((sum, line) => sum + (line.soLuong || 0), 0))}</td>
                          <td className="whitespace-nowrap text-slate-500">{slip.file}{slip.page > 1 ? ` (trang ${slip.page})` : ''}</td>
                          <td><Warnings slip={slip} /></td>
                          <td><button className="icon-button" type="button" title="Bỏ phiếu này khỏi file Excel" onClick={() => setRemoved((set) => toggle(set, key))}><X size={14} /></button></td>
                        </tr>
                        {open && <tr><td /><td colSpan={10}><LinesTable slip={slip} /></td></tr>}
                      </Fragment>
                    );
                  })}
                </tbody>
              </SheetTable>
            </div>
            {removed.size > 0 && (
              <p className="mt-2 text-xs text-slate-500">Đã bỏ {removed.size} phiếu khỏi file xuất. <button className="underline" type="button" onClick={() => setRemoved(new Set())}>Lấy lại</button></p>
            )}
            <p className="muted mt-2 text-xs">Excel theo mẫu "Phieu_Xuat_Kho": mỗi phiếu một sheet (tùy chọn) + sheet Tong_hop_xuat_kho (STT, số phiếu, ngày, mã KH, khách hàng, mã hiệu, tên hàng, ĐVT, đơn giá, số lượng, thành tiền). Tải lại trang là phải đưa file lại (về Trang chủ thì vẫn giữ).</p>
          </section>
        )}
      </div>
    </main>
  );
}
