import { X } from 'lucide-react';
import type { UploadFile } from './UploadZone';

interface ImagePreviewModalProps {
  file?: UploadFile;
  page?: number;
  onClose: () => void;
}

export function ImagePreviewModal({ file, page, onClose }: ImagePreviewModalProps) {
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
        {file.file.type === 'application/pdf' ? (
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
