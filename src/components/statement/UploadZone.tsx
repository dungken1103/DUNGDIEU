import { useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, FileCode, FileImage, FileSpreadsheet, FileText, FolderOpen, GripVertical, Trash2, Upload } from 'lucide-react';
import { newId } from '../../lib/core/id';

export interface UploadFile {
  id: string;
  file: File;
  previewUrl: string;
  /** Đường dẫn tương đối khi tải cả thư mục, vd "FILE SAO KE KHACH HANG GUI/SCAN0079.pdf". */
  path?: string;
}

interface UploadZoneProps {
  files: UploadFile[];
  onFilesChange: (files: UploadFile[]) => void;
  onExtract: () => void;
  loading: boolean;
  eyebrow: string;
  title: string;
  hint: string;
  formats: string;
  accept: string;
  isAccepted: (file: File) => boolean;
  maxFiles: number;
  actionLabel: string;
  loadingLabel: string;
  progress?: ReactNode;
  /** Tệp gốc có được lưu trên máy chủ không (mặc định: chỉ đọc rồi bỏ). */
  storageNote?: string;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  xml: 'text/xml',
};

const extensionOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() || '';

export const isStatementFile = (file: File) => ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'xlsx', 'xls'].includes(extensionOf(file.name));
export const isTransferFile = (file: File) => ['xlsx', 'xls'].includes(extensionOf(file.name));
export const isInvoiceFile = (file: File) => /\.(xml|zip|pdf|jpe?g|png|webp)$/i.test(file.name);

/** Tệp tạm của Office (~$...) và tệp ẩn trong thư mục khách gửi. */
const isJunkFile = (name: string) => name.startsWith('~$') || name.startsWith('.') || /^thumbs\.db$/i.test(name);

/** Trình duyệt có thể để trống file.type khi đọc từ thư mục; gán lại theo đuôi tệp để backend nhận đúng định dạng. */
const withMimeType = (file: File) => {
  const type = MIME_BY_EXTENSION[extensionOf(file.name)];
  return !type || file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
};

const naturalCompare = (a: string, b: string) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });

interface PickedFile {
  file: File;
  path?: string;
}

const readEntries = (reader: FileSystemDirectoryReader) =>
  new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));

/** Duyệt đệ quy thư mục được kéo thả vào. */
async function collectEntry(entry: FileSystemEntry, output: PickedFile[]) {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    output.push({ file, path: entry.fullPath.replace(/^\//, '') });
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // readEntries trả về từng đợt (tối đa ~100 mục), phải gọi tới khi rỗng.
  for (let batch = await readEntries(reader); batch.length; batch = await readEntries(reader)) {
    for (const child of batch) await collectEntry(child, output);
  }
}

export function UploadZone({
  files,
  onFilesChange,
  onExtract,
  loading,
  eyebrow,
  title,
  hint,
  formats,
  accept,
  isAccepted,
  maxFiles,
  actionLabel,
  loadingLabel,
  progress,
  storageNote = 'Tệp chỉ dùng để đọc, không lưu trên máy chủ.',
}: UploadZoneProps) {
  // Thả cả thư mục phải đọc một lúc: lúc xong lấy danh sách tệp mới nhất, không ghi đè tệp vừa thêm / xóa.
  const latest = useRef(files);
  latest.current = files;
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number>();
  const [notice, setNotice] = useState('');

  const addFiles = (picked: PickedFile[]) => {
    const files = latest.current;
    const fromFolder = picked.some((item) => item.path?.includes('/'));
    const candidates = picked.filter((item) => !isJunkFile(item.file.name));
    const valid = candidates.filter((item) => isAccepted(item.file));
    // Tệp trong thư mục xếp theo tên (SCAN0079 trước SCAN0080); tệp chọn lẻ giữ nguyên thứ tự chọn.
    if (fromFolder) valid.sort((a, b) => naturalCompare(a.path || a.file.name, b.path || b.file.name));
    const keyOf = (path: string | undefined, file: File) => `${path || file.name}|${file.size}`;
    const known = new Set(files.map((item) => keyOf(item.path, item.file)));
    const fresh = valid.filter((item) => !known.has(keyOf(item.path, item.file)));
    const room = Math.max(0, maxFiles - files.length);
    const added = fresh.slice(0, room);

    const messages: string[] = [];
    const skipped = candidates.length - valid.length;
    if (fromFolder && !valid.length) messages.push('Thư mục không có tệp phù hợp');
    else if (skipped) messages.push(`Bỏ qua ${skipped} tệp không đúng định dạng`);
    if (valid.length > fresh.length) messages.push(`${valid.length - fresh.length} tệp đã có trong danh sách`);
    if (fresh.length > room) messages.push(`Vượt giới hạn ${maxFiles} tệp, không thêm ${fresh.length - room} tệp`);
    setNotice(messages.join(' · '));

    onFilesChange([
      ...files,
      ...added.map(({ file, path }) => {
        const typed = withMimeType(file);
        return {
          id: `${file.name}-${file.size}-${newId()}`,
          file: typed,
          previewUrl: URL.createObjectURL(typed),
          path,
        };
      }),
    ]);
  };

  const addFromInput = (list: FileList) =>
    addFiles(Array.from(list).map((file) => ({ file, path: file.webkitRelativePath || undefined })));

  const addFromDrop = async (transfer: DataTransfer) => {
    // Phải lấy entry ngay trong sự kiện drop, sau await DataTransfer bị xóa.
    const entries = Array.from(transfer.items)
      .map((item) => item.webkitGetAsEntry?.())
      .filter((entry): entry is FileSystemEntry => !!entry);
    if (!entries.some((entry) => entry.isDirectory)) {
      addFiles(Array.from(transfer.files).map((file) => ({ file })));
      return;
    }
    const picked: PickedFile[] = [];
    try {
      for (const entry of entries) await collectEntry(entry, picked);
    } catch {
      setNotice('Không đọc được thư mục — hãy dùng nút "Chọn thư mục".');
      return;
    }
    addFiles(picked);
  };

  const moveFile = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= files.length) return;
    const next = [...files];
    [next[index], next[target]] = [next[target], next[index]];
    onFilesChange(next);
  };

  const reorderFiles = (sourceIndex: number, targetIndex: number) => {
    if (sourceIndex === targetIndex || sourceIndex < 0 || targetIndex < 0) return;
    const next = [...files];
    const [moved] = next.splice(sourceIndex, 1);
    next.splice(targetIndex, 0, moved);
    onFilesChange(next);
  };

  const clearFiles = () => {
    files.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setNotice('');
    onFilesChange([]);
  };

  const removeFile = (index: number) => {
    URL.revokeObjectURL(files[index].previewUrl);
    onFilesChange(files.filter((_, fileIndex) => fileIndex !== index));
  };

  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
          <p className="muted mt-1">{hint}</p>
        </div>
        <span className="flex flex-none items-center gap-2">
          {files.length > 1 && <button className="link-button" disabled={loading} onClick={clearFiles} type="button">Bỏ hết tệp</button>}
          <span className="count-badge">{files.length}/{maxFiles} tệp</span>
        </span>
      </div>

      <div
        className={`upload-dropzone ${dragging ? 'upload-dropzone-active' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void addFromDrop(event.dataTransfer);
        }}
      >
        <div className="upload-icon"><Upload size={23} /></div>
        <div className="mt-3 font-semibold text-slate-800">Kéo thả tệp hoặc thư mục vào đây</div>
        <div className="muted mt-1 text-sm">{formats}</div>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button className="button button-secondary" onClick={() => inputRef.current?.click()} type="button">
            <Upload size={16} /> Chọn tệp
          </button>
          <button className="button button-secondary" onClick={() => folderInputRef.current?.click()} type="button">
            <FolderOpen size={16} /> Chọn thư mục
          </button>
        </div>
        <input
          ref={inputRef}
          className="hidden"
          type="file"
          accept={accept}
          multiple
          onChange={(event) => {
            if (event.target.files) addFromInput(event.target.files);
            event.target.value = '';
          }}
        />
        <input
          ref={(element) => {
            folderInputRef.current = element;
            // webkitdirectory chưa có trong kiểu JSX của React nên gán trực tiếp.
            element?.setAttribute('webkitdirectory', '');
          }}
          className="hidden"
          type="file"
          multiple
          onChange={(event) => {
            if (event.target.files) addFromInput(event.target.files);
            event.target.value = '';
          }}
        />
      </div>

      {notice && <p className="muted mt-2 text-xs">{notice}</p>}

      {files.length > 0 && (
        <div className="mt-4 max-h-80 space-y-2 overflow-y-auto">
          {files.map((item, index) => (
            <div
              className="file-row"
              key={item.id}
              draggable
              onDragStart={(event) => {
                setDraggedIndex(index);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', String(index));
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                if (draggedIndex !== undefined) {
                  event.preventDefault();
                  event.stopPropagation();
                  reorderFiles(draggedIndex, index);
                  setDraggedIndex(undefined);
                }
              }}
              onDragEnd={() => setDraggedIndex(undefined)}
            >
              <GripVertical className="text-slate-300" size={18} />
              {item.file.type === 'application/pdf' ? (
                <div className="file-thumb pdf-thumb"><FileText size={20} /></div>
              ) : /\.xlsx?$/i.test(item.file.name) ? (
                <div className="file-thumb excel-thumb"><FileSpreadsheet size={20} /></div>
              ) : /\.xml$/i.test(item.file.name) ? (
                <div className="file-thumb xml-thumb"><FileCode size={20} /></div>
              ) : (
                <img className="file-thumb" src={item.previewUrl} alt={`Xem trước ${item.file.name}`} />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-slate-700" title={item.path || item.file.name}>{item.file.name}</div>
                <div className="muted truncate text-xs">
                  Tệp {index + 1} · {(item.file.size / 1024 / 1024).toFixed(2)} MB
                  {item.path?.includes('/') ? ` · ${item.path.slice(0, item.path.lastIndexOf('/'))}` : ''}
                </div>
              </div>
              <button className="icon-button" aria-label="Đưa tệp lên" disabled={index === 0} onClick={() => moveFile(index, -1)} type="button"><ArrowUp size={16} /></button>
              <button className="icon-button" aria-label="Đưa tệp xuống" disabled={index === files.length - 1} onClick={() => moveFile(index, 1)} type="button"><ArrowDown size={16} /></button>
              <button className="icon-button danger-icon" aria-label="Xóa tệp" onClick={() => removeFile(index)} type="button"><Trash2 size={16} /></button>
            </div>
          ))}
        </div>
      )}

      {progress}

      <div className="mt-5 flex items-center justify-between gap-3">
        <p className="muted flex items-center gap-2 text-xs"><FileImage size={15} /> {storageNote}</p>
        <button className="button button-primary flex-none" disabled={!files.length || loading} onClick={onExtract} type="button">
          {loading ? <span className="spinner" /> : null}
          {loading ? loadingLabel : actionLabel}
        </button>
      </div>
    </section>
  );
}
