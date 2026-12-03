import JSZip from 'jszip';

/** Một ảnh để đọc (ảnh tải lên, hoặc ảnh lấy ra từ file Word / zip). */
export interface LaborImage {
  id: string;
  /** Tên hiển thị: "a.jpg" hoặc "CCCD.docx › ảnh 3". */
  name: string;
  blob: Blob;
  url: string;
}

/** Kết quả AI đọc một ảnh (khớp IdCardSide của backend). */
export interface CardSide {
  index: number;
  /** BOTH = một ảnh có cả mặt trước lẫn mặt sau. */
  kind: 'FRONT' | 'BACK' | 'BOTH' | 'OTHER';
  idNumber: string | null;
  fullName: string | null;
  dateOfBirth: string | null;
  address: string | null;
  issueDate: string | null;
  issuer: string | null;
  uncertainFields: string[];
}

export type LaborField = 'fullName' | 'idNumber' | 'address' | 'dateOfBirth' | 'issuer' | 'issueDate';
export const LABOR_FIELDS: LaborField[] = ['fullName', 'idNumber', 'address', 'dateOfBirth', 'issuer', 'issueDate'];

export interface LaborPerson {
  id: string;
  fullName: string;
  idNumber: string;
  address: string;
  dateOfBirth: string;
  issuer: string;
  issueDate: string;
  /** Ảnh mặt trước / sau đã dùng (id của LaborImage). */
  imageIds: string[];
  /** Ô AI đọc không chắc (tô vàng tới khi sửa). */
  uncertain: LaborField[];
  /** Thiếu mặt sau, thiếu số CCCD… */
  warnings: string[];
}

const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const mimeOf = (name: string) => MIME[name.split('.').pop()!.toLowerCase()] || 'image/jpeg';
let seq = 0;
const nextId = () => `img-${Date.now().toString(36)}-${(seq++).toString(36)}`;

function makeImage(name: string, blob: Blob): LaborImage {
  return { id: nextId(), name, blob, url: URL.createObjectURL(blob) };
}

/** Ảnh trong file Word theo đúng thứ tự xuất hiện trong văn bản (không theo tên image1, image10, image2…). */
async function imagesInDocx(zip: JSZip, fileName: string) {
  const document = await zip.file('word/document.xml')?.async('string');
  const rels = await zip.file('word/_rels/document.xml.rels')?.async('string');
  const target = new Map<string, string>();
  for (const match of (rels || '').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(match[0])?.[1];
    const path = /Target="([^"]+)"/.exec(match[0])?.[1];
    if (id && path && /^media\//.test(path)) target.set(id, `word/${path}`);
  }
  const ordered: string[] = [];
  for (const match of (document || '').matchAll(/r:embed="([^"]+)"/g)) {
    const path = target.get(match[1]);
    if (path && !ordered.includes(path)) ordered.push(path);
  }
  // Ảnh không tìm thấy trong văn bản thì xếp sau, theo số trong tên.
  const rest = Object.keys(zip.files)
    .filter((path) => path.startsWith('word/media/') && IMAGE_EXT.test(path) && !ordered.includes(path))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const images: LaborImage[] = [];
  for (const [position, path] of [...ordered, ...rest].entries()) {
    if (!IMAGE_EXT.test(path)) continue;
    const data = await zip.file(path)!.async('blob');
    images.push(makeImage(`${fileName} › ảnh ${position + 1}`, new Blob([data], { type: mimeOf(path) })));
  }
  return images;
}

/** Ảnh trực tiếp + ảnh lấy ra từ .docx / .zip. Trả kèm danh sách tệp bỏ qua. */
export async function expandFiles(files: File[]): Promise<{ images: LaborImage[]; skipped: string[] }> {
  const images: LaborImage[] = [];
  const skipped: string[] = [];
  // Ảnh chụp điện thoại có tên theo thời gian → xếp theo tên để mặt trước / sau của một người nằm cạnh nhau.
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const file of sorted) {
    if (IMAGE_EXT.test(file.name)) {
      images.push(makeImage(file.name, file));
    } else if (/\.(docx|zip)$/i.test(file.name)) {
      try {
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        if (/\.docx$/i.test(file.name)) {
          images.push(...(await imagesInDocx(zip, file.name)));
        } else {
          const paths = Object.keys(zip.files).filter((path) => !zip.files[path].dir && IMAGE_EXT.test(path))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          for (const path of paths) {
            const data = await zip.file(path)!.async('blob');
            images.push(makeImage(`${file.name} › ${path.split('/').pop()}`, new Blob([data], { type: mimeOf(path) })));
          }
        }
      } catch {
        skipped.push(`${file.name} (không mở được)`);
      }
    } else {
      skipped.push(file.name);
    }
  }
  return { images, skipped };
}

/**
 * Gộp tay nhiều dòng thành một người (tool tách nhầm mặt trước / mặt sau của cùng một người thành hai dòng).
 * Mỗi ô lấy giá trị có sẵn theo thứ tự dòng; các dòng ghi khác nhau thì giữ giá trị dòng trên và tô vàng để kiểm tra.
 */
export function mergePeople(rows: LaborPerson[], sides: Map<string, CardSide>): LaborPerson {
  const valuesOf = (field: LaborField) => [...new Set(rows.map((row) => row[field].trim()).filter(Boolean))];
  const fields = Object.fromEntries(LABOR_FIELDS.map((field) => [field, valuesOf(field)[0] || ''])) as Record<LaborField, string>;
  const uncertain = LABOR_FIELDS.filter((field) => {
    if (!fields[field] || valuesOf(field).length > 1 || (field === 'fullName' && nameWarning(fields.fullName))) return true;
    // Ô đang vàng ở dòng đã cho giá trị thì vẫn vàng.
    const source = rows.find((row) => row[field].trim() === fields[field]);
    return !!source?.uncertain.includes(field);
  });
  const imageIds = [...new Set(rows.flatMap((row) => row.imageIds))];
  const kinds = new Set(imageIds.map((id) => sides.get(id)?.kind));
  const numbers = valuesOf('idNumber');
  const warnings = [
    !kinds.has('FRONT') && !kinds.has('BOTH') && 'Thiếu ảnh mặt trước',
    !kinds.has('BACK') && !kinds.has('BOTH') && !fields.issueDate && 'Thiếu ảnh mặt sau (ngày cấp, nơi cấp)',
    numbers.length > 1 && `Các dòng gộp ghi số khác nhau: ${numbers.join(' / ')}`,
    fields.idNumber && ![9, 12].includes(fields.idNumber.length) && 'Số CCCD không đủ 12 số',
    nameWarning(fields.fullName),
  ].filter((item): item is string => !!item);
  return { id: rows[0].id, ...fields, imageIds, uncertain, warnings };
}

// ---------- Kiểm tra họ tên đúng cấu tạo tiếng Việt (không tốn AI) ----------
// Mỗi tiếng = phụ âm đầu (có thể không có) + vần. Chỉ bắt lỗi chắc chắn sai (vd AI đọc sót chữ: "TUẾN" thay vì "TUYẾN").
const INITIALS = ['ngh', 'ng', 'nh', 'ch', 'gh', 'gi', 'kh', 'ph', 'qu', 'th', 'tr', 'b', 'c', 'd', 'đ', 'g', 'h', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'x', ''];
const RHYMES = new Set(`a ai ao au ay am an ang anh ap at ac ach ăm ăn ăng ăp ăt ăc âm ân âng âp ât âc âu ây
  e em en eng ep et ec eo ê êm ên ênh êp êt êch êu
  i im in inh ip it ich iu ia iêm iên iêng iêp iêt iêc iêu y yêm yên yêt yêu
  o oi om on ong op ot oc oo oong ooc ô ôi ôm ôn ông ôp ôt ôc ơ ơi ơm ơn ơp ơt
  u ui um un ung up ut uc ua uôi uôm uôn uông uôt uôc uy uya uych uynh ynh yt uyp uyt uyu uyên uyêt uân uât uâng uây uơ uê uênh uêch
  oa oai oam oan oang oanh oap oat oac oach oay oăm oăn oăng oăt oăc oe oem oen oeo oet
  ư ưi ưm ưng ưt ưc ưu ưa ươi ươm ươn ương ươp ươt ươc ươu`.split(/\s+/));

/** Bỏ dấu thanh (huyền, sắc, hỏi, ngã, nặng), giữ ă â ê ô ơ ư đ. */
const withoutTone = (text: string) => text.normalize('NFD').replace(/[̣̀́̃̉]/g, '').normalize('NFC');

/**
 * Tiếng Việt hợp lệ về cấu tạo (không xét nghĩa). Chỉ xét tiếng CÓ dấu thanh (sắc, huyền, hỏi, ngã, nặng): tên dân tộc thiểu số
 * (Niê, Ksor, Phiang…) thường không có dấu thanh và không theo vần tiếng Kinh → không báo nhầm.
 */
function isVietnameseSyllable(syllable: string) {
  const lower = syllable.toLowerCase();
  if (!/[̣̀́̃̉]/.test(lower.normalize('NFD'))) return true;
  const plain = withoutTone(lower);
  if (!/^[a-zăâđêôơư]+$/.test(plain) || /[fjwz]/.test(plain)) return true;
  return INITIALS.some((initial) => plain.startsWith(initial) && (RHYMES.has(plain.slice(initial.length))
    // "gi" đứng một mình (gì) hoặc "gi" + vần không bắt đầu bằng i (gia, giang…).
    || (initial === 'gi' && plain.length === 2)));
}

/** Các tiếng không đúng cấu tạo tiếng Việt trong họ tên (rỗng = ổn). */
export const suspiciousSyllables = (name: string) => name.split(/[\s,.-]+/).filter(Boolean).filter((syllable) => !isVietnameseSyllable(syllable));

const NAME_WARNING = 'Họ tên có tiếng không đúng chính tả';
/** Cảnh báo cho họ tên (AI đọc sót / sai chữ), hoặc null nếu ổn. */
export const nameWarning = (name: string) => {
  const bad = suspiciousSyllables(name);
  return bad.length ? `${NAME_WARNING}: "${bad.join('", "')}" — xem lại ảnh` : null;
};
/** Đặt lại cảnh báo họ tên sau khi sửa tay: bỏ cảnh báo cũ, thêm lại nếu vẫn sai. */
export const withNameWarning = (warnings: string[], name: string) => {
  const next = nameWarning(name);
  return [...warnings.filter((warning) => !warning.startsWith(NAME_WARNING)), ...(next ? [next] : [])];
};

/** Dòng chưa đủ thông tin: thiếu mặt, có cảnh báo hoặc còn ô trống (hiện ở tab "Chưa đủ thông tin" để xem và gộp). */
export const isIncomplete = (person: LaborPerson) => person.warnings.length > 0 || LABOR_FIELDS.some((field) => !person[field].trim());

/**
 * Ghép các mặt thẻ thành từng người, CHỈ khi có căn cứ chắc chắn:
 *   - một ảnh có cả hai mặt (BOTH) → đủ một người, dùng luôn;
 *   - các mặt ghi CÙNG số CCCD / CMND (ở bất kỳ vị trí nào) → một người (gộp cả ảnh tải trùng);
 *   - mặt không đọc được số (vd mặt sau CCCD mã vạch, CMND: không in số) → để dòng riêng, KHÔNG đoán theo vị trí ảnh;
 *     người dùng tự gộp ở tab "Chưa đủ thông tin" (mergePeople).
 * Trường lấy ưu tiên mặt trước (tên, ngày sinh, địa chỉ), mặt sau (ngày cấp, nơi cấp); thiếu thì lấy mặt còn lại.
 */
export function mergeSides(images: LaborImage[], sides: Map<string, CardSide>): { people: LaborPerson[]; unread: string[] } {
  interface Item { image: LaborImage; side: CardSide }
  interface Group { fronts: Item[]; backs: Item[] }
  const unread: string[] = [];
  const groups: Group[] = [];
  const byNumber = new Map<string, Group>();
  for (const image of images) {
    const side = sides.get(image.id);
    if (!side || side.kind === 'OTHER') {
      if (side) unread.push(image.name);
      continue;
    }
    let group = side.idNumber ? byNumber.get(side.idNumber) : undefined;
    if (!group) {
      group = { fronts: [], backs: [] };
      groups.push(group);
      if (side.idNumber) byNumber.set(side.idNumber, group);
    }
    const item = { image, side };
    if (side.kind !== 'BACK') group.fronts.push(item);
    if (side.kind !== 'FRONT') group.backs.push(item);
  }

  const people = groups.map((group, position): LaborPerson => {
    const ordered = [...group.fronts, ...group.backs];
    const backFirst = [...group.backs, ...group.fronts];
    const pick = (field: LaborField, list = ordered) => list.find((item) => item.side[field])?.side[field] || '';
    const sourceOf = (field: LaborField, list = ordered) => list.find((item) => item.side[field]);
    const fields: Record<LaborField, string> = {
      fullName: pick('fullName'),
      idNumber: pick('idNumber'),
      address: pick('address'),
      dateOfBirth: pick('dateOfBirth'),
      issuer: pick('issuer', backFirst),
      issueDate: pick('issueDate', backFirst),
    };
    const uncertain = LABOR_FIELDS.filter((field) => {
      const source = sourceOf(field, field === 'issuer' || field === 'issueDate' ? backFirst : ordered);
      return !fields[field] || !!source?.side.uncertainFields.includes(field) || (field === 'fullName' && !!nameWarning(fields.fullName));
    });
    const numbers = new Set(ordered.map((item) => item.side.idNumber).filter(Boolean));
    const warnings = [
      !group.fronts.length && 'Thiếu ảnh mặt trước',
      !group.backs.length && !fields.issueDate && 'Thiếu ảnh mặt sau (ngày cấp, nơi cấp)',
      numbers.size > 1 && `Hai mặt ghi số khác nhau: ${[...numbers].join(' / ')}`,
      fields.idNumber && ![9, 12].includes(fields.idNumber.length) && 'Số CCCD không đủ 12 số',
      nameWarning(fields.fullName),
    ].filter((item): item is string => !!item);
    return {
      id: `p-${position}-${fields.idNumber || ordered[0].image.id}`,
      ...fields,
      imageIds: [...new Set(ordered.map((item) => item.image.id))],
      uncertain,
      warnings,
    };
  });
  return { people, unread };
}
