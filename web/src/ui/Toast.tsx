import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

type Tone = 'success' | 'error' | 'info';
type Toast = { id: number; message: string; tone: Tone; action?: { label: string; onClick: () => void } };

type ToastCtx = {
  push: (message: string, tone?: Tone, action?: Toast['action']) => void;
};

const Ctx = createContext<ToastCtx>({ push: () => {} });
export const useToast = () => useContext(Ctx);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<Toast[]>([]);

  const push = useCallback((message: string, tone: Tone = 'info', action?: Toast['action']) => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-3), { id, message, tone, action }]);
    window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), action ? 5500 : 3400);
  }, []);

  const value = useMemo(() => ({ push }), [push]);
  const Icon = (tone: Tone) => (tone === 'success' ? CheckCircle2 : tone === 'error' ? AlertCircle : Info);
  const toneClass = (tone: Tone) =>
    tone === 'success'
      ? 'text-ok border-ok-line'
      : tone === 'error'
        ? 'text-bad border-bad-line'
        : 'text-ink-2 border-hair-strong';

  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        className="fixed bottom-16 lg:bottom-4 right-4 z-toast flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))]"
        aria-live="polite"
        aria-atomic="true"
      >
        {items.map((t) => {
          const I = Icon(t.tone);
          return (
            <div
              key={t.id}
              className={`motion-sheet-enter flex items-start gap-2.5 rounded-card border bg-overlay px-3.5 py-2.5 shadow-2xl ${toneClass(t.tone)}`}
            >
              <I className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1 text-[12px] leading-relaxed text-ink">{t.message}</div>
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action?.onClick();
                    setItems((p) => p.filter((x) => x.id !== t.id));
                  }}
                  className="shrink-0 text-[11.5px] font-medium text-ink underline decoration-hair-strong underline-offset-2 hover:text-white"
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => setItems((p) => p.filter((x) => x.id !== t.id))}
                aria-label="Dismiss notification"
                className="shrink-0 grid h-5 w-5 place-items-center rounded text-ink-4 hover:text-ink"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
};
