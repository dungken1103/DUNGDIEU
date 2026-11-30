import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Frontend gọi API qua cùng địa chỉ trang (/api) → Vite chuyển tiếp về backend.
// Nhờ vậy mở qua dev tunnel / mạng LAN chỉ cần một cổng (5173), không vướng CORS, cookie đăng nhập vẫn dùng được.
const proxy = {
  '/api': { target: 'http://localhost:3000', xfwd: true },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Mở cho máy khác cùng mạng LAN / wifi vào bằng http://<IP máy này>:5173 (địa chỉ IP luôn được Vite chấp nhận).
    host: true,
    proxy,
    // Cho phép mở qua VS Code / Dev Tunnels (https://<tên>-5173.asse.devtunnels.ms).
    allowedHosts: ['.devtunnels.ms'],
  },
  preview: { port: 5173, host: true, proxy, allowedHosts: ['.devtunnels.ms'] },
});
