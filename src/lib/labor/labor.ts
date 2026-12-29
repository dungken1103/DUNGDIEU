import JSZip from 'jszip';
import { parseCardFileName, plainKey } from './filename';

/** Một ảnh để đọc (ảnh tải lên, hoặc ảnh lấy ra từ file Word / zip). */
export interface LaborImage {
  id: string;
  /** Tên hiển thị: "a.jpg" hoặc "CCCD.docx › ảnh 3". */
  name: string;
  blob: Blob;
  url: string;
  /** Tên file Word chứa ảnh (ảnh đã xếp sẵn trước – sau trong Word thì được ghép theo thứ tự). */
  source?: string;
  /** Họ tên + mặt (1 trước / 2 sau) lấy từ tên ảnh khi đặt theo quy ước "Nguyễn Văn A-1" / "-2" (xem filename.ts). */
  cardName?: string;
  cardSide?: 1 | 2;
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
  /** Họ tên không dấu trong dải máy đọc mặt sau. */
  mrzName?: string | null;
  /** Điều máy chủ tự kiểm tra thấy cần chú ý (số không qua kiểm tra dải máy đọc, tên khác dải máy đọc…). */
  notes?: string[];
  /** qr = đọc từ mã QR; file = chỉ lấy họ tên từ tên ảnh (không đọc ảnh). */
  source?: 'qr' | 'file';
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
  /** Cần xử lý (thiếu mặt, số không qua kiểm tra, tên lệch dải máy đọc…): làm dòng vàng và vào tab "Cần xử lý". */
  warnings: string[];
  /** Họ tên đang là tên không dấu lấy từ dải máy đọc mặt sau (chỉ nhắc nhẹ, không phải lỗi). */
  accentless?: boolean;
}

const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const mimeOf = (name: string) => MIME[name.split('.').pop()!.toLowerCase()] || 'image/jpeg';
let seq = 0;
const nextId = () => `img-${Date.now().toString(36)}-${(seq++).toString(36)}`;

function makeImage(name: string, blob: Blob, source?: string, pathHint?: string): LaborImage {
  const card = source ? null : parseCardFileName(pathHint || name);
  return { id: nextId(), name, blob, url: URL.createObjectURL(blob), source, ...(card ? { cardName: card.name, cardSide: card.side } : {}) };
}

/** Có đọc cột địa chỉ không. Tắt thì chỉ cần đọc mặt sau (họ tên lấy từ tên ảnh), ô địa chỉ để trống và không bị tô vàng. */
let addressRequired = true;
export const setAddressRequired = (on: boolean) => { addressRequired = on; };
export const isAddressRequired = () => addressRequired;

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
    images.push(makeImage(`${fileName} › ảnh ${position + 1}`, new Blob([data], { type: mimeOf(path) }), fileName));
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
      images.push(makeImage(file.name, file, undefined, (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name));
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
            images.push(makeImage(`${file.name} › ${path.split('/').pop()}`, new Blob([data], { type: mimeOf(path) }), undefined, path));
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
 * Bảng người dùng đã sửa tay (sửa ô, gộp, bỏ, chèn dòng) + ảnh vừa đọc thêm: giữ nguyên bảng, chỉ ghép thêm.
 * Người mới trùng số giấy tờ, hoặc trùng họ tên đặt trên tên ảnh, với đúng một dòng đang có → gộp vào dòng đó (ô đã có chữ giữ nguyên);
 * không thì thêm xuống cuối.
 */
export function appendPeople(current: LaborPerson[], fresh: LaborPerson[], images: LaborImage[], sides: Map<string, CardSide>): LaborPerson[] {
  const nameByImage = new Map(images.map((image) => [image.id, image.cardName ? plainKey(image.cardName) : '']));
  const cardNames = (person: LaborPerson) => person.imageIds.map((id) => nameByImage.get(id)).filter((name): name is string => !!name);
  const next = [...current];
  for (const person of fresh) {
    const number = person.idNumber.replace(/\D/g, '');
    const names = cardNames(person);
    let at = number ? next.findIndex((row) => row.idNumber.replace(/\D/g, '') === number) : -1;
    if (at < 0 && names.length) {
      const same = next.filter((row) => cardNames(row).some((name) => names.includes(name)) && !(number && row.idNumber));
      if (same.length === 1) at = next.indexOf(same[0]);
    }
    if (at >= 0) next[at] = mergePeople([next[at], person], sides);
    else next.push(person);
  }
  return next;
}

/**
 * Gộp tay nhiều dòng thành một người (tool tách nhầm mặt trước / mặt sau của cùng một người thành hai dòng).
 * Mỗi ô lấy giá trị có sẵn theo thứ tự dòng; các dòng ghi khác nhau thì giữ giá trị dòng trên và tô vàng để kiểm tra.
 */
export function mergePeople(rows: LaborPerson[], sides: Map<string, CardSide>): LaborPerson {
  const valuesOf = (field: LaborField) => [...new Set(rows.map((row) => row[field].trim()).filter(Boolean))];
  const fields = Object.fromEntries(LABOR_FIELDS.map((field) => [field, valuesOf(field)[0] || ''])) as Record<LaborField, string>;
  const uncertain = LABOR_FIELDS.filter((field) => {
    if ((!fields[field] && (field !== 'address' || addressRequired)) || valuesOf(field).length > 1 || (field === 'fullName' && nameWarning(fields.fullName))) return true;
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
  return { id: rows[0].id, ...fields, imageIds, uncertain, warnings, accentless: rows.some((row) => row.accentless && row.fullName.trim() === fields.fullName) };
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

// ---------- Gợi ý họ (không tốn AI) ----------
// Bảng họ nằm trên máy chủ (admin quản lý, người dùng bấm "Giữ" thì tự thêm). Chưa tải được bảng → không gợi ý gì (null),
// tránh coi mọi họ là "lạ". Họ là tiếng đầu của họ tên; AI hay đọc nhầm một chữ cái ("ĐINH" → "ĐÀNH").
let surnameNames: string[] | null = null;
let surnameKeys = new Set<string>();
let surnamePlain = new Set<string>();
/** Bỏ mọi dấu, đ → d, chữ thường. */
const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();

/** Nạp bảng họ từ máy chủ (null = chưa tải được). */
export function setSurnames(names: string[] | null) {
  surnameNames = names && names.length ? [...new Set(names.map((name) => name.normalize('NFC')))] : null;
  surnameKeys = new Set((surnameNames || []).map((name) => name.toLowerCase()));
  surnamePlain = new Set((surnameNames || []).map(plain));
}

function distanceAtMostOne(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1); // thay 1 chữ cái
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1); // thêm / bớt 1 chữ cái
}

export interface SurnameHint {
  /** Tiếng đầu AI đọc được (giữ nguyên chữ hoa / thường như trong ô). */
  first: string;
  /** Cho phép "Giữ họ này" (thêm vào bảng). Không cho khi chỉ khác một họ đã có ở dấu ("NGUYEN" so với "Nguyễn"). */
  canKeep: boolean;
  /** Họ trong bảng gần giống, tối đa 3. */
  suggestions: string[];
}

/** Tiếng đầu của họ tên chưa có trong bảng họ → gợi ý; ngược lại (hoặc chưa tải bảng) null. Chỉ gợi ý, không tự sửa. */
export function surnameHint(name: string): SurnameHint | null {
  if (!surnameNames) return null;
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const first = words[0].normalize('NFC');
  if (surnameKeys.has(first.toLowerCase())) return null;
  const key = plain(first);
  const upper = first === first.toUpperCase();
  const suggestions = surnameNames
    .filter((surname) => plain(surname).length > 1 && distanceAtMostOne(key, plain(surname)))
    // Giống hệt khi bỏ dấu (chỉ thiếu / sai dấu: "Lo" → "Lò") xếp trước, rồi tới lệch một chữ cái.
    .sort((x, y) => Number(plain(y) === key) - Number(plain(x) === key))
    .slice(0, 3)
    .map((surname) => (upper ? surname.toUpperCase() : surname));
  return { first, canKeep: !surnamePlain.has(key), suggestions };
}
/** Thay tiếng đầu (họ) của họ tên bằng họ được chọn. */
export const withSurname = (name: string, surname: string) => [surname, ...name.trim().split(/\s+/).slice(1)].join(' ');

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

/** Họ tên có dấu và họ tên không dấu của dải máy đọc cùng một người (dải máy đọc bị cắt khi tên dài nên chấp nhận phần đầu). */
const sameNameNoAccent = (name: string, mrzName: string) => {
  const [a, b] = [plain(name).replace(/[^a-z]/g, ''), plain(mrzName).replace(/[^a-z]/g, '')];
  return !a || !b || a === b || (Math.min(a.length, b.length) >= 24 && (a.startsWith(b) || b.startsWith(a)));
};

/** Dòng chưa đủ thông tin: thiếu mặt, có cảnh báo hoặc còn ô trống (hiện ở tab "Chưa đủ thông tin" để xem và gộp). */
export const isIncomplete = (person: LaborPerson) => person.warnings.length > 0 || LABOR_FIELDS.some((field) => (field !== 'address' || addressRequired) && !person[field].trim());

/** Cảnh báo do máy chủ tự kiểm tra bằng dải máy đọc (số / tên) + họ tên mặt trước khác tên không dấu của dải máy đọc mặt sau. */
function mrzWarnings(fullName: string, sides: CardSide[]): string[] {
  const notes = sides.flatMap((side) => side.notes || []);
  const mrzNames = [...new Set(sides.map((side) => side.mrzName).filter((name): name is string => !!name))];
  const clash = fullName && mrzNames.length && !mrzNames.some((name) => sameNameNoAccent(fullName, name))
    ? [`Họ tên khác dải máy đọc (${mrzNames[0]}) — xem lại ảnh`] : [];
  // Trùng ý với ghi chú của máy chủ (cùng một mặt đã báo) thì chỉ giữ một.
  return [...new Set([...notes, ...(notes.some((note) => note.startsWith('Họ tên khác')) ? [] : clash)])];
}

/**
 * Ghép các mặt thẻ thành từng người, CHỈ khi có căn cứ chắc chắn:
 *   - một ảnh có cả hai mặt (BOTH) → đủ một người, dùng luôn;
 *   - các mặt ghi CÙNG số CCCD / CMND (ở bất kỳ vị trí nào) → một người (gộp cả ảnh tải trùng);
 *   - mặt không đọc được số (vd mặt sau CCCD mã vạch, CMND: không in số) → để dòng riêng, KHÔNG đoán theo vị trí ảnh;
 *     người dùng tự gộp ở tab "Chưa đủ thông tin" (mergePeople).
 * Trường lấy ưu tiên mặt trước (tên, ngày sinh, địa chỉ), mặt sau (ngày cấp, nơi cấp); thiếu thì lấy mặt còn lại.
 */
export function mergeSides(images: LaborImage[], sides: Map<string, CardSide>): { people: LaborPerson[]; unread: string[]; pairedByOrder: number } {
  interface Item { image: LaborImage; side: CardSide }
  interface Group { fronts: Item[]; backs: Item[] }
  const unread: string[] = [];
  const groups: Group[] = [];
  const byNumber = new Map<string, Group>();
  // Tên ảnh theo quy ước ("Nguyễn Văn A-1" / "-2") là căn cứ ghép cặp ưu tiên cao nhất; không có tên thì ghép theo số CCCD như cũ.
  const byName = new Map<string, Group[]>();
  // Ảnh lấy từ file Word đã xếp sẵn (mặt trước rồi mặt sau): mặt sau không đọc được số thì ghép với mặt trước liền kề trước nó.
  let previous: { image: LaborImage; side: CardSide; group: Group } | null = null;
  let pairedByOrder = 0;
  for (const image of images) {
    const side = sides.get(image.id);
    if (!side || side.kind === 'OTHER') {
      if (side) unread.push(image.name);
      previous = null;
      continue;
    }
    let group = side.idNumber ? byNumber.get(side.idNumber) : undefined;
    const nameKey = image.cardName ? plainKey(image.cardName) : '';
    if (nameKey) {
      // Cùng tên: mặt chưa có ảnh thì vào nhóm đó; mặt đã có ảnh rồi (hai người trùng tên) thì tách nhóm mới.
      const taken = (candidate: Group) => (image.cardSide === 2 ? candidate.backs.length > 0 : candidate.fronts.length > 0);
      group = (byName.get(nameKey) || []).find((candidate) => !taken(candidate));
    }
    // Cùng số mà dải máy đọc ghi hai tên khác nhau → hai người khác nhau (số bị đọc sai), không gộp.
    if (group && side.mrzName && group.backs.some((item) => item.side.mrzName && !sameNameNoAccent(item.side.mrzName, side.mrzName!))) group = undefined;
    if (!group && !side.idNumber && side.kind === 'BACK' && image.source && previous?.image.source === image.source
      && previous.side.kind === 'FRONT' && !previous.group.backs.length) {
      group = previous.group;
      pairedByOrder += 1;
    }
    if (!group) {
      group = { fronts: [], backs: [] };
      groups.push(group);
      if (side.idNumber && !byNumber.has(side.idNumber)) byNumber.set(side.idNumber, group);
      if (nameKey) byName.set(nameKey, [...(byName.get(nameKey) || []), group]);
    } else if (nameKey && !(byName.get(nameKey) || []).includes(group)) {
      byName.set(nameKey, [...(byName.get(nameKey) || []), group]);
    }
    const item = { image, side };
    if (side.kind !== 'BACK') group.fronts.push(item);
    if (side.kind !== 'FRONT') group.backs.push(item);
    previous = { image, side, group };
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
    // Họ tên: đọc theo tên ảnh là nguồn ưu tiên cao nhất (có dấu, do người đặt gõ); không có thì dùng mã QR / AI như trước.
    const fileName = ordered.map((item) => item.image.cardName).find((name): name is string => !!name);
    const qrName = ordered.find((item) => item.side.source === 'qr' && item.side.fullName)?.side.fullName || '';
    const nameFromFile = !!fileName;
    if (fileName) fields.fullName = fileName.toLocaleUpperCase('vi');
    const qrClash = fileName && qrName && plainKey(qrName) !== plainKey(fileName) ? [`Tên ảnh (${fileName}) khác tên trên mã QR — xem lại`] : [];
    const uncertain = LABOR_FIELDS.filter((field) => {
      if (field === 'fullName' && nameFromFile && !!fields.fullName && !nameWarning(fields.fullName)) return false;
      const source = sourceOf(field, field === 'issuer' || field === 'issueDate' ? backFirst : ordered);
      return (!fields[field] && (field !== 'address' || addressRequired)) || !!source?.side.uncertainFields.includes(field) || (field === 'fullName' && !!nameWarning(fields.fullName));
    });
    const numbers = new Set(ordered.map((item) => item.side.idNumber).filter(Boolean));
    const warnings = [
      !group.fronts.length && 'Thiếu ảnh mặt trước',
      !group.backs.length && !fields.issueDate && 'Thiếu ảnh mặt sau (ngày cấp, nơi cấp)',
      numbers.size > 1 && `Hai mặt ghi số khác nhau: ${[...numbers].join(' / ')}`,
      fields.idNumber && ![9, 12].includes(fields.idNumber.length) && 'Số CCCD không đủ 12 số',
      nameWarning(fields.fullName),
      ...mrzWarnings(fields.fullName, ordered.map((item) => item.side)),
      ...qrClash,
      (byName.get(fileName ? plainKey(fileName) : '') || []).length > 1 && 'Có nhiều người trùng tên ảnh — kiểm tra ghép cặp',
    ].filter((item): item is string => !!item);
    if (mrzWarnings(fields.fullName, ordered.map((item) => item.side)).some((warning) => warning.startsWith('Họ tên khác') && !uncertain.includes('fullName'))) uncertain.push('fullName');
    return {
      id: `p-${position}-${fields.idNumber || ordered[0].image.id}`,
      ...fields,
      imageIds: [...new Set(ordered.map((item) => item.image.id))],
      uncertain,
      warnings,
      accentless: !!fields.fullName && ordered.some((item) => item.side.mrzName === fields.fullName),
    };
  });
  return { people, unread, pairedByOrder };
}
