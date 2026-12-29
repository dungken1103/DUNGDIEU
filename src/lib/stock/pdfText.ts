import type { PdfDoc, PdfItem } from './stockIssue.ts';
import { isScanLook, lookAtPage } from './scanPage.ts';

/** Phần cần dùng của tài liệu pdf.js (để bài thử Node truyền bản pdf.js của nó vào). */
interface PdfjsDocument {
  numPages: number;
  getPage(page: number): Promise<{
    getViewport(options: { scale: number }): { width: number; height: number };
    getTextContent(): Promise<{ items: unknown[] }>;
  }>;
}

/** Lấy mọi mẩu chữ (giữ thứ tự vẽ) + tọa độ tính từ mép trên trang. */
export async function docFromPdfjs(pdf: PdfjsDocument, name: string): Promise<PdfDoc> {
  const pages: PdfDoc['pages'] = [];
  const items: PdfItem[] = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    pages.push({ width: viewport.width, height: viewport.height });
    const content = await page.getTextContent();
    for (const raw of content.items) {
      const item = raw as { str?: string; transform?: number[]; width?: number; height?: number };
      if (typeof item.str !== 'string' || !item.str.trim() || !item.transform) continue;
      const [, , , , x, baseline] = item.transform;
      items.push({ text: item.str, x, y: viewport.height - baseline, w: item.width || 0, h: item.height || 0, page: number - 1 });
    }
  }
  return { name, pages, items };
}

export interface ReadPdf {
  /** Chữ của các trang có chữ thật (trang ảnh chụp đã bỏ lớp chữ ẩn). */
  doc: PdfDoc;
  /** Các trang là ảnh chụp / scan: số trang từ 1 + ảnh trang. */
  scans: { page: number; blob: Blob }[];
}

/** Cạnh dài của ảnh trang gửi AI: đủ nét cho chữ viết tay. */
const SCAN_SIZE = 2200;

/**
 * Đọc một file PDF ngay trên trình duyệt. Trang có chữ thật → lấy chữ; trang là ảnh chụp → vẽ ra ảnh JPG để AI đọc
 * (allAsImage: mẫu đọc lập từ ảnh nên trang nào cũng vẽ ra ảnh). Tải pdf.js khi cần lần đầu.
 */
export async function readPdfFile(file: File, allAsImage = false): Promise<ReadPdf> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // wasmUrl: bộ giải nén ảnh JBIG2 / JPEG 2000 mà máy scan văn phòng hay dùng (thiếu thì trang ra trắng).
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableFontFace: true, wasmUrl: new URL('pdfjs-wasm/', document.baseURI).href });
  const pdf = await task.promise;
  try {
    const doc = await docFromPdfjs(pdf, file.name);
    const scans: ReadPdf['scans'] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      if (!allAsImage && !isScanLook(lookAtPage(await page.getOperatorList(), pdfjs.OPS, size))) { page.cleanup(); continue; }
      const viewport = page.getViewport({ scale: SCAN_SIZE / Math.max(size.width, size.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      // intent "print": không chờ khung hình, nên vẫn vẽ xong khi thẻ trình duyệt đang bị che.
      await page.render({ canvas, viewport, intent: 'print' }).promise;
      const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.85); });
      canvas.width = 0;
      if (!blob) throw new Error(`không vẽ được ảnh trang ${number}`);
      page.cleanup();
      scans.push({ page: number, blob });
    }
    const pages = new Set(scans.map((scan) => scan.page - 1));
    if (pages.size) doc.items = doc.items.filter((item) => !pages.has(item.page));
    return { doc, scans };
  } finally {
    void task.destroy();
  }
}

/** Ảnh chụp bằng điện thoại (vài MB, có khi xoay ngang) → JPG đúng chiều, cỡ vừa đủ cho AI đọc. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('không mở được ảnh'); });
  const scale = Math.min(1, SCAN_SIZE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.85); });
  if (!blob) throw new Error('không mở được ảnh');
  return blob;
}
