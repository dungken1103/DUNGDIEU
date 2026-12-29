import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Combine, ListChecks, Download, Eye, FolderOpen, IdCard, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { api, downloadFile, errorMessage } from '../../lib/core/api';
import { useAuth } from '../../lib/core/auth';
import { type CardSide, type LaborField, type LaborImage, type LaborPerson, appendPeople, expandFiles, isAddressRequired, isIncomplete, mergePeople, mergeSides, nameWarning, setAddressRequired, setSurnames, surnameHint, withNameWarning, withSurname } from '../../lib/labor/labor';
import { SurnamesPanel, type SurnameRow } from './SurnamesPanel';
import { readCccdQr } from '../../lib/labor/qr';
import { SheetTable } from '../common/SheetTable';
import { autoWordName, buildWord, cleanWordName } from '../../lib/labor/word';
import { confirmDialog } from '../../lib/ui/confirm';
import { useLeaveGuard } from '../../lib/ui/leaveGuard';
import { copyText } from '../../lib/ui/copyText';
import { useEscape } from '../../lib/ui/useEscape';
import { pickedFromDrop } from '../../lib/stock/dropFiles';

/** Số ảnh mỗi lần gọi AI (khớp giới hạn của máy chủ là 10). */
const BATCH = 8;
/** Số lô gửi cùng lúc. */
const PARALLEL = 2;

/** width: độ rộng mặc định (px) — đủ thấy hết 12 số CCCD và ngày dd/mm/yyyy; người dùng kéo mép tiêu đề cột để đổi. */
const COLUMNS: { field: LaborField; label: string; width: number }[] = [
  { field: 'fullName', label: 'Họ tên', width: 220 },
  { field: 'idNumber', label: 'CCCD', width: 150 },
  { field: 'address', label: 'Địa chỉ', width: 340 },
  { field: 'dateOfBirth', label: 'Ngày sinh', width: 125 },
  { field: 'issuer', label: 'Nơi cấp', width: 300 },
  { field: 'issueDate', label: 'Ngày cấp', width: 125 },
];
const TAX_CODE_KEY = 'labor-with-tax-code';
const ADDRESS_KEY = 'labor-with-address';
/** MST cá nhân = số định danh (CCCD) — chỉ giữ chữ số. */
const taxCodeOf = (person: LaborPerson) => person.idNumber.replace(/\D/g, '');

interface Batch { images: LaborImage[]; error?: string }
interface LogLine { text: string; tone?: 'ok' | 'err' }

const clock = () => new Date().toLocaleTimeString('vi-VN');
/** Số CCCD trong nhật ký chỉ hiện 4 số cuối. */
const maskedNumber = (value: string | null) => (value ? `…${value.slice(-4)}` : 'không có số');

/** Thử nghiệm: ảnh CCCD / căn cước / CMND → file "THÔNG TIN NGƯỜI LAO ĐỘNG". */
export function LaborPage({ onHome, active = true }: { onHome: () => void; /** Đang hiện trên màn hình (về trang chủ thì chỉ ẩn, bảng vẫn giữ). */ active?: boolean }) {
  const { isAdmin } = useAuth();
  /** Bảng họ trên máy chủ: gợi ý khi họ AI đọc chưa có trong bảng. Chưa tải được → không gợi ý họ. */
  const [surnameRows, setSurnameRowsState] = useState<SurnameRow[] | null>(null);
  const [surnamesOpen, setSurnamesOpen] = useState(false);
  const setSurnameRows = (rows: SurnameRow[] | null) => {
    setSurnames(rows ? rows.map((row) => row.name) : null);
    setSurnameRowsState(rows);
  };
  useEffect(() => {
    api.get<SurnameRow[]>('/labor/surnames').then(({ data }) => setSurnameRows(data)).catch(() => setSurnameRows(null));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** "Giữ họ này": họ AI đọc là đúng → thêm vào bảng họ để lần sau và các dòng khác không hỏi nữa. */
  const keepSurname = async (surname: string) => {
    try {
      const { data } = await api.post<SurnameRow>('/labor/surnames', { name: surname });
      setSurnameRows([...(surnameRows || []).filter((row) => row.id !== data.id), data]);
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không thêm được họ vào bảng.'));
    }
  };
  /** Nhật ký đọc ảnh, chỉ quản trị viên thấy (giống nhật ký của thẻ Đồng bộ hóa đơn). */
  const [log, setLog] = useState<LogLine[]>([]);
  const addLog = (text: string, tone?: LogLine['tone']) => setLog((list) => [...list, { text: `${clock()}  ${text}`, tone }]);
  const [images, setImages] = useState<LaborImage[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [sides, setSides] = useState<Map<string, CardSide>>(new Map());
  const [people, setPeople] = useState<LaborPerson[]>([]);
  /** Đã sửa / gộp / bỏ / chèn dòng: đọc thêm ảnh thì chỉ ghép thêm vào bảng, không dựng lại từ đầu. */
  const touched = useRef(false);
  const [unread, setUnread] = useState<string[]>([]);
  const [failed, setFailed] = useState<Batch[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<LaborPerson | null>(null);
  useEscape(() => setPreview(null), !!preview);
  /** Dòng đang tích để gộp (id người). */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** Tab bảng: tất cả, hoặc chỉ các dòng chưa đủ thông tin (thiếu mặt / ô trống / cảnh báo) để xem và gộp. */
  const [view, setView] = useState<'all' | 'incomplete'>('all');
  /** Tùy chọn: thêm cột MST (= số CCCD, theo Thông tư 86/2024 từ 01/07/2025) vào bảng và file Excel. Nhớ trên trình duyệt này. */
  const [withTaxCode, setWithTaxCode] = useState(() => {
    try { return localStorage.getItem(TAX_CODE_KEY) === '1'; } catch { return false; }
  });
  /** Có đọc / xuất cột địa chỉ không (mặc định có). Tắt: ảnh mặt trước đặt tên theo quy ước khỏi phải đọc, chỉ đọc mặt sau. */
  const [withAddress, setWithAddress] = useState(() => {
    let on = true;
    try { on = localStorage.getItem(ADDRESS_KEY) !== '0'; } catch { /* bỏ qua */ }
    setAddressRequired(on);
    return on;
  });
  const toggleAddress = (on: boolean) => {
    setWithAddress(on);
    setAddressRequired(on);
    try { localStorage.setItem(ADDRESS_KEY, on ? '1' : '0'); } catch { /* bỏ qua */ }
  };
  /** Cài đặt chung do admin điều khiển: có cho người dùng tự đặt tên file Word không. */
  const [customWordName, setCustomWordName] = useState(true);
  const [wordName, setWordName] = useState('');
  const [wordBusy, setWordBusy] = useState(false);
  useEffect(() => { api.get<{ customWordName: boolean }>('/labor/settings').then(({ data }) => setCustomWordName(data.customWordName)).catch(() => undefined); }, []);
  const toggleTaxCode = (on: boolean) => {
    setWithTaxCode(on);
    try { localStorage.setItem(TAX_CODE_KEY, on ? '1' : '0'); } catch { /* bỏ qua */ }
  };

  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const imageById = useMemo(() => new Map(images.map((image) => [image.id, image])), [images]);
  const reading = !!progress && progress.done < progress.total;

  // Tải lại / đóng trang là mất bảng: trình duyệt hỏi trước.
  const hasWork = people.length > 0 || reading;
  useEffect(() => {
    if (!hasWork) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasWork]);
  useLeaveGuard(async () => !hasWork || confirmDialog({ title: 'Bảng người lao động còn đang mở', message: 'Đăng xuất là mất bảng người lao động đang làm (dữ liệu CCCD không lưu trên máy chủ).', confirmText: 'Vẫn đăng xuất', cancelText: 'Ở lại', danger: true }));

  // Giải phóng ảnh xem trước khi rời trang.
  const imagesRef = useRef(images);
  imagesRef.current = images;
  useEffect(() => () => imagesRef.current.forEach((image) => URL.revokeObjectURL(image.url)), []);

  // Ctrl+V: dán ảnh vừa copy (vd chuột phải ảnh trong Zalo → Copy) thẳng vào trang, không phải lưu ra máy.
  const addFilesRef = useRef<(list: File[]) => void>(() => undefined);
  useEffect(() => {
    if (!active) return;
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea')) return;
      // Ảnh copy trong Zalo, hoặc nhiều tệp copy trong thư mục (Ctrl+A, Ctrl+C) — tệp không phải ảnh / docx / zip được báo bỏ qua.
      const pasted = [...(event.clipboardData?.files || [])];
      if (!pasted.length) return;
      event.preventDefault();
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
      // Ảnh copy từ ứng dụng thường mang tên chung "image.png": đặt tên theo giờ dán để không trùng; tệp copy từ thư mục giữ tên gốc.
      addFilesRef.current(pasted.map((file, index) => (/^image\.\w+$/i.test(file.name) || !file.name
        ? new File([file], `dan-${stamp}-${index + 1}.${file.type.split('/')[1] || 'png'}`, { type: file.type })
        : file)));
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [active]);

  const reset = async () => {
    if (people.length && !(await confirmDialog({ title: 'Xóa hết', message: `Xóa hết ${images.length} ảnh và bảng ${people.length} người? Các ô đã sửa sẽ mất.`, confirmText: 'Xóa hết', danger: true }))) return;
    touched.current = false;
    setSelected(new Set());
    images.forEach((image) => URL.revokeObjectURL(image.url));
    setImages([]); setSkipped([]); setSides(new Map()); setPeople([]); setUnread([]); setFailed([]); setProgress(null); setError(''); setLog([]);
  };

  const addFiles = async (list: FileList | File[] | null) => {
    // Ô chọn tệp bị xóa ngay sau khi chọn: phải chép danh sách ra trước khi chờ.
    const files = [...(list || [])];
    if (!files.length) return;
    setPreparing(true);
    setError('');
    try {
      const { images: added, skipped: notUsed } = await expandFiles(files);
      addLog(`Thêm ${added.length} ảnh từ ${files.length} tệp${notUsed.length ? `; bỏ qua ${notUsed.length} tệp: ${notUsed.slice(0, 5).join(', ')}${notUsed.length > 5 ? '…' : ''}` : ''}.`, added.length ? undefined : 'err');
      setImages((current) => [...current, ...added]);
      setSkipped((current) => [...current, ...notUsed]);
      if (!added.length) setError('Không tìm thấy ảnh nào. Chọn ảnh JPG / PNG, file Word (.docx) hoặc .zip chứa ảnh CCCD.');
    } catch (addError) {
      setError(`Không lấy được ảnh: ${addError instanceof Error ? addError.message : 'tệp không đọc được'}.`);
    } finally {
      setPreparing(false);
    }
  };

  addFilesRef.current = (list) => { if (!reading && !preparing) void addFiles(list); };

  /** Gửi từng lô ảnh cho AI; xong lô nào ghép lại bảng ngay. */
  const read = async (requested: Batch[]) => {
    const everything = requested.flatMap((batch) => batch.images);
    const total = everything.length;
    const startedAt = Date.now();
    setProgress({ done: 0, total });
    setFailed([]);
    setError('');
    const results = new Map(sides);
    const before = people;
    /** Cập nhật bảng theo các ảnh đã đọc tới lúc này. */
    const refresh = () => {
      setSides(new Map(results));
      const merged = mergeSides(images, results);
      setUnread(merged.unread);
      const next = touched.current ? appendPeople(before, mergeSides(everything, results).people, images, results) : merged.people;
      setPeople(next);
      return { ...merged, people: next };
    };
    // Thứ tự ưu tiên (không tốn AI trước): (1) họ tên theo tên ảnh "Nguyễn Văn A-1" — khi tắt cột địa chỉ thì mặt trước khỏi đọc;
    // (2) mã QR mặt trước đọc ngay trên trình duyệt; (3) ảnh còn lại mới gửi AI như trước.
    addLog(`— Bước 1: đọc theo tên ảnh và mã QR trên ${total} ảnh (không tốn AI) —`);
    const forAi: LaborImage[] = [];
    let qrHits = 0;
    let nameHits = 0;
    let skipped = 0;
    const needAddress = isAddressRequired();
    for (const image of everything) {
      if (image.cardName) nameHits += 1;
      if (image.cardName && image.cardSide === 1 && !needAddress) {
        // Mặt trước không cần đọc nữa: họ tên lấy từ tên ảnh, địa chỉ không yêu cầu.
        results.set(image.id, { index: 0, kind: 'FRONT', idNumber: null, fullName: image.cardName.toLocaleUpperCase('vi'), dateOfBirth: null, address: null, issueDate: null, issuer: null, uncertainFields: [], mrzName: null, notes: [], source: 'file' });
        skipped += 1;
      } else {
        // Ảnh đặt tên là mặt sau (-2) không có mã QR nên khỏi thử.
        const side = image.cardSide === 2 ? null : await readCccdQr(image.blob);
        if (side) { results.set(image.id, { ...side, index: 0 }); qrHits += 1; } else forAi.push(image);
      }
      setProgress({ done: qrHits + skipped, total });
    }
    if (qrHits + skipped) refresh();
    const batches: Batch[] = [];
    for (let i = 0; i < forAi.length; i += BATCH) batches.push({ images: forAi.slice(i, i + BATCH) });
    addLog(`Tên ảnh đúng quy ước: ${nameHits}/${total} ảnh${skipped ? ` (bỏ qua ${skipped} mặt trước vì tắt cột địa chỉ)` : ''}. Đọc được QR: ${qrHits}/${total} ảnh. ${forAi.length ? `Còn ${forAi.length} ảnh gửi AI: ${batches.length} lô, mỗi lô tối đa ${BATCH} ảnh, chạy ${PARALLEL} lô cùng lúc —` : 'Không cần gọi AI.'}`, 'ok');
    const errors: Batch[] = [];
    let done = qrHits + skipped;
    setProgress({ done, total });
    const queue = [...batches];
    const worker = async () => {
      for (let batch = queue.shift(); batch; batch = queue.shift()) {
        const label = `Lô ${batches.indexOf(batch) + 1}/${batches.length}`;
        const batchStart = Date.now();
        const form = new FormData();
        batch.images.forEach((image) => form.append('files', image.blob, image.name.replace(/[›/\\]/g, '_')));
        try {
          const { data } = await api.post<CardSide[]>('/labor/read', form);
          data.forEach((side) => { const image = batch!.images[side.index]; if (image) results.set(image.id, side); });
          addLog(`${label}: AI trả lời sau ${((Date.now() - batchStart) / 1000).toFixed(1)}s, ${data.length}/${batch.images.length} ảnh.`, 'ok');
          for (const side of data) {
            const image = batch.images[side.index];
            const missing = (['fullName', 'idNumber', 'address', 'dateOfBirth', 'issuer', 'issueDate'] as const).filter((field) => !side[field]);
            addLog(`   ${image?.name || `ảnh ${side.index}`}: ${side.kind} · số ${maskedNumber(side.idNumber)} · tên "${side.fullName || ''}"${side.uncertainFields.length ? ` · AI không chắc: ${side.uncertainFields.join(', ')}` : ''}${missing.length ? ` · không có: ${missing.join(', ')}` : ''}`);
          }
          refresh();
        } catch (requestError) {
          const message = await errorMessage(requestError, 'Không đọc được lô ảnh này.');
          errors.push({ images: batch.images, error: message });
          addLog(`${label}: LỖI sau ${((Date.now() - batchStart) / 1000).toFixed(1)}s — ${message}`, 'err');
        }
        done += batch.images.length;
        setProgress({ done, total });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    const merged = refresh();
    addLog(`Xong sau ${((Date.now() - startedAt) / 1000).toFixed(1)}s: ghép được ${merged.people.length} người, ${merged.people.filter(isIncomplete).length} dòng chưa đủ thông tin, ${merged.unread.length} ảnh không phải giấy tờ / không đọc được, ${errors.length} lô lỗi${merged.pairedByOrder ? `; ghép ${merged.pairedByOrder} mặt sau theo thứ tự trong file Word` : ''}.`, errors.length ? 'err' : 'ok');
    merged.people.forEach((person, index) => {
      if (person.warnings.length) addLog(`   Dòng ${index + 1} (${person.fullName || 'chưa có tên'}): ${person.warnings.join('; ')}`);
    });
    setFailed(errors);
    if (errors.length) setError(`${errors.length} lô ảnh đọc lỗi: ${errors[0].error}`);
  };

  const start = () => {
    const pending = images.filter((image) => !sides.has(image.id));
    const batches: Batch[] = [];
    for (let i = 0; i < pending.length; i += BATCH) batches.push({ images: pending.slice(i, i + BATCH) });
    if (batches.length) void read(batches);
  };

  const edit = (id: string, field: LaborField, value: string) => {
    touched.current = true;
    setPeople((current) => {
      const next = current.map((person) => person.id === id
        ? {
          ...person,
          [field]: value,
          ...(field === 'fullName' ? { accentless: false } : {}),
          // Sửa họ tên: kiểm tra lại chính tả; vẫn sai thì giữ ô vàng + cảnh báo.
          uncertain: person.uncertain.filter((item) => item !== field || (field === 'fullName' && !!nameWarning(value))),
          warnings: field === 'fullName' ? withNameWarning(person.warnings, value) : person.warnings,
        }
        : person);
      // Gõ đủ số CCCD (12 số) / CMND (9 số) trùng với dòng khác → tự gộp hai dòng, giữ vị trí dòng trên.
      const number = field === 'idNumber' ? value.replace(/\D/g, '') : '';
      if (number.length !== 12 && number.length !== 9) return next;
      const same = next.filter((person) => person.idNumber.replace(/\D/g, '') === number);
      if (same.length < 2) return next;
      const merged = mergePeople(same, sides);
      return next.flatMap((person) => (person.id === same[0].id ? [merged] : same.includes(person) ? [] : [person]));
    });
  };

  /** Chèn một người nhập tay (không có ảnh) cạnh dòng đang chọn. */
  const insertPerson = (id: string, where: 'above' | 'below') => { touched.current = true; setPeople((current) => {
    const at = current.findIndex((person) => person.id === id) + (where === 'below' ? 1 : 0);
    const blank: LaborPerson = { id: `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, fullName: '', idNumber: '', address: '', dateOfBirth: '', issuer: '', issueDate: '', imageIds: [], uncertain: [], warnings: [] };
    return [...current.slice(0, at), blank, ...current.slice(at)];
  }); };
  const removePerson = async (id: string) => {
    if (!(await confirmDialog({ title: 'Bỏ người', message: 'Bỏ người này khỏi file xuất?', confirmText: 'Bỏ', danger: true }))) return;
    touched.current = true;
    setPeople((current) => current.filter((item) => item.id !== id));
  };
  const toggleSelected = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  /** Gộp các dòng đã tích thành một, đặt vào vị trí dòng trên cùng. */
  const mergeSelected = () => {
    const rows = people.filter((person) => selected.has(person.id));
    if (rows.length < 2) return;
    const merged = mergePeople(rows, sides);
    touched.current = true;
    setPeople((current) => current.flatMap((person) => (person.id === rows[0].id ? [merged] : selected.has(person.id) ? [] : [person])));
    setSelected(new Set());
  };
  const selectedCount = people.filter((person) => selected.has(person.id)).length;
  const incompleteCount = people.filter(isIncomplete).length;
  // STT giữ theo bảng đầy đủ (khớp file Excel) kể cả khi đang xem tab "Chưa đủ thông tin".
  const rows = people.map((person, index) => ({ person, stt: index + 1 })).filter(({ person }) => view === 'all' || isIncomplete(person));

  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      const rows = people.map(({ fullName, idNumber, address, dateOfBirth, issuer, issueDate }) => ({ fullName, idNumber, address: withAddress ? address : '', dateOfBirth, issuer, issueDate }));
      await downloadFile('/labor/export', { rows, withTaxCode }, 'THONG_TIN_NGUOI_LAO_DONG.xlsx');
    } catch (requestError) {
      setError(await errorMessage(requestError, 'Không xuất được file.'));
    } finally {
      setExporting(false);
    }
  };

  const exportWord = async () => {
    setWordBusy(true);
    setError('');
    try {
      const fallback = autoWordName(people.length);
      const fileName = customWordName ? cleanWordName(wordName, fallback) : fallback;
      const blob = await buildWord(people, imageById);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (wordError) {
      setError(wordError instanceof Error ? wordError.message : 'Không tạo được file Word.');
    } finally {
      setWordBusy(false);
    }
  };
  const toggleCustomName = async (on: boolean) => {
    setCustomWordName(on);
    try {
      await api.put('/labor/settings', { customWordName: on });
    } catch (requestError) {
      setCustomWordName(!on);
      setError(await errorMessage(requestError, 'Không lưu được cài đặt tên file Word.'));
    }
  };

  const pendingCount = images.filter((image) => !sides.has(image.id)).length;
  const uncertainCount = people.reduce((sum, person) => sum + person.uncertain.length, 0);

  return (
    <main className="min-h-screen pb-12">
      <PageHeader title="Thông tin người lao động (thử nghiệm)" onHome={onHome}>
            {isAdmin && (
              <button className="button button-ghost" onClick={() => setSurnamesOpen(true)} title="Bảng họ dùng để gợi ý khi kiểm tra họ tên (chỉ admin)" type="button">
                <ListChecks size={15} /> Bảng họ{surnameRows ? ` (${surnameRows.length})` : ''}
              </button>
            )}
      </PageHeader>

      <div className="page-wide space-y-5 pt-6">
        <section className="card">
          <p className="eyebrow">BƯỚC 1 · ẢNH CĂN CƯỚC</p>
          <h2 className="mt-1 text-lg font-bold text-slate-900">Ảnh CCCD / căn cước / CMND (mặt trước và mặt sau)</h2>
          <p className="muted mt-1 text-sm">
            Đưa thẳng ảnh khách gửi (JPG / PNG), không cần gom vào file Word; thứ tự ảnh không quan trọng — tool tự ghép mặt trước – mặt sau theo số CCCD (mặt không in số, như mặt sau CCCD mã vạch / CMND, để dòng riêng cho bạn gộp).
            Vẫn nhận file Word (.docx) / .zip chứa ảnh nếu có.
            Ảnh chỉ gửi AI để đọc, <b>không lưu</b> trên máy chủ.
          </p>
          <div
            className={`mt-4 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center ${dragging ? 'border-teal-500 bg-teal-50' : 'border-slate-300'}`}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => { event.preventDefault(); setDragging(false); if (!reading && !preparing) void pickedFromDrop(event.dataTransfer).then((picked) => addFiles(picked.map((item) => item.file))); }}
          >
            <Upload size={26} className="text-slate-400" />
            <div className="text-sm text-slate-600">Kéo thả ảnh hoặc cả thư mục khách gửi vào đây, <b>Ctrl+C → Ctrl+V</b> (copy ảnh trong Zalo, hoặc chọn nhiều ảnh trong thư mục rồi copy), hoặc</div>
            <div className="flex flex-wrap justify-center gap-2">
              <button className="button button-ghost" onClick={() => fileInput.current?.click()} disabled={preparing || reading} type="button"><Upload size={14} /> Chọn tệp</button>
              <button className="button button-ghost" onClick={() => folderInput.current?.click()} disabled={preparing || reading} type="button"><FolderOpen size={14} /> Chọn thư mục</button>
            </div>
            <input ref={fileInput} type="file" multiple hidden accept=".jpg,.jpeg,.png,.webp,.docx,.zip" onChange={(event) => { void addFiles(event.target.files); event.target.value = ''; }} />
            <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(event) => { void addFiles(event.target.files); event.target.value = ''; }} />
          </div>

          {(images.length > 0 || preparing) && (
            <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <span><b>{images.length}</b> ảnh{pendingCount && sides.size ? ` · ${pendingCount} ảnh chưa đọc` : ''}</span>
              {preparing && <span className="flex items-center gap-1 text-slate-500"><span className="spinner spinner-dark" /> Đang lấy ảnh…</span>}
              {skipped.length > 0 && <span className="text-amber-700" title={skipped.join('\n')}>Bỏ qua {skipped.length} tệp không phải ảnh</span>}
              <label className="flex items-center gap-1.5 text-sm text-slate-700" title="Tắt: không cần địa chỉ — ảnh mặt trước đặt tên theo quy ước (vd Nguyễn Văn A-1) khỏi phải đọc, chỉ đọc mặt sau; cột địa chỉ để trống">
                <input type="checkbox" checked={withAddress} onChange={(event) => toggleAddress(event.target.checked)} disabled={reading} />
                Đọc cột địa chỉ
              </label>
              <div className="ml-auto flex gap-2">
                <button className="button button-ghost" onClick={() => void reset()} disabled={reading || preparing} type="button"><Trash2 size={14} /> Xóa hết</button>
                <button className="button button-primary" onClick={start} disabled={reading || preparing || !pendingCount} type="button">
                  {reading ? <span className="spinner" /> : <IdCard size={15} />} Đọc {pendingCount} ảnh bằng AI
                </button>
              </div>
            </div>
          )}
          {progress && (
            <div className="mt-3">
              <div className="progress-track"><div className="progress-bar" style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} /></div>
              <div className="muted mt-1 text-xs">Đã đọc {progress.done} / {progress.total} ảnh{reading ? ` (mỗi lần ${BATCH} ảnh)…` : '.'}</div>
            </div>
          )}
          {isAdmin && log.length > 0 && (
            <div className="mt-3 space-y-1">
              <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
                Nhật ký đọc ảnh (quản trị viên)
                <button className="button button-secondary text-sm" type="button" onClick={() => void copyText(log.map((line) => line.text).join('\n')).then((ok) => { if (!ok) setError('Trình duyệt không cho chép tự động, hãy bôi đen nhật ký rồi chép tay.'); })}>Chép</button>
                <button className="button button-ghost text-sm" type="button" onClick={() => setLog([])}>Xóa nhật ký</button>
              </div>
              <div className="max-h-56 overflow-auto rounded-lg bg-slate-50 p-3 font-mono text-xs">
                {log.map((line, index) => <div key={index} className={`whitespace-pre-wrap ${line.tone === 'ok' ? 'text-green-700' : line.tone === 'err' ? 'text-red-700' : 'text-slate-700'}`}>{line.text}</div>)}
              </div>
            </div>
          )}
          {error && (
            <div className="error-banner mt-3 flex items-center justify-between gap-3" role="alert">
              <span>{error}</span>
              {failed.length > 0 && !reading && <button className="button button-ghost" onClick={() => void read(failed)} type="button"><RotateCcw size={14} /> Đọc lại lô lỗi</button>}
            </div>
          )}
        </section>

        {people.length > 0 && (
          <section className="card">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="eyebrow">BƯỚC 2 · KIỂM TRA</p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">{people.length} người lao động</h2>
                <p className="muted mt-1 text-sm">
                  Ô vàng: AI đọc không chắc hoặc còn trống — bấm <Eye size={12} className="inline" /> xem ảnh gốc rồi sửa trực tiếp.
                  {uncertainCount > 0 && <b className="text-amber-700"> Còn {uncertainCount} ô cần xem.</b>}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {/* Tool tách nhầm một người thành 2 dòng (mặt trước / mặt sau): tích các dòng đó rồi gộp. */}
                {selectedCount > 0 && (
                  <>
                    <button className="button button-secondary" onClick={mergeSelected} disabled={selectedCount < 2 || reading} type="button"
                      title={selectedCount < 2 ? 'Tích thêm ít nhất một dòng nữa để gộp' : 'Gộp thành một người: mỗi ô lấy giá trị có sẵn; các dòng ghi khác nhau thì giữ dòng trên và tô vàng'}>
                      <Combine size={15} /> Gộp {selectedCount} dòng đã chọn
                    </button>
                    <button className="button button-ghost" onClick={() => setSelected(new Set())} type="button">Bỏ chọn</button>
                  </>
                )}
                {isAdmin && (
                  <label className="flex items-center gap-1.5 text-sm text-slate-700" title="Cài đặt chung (chỉ admin thấy). Bật: mọi người tự đặt được tên file Word khi tải. Tắt: tên tự động">
                    <input type="checkbox" checked={customWordName} onChange={(event) => void toggleCustomName(event.target.checked)} />
                    Cho mọi người tự đặt tên file Word
                  </label>
                )}
                <label className="flex items-center gap-1.5 text-sm text-slate-700" title="Từ 01/07/2025 mã số thuế cá nhân là số định danh cá nhân (số CCCD 12 số) — Thông tư 86/2024/TT-BTC">
                  <input type="checkbox" checked={withTaxCode} onChange={(event) => toggleTaxCode(event.target.checked)} />
                  Thêm cột MST (= số CCCD)
                </label>
                <button className="button button-primary" onClick={() => void exportExcel()} disabled={exporting || reading} type="button">
                  {exporting ? <span className="spinner" /> : <Download size={15} />} Tải Excel "Thông tin người lao động"
                </button>
                {customWordName && <input className="text-input w-52" value={wordName} onChange={(event) => setWordName(event.target.value)} placeholder="Tên file Word (để trống = tự động)" />}
                <button className="button button-secondary" onClick={() => void exportWord()} disabled={wordBusy || reading} title="Ghép ảnh mặt trước + mặt sau của từng người thành một file Word theo đúng thứ tự bảng" type="button">
                  {wordBusy ? <span className="spinner spinner-dark" /> : <Download size={15} />} Tải Word ảnh đã ghép
                </button>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <div className="tab-switch pill-tabs" role="tablist">
                <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'tab-active' : ''} onClick={() => setView('all')} type="button">Tất cả ({people.length})</button>
                <button role="tab" aria-selected={view === 'incomplete'} className={view === 'incomplete' ? 'tab-active' : ''} onClick={() => setView('incomplete')} type="button">
                  Cần xử lý ({incompleteCount})
                </button>
              </div>
              <span className="muted text-xs">
                Mặt thẻ không có số CCCD để đối chiếu (mặt sau CCCD mã vạch, CMND) được để thành dòng riêng — gõ số CCCD vào dòng đó (trùng số dòng kia là tự gộp), hoặc tích ô đầu các dòng của cùng một người rồi bấm <b>Gộp</b>. Kéo mép tiêu đề cột để đổi độ rộng; chuột phải để ẩn cột, chèn hoặc xóa dòng.
              </span>
            </div>
            <div className="table-scroll mt-3">
              <SheetTable sheet="labor" rowActions={reading ? undefined : { insert: insertPerson, remove: removePerson }} className="transaction-table resizable-table" style={{ width: 'max-content', minWidth: '100%' }}>
                <thead>
                  <tr>
                    <th title="Chọn dòng để gộp" style={{ width: 36 }} /><th style={{ width: 52 }}>STT</th>
                    {COLUMNS.map((column) => [
                      <th key={column.field} style={{ width: column.width }}>{column.label}</th>,
                      withTaxCode && column.field === 'idNumber' && <th key="taxCode" style={{ width: 150 }} title="MST cá nhân = số CCCD (tự theo cột CCCD)">MST</th>,
                    ])}
                    <th style={{ width: 230 }}>Ảnh</th><th style={{ width: 48 }} />
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr><td className="empty-table" colSpan={COLUMNS.length + (withTaxCode ? 5 : 4)}>Mọi dòng đã đủ thông tin.</td></tr>
                  )}
                  {rows.map(({ person, stt }) => (
                    <tr key={person.id} data-row={person.id} className={person.warnings.length ? 'row-uncertain' : ''}>
                      <td>
                        <input type="checkbox" aria-label={`Chọn dòng ${stt} để gộp`} checked={selected.has(person.id)} disabled={reading} onChange={() => toggleSelected(person.id)} />
                      </td>
                      <td className="text-slate-400">{stt}</td>
                      {COLUMNS.map(({ field }) => [
                        <td key={field}>
                          <input
                            className="text-input w-full"
                            style={person.uncertain.includes(field) ? { background: '#fef9c3', borderColor: '#facc15' } : undefined}
                            value={person[field]}
                            placeholder="—"
                            disabled={reading}
                            onChange={(event) => edit(person.id, field, event.target.value)}
                          />
                        </td>,
                        withTaxCode && field === 'idNumber' && (
                          <td key="taxCode" className="whitespace-nowrap font-mono text-sm text-slate-700" title="Sửa ở cột CCCD">{taxCodeOf(person) || '—'}</td>
                        ),
                      ])}
                      <td className="whitespace-nowrap">
                        <button className="source-button" onClick={() => setPreview(person)} type="button"><Eye size={14} /> {person.imageIds.length}</button>
                        {person.warnings.map((warning, at) => <div key={at} className="mt-1 flex items-center gap-1 text-[11px] text-amber-700"><AlertTriangle size={11} /> {warning}</div>)}
                        {person.accentless && <div className="mt-1 text-[11px] text-slate-500" title="Tên lấy từ dải máy đọc mặt sau nên không có dấu; sửa trực tiếp trong ô nếu cần">Tên không dấu (từ dải máy đọc)</div>}
                        {(() => {
                          const hint = surnameHint(person.fullName);
                          if (!hint || (!hint.canKeep && !hint.suggestions.length)) return null;
                          return (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                              Họ "{hint.first}" chưa có trong bảng:
                              {hint.canKeep && (
                                <button className="inline-flex items-center gap-0.5 rounded border border-slate-400 px-1.5 py-0.5 font-semibold text-slate-700 hover:bg-slate-100" type="button"
                                  disabled={reading} title="Họ này đúng — thêm vào bảng họ" onClick={() => void keepSurname(hint.first)}><Check size={11} /> Giữ "{hint.first}"</button>
                              )}
                              {hint.suggestions.map((surname) => (
                                <button key={surname} className="rounded border border-teal-600 px-1.5 py-0.5 font-semibold text-teal-700 hover:bg-teal-50" type="button" disabled={reading}
                                  title={`Đổi tiếng đầu thành "${surname}"`} onClick={() => edit(person.id, 'fullName', withSurname(person.fullName, surname))}>{surname}</button>
                              ))}
                            </div>
                          );
                        })()}
                      </td>
                      <td>
                        <button className="icon-button" title="Bỏ người này khỏi file xuất" disabled={reading} onClick={() => void removePerson(person.id)} type="button"><Trash2 size={14} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </SheetTable>
            </div>
            {unread.length > 0 && (
              <p className="mt-3 text-xs text-amber-700" title={unread.join('\n')}>
                {unread.length} ảnh không phải giấy tờ tùy thân hoặc không đọc được (rê chuột để xem tên).
              </p>
            )}
            <p className="muted mt-2 text-xs">Cột theo file mẫu: STT, HỌ TÊN, CCCD, {withTaxCode ? 'MST, ' : ''}ĐỊA CHỈ, NGÀY SINH, NƠI CẤP, NGÀY CẤP. Sửa trên bảng trước khi tải; tải lại trang là mất bảng (về Trang chủ thì vẫn giữ).</p>
          </section>
        )}
      </div>

      {surnamesOpen && isAdmin && <SurnamesPanel rows={surnameRows || []} onChange={setSurnameRows} onClose={() => setSurnamesOpen(false)} />}

      {preview && (
        <div className="modal-backdrop" role="presentation" onClick={() => setPreview(null)}>
          <div className="preview-modal" role="dialog" aria-modal="true" aria-label="Ảnh căn cước" onClick={(event) => event.stopPropagation()}>
            <div className="preview-header">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800">{preview.fullName || 'Ảnh căn cước'}</div>
                <div className="truncate text-xs text-slate-500">{preview.idNumber}</div>
              </div>
              <button className="icon-button" onClick={() => setPreview(null)} aria-label="Đóng" type="button"><X size={20} /></button>
            </div>
            <div className="grid gap-3 overflow-auto p-3 md:grid-cols-2">
              {preview.imageIds.map((id) => imageById.get(id)).filter((image): image is LaborImage => !!image).map((image) => (
                <figure key={image.id} className="m-0">
                  <img src={image.url} alt={image.name} className="max-h-[75vh] w-full rounded-lg object-contain" />
                  <figcaption className="muted mt-1 truncate text-xs">{image.name}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
