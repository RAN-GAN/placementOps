import React from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import { UploadedFile } from '../types';
import { formatBytes } from '../lib/format';

interface AttachmentPillsProps {
  files: UploadedFile[];
  onRemove?: (path: string) => void;
  uploading?: boolean;
  compact?: boolean;
}

export const AttachmentPills: React.FC<AttachmentPillsProps> = ({ files, onRemove, uploading, compact }) => {
  if (files.length === 0 && !uploading) return null;

  return (
    <div className={`flex flex-wrap gap-1.5 ${compact ? '' : 'mb-2'}`}>
      {files.map((file) => (
        <span
          key={file.path}
          title={file.path}
          className="inline-flex max-w-full items-center gap-1.5 rounded-control border border-hair bg-[#0b0b0d] py-1 pl-1.5 pr-1 text-[10px] text-ink-2"
        >
          <FileText className="h-3 w-3 shrink-0 text-ink-3" />
          <span className="truncate max-w-[170px]">{file.name}</span>
          <span className="shrink-0 font-mono text-[9px] text-ink-4">{formatBytes(file.size)}</span>
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(file.path)}
              aria-label={`Remove ${file.name}`}
              className="grid h-4 w-4 shrink-0 place-items-center rounded text-ink-4 hover:bg-[#1a1a1d] hover:text-white"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </span>
      ))}
      {uploading && (
        <span className="inline-flex items-center gap-1.5 rounded-control border border-hair bg-[#0b0b0d] px-2 py-1 text-[10px] text-ink-3">
          <Loader2 className="h-3 w-3 animate-spin" />
          Uploading…
        </span>
      )}
    </div>
  );
};
