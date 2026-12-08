import { useState } from 'react';
import { Copy, Download } from 'lucide-react';

/**
 * Nút tải tiện ích (.zip trong public/extensions, tạo bằng `npm run pack-extensions`) + các bước tự cài.
 * Trang web không mở được địa chỉ chrome://… nên cho chép địa chỉ để dán vào thanh địa chỉ.
 */
export function ExtensionInstall({ file, name, note }: { file: string; name: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const text = 'chrome://extensions';
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 2000); };
    if (navigator.clipboard && window.isSecureContext) { void navigator.clipboard.writeText(text).then(done); return; }
    // Web chạy http://IP → không có navigator.clipboard → chép cách cũ.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;left:-9999px';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    done();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <a className="button button-primary h-11 px-5 text-base" href={`/extensions/${file}`} download={file}>
          <Download size={17} /> Tải tiện ích {name}
        </a>
        <span className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm">
          chrome://extensions
          <button className="icon-button" type="button" onClick={copy} title="Chép địa chỉ">
            <Copy size={14} />
          </button>
          {copied && <span className="font-sans text-xs text-green-700">Đã chép</span>}
        </span>
      </div>
      {/* Mục cần bấm ghi cả tiếng Việt / tiếng Anh (máy cài Chrome tiếng Anh vẫn làm theo được). */}
      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
        <li>Bấm <b>Tải tiện ích</b>. Nếu Chrome báo “không an toàn / <i>insecure</i>” thì bấm <b>Giữ lại / Keep</b> (do web chạy http nội bộ).</li>
        <li>Mở thư mục <b>Tải xuống / Downloads</b> → <b>chuột phải</b> vào file <code>{file}</code> → <b>Giải nén tất cả… / Extract All…</b> → <b>Giải nén / Extract</b>.</li>
        <li>Chép địa chỉ <code>chrome://extensions</code> ở trên → dán vào thanh địa chỉ Chrome / Edge / Cốc Cốc → Enter.</li>
        <li>Bật <b>Chế độ dành cho nhà phát triển / Developer mode</b> (góc trên bên phải).</li>
        <li>Bấm <b>Tải tiện ích đã giải nén / Load unpacked</b> → chọn thư mục vừa giải nén (thư mục có file <code>manifest.json</code>) → <b>Chọn thư mục / Select Folder</b>.</li>
        <li>Có bản mới: tải và giải nén đè lên thư mục cũ (<b>Thay thế / Replace</b>), rồi bấm nút <b>↻ Tải lại / Reload</b> ở tiện ích trong <code>chrome://extensions</code>.</li>
      </ol>
      {note && <p className="text-sm text-slate-600">{note}</p>}
    </div>
  );
}
