import React, { useEffect, useRef, useState } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
    return el.getClientRects().length > 0;
  });
}

// Reference-counted body scroll lock with scrollbar width compensation (no layout shift).
let scrollLockCount = 0;
let prevBodyOverflow = '';
let prevBodyPaddingRight = '';

function acquireScrollLock() {
  if (typeof document === 'undefined') return;
  if (scrollLockCount === 0) {
    const docEl = document.documentElement;
    const scrollbarWidth = Math.max(0, window.innerWidth - docEl.clientWidth);
    prevBodyOverflow = document.body.style.overflow;
    prevBodyPaddingRight = document.body.style.paddingRight;
    if (scrollbarWidth > 0) {
      const currentPadding = parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${currentPadding + scrollbarWidth}px`;
    }
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function releaseScrollLock() {
  if (typeof document === 'undefined') return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = prevBodyOverflow;
    document.body.style.paddingRight = prevBodyPaddingRight;
  }
}

export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;
    acquireScrollLock();
    return () => releaseScrollLock();
  }, [locked]);
}

// Presence hook ensuring exit animations complete before DOM unmount.
export function usePresence(open: boolean, exitMs = 120): {
  mounted: boolean;
  state: 'enter' | 'exit';
} {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<'enter' | 'exit'>(open ? 'enter' : 'exit');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (open) {
      setMounted(true);
      setState('enter');
      return;
    }

    if (mounted) {
      setState('exit');
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setMounted(false);
      }, exitMs);
    }

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [open, exitMs, mounted]);

  return { mounted, state };
}

// Stack of active dialogs so nested modals (e.g. ConfirmDialog inside ProfileEditor)
// delegate Escape & Tab trapping strictly to the topmost layer.
const dialogStack: symbol[] = [];

interface DialogFocusOptions {
  open: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onEscape?: (e: KeyboardEvent) => void;
  closeOnEscape?: boolean;
}

export function useDialogFocus({
  open,
  containerRef,
  initialFocusRef,
  onClose,
  onEscape,
  closeOnEscape = true,
}: DialogFocusOptions) {
  const idRef = useRef<symbol>(Symbol('dialog'));
  const triggerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onEscapeRef = useRef(onEscape);
  onCloseRef.current = onClose;
  onEscapeRef.current = onEscape;

  useEffect(() => {
    const id = idRef.current;

    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!dialogStack.includes(id)) {
        dialogStack.push(id);
      }

      const raf = window.requestAnimationFrame(() => {
        const container = containerRef.current;
        if (!container) return;
        const explicit = initialFocusRef?.current;
        if (explicit && container.contains(explicit)) {
          explicit.focus({ preventScroll: true });
          return;
        }
        const autoEl = container.querySelector<HTMLElement>('[data-autofocus], [autofocus]');
        if (autoEl && getFocusableElements(container).includes(autoEl)) {
          autoEl.focus({ preventScroll: true });
          return;
        }
        const focusables = getFocusableElements(container);
        if (focusables.length > 0) {
          focusables[0].focus({ preventScroll: true });
        } else {
          container.focus({ preventScroll: true });
        }
      });

      return () => {
        window.cancelAnimationFrame(raf);
      };
    }

    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const idx = dialogStack.indexOf(id);
      if (idx !== -1) dialogStack.splice(idx, 1);

      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (trigger && document.contains(trigger)) {
        window.requestAnimationFrame(() => {
          if (document.contains(trigger)) {
            trigger.focus({ preventScroll: true });
          }
        });
      }
    }
  }, [open, containerRef, initialFocusRef]);

  useEffect(() => {
    const id = idRef.current;
    return () => {
      const idx = dialogStack.indexOf(id);
      if (idx !== -1) dialogStack.splice(idx, 1);
      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (wasOpenRef.current && trigger && document.contains(trigger)) {
        trigger.focus({ preventScroll: true });
      }
      wasOpenRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const id = idRef.current;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== id) return;

      if (e.key === 'Escape') {
        if (onEscapeRef.current) {
          onEscapeRef.current(e);
          return;
        }
        if (closeOnEscape) {
          e.preventDefault();
          e.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (e.key === 'Tab') {
        const container = containerRef.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (!active || !container.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus({ preventScroll: true });
          return;
        }
        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus({ preventScroll: true });
          return;
        }
        if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, containerRef, closeOnEscape]);
}

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  zClass?: string;
  panelClassName?: string;
  backdropClassName?: string;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  closeOnEscape?: boolean;
  closeOnBackdrop?: boolean;
  onEscape?: (e: KeyboardEvent) => void;
  children: React.ReactNode;
}

export const Modal: React.FC<OverlayProps & { align?: 'center' | 'top' }> = ({
  open,
  onClose,
  ariaLabel,
  zClass = 'z-modal',
  align = 'center',
  panelClassName = '',
  backdropClassName = '',
  initialFocusRef,
  closeOnEscape = true,
  closeOnBackdrop = true,
  onEscape,
  children,
}) => {
  const { mounted, state } = usePresence(open, 120);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useBodyScrollLock(mounted);
  useDialogFocus({
    open,
    containerRef: panelRef,
    initialFocusRef,
    onClose,
    onEscape,
    closeOnEscape,
  });

  if (!mounted) return null;

  const isExit = state === 'exit';

  return (
    <div
      aria-hidden={isExit || undefined}
      className={`fixed inset-0 ${zClass} flex justify-center p-4 ${
        align === 'top' ? 'items-start pt-[12vh]' : 'items-center'
      } ${isExit ? 'pointer-events-none' : ''}`}
    >
      <div
        aria-hidden="true"
        onClick={() => {
          if (!isExit && closeOnBackdrop) onClose();
        }}
        className={`absolute inset-0 bg-[var(--scrim)] ${
          isExit ? 'motion-backdrop-exit' : 'motion-backdrop-enter'
        } ${backdropClassName}`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={`relative outline-none ${
          isExit ? 'motion-modal-panel-exit' : 'motion-modal-panel-enter'
        } ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
};

export const Drawer: React.FC<OverlayProps> = ({
  open,
  onClose,
  ariaLabel,
  zClass = 'z-sheet',
  panelClassName = '',
  backdropClassName = '',
  initialFocusRef,
  closeOnEscape = true,
  closeOnBackdrop = true,
  onEscape,
  children,
}) => {
  const { mounted, state } = usePresence(open, 120);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useBodyScrollLock(mounted);
  useDialogFocus({
    open,
    containerRef: panelRef,
    initialFocusRef,
    onClose,
    onEscape,
    closeOnEscape,
  });

  if (!mounted) return null;

  const isExit = state === 'exit';

  return (
    <div
      aria-hidden={isExit || undefined}
      className={`fixed inset-0 ${zClass} flex justify-end ${isExit ? 'pointer-events-none' : ''}`}
    >
      <div
        aria-hidden="true"
        onClick={() => {
          if (!isExit && closeOnBackdrop) onClose();
        }}
        className={`absolute inset-0 bg-[var(--scrim)] ${
          isExit ? 'motion-backdrop-exit' : 'motion-backdrop-enter'
        } ${backdropClassName}`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={`relative h-full outline-none ${
          isExit ? 'motion-drawer-exit' : 'motion-drawer-enter'
        } ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
};

export const BottomSheet: React.FC<OverlayProps & { wrapperClassName?: string }> = ({
  open,
  onClose,
  ariaLabel,
  zClass = 'z-sheet',
  wrapperClassName = '',
  panelClassName = '',
  backdropClassName = '',
  initialFocusRef,
  closeOnEscape = true,
  closeOnBackdrop = true,
  onEscape,
  children,
}) => {
  const { mounted, state } = usePresence(open, 120);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useBodyScrollLock(mounted);
  useDialogFocus({
    open,
    containerRef: panelRef,
    initialFocusRef,
    onClose,
    onEscape,
    closeOnEscape,
  });

  if (!mounted) return null;

  const isExit = state === 'exit';

  return (
    <div
      aria-hidden={isExit || undefined}
      className={`fixed inset-0 ${zClass} flex items-end ${wrapperClassName} ${
        isExit ? 'pointer-events-none' : ''
      }`}
    >
      <div
        aria-hidden="true"
        onClick={() => {
          if (!isExit && closeOnBackdrop) onClose();
        }}
        className={`absolute inset-0 bg-[var(--scrim)] ${
          isExit ? 'motion-backdrop-exit' : 'motion-backdrop-enter'
        } ${backdropClassName}`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={`relative w-full outline-none ${
          isExit ? 'motion-sheet-exit' : 'motion-sheet-enter'
        } ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
};
