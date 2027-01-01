import React, { useState } from 'react';
import {
  Play,
  CheckCircle2,
  XCircle,
  MinusCircle,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  FlaskConical,
} from 'lucide-react';
import { Button } from '../../ui';
import { TestAttempt } from './api';

interface TestPanelProps {
  attempts: TestAttempt[];
  runningTests: boolean;
  canRun: boolean;
  onRunTests: () => void;
}

export const TestPanel: React.FC<TestPanelProps> = ({
  attempts,
  runningTests,
  canRun,
  onRunTests,
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [openFailures, setOpenFailures] = useState<Record<string, boolean>>({});

  const active =
    selectedIdx !== null && attempts[selectedIdx]
      ? attempts[selectedIdx]
      : attempts[attempts.length - 1] || null;

  const toggleFail = (key: string) => {
    setOpenFailures((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const passPct =
    active && active.total > 0 ? Math.round((active.passed / active.total) * 100) : 0;
  const failPct =
    active && active.total > 0 ? Math.round((active.failed / active.total) * 100) : 0;

  return (
    <div className="flex flex-col h-full bg-panel min-h-0">
      <div className="h-9 px-3 border-b border-hair flex items-center justify-between gap-2 shrink-0">
        <span className="text-[11px] font-medium text-ink-2">Tests</span>
        <Button
          variant="primary"
          size="xs"
          loading={runningTests}
          disabled={!canRun || runningTests}
          onClick={() => {
            setSelectedIdx(null);
            onRunTests();
          }}
        >
          <Play className="w-3 h-3" />
          Run Tests
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {!active ? (
          <div className="py-12 px-4 text-center space-y-3">
            <div className="mx-auto h-10 w-10 rounded-control border border-hair bg-card grid place-items-center">
              <FlaskConical className="w-4 h-4 text-ink-3" />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-ink-2">Ready to verify</div>
              <p className="text-[12px] text-ink-4 leading-relaxed">
                Run the locked suite anytime — or press{' '}
                <kbd className="font-mono text-[10px] px-1.5 py-px rounded border border-hair bg-card text-ink-3">
                  ⌘⇧↵
                </kbd>
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Apple-clean summary card with thin progress bar */}
            <div className="rounded-card border border-hair bg-card p-3 space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                {active.total === 0 && active.error ? (
                  <div className="flex items-center gap-1.5 text-[14px] font-semibold text-bad leading-none">
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>No tests ran</span>
                  </div>
                ) : (
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-[18px] font-semibold text-ink leading-none">
                      {active.passed}
                    </span>
                    <span className="text-[12px] text-ink-4">/ {active.total} passed</span>
                  </div>
                )}
                <span className="font-mono text-[10.5px] text-ink-4 tabular-nums">
                  #{active.attempt} · {active.duration_ms}ms
                </span>
              </div>

              {active.total > 0 && (
                <div className="h-1 rounded-sm bg-canvas overflow-hidden flex">
                  {passPct > 0 && (
                    <div
                      className="h-full bg-ok transition-all duration-300"
                      style={{ width: `${passPct}%` }}
                    />
                  )}
                  {failPct > 0 && (
                    <div
                      className="h-full bg-bad transition-all duration-300"
                      style={{ width: `${failPct}%` }}
                    />
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                <span className="inline-flex items-center gap-1 text-ok">
                  <CheckCircle2 className="w-3 h-3" />
                  {active.passed} passed
                </span>
                <span className="inline-flex items-center gap-1 text-bad">
                  <XCircle className="w-3 h-3" />
                  {active.failed} failed
                </span>
                {active.skipped > 0 && (
                  <span className="inline-flex items-center gap-1 text-ink-3">
                    <MinusCircle className="w-3 h-3" />
                    {active.skipped} skipped
                  </span>
                )}
              </div>
            </div>

            {/* Attempt pill selector */}
            {attempts.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {[...attempts].reverse().map((att) => {
                  const realIdx = attempts.findIndex((a) => a.attempt === att.attempt);
                  const isSelected = active.attempt === att.attempt;
                  const attOk = att.total > 0 && att.failed === 0 && !att.error && (att.result?.failed_suites ?? 0) === 0;
                  return (
                    <button
                      key={att.attempt}
                      type="button"
                      onClick={() => setSelectedIdx(realIdx)}
                      className={`shrink-0 h-6 px-2 rounded-control border font-mono text-[10.5px] inline-flex items-center gap-1.5 transition-colors ${
                        isSelected
                          ? 'border-accent/60 bg-info-bg text-ink'
                          : 'border-hair bg-card text-ink-3 hover:bg-card-hover'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${attOk ? 'bg-ok' : 'bg-bad'}`} />
                      #{att.attempt} · {att.total === 0 && att.error ? 'error' : `${att.passed}/${att.total}`}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Regressions */}
            {active.regressions && active.regressions.length > 0 && (
              <div className="rounded-control border border-warn-line bg-warn-bg p-3 text-[11.5px] text-warn space-y-1.5">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Regressions ({active.regressions.length})
                </div>
                <ul className="list-disc pl-4 space-y-0.5 font-mono text-[10.5px]">
                  {active.regressions.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Runtime error */}
            {active.error && (
              <div className="rounded-control border border-bad-line bg-bad-bg p-3 text-[12px] text-bad font-medium">
                {active.error}
              </div>
            )}

            {/* Suite compile/runtime failure warning */}
            {!active.error && (active.result?.failed_suites ?? 0) > 0 && (
              <div className="rounded-control border border-bad-line bg-bad-bg p-3 text-[11.5px] text-bad flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  {active.result!.failed_suites} test {active.result!.failed_suites === 1 ? 'suite' : 'suites'} failed to run or compile — check failing suites below.
                </span>
              </div>
            )}

            {/* Console output */}
            {active.raw_output && (
              <details open={!!active.error} className="rounded-control border border-hair bg-card overflow-hidden">
                <summary className="px-3 py-2 text-[11.5px] font-medium text-ink-2 cursor-pointer hover:bg-card-hover select-none">
                  Console Output
                </summary>
                <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-ink-2 bg-canvas border-t border-hair p-3 max-h-64 overflow-auto">
                  {active.raw_output}
                </pre>
              </details>
            )}

            {/* Suites */}
            {active.result?.suites?.map((suite) => {
              const sPassed = suite.tests.filter((t) => t.status === 'passed').length;
              return (
                <div key={suite.name} className="rounded-control border border-hair bg-card overflow-hidden">
                  <div className="px-3 py-2 border-b border-hair flex items-center justify-between gap-2 text-[11.5px] font-mono">
                    <span className="text-ink truncate">{suite.name}</span>
                    <span className={`shrink-0 text-[10.5px] ${suite.status === 'passed' ? 'text-ok' : 'text-bad'}`}>
                      {sPassed}/{suite.tests.length} · {suite.duration_ms}ms
                    </span>
                  </div>
                  <div className="divide-y divide-hair">
                    {suite.tests.map((tc) => {
                      const key = `${suite.name}::${tc.full_name}`;
                      const hasMsg = tc.failure_messages && tc.failure_messages.length > 0;
                      const expanded = !!openFailures[key];
                      return (
                        <div key={key} className="text-[11.5px]">
                          <button
                            type="button"
                            onClick={() => hasMsg && toggleFail(key)}
                            className={`w-full px-3 py-2 flex items-start gap-2 text-left transition-colors ${
                              hasMsg ? 'hover:bg-card-hover cursor-pointer' : 'cursor-default'
                            }`}
                          >
                            {tc.status === 'passed' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0 mt-0.5" />
                            ) : tc.status === 'failed' ? (
                              <XCircle className="w-3.5 h-3.5 text-bad shrink-0 mt-0.5" />
                            ) : (
                              <MinusCircle className="w-3.5 h-3.5 text-ink-4 shrink-0 mt-0.5" />
                            )}
                            <span className="flex-1 text-ink-2 break-words leading-snug">{tc.full_name}</span>
                            {hasMsg && (
                              expanded
                                ? <ChevronDown className="w-3.5 h-3.5 text-ink-4 shrink-0 mt-0.5" />
                                : <ChevronRight className="w-3.5 h-3.5 text-ink-4 shrink-0 mt-0.5" />
                            )}
                          </button>
                          {hasMsg && expanded && (
                            <pre className="px-3 py-2.5 bg-canvas border-t border-hair font-mono text-[10.5px] leading-relaxed text-bad whitespace-pre-wrap break-words max-h-52 overflow-auto">
                              {tc.failure_messages!.join('\n\n')}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
};
