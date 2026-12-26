/** Một file người dùng đưa vào + thư mục con chứa nó (tính từ thư mục được kéo / chọn), vd "Tháng 1/Cửa hàng 1". */
export interface PickedFile { file: File; folder: string }

const dirname = (path: string) => path.split('/').slice(0, -1).join('/');

/** Từ ô chọn tệp / chọn thư mục (webkitdirectory cho sẵn đường dẫn tương đối). */
export function pickedFromList(list: FileList | File[] | null): PickedFile[] {
  return [...(list || [])].map((file) => ({ file, folder: dirname((file as File & { webkitRelativePath?: string }).webkitRelativePath || '') }));
}

interface Entry { isFile: boolean; isDirectory: boolean; name: string; fullPath: string }
interface FileEntry extends Entry { file(success: (file: File) => void, failure: (error: unknown) => void): void }
interface DirEntry extends Entry { createReader(): { readEntries(success: (entries: Entry[]) => void, failure: (error: unknown) => void): void } }

/** Đọc hết một thư mục (readEntries chỉ trả từng đợt ~100 mục, phải gọi đến khi rỗng). */
async function readAll(dir: DirEntry): Promise<Entry[]> {
  const reader = dir.createReader();
  const all: Entry[] = [];
  for (;;) {
    const batch = await new Promise<Entry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return all;
    all.push(...batch);
  }
}

async function walk(entry: Entry, out: PickedFile[], limit: number) {
  if (out.length >= limit) return;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileEntry).file(resolve, reject)).catch(() => null);
    if (file) out.push({ file, folder: dirname(entry.fullPath.replace(/^\//, '')) });
    return;
  }
  if (entry.isDirectory) {
    for (const child of await readAll(entry as DirEntry).catch(() => [])) await walk(child, out, limit);
  }
}

/**
 * File được kéo thả vào: đi vào mọi thư mục con (nhiều tầng). Trình duyệt không hỗ trợ đọc thư mục
 * thì lấy danh sách file kéo vào như cũ. Tối đa `limit` file.
 */
export async function pickedFromDrop(data: DataTransfer, limit = 5000): Promise<PickedFile[]> {
  // Phải lấy hết entry ngay (trước lần await đầu tiên), sau đó DataTransfer bị xóa.
  const entries = [...data.items]
    .filter((item) => item.kind === 'file')
    .map((item) => (item as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null);
  if (!entries.length || entries.some((entry) => !entry)) return pickedFromList(data.files);
  const out: PickedFile[] = [];
  for (const entry of entries) await walk(entry as Entry, out, limit);
  return out;
}
