import React, { useEffect, useRef } from 'react';

interface Props {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmDialog: React.FC<Props> = ({ open, title, body, confirmLabel = 'Confirm', danger, onConfirm, onClose }) => {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-modal bg-black/75 anim-fade flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-[420px] rounded-sheet border border-hair-strong bg-panel p-4 shadow-2xl">
        <h3 className="text-[15px] font-semibold text-ink tracking-[-0.015em]">{title}</h3>
        <p className="mt-2 text-[12px] leading-relaxed text-ink-2">{body}</p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button ref={cancelRef} onClick={onClose} className="h-8 px-3 rounded-control border border-hair text-[12px] text-ink-2 hover:border-hair-strong hover:text-white">Cancel</button>
          <button onClick={onConfirm} className={`h-8 px-3 rounded-control border text-[12px] font-semibold ${danger ? 'border-[#5a2a2a] bg-[#2a1212] text-[#fca5a5] hover:bg-[#3a1616]' : 'border-white/25 bg-[#ededed] text-black hover:bg-white'}`}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
