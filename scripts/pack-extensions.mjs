// Đóng gói 2 tiện ích (thư mục ../extension và ../extension-sync, nằm ngoài repo) thành file .zip trong public/extensions
// để web cho người dùng tải về tự cài. Chạy lại mỗi khi sửa tiện ích: npm run pack-extensions
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'extensions');
mkdirSync(out, { recursive: true });
// Windows 10+ có sẵn tar.exe (bsdtar) tạo được .zip; máy khác dùng lệnh zip.
const winTar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

for (const [folder, file] of [['extension', 'so-sach-hoa-don.zip'], ['extension-sync', 'so-sach-dong-bo.zip']]) {
  const source = resolve(root, '..', folder);
  if (!existsSync(join(source, 'manifest.json'))) {
    console.warn(`Bỏ qua: không thấy ${source}/manifest.json`);
    continue;
  }
  const target = join(out, file);
  rmSync(target, { force: true });
  // Ghi thẳng tên từng file (không có mục "./" — trình giải nén của Windows báo lỗi với mục đó).
  const entries = readdirSync(source);
  if (process.platform === 'win32' && existsSync(winTar)) {
    // tar.exe không đọc được đường dẫn có dấu → chạy ngay trong thư mục nguồn, nén ra thư mục tạm (không dấu) rồi chép sang.
    const temp = join(tmpdir(), `sosach-${file}`);
    rmSync(temp, { force: true });
    execFileSync(winTar, ['-a', '-c', '-f', temp, ...entries], { cwd: source });
    copyFileSync(temp, target);
    rmSync(temp, { force: true });
  } else {
    execFileSync('zip', ['-r', '-q', target, ...entries], { cwd: source });
  }
  const { version } = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
  console.log(`${file}  ← ${folder} (phiên bản ${version})`);
}
