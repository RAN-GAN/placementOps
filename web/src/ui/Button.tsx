import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  succeeded?: boolean;
  iconOnly?: boolean;
}

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    'border border-transparent bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold hover:bg-[var(--btn-primary-hover)] active:opacity-90',
  secondary:
    'border border-hair-strong bg-card text-ink font-medium hover:bg-card-hover hover:border-ink-4',
  ghost:
    'border border-transparent bg-transparent text-ink-2 hover:bg-card-hover hover:text-ink',
  danger:
    'border border-bad-line bg-bad-bg text-bad font-medium hover:border-bad/60 hover:bg-bad/15',
};

const SIZE: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-[11px]',
  sm: 'h-7 px-2.5 text-[11.5px]',
  md: 'h-8 px-3 text-[12px]',
  lg: 'h-9 px-4 text-[13px]',
};

const GAP: Record<ButtonSize, string> = {
  xs: 'gap-1',
  sm: 'gap-1.5',
  md: 'gap-1.5',
  lg: 'gap-2',
};

const ICON_SIZE: Record<ButtonSize, string> = {
  xs: 'h-6 w-6',
  sm: 'h-7 w-7',
  md: 'h-8 w-8',
  lg: 'h-9 w-9',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      loading = false,
      succeeded = false,
      iconOnly = false,
      className = '',
      disabled,
      children,
      ...rest
    },
    ref,
  ) => {
    const showOverlay = loading || succeeded;
    const disabledOpacity = loading ? 'disabled:opacity-75 cursor-wait' : 'disabled:opacity-40';

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={`btn-interactive inline-flex items-center justify-center rounded-control disabled:pointer-events-none ${disabledOpacity} shrink-0 ${VARIANT[variant]} ${iconOnly ? ICON_SIZE[size] : SIZE[size]} ${className}`}
        {...rest}
      >
        <span className="inline-grid place-items-center">
          <span
            aria-hidden={showOverlay || undefined}
            className={`[grid-area:1/1] inline-flex items-center justify-center ${
              iconOnly ? '' : GAP[size]
            } transition-opacity duration-100 ${
              showOverlay ? 'opacity-0 pointer-events-none select-none' : 'opacity-100'
            }`}
          >
            {children}
          </span>
          {loading && (
            <span className="[grid-area:1/1] inline-flex items-center justify-center" aria-hidden="true">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            </span>
          )}
          {!loading && succeeded && (
            <span
              className={`[grid-area:1/1] inline-flex items-center justify-center ${
                variant === 'primary' ? 'text-emerald-700' : 'text-ok'
              }`}
              aria-hidden="true"
            >
              <Check className="h-3.5 w-3.5 shrink-0 stroke-[2.5]" />
            </span>
          )}
        </span>
      </button>
    );
  },
);

Button.displayName = 'Button';

export interface AsyncActionState<T extends unknown[] = []> {
  pending: boolean;
  succeeded: boolean;
  error: string;
  clearError: () => void;
  setError: (msg: string) => void;
  run: (...args: T) => Promise<boolean>;
}

export function useAsyncAction<T extends unknown[] = []>(
  action: (...args: T) => Promise<unknown>,
  successMs = 600,
): AsyncActionState<T> {
  const [pending, setPending] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [error, setError] = useState('');
  const pendingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const actionRef = useRef(action);
  actionRef.current = action;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const clearError = useCallback(() => setError(''), []);

  const run = useCallback(
    async (...args: T): Promise<boolean> => {
      if (pendingRef.current) return false;
      pendingRef.current = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setPending(true);
      setSucceeded(false);
      setError('');
      try {
        await actionRef.current(...args);
        if (!mountedRef.current) return true;
        setPending(false);
        pendingRef.current = false;
        setSucceeded(true);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          if (mountedRef.current) setSucceeded(false);
        }, successMs);
        return true;
      } catch (err: unknown) {
        if (!mountedRef.current) return false;
        setPending(false);
        pendingRef.current = false;
        setError(err instanceof Error && err.message ? err.message : 'Action failed.');
        return false;
      }
    },
    [successMs],
  );

  return { pending, succeeded, error, clearError, setError, run };
}

export const InlineActionError: React.FC<{ error?: string | null; className?: string }> = ({
  error,
  className = '',
}) => {
  if (!error) return null;
  return (
    <span
      role="alert"
      title={error}
      className={`inline-flex items-center gap-1 text-[11px] text-bad motion-backdrop-enter ${className}`}
    >
      <AlertCircle className="h-3 w-3 shrink-0" />
      <span className="truncate max-w-[260px]">{error}</span>
    </span>
  );
};
