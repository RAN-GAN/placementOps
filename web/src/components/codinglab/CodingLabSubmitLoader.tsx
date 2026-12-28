import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Circle, Send } from 'lucide-react';

export type SubmitPhase = 'saving' | 'testing' | 'packaging' | 'stopping';

interface CodingLabSubmitLoaderProps {
  challengeTitle: string;
  phase: SubmitPhase;
}

const STEPS: { key: SubmitPhase; label: string; detail: string }[] = [
  { key: 'saving', label: 'Saving open files', detail: 'Flushing unsaved tabs to the workspace' },
  { key: 'testing', label: 'Running locked suite', detail: 'Final verification inside the container' },
  { key: 'packaging', label: 'Collecting diff & report', detail: 'Generating final.patch and report.md' },
  { key: 'stopping', label: 'Stopping containers', detail: 'Cleaning up isolated Docker resources' },
];

export const CodingLabSubmitLoader: React.FC<CodingLabSubmitLoaderProps> = ({
  challengeTitle,
  phase,
}) => {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  const activeIdx = STEPS.findIndex((s) => s.key === phase);
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const elapsedText = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return (
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-[var(--scrim)] p-4"
      role="status"
      aria-live="polite"
      aria-label={`Submitting ${challengeTitle}`}
    >
      <div className="w-full max-w-[420px] rounded-sheet border border-hair-strong bg-panel shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-hair bg-card flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-control border border-info-line bg-info-bg grid place-items-center shrink-0">
              <Send className="w-3.5 h-3.5 text-info" />
            </div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-ink truncate">Submitting solution</div>
              <div className="text-[11.5px] text-ink-3 truncate">{challengeTitle}</div>
            </div>
          </div>
          <span className="font-mono text-[11px] text-ink-3 tabular-nums shrink-0">{elapsedText}</span>
        </div>

        <div className="p-5 space-y-3">
          {STEPS.map((step, idx) => {
            const done = idx < activeIdx;
            const active = idx === activeIdx;
            return (
              <div key={step.key} className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  {done ? (
                    <CheckCircle2 className="w-4 h-4 text-ok" />
                  ) : active ? (
                    <Loader2 className="w-4 h-4 text-accent animate-spin" />
                  ) : (
                    <Circle className="w-4 h-4 text-ink-4/50" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[12.5px] font-medium ${
                      active ? 'text-ink' : done ? 'text-ok' : 'text-ink-4'
                    }`}
                  >
                    {step.label}
                  </div>
                  {(active || done) && (
                    <div className="text-[11px] text-ink-3 mt-0.5">{step.detail}</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-hair bg-canvas text-[11px] text-ink-4">
          Your debrief, diff, and AI evaluation will open automatically.
        </div>
      </div>
    </div>
  );
};
