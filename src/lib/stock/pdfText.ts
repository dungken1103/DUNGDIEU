import type { PdfDoc, PdfItem } from './stockIssue';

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

/** Đọc chữ của một file PDF ngay trên trình duyệt (file không gửi lên máy chủ). Tải pdf.js khi cần lần đầu. */
export async function readPdfFile(file: File): Promise<PdfDoc> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableFontFace: true });
  const pdf = await task.promise;
  try {
    return await docFromPdfjs(pdf, file.name);
  } finally {
    void task.destroy();
  }
}
