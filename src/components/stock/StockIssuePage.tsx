import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bot, FileSpreadsheet, ClipboardCopy, ClipboardPaste, ChevronDown, ChevronRight, Download, FileText, FolderOpen, LayoutGrid, Pencil, Save, Trash2, Upload, X } from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { AccountMenu } from '../account/AccountMenu';
import { SearchSelect } from '../common/SearchSelect';
import { FormRuleEditor } from './FormRuleEditor';
import { DocPreview, DocResults, DocRuleEditor } from './DocRuleViews';
import { type DocRule, type ExcelSample, autoFixDocRule, checkDocSample, cleanDocRule, isDocRule } from '../../lib/stock/docRule';
import { api, downloadFile, errorMessage } from '../../lib/core/api';
import { useAuth } from '../../lib/core/auth';
import { confirmDialog } from '../../lib/ui/confirm';
import { readPdfFile } from '../../lib/stock/pdfText';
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
  return <>{slip.warnings.map((warning) => <div key={warning} className="flex items-start gap-1 text-xs text-amber-700"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {warning}</div>)}</>;
}

/** Thử nghiệm: phiếu xuất kho PDF (chữ, không phải ảnh scan) → Excel theo mẫu, đọc theo "mẫu đọc" riêng từng công ty. */
export function StockIssuePage({ onHome }: { onHome: () => void }) {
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
  const [docs, setDocs] = useState<PdfDoc[]>([]);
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
  useEffect(() => {
    api.get<CompanySummary[]>('/companies').then(({ data }) => setCompanies(data)).catch(async (requestError) => setError(await errorMessage(requestError, 'Không tải được danh sách công ty.')));
    void loadForms();
  }, []);

  useEffect(() => {
    try { localStorage.setItem(COMPANY_KEY, companyId); } catch { /* bỏ qua */ }
    setEditing(false); setDraft(null); setSample(null); setExcelFile(null); setExcelSample(null); setNotice(''); setError(''); setPromptText(GEMINI_PROMPT);
    setVersions(companyId ? loadVersions(companyId) : []);
    // Phiếu đã đưa vào là của công ty trước: đổi công ty thì bỏ, không đọc nhầm bằng mẫu của công ty khác.
    setDocs([]); setFailed([]); setSkipped(0); setProgress(null); setRemoved(new Set()); setExpanded(new Set());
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

  const pickSample = async (file: File | undefined) => {
    if (!file) return;
    setBusy('sample'); setError(''); setNotice('');
    try {
      const doc = await readPdfFile(file);
      if (!hasText(doc)) throw new Error('File này không có chữ (có thể là ảnh scan) — chỉ đọc được phiếu PDF in ra từ phần mềm.');
      setSample(doc);
      const guessed = guessRule(doc);
      if (guessed) {
        setDraft(guessed); setDraftSource('auto');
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

  const askAi = async () => {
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
    try {
      await navigator.clipboard.writeText(text);
      setError('');
      setNotice(sample && excelFile
        ? `Đã chép lời nhắc (đã kèm chữ của PDF mẫu "${sample.name}", nội dung Excel mẫu "${excelFile.name}" và bảng đối chiếu, ${Math.round(text.length / 1000)} nghìn ký tự). Mở Gemini, dán lời nhắc rồi gửi — không cần đính kèm file.`
        : sample
          ? `Đã chép lời nhắc (đã kèm chữ của PDF mẫu "${sample.name}", ${Math.round(text.length / 1000)} nghìn ký tự). Mở Gemini, đính kèm FILE EXCEL MẪU, dán lời nhắc rồi gửi. Chọn Excel mẫu trên web trước khi chép thì lời nhắc kèm sẵn bảng đối chiếu, Gemini làm đúng hơn.`
          : 'Đã chép lời nhắc kiểu phiếu kho dạng bảng. Giấy tờ khác (hóa đơn, biên lai…) thì chọn PDF mẫu trước rồi chép lại để lời nhắc kèm chữ của PDF.');
    } catch {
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
      const { data } = await api.put<StoredForm>(`/stock-issue/forms/${encodeURIComponent(companyId)}`, { rule: draft, sampleName: sample?.name || form?.sampleName || '', source: draftSource });
      setForm({ ...data, rule: cleanAny(data.rule) });
      setEditing(false); setDraft(null); setSample(null); setExcelFile(null); setExcelSample(null);
      setVersions([]); storeVersions(companyId, []);
      setNotice('Đã lưu mẫu đọc cho công ty. Từ giờ đưa phiếu PDF của công ty này vào là đọc ngay, không cần AI.');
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

  const startEdit = () => { setDraft(form?.rule || { ...EMPTY_RULE }); setDraftSource('manual'); setEditing(true); setNotice(''); };
  const cancelEdit = () => { setEditing(false); setDraft(null); setSample(null); setExcelFile(null); setExcelSample(null); setNotice(''); };
  const preview = useMemo(() => (sample && draft && !isDocRule(draft) ? readSlips(sample, draft) : []), [sample, draft]);
  /** Mẫu tổng quát: so lại với Excel mẫu mỗi khi sửa mẫu. */
  const docProblems = useMemo(() => (sample && draft && isDocRule(draft) && excelSample ? checkDocSample(sample, draft, excelSample) : []), [sample, draft, excelSample]);
  const sampleText = useMemo(() => (sample ? textForAi(sample) : []), [sample]);

  // ---------- đọc phiếu ----------
  /** Đưa file vào (kể cả cả thư mục nhiều tầng): chỉ lấy PDF, đọc lần lượt, file nào đọc xong hiện ngay. */
  const addFiles = async (picked: PickedFile[]) => {
    const pdfItems = picked.filter((item) => isPdf(item.file));
    const pdfs = pdfItems
      .filter((item) => !docs.some((doc) => doc.name === item.file.name && (doc.folder || '') === item.folder))
      .sort((a, b) => `${a.folder}/${a.file.name}`.localeCompare(`${b.folder}/${b.file.name}`, 'vi', { numeric: true }));
    setSkipped((count) => count + picked.length - pdfItems.length);
    if (!pdfs.length) return;
    setError(''); setNotice('');
    setProgress({ done: 0, total: pdfs.length });
    for (const [index, { file, folder }] of pdfs.entries()) {
      const where = folder ? `${folder}/${file.name}` : file.name;
      try {
        const doc = await readPdfFile(file);
        if (folder) doc.folder = folder;
        if (hasText(doc)) setDocs((current) => [...current, doc]);
        else setFailed((current) => [...current, { name: where, reason: 'không có chữ (ảnh scan)' }]);
      } catch (readError) {
        setFailed((current) => [...current, { name: where, reason: readError instanceof Error ? readError.message : 'không mở được' }]);
      }
      setProgress({ done: index + 1, total: pdfs.length });
    }
  };
  const clearFiles = () => { setDocs([]); setFailed([]); setSkipped(0); setProgress(null); setRemoved(new Set()); setExpanded(new Set()); };

  const formRule = form && !isDocRule(form.rule) ? form.rule : null;
  const docRule = form && isDocRule(form.rule) ? form.rule : null;
  const result = useMemo(() => (formRule ? orderSlips(docs.flatMap((doc) => readSlips(doc, formRule))) : { slips: [], duplicates: [] }), [docs, formRule]);
  const slips = result.slips.filter((slip) => !removed.has(slipKey(slip)));
  const warned = slips.filter((slip) => slip.warnings.length);
  const shown = view === 'warn' ? warned : slips;
  const lineCount = slips.reduce((sum, slip) => sum + slip.lines.length, 0);
  const reading = !!progress && progress.done < progress.total;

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
      <header className="app-header">
        <div className="page-wide flex items-center justify-between gap-4 py-2.5">
          <div className="flex items-center gap-3">
            <div className="brand-mark"><BrandLogo /></div>
            <div className="font-bold tracking-tight text-slate-900">Dịch vụ kế toán <span className="font-normal text-slate-400">· Phiếu xuất kho PDF → Excel (thử nghiệm)</span></div>
          </div>
          <div className="flex items-center gap-2">
            <button className="button button-ghost" onClick={onHome} type="button"><LayoutGrid size={15} /> Trang chủ</button>
            <AccountMenu />
          </div>
        </div>
      </header>

      <div className="page-wide space-y-5 pt-6">
        <section className="card">
          <p className="eyebrow">BƯỚC 1 · CÔNG TY</p>
          <h2>Chọn công ty có phiếu xuất kho</h2>
          <p className="muted mt-1 text-sm">Mỗi công ty (mỗi phần mềm in phiếu) có mẫu phiếu khác nhau: lập <b>mẫu đọc</b> một lần từ 1 phiếu PDF mẫu, các lần sau tool tự đọc theo mẫu đó, không tốn lượt AI.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <SearchSelect className="w-full sm:w-[28rem]" options={companies.map((item) => ({ value: item.id, label: item.name, hint: item.taxCode }))} value={companyId} onChange={setCompanyId} placeholder="— Gõ để tìm công ty —" />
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
            <h2>Đưa 1 phiếu xuất kho PDF mẫu</h2>
            <p className="muted mt-1 text-sm">
              Tool tự đoán nhãn và cột của mẫu phiếu (không tốn AI). Công ty muốn file Excel kiểu riêng thì bấm <b>Chọn Excel mẫu</b> (file tổng hợp công ty gửi) để lấy đúng các cột. Đoán chưa đúng thì bấm <b>Nhờ AI đọc phiếu mẫu</b> (1 lượt AI, chỉ gửi phần chữ của phiếu, không gửi file),
              hoặc sửa tay các ô bên dưới — phần <b>Xem thử</b> đọc lại ngay. Đúng rồi thì bấm <b>Lưu mẫu</b>.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button className="button button-secondary" type="button" disabled={!!busy} onClick={() => sampleInput.current?.click()}>
                {busy === 'sample' ? <span className="spinner spinner-dark" /> : <FileText size={15} />} {sample ? 'Đổi phiếu mẫu' : 'Chọn phiếu mẫu (PDF)'}
              </button>
              <input ref={sampleInput} type="file" hidden accept=".pdf,application/pdf" onChange={(event) => { void pickSample(event.target.files?.[0]); event.target.value = ''; }} />
              <button className="button button-secondary" type="button" disabled={!!busy} onClick={() => excelInput.current?.click()} title="File Excel tổng hợp công ty muốn nhận: tool lấy tên sheet, tiêu đề và thứ tự cột, độ rộng cột">
                {busy === 'excel' ? <span className="spinner spinner-dark" /> : <FileSpreadsheet size={15} />} {excelFile ? 'Đổi Excel mẫu' : 'Chọn Excel mẫu'}
              </button>
              <input ref={excelInput} type="file" hidden accept=".xlsx,.xls" onChange={(event) => { void pickExcel(event.target.files?.[0]); event.target.value = ''; }} />
              {(sample || excelFile) && <span className="text-sm text-slate-600">{[sample && `${sample.name} · ${sample.pages.length} trang`, excelFile?.name].filter(Boolean).join(' + ')}</span>}
              <button className={`button ${excelFile && sample ? 'button-primary' : 'button-secondary'}`} type="button" disabled={!sample || !!busy} onClick={() => void askAi()}
                title={excelFile ? 'Gửi chữ của PDF mẫu + file Excel mẫu cho AI: AI tự lập cách đọc và bố cục Excel, web so kết quả với Excel mẫu (1–2 lượt AI)' : 'Gửi phần chữ của phiếu mẫu cho AI để lập mẫu đọc (1 lượt gọi AI)'}>
                {busy === 'learn' ? <span className="spinner spinner-dark" /> : <Bot size={15} />} {excelFile ? 'Nhờ AI đọc PDF mẫu + Excel mẫu' : 'Nhờ AI đọc phiếu mẫu'}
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
                {form && <button className="button button-ghost" type="button" onClick={cancelEdit} disabled={!!busy}><X size={15} /> Thôi</button>}
                <button className="button button-primary" type="button" onClick={() => void save()} disabled={!draft || !!busy}>
                  {busy === 'save' ? <span className="spinner" /> : <Save size={15} />} Lưu mẫu cho công ty
                </button>
              </span>
            </div>

            {aiStatus && (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900" role="status">
                {aiStatus.steps.map((step) => <div key={step} className="text-blue-700">✓ {step}</div>)}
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

            {draft && isDocRule(draft) && (
              <div className="mt-5 grid gap-5 xl:grid-cols-2">
                <div>
                  <div className="mb-2 text-sm font-bold text-slate-800">Mẫu đọc</div>
                  <DocRuleEditor rule={draft} disabled={!!busy} onChange={(next) => { setDraft(next); setDraftSource('manual'); }} />
                </div>
                <div>
                  <div className="mb-2 text-sm font-bold text-slate-800">Xem thử trên PDF mẫu</div>
                  <DocPreview doc={sample} rule={draft} problems={docProblems} />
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
            <h2>Đưa các file PDF của {company?.name || 'công ty'}</h2>
            <p className="muted mt-1 text-sm">Kéo cả thư mục tháng vào (mỗi file một hay nhiều phiếu đều được). File đọc ngay trên máy này, <b>không gửi lên máy chủ</b>, không dùng AI.</p>
            <div
              className={`mt-4 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center ${dragging ? 'border-teal-500 bg-teal-50' : 'border-slate-300'}`}
              onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => { event.preventDefault(); setDragging(false); void pickedFromDrop(event.dataTransfer).then(addFiles); }}
            >
              <Upload size={26} className="text-slate-400" />
              <div className="text-sm text-slate-600">Kéo thả file PDF <b>hoặc cả thư mục</b> (vd "Tháng 1", có thư mục con bên trong) vào đây — tool tự tìm mọi file PDF, bỏ qua file khác. Hoặc</div>
              <div className="flex flex-wrap justify-center gap-2">
                <button className="button button-ghost" onClick={() => fileInput.current?.click()} disabled={reading} type="button"><Upload size={14} /> Chọn tệp</button>
                <button className="button button-ghost" onClick={() => folderInput.current?.click()} disabled={reading} type="button"><FolderOpen size={14} /> Chọn thư mục</button>
              </div>
              <input ref={fileInput} type="file" multiple hidden accept=".pdf,application/pdf" onChange={(event) => { void addFiles(pickedFromList(event.target.files)); event.target.value = ''; }} />
              <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(event) => { void addFiles(pickedFromList(event.target.files)); event.target.value = ''; }} />
            </div>
            {progress && (
              <div className="mt-3">
                <div className="progress-track"><div className="progress-bar" style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} /></div>
                <div className="muted mt-1 text-xs">{reading ? `Đang đọc ${progress.done} / ${progress.total} file…` : `Đã đọc ${progress.total} file.`}</div>
              </div>
            )}
            {(skipped > 0 || failed.length > 0) && (
              <div className="mt-3 space-y-1 text-xs text-amber-700">
                {skipped > 0 && <div>Bỏ qua {skipped} tệp không phải PDF.</div>}
                {failed.length > 0 && <div title={failed.map((item) => `${item.name}: ${item.reason}`).join('\n')}>{failed.length} file không đọc được: {failed.slice(0, 5).map((item) => `${item.name} (${item.reason})`).join(', ')}{failed.length > 5 ? '…' : ''}</div>}
              </div>
            )}
          </section>
        )}

        {docRule && !editing && docs.length > 0 && (
          <DocResults docs={docs} rule={docRule} companyName={company?.name || ''} onClear={clearFiles} reading={reading} onGroupBy={isStaff ? saveGroupBy : undefined} />
        )}

        {formRule && !editing && docs.length > 0 && (
          <section className="card">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow">BƯỚC 3 · KIỂM TRA VÀ XUẤT EXCEL</p>
                <h2>{slips.length} phiếu · {lineCount.toLocaleString('vi-VN')} dòng hàng</h2>
                <p className="muted mt-1 text-sm">
                  Từ {docs.length} file.{result.duplicates.length > 0 && <b className="text-amber-700"> Bỏ {result.duplicates.length} phiếu in trùng số ({[...new Set(result.duplicates.map((item) => item.slip.soPhieu))].slice(0, 5).join(', ')}).</b>}
                  {warned.length > 0 ? <b className="text-amber-700"> {warned.length} phiếu cần xem lại.</b> : ' Mọi phiếu đọc khớp dòng cộng in trên phiếu.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-sm text-slate-700" title="Như file mẫu: mỗi phiếu một sheet trình bày như phiếu in, cuối file là sheet tổng hợp">
                  <input type="checkbox" checked={perSlipSheets} onChange={(event) => setPerSlipSheets(event.target.checked)} /> Kèm mỗi phiếu một sheet
                </label>
                <button className="button button-ghost" type="button" onClick={clearFiles} disabled={reading}><Trash2 size={14} /> Xóa hết file</button>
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
            <p className="muted mt-2 text-xs">Excel theo mẫu "Phieu_Xuat_Kho": mỗi phiếu một sheet (tùy chọn) + sheet Tong_hop_xuat_kho (STT, số phiếu, ngày, mã KH, khách hàng, mã hiệu, tên hàng, ĐVT, đơn giá, số lượng, thành tiền). Tải lại trang là phải đưa file lại.</p>
          </section>
        )}
      </div>
    </main>
  );
}
