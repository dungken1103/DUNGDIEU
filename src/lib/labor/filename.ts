/**
 * Tên ảnh theo quy ước của người nộp: "Nguyễn Văn A-1" (mặt trước) và "Nguyễn Văn A-2" (mặt sau).
 * Số 1 / 2 có thể cách bằng gạch ngang, gạch dưới, dấu chấm, khoảng trắng, dấu / (thư mục "Nguyễn Văn A/1.jpg") hoặc đặt trong ngoặc: (1) [2].
 * Cũng nhận "trước" / "sau" thay cho số. Trả về null nếu không giống quy ước (tên ảnh chụp điện thoại, "IMG 1"…).
 */
export interface CardFileName {
  /** Họ tên đúng như người đặt tên gõ (có dấu). */
  name: string;
  /** 1 = mặt trước, 2 = mặt sau. */
  side: 1 | 2;
}

/** Từ đầu tên cho thấy đây là tên ảnh chung chung chứ không phải họ tên. */
const NOT_A_NAME = new Set(['img', 'image', 'images', 'zalo', 'screenshot', 'photo', 'picture', 'scan', 'dsc', 'anh', 'ảnh', 'whatsapp', 'cccd', 'cmnd', 'can', 'căn', 'mat', 'mặt', 'page', 'trang', 'file', 'document', 'tài', 'tai']);

/** Bỏ dấu, đ → d, chữ thường, gộp khoảng trắng — dùng làm khóa gom ảnh cùng một người. */
export const plainKey = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();

function validName(text: string) {
  const name = text.replace(/\s+/g, ' ').trim();
  if (!/^[\p{L}][\p{L} .'’]*$/u.test(name)) return null;
  const words = name.split(' ').filter(Boolean);
  if (words.length < 2 || words.length > 8) return null;
  if (NOT_A_NAME.has(words[0].toLowerCase())) return null;
  return name;
}

/** `fileName` có thể kèm thư mục ("Nguyễn Văn A/1.jpg") — thư mục cuối được dùng làm tên khi tên file chỉ là số. */
export function parseCardFileName(fileName: string): CardFileName | null {
  const parts = fileName.normalize('NFC').split(/[\\/]/).filter(Boolean);
  if (!parts.length) return null;
  const base = parts[parts.length - 1].replace(/\.[A-Za-z0-9]{2,5}$/, '').trim();
  const folder = parts.length > 1 ? parts[parts.length - 2] : '';

  if (/^[12]$/.test(base)) {
    const name = validName(folder);
    return name ? { name, side: Number(base) as 1 | 2 } : null;
  }
  const word = /^(.+?)[\s._-]*[([]?\s*(trước|truoc|front|sau|back)\s*[)\]]?$/iu.exec(base);
  if (word) {
    const name = validName(word[1]);
    return name ? { name, side: /^(trước|truoc|front)$/i.test(word[2]) ? 1 : 2 } : null;
  }
  const bracket = /^(.+?)\s*[([]\s*([12])\s*[)\]]$/u.exec(base);
  const plain = /^(.+?)(?:\s*[-_.]\s*|\s+)([12])$/u.exec(base);
  const match = bracket || plain;
  if (!match) return null;
  const name = validName(match[1]);
  return name ? { name, side: Number(match[2]) as 1 | 2 } : null;
}
