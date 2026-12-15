import React from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import { UploadedFile } from '../types';
import { formatBytes } from '../lib/format';
import { rowMotionClass, useAnimatedRows } from '../ui';

interface AttachmentPillsProps {
  files: UploadedFile[];
  onRemove?: (path: string) => void;
  uploading?: boolean;
  compact?: boolean;
}

export const AttachmentPills: React.FC<AttachmentPillsProps> = ({ files, onRemove, uploading, compact }) => {
  const animatedFiles = useAnimatedRows(files, (f) => f.path);

  if (animatedFiles.length === 0 && !uploading) return null;

  return (
    <div className={`flex flex-wrap gap-1.5 ${compact ? '' : 'mb-2'}`}>
      {animatedFiles.map(({ item: file, motion }) => (
        <span
          key={file.path}
          title={file.path}
          className={`inline-flex max-w-full items-center gap-1.5 rounded-control border border-hair bg-card py-1 pl-2 pr-1 text-[11px] text-ink-2 ${rowMotionClass(motion)}`}
        >
          <FileText className="h-3 w-3 shrink-0 text-ink-3" />
          <span className="truncate max-w-[180px]">{file.name}</span>
          <span className="shrink-0 font-mono text-[10px] text-ink-4">{formatBytes(file.size)}</span>
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(file.path)}
              aria-label={`Remove ${file.name}`}
              className="btn-interactive grid h-4 w-4 shrink-0 place-items-center rounded text-ink-4 hover:bg-card-hover hover:text-ink"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </span>
      ))}
      {uploading && (
        <span className="inline-flex items-center gap-1.5 rounded-control border border-hair bg-card px-2 py-1 text-[11px] text-ink-3">
          <Loader2 className="h-3 w-3 animate-spin" />
          Uploading…
        </span>
      )}
    </div>
  );
};
