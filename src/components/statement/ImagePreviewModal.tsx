import { X } from 'lucide-react';
import type { UploadFile } from './UploadZone';
import { useEscape } from '../../lib/ui/useEscape';

interface ImagePreviewModalProps {
  file?: UploadFile;
  page?: number;
  onClose: () => void;
}

export function ImagePreviewModal({ file, page, onClose }: ImagePreviewModalProps) {
  useEscape(onClose, !!file);
  if (!file) return null;
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="preview-modal" role="dialog" aria-modal="true" aria-label="Sao kê gốc" onClick={(event) => event.stopPropagation()}>
        <div className="preview-header">
          <div className="min-w-0">
            <div className="font-semibold text-slate-800">Sao kê gốc{page ? ` — trang ${page}` : ''}</div>
            <div className="truncate text-xs text-slate-500">{file.file.name}</div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Đóng" type="button"><X size={20} /></button>
        </div>
        {/\.xlsx?$/i.test(file.file.name) ? (
          <div className="preview-content grid place-items-center p-6 text-center text-sm text-slate-600">
            <div>
              <p>Sao kê dạng Excel không xem trước được trong trình duyệt.</p>
              <a className="button button-secondary mt-3" href={file.previewUrl} download={file.file.name}>Tải tệp Excel gốc để mở</a>
            </div>
          </div>
        ) : file.file.type === 'application/pdf' ? (
          <iframe className="preview-content" src={`${file.previewUrl}#page=${page || 1}`} title={file.file.name} key={`${file.id}-${page}`} />
        ) : (
          <div className="preview-content image-canvas">
            <img src={file.previewUrl} alt={file.file.name} />
          </div>
        )}
      </div>
    </div>
  );
}
