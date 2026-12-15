import React, { useRef } from 'react';
import { Button } from './Button';
import { Modal } from './Overlay';

interface Props {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmDialog: React.FC<Props> = ({
  open,
  title,
  body,
  confirmLabel = 'Confirm',
  danger,
  onConfirm,
  onClose,
}) => {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const snapshotRef = useRef({ title, body, confirmLabel, danger });
  if (open) {
    snapshotRef.current = { title, body, confirmLabel, danger };
  }
  const view = open ? { title, body, confirmLabel, danger } : snapshotRef.current;

  return (
    <Modal
      open={open}
      onClose={onClose}
      ariaLabel={view.title || 'Confirm action'}
      zClass="z-modal"
      initialFocusRef={cancelRef}
      panelClassName="w-full max-w-[420px] rounded-sheet border border-hair-strong bg-panel p-5 shadow-2xl"
    >
      <h3 className="text-[15px] font-semibold text-ink tracking-[-0.015em]">{view.title}</h3>
      <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">{view.body}</p>
      <div className="mt-5 flex items-center justify-end gap-2">
        <Button ref={cancelRef} type="button" variant="secondary" size="md" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" variant={view.danger ? 'danger' : 'primary'} size="md" onClick={onConfirm}>
          {view.confirmLabel}
        </Button>
      </div>
    </Modal>
  );
};
