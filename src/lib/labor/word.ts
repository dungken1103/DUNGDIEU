import JSZip from 'jszip';
import type { LaborImage, LaborPerson } from './labor';

/**
 * Ghép ảnh CCCD thành một file Word theo đúng thứ tự bảng (sau khi người dùng đã kiểm tra / gộp):
 * mỗi người một dòng, mặt trước bên trái, mặt sau bên phải. Làm hoàn toàn trên trình duyệt, ảnh không gửi đi đâu.
 * File này kéo ngược vào thẻ vẫn đọc được (ảnh xếp trước – sau theo thứ tự trong văn bản).
 */

const EMU_PER_CM = 360000;
const MAX_WIDTH_CM = 8.8;
const MAX_HEIGHT_CM = 12;
/** Thu nhỏ ảnh khi chèn để file Word không quá nặng (ảnh gốc điện thoại có thể vài MB). */
const MAX_SIDE_PX = 1400;

interface Prepared { data: Blob; width: number; height: number }

async function prepare(image: LaborImage): Promise<Prepared> {
  const bitmap = await createImageBitmap(image.blob);
  try {
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
    const data = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Không nén được ảnh'))), 'image/jpeg', 0.85));
    return { data, width, height };
  } finally {
    bitmap.close();
  }
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

function drawing(relId: string, index: number, width: number, height: number) {
  const fit = Math.min((MAX_WIDTH_CM * EMU_PER_CM) / width, (MAX_HEIGHT_CM * EMU_PER_CM) / height);
  const cx = Math.round(width * fit);
  const cy = Math.round(height * fit);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${index}" name="Ảnh ${index}"/>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${index}" name="anh${index}.jpg"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

/** Tên file Word tự động, vd "CCCD_12_nguoi_20261208_0930.docx". */
export function autoWordName(count: number, now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `CCCD_${count}_nguoi_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}.docx`;
}

/** Bỏ ký tự không dùng được trong tên file; thêm .docx nếu thiếu. */
export function cleanWordName(input: string, fallback: string) {
  const text = input.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().replace(/\.docx$/i, '');
  return text ? `${text}.docx` : fallback;
}

/** Người nào cũng có mặt trước rồi mặt sau (theo thứ tự ảnh đã ghép); người không có ảnh bị bỏ qua. */
export async function buildWord(people: LaborPerson[], imageById: Map<string, LaborImage>, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const zip = new JSZip();
  const rels: string[] = [];
  const paragraphs: string[] = [];
  let counter = 0;
  const targets = people.map((person) => person.imageIds.map((id) => imageById.get(id)).filter((image): image is LaborImage => !!image)).filter((list) => list.length);
  const total = targets.reduce((sum, list) => sum + list.length, 0);

  for (const list of targets) {
    const runs: string[] = [];
    for (const image of list) {
      counter += 1;
      const prepared = await prepare(image);
      const relId = `rId${counter}`;
      zip.file(`word/media/image${counter}.jpg`, prepared.data);
      rels.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${counter}.jpg"/>`);
      if (runs.length) runs.push('<w:r><w:t xml:space="preserve">   </w:t></w:r>');
      runs.push(drawing(relId, counter, prepared.width, prepared.height));
      onProgress?.(counter, total);
    }
    paragraphs.push(`<w:p><w:pPr><w:spacing w:after="160"/></w:pPr>${runs.join('')}</w:p>`);
  }
  if (!paragraphs.length) throw new Error('Không có ảnh nào để ghép.');

  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${paragraphs.join('')}`
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="850" w:bottom="850" w:left="850" w:header="450" w:footer="450" w:gutter="0"/></w:sectPr></w:body></w:document>');
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
