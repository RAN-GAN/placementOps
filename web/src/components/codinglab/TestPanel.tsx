import React, { useState } from 'react';
import { Play, CheckCircle2, XCircle, MinusCircle, ChevronDown, ChevronRight, AlertTriangle } from 'lucide-react';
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

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {!active ? (
          <div className="text-[12px] text-ink-4 py-6 text-center">
            No test runs yet. Click <span className="text-ink-2 font-medium">Run Tests</span> to execute the locked suite.
          </div>
        ) : (
          <>
            {/* Summary badges */}
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              <span className="px-2 py-0.5 rounded border border-ok-line bg-ok-bg text-ok flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                {active.passed} passed
              </span>
              <span className="px-2 py-0.5 rounded border border-bad-line bg-bad-bg text-bad flex items-center gap-1">
                <XCircle className="w-3 h-3" />
                {active.failed} failed
              </span>
              {active.skipped > 0 && (
                <span className="px-2 py-0.5 rounded border border-hair bg-card text-ink-3 flex items-center gap-1">
                  <MinusCircle className="w-3 h-3" />
                  {active.skipped} skipped
                </span>
              )}
              <span className="ml-auto text-ink-4 text-[10.5px]">
                #{active.attempt} · {active.duration_ms}ms
              </span>
            </div>

            {/* Regressions */}
            {active.regressions && active.regressions.length > 0 && (
              <div className="rounded border border-warn-line bg-warn-bg p-2 text-[11.5px] text-warn space-y-1">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Regressions vs previous attempt ({active.regressions.length})
                </div>
                <ul className="list-disc pl-4 space-y-0.5 font-mono text-[10.5px]">
                  {active.regressions.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Parser/runtime error */}
            {active.error && (
              <div className="rounded border border-bad-line bg-bad-bg p-2.5 text-[11.5px] text-bad">
                <div className="font-medium">{active.error}</div>
              </div>
            )}

            {/* Jest console output (console.log / stdout / stderr) */}
            {active.raw_output && (
              <details open={!!active.error} className="rounded border border-hair bg-card overflow-hidden">
                <summary className="px-2.5 py-1.5 text-[11px] font-medium text-ink-2 cursor-pointer hover:bg-card-hover select-none">
                  Console Output (console.log / Jest stdout)
                </summary>
                <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-ink-2 bg-canvas border-t border-hair p-2.5 max-h-64 overflow-auto">
                  {active.raw_output}
                </pre>
              </details>
            )}

            {/* Suite results */}
            {active.result?.suites?.map((suite) => (
              <div key={suite.name} className="rounded border border-hair bg-card overflow-hidden">
                <div className="px-2.5 py-1.5 border-b border-hair flex items-center justify-between text-[11.5px] font-mono">
                  <span className="text-ink truncate">{suite.name}</span>
                  <span className={suite.status === 'passed' ? 'text-ok text-[10.5px]' : 'text-bad text-[10.5px]'}>
                    {suite.status} · {suite.duration_ms}ms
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
                          className={`w-full px-2.5 py-1.5 flex items-start gap-1.5 text-left ${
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
                          <span className="flex-1 text-ink-2 break-words">{tc.full_name}</span>
                          {hasMsg && (
                            expanded
                              ? <ChevronDown className="w-3.5 h-3.5 text-ink-4 shrink-0 mt-0.5" />
                              : <ChevronRight className="w-3.5 h-3.5 text-ink-4 shrink-0 mt-0.5" />
                          )}
                        </button>
                        {hasMsg && expanded && (
                          <pre className="px-3 py-2 bg-canvas border-t border-hair font-mono text-[10.5px] text-bad whitespace-pre-wrap break-words max-h-48 overflow-auto">
                            {tc.failure_messages!.join('\n\n')}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Attempt history */}
            {attempts.length > 1 && (
              <div className="pt-2 border-t border-hair space-y-1">
                <div className="text-[10.5px] uppercase tracking-[0.07em] text-ink-4">Attempt History</div>
                <div className="space-y-1">
                  {[...attempts].reverse().map((att) => {
                    const realIdx = attempts.findIndex((a) => a.attempt === att.attempt);
                    const isSelected = active.attempt === att.attempt;
                    return (
                      <button
                        key={att.attempt}
                        type="button"
                        onClick={() => setSelectedIdx(realIdx)}
                        className={`w-full px-2 py-1 rounded border flex items-center justify-between text-[11px] font-mono ${
                          isSelected
                            ? 'border-accent/60 bg-info-bg text-ink'
                            : 'border-hair bg-card text-ink-3 hover:bg-card-hover'
                        }`}
                      >
                        <span>Attempt #{att.attempt}</span>
                        <span>
                          <span className="text-ok">{att.passed}</span> / <span className="text-bad">{att.failed}</span> · {att.duration_ms}ms
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
