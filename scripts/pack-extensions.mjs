// Đóng gói 2 tiện ích (thư mục ../extension và ../extension-sync, nằm ngoài repo) thành file .zip trong public/extensions
// để web cho người dùng tải về tự cài. Chạy lại mỗi khi sửa tiện ích: npm run pack-extensions
//
// Tiện ích đồng bộ tự cập nhật theo web: public/extensions/sync = từng tệp + update.json (sha256 từng tệp) + update.sig
// (chữ ký bằng khóa riêng của máy này). Zip SoSach-DongBo.zip kèm luôn update.json + update.sig → admin đẩy zip này
// lên web (menu tài khoản → Tiện ích) là các máy tự cập nhật ngay, không phải phát hành bản web.
// Khóa ký: %APPDATA%\ToolSaoKe\khoa-ky-tien-ich.pem (hoặc biến EXT_SIGN_KEY); không có khóa → zip không ký, không tự cập nhật.
//
//   node scripts/pack-extensions.mjs               (build web dùng)
//   node scripts/pack-extensions.mjs --ra <thư mục>  ("Dong goi tien ich.bat": chép zip đồng bộ đã ký ra thư mục đó)
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'extensions');
mkdirSync(out, { recursive: true });
const raIndex = process.argv.indexOf('--ra');
const copyTo = raIndex > 0 ? process.argv[raIndex + 1] : '';
// Windows 10+ có sẵn tar.exe (bsdtar) tạo được .zip; máy khác dùng lệnh zip.
const winTar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function zipFolder(source, target) {
  rmSync(target, { force: true });
  // Ghi thẳng tên từng file (không có mục "./" — trình giải nén của Windows báo lỗi với mục đó).
  const entries = readdirSync(source);
  if (process.platform === 'win32' && existsSync(winTar)) {
    // tar.exe không đọc được đường dẫn có dấu → chạy ngay trong thư mục nguồn, nén ra thư mục tạm (không dấu) rồi chép sang.
    const temp = join(tmpdir(), `sosach-${Date.now()}.zip`);
    rmSync(temp, { force: true });
    execFileSync(winTar, ['-a', '-c', '-f', temp, ...entries], { cwd: source });
    copyFileSync(temp, target);
    rmSync(temp, { force: true });
  } else {
    execFileSync('zip', ['-r', '-q', target, ...entries], { cwd: source });
  }
}

/** Chép tiện ích đồng bộ ra public/extensions/sync kèm danh mục đã ký. Trả về false nếu không có khóa. */
function signSync(source, target) {
  const keyFile = process.env.EXT_SIGN_KEY || join(process.env.APPDATA || join(process.env.HOME || '', '.config'), 'ToolSaoKe', 'khoa-ky-tien-ich.pem');
  rmSync(target, { recursive: true, force: true });
  if (!existsSync(keyFile)) {
    console.warn(`Không thấy khóa ký ${keyFile} → tiện ích đồng bộ bản này KHÔNG tự cập nhật trên các máy.`);
    return false;
  }
  mkdirSync(target, { recursive: true });
  const files = {};
  for (const name of readdirSync(source).sort()) {
    if (!SAFE_NAME.test(name) || name === 'update.json' || name === 'update.sig') continue;
    const content = readFileSync(join(source, name));
    files[name] = createHash('sha256').update(content).digest('hex');
    writeFileSync(join(target, name), content);
  }
  const { version } = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
  const index = Buffer.from(JSON.stringify({ version, files }));
  const signature = sign('sha256', index, { key: createPrivateKey(readFileSync(keyFile)), dsaEncoding: 'ieee-p1363' });
  writeFileSync(join(target, 'update.json'), index);
  writeFileSync(join(target, 'update.sig'), signature.toString('base64'));
  return true;
}

// Phiên bản đi kèm app — web so với bản admin đẩy lên để phát bản mới hơn.
const versions = {};
let signedZip = '';
for (const [folder, file] of [['extension', 'so-sach-hoa-don.zip'], ['extension-sync', 'SoSach-DongBo.zip']]) {
  const source = resolve(root, '..', folder);
  if (!existsSync(join(source, 'manifest.json'))) {
    console.warn(`Bỏ qua: không thấy ${source}/manifest.json`);
    continue;
  }
  const { version } = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
  let from = source;
  let note = '';
  if (folder === 'extension-sync' && signSync(source, join(out, 'sync'))) {
    from = join(out, 'sync'); // zip kèm update.json + update.sig
    note = ', đã ký — tự cập nhật';
  }
  zipFolder(from, join(out, file));
  if (from !== source) signedZip = join(out, file);
  versions[file] = version;
  console.log(`${file}  ← ${folder} (phiên bản ${version}${note})`);
}
// Máy không có thư mục tiện ích thì giữ nguyên versions.json cũ.
if (Object.keys(versions).length) writeFileSync(join(out, 'versions.json'), JSON.stringify(versions));

if (copyTo) {
  if (!signedZip) {
    console.error('Chưa tạo được zip đồng bộ đã ký (thiếu thư mục extension-sync hoặc khóa ký).');
    process.exit(1);
  }
  mkdirSync(copyTo, { recursive: true });
  const named = join(copyTo, `SoSach-DongBo-${versions['SoSach-DongBo.zip']}.zip`);
  copyFileSync(signedZip, named);
  console.log(`\nĐã tạo: ${named}\nVào web → menu tài khoản → Tiện ích → Đồng bộ HĐĐT → "Đẩy tệp .zip" chọn tệp này.`);
}
