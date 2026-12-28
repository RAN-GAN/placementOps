import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Sparkles,
  FileCode2,
  FlaskConical,
  MessageSquare,
  RefreshCw,
  Loader2,
  Clock,
  AlertTriangle,
  Copy,
  Check,
} from 'lucide-react';
import { Button, useToast } from '../../ui';
import { Markdown } from '../../lib/markdown';
import { relativeTime } from '../../lib/format';
import {
  CodingEvaluation,
  CodingSessionDetails,
  evaluateHistorySession,
  fetchHistoryDetail,
} from './api';
import { formatUsedDuration, scoreColorHex } from './labUtils';

type ReportTab = 'eval' | 'tests' | 'diff' | 'transcript';

interface CodingLabReportViewProps {
  details: CodingSessionDetails;
  onDetailsChange: (next: CodingSessionDetails) => void;
  onBack: () => void;
}

function verdictClass(verdict?: string): string {
  const v = (verdict || '').toLowerCase();
  if (v.includes('strong')) return 'border-ok-line bg-ok-bg text-ok';
  if (v.includes('solid')) return 'border-info-line bg-info-bg text-info';
  if (v.includes('partial')) return 'border-warn-line bg-warn-bg text-warn';
  if (v.includes('incomplete') || v.includes('needs')) return 'border-bad-line bg-bad-bg text-bad';
  return 'border-hair-strong bg-card text-ink-2';
}

function formatMessageTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const CodingLabReportView: React.FC<CodingLabReportViewProps> = ({
  details,
  onDetailsChange,
  onBack,
}) => {
  const { push } = useToast();
  const [tab, setTab] = useState<ReportTab>('eval');
  const [requestingEval, setRequestingEval] = useState(false);
  const [copiedPatch, setCopiedPatch] = useState(false);

  const { session, patch, attempts, assistant_messages: transcript, evaluation } = details;
  const evalGenerating = evaluation?.status === 'generating' || evaluation?.status === 'pending';

  useEffect(() => {
    if (!evalGenerating) return;
    const id = window.setInterval(() => {
      void fetchHistoryDetail(session.id)
        .then((next) => {
          onDetailsChange(next);
        })
        .catch(() => {
          // Ignore transient poll errors.
        });
    }, 2500);
    return () => window.clearInterval(id);
  }, [evalGenerating, session.id, onDetailsChange]);

  const handleRunEval = async () => {
    setRequestingEval(true);
    try {
      const res = await evaluateHistorySession(session.id);
      const nextEval: CodingEvaluation = res.evaluation || {
        status: 'generating',
        score: 0,
        verdict: '',
        subscores: [],
        markdown: '',
        updated_at: new Date().toISOString(),
      };
      onDetailsChange({
        ...details,
        evaluation: nextEval,
        session: {
          ...details.session,
          eval_status: nextEval.status,
        },
      });
      setTab('eval');
      push('AI evaluation started…', 'info');
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to start AI evaluation', 'error');
    } finally {
      setRequestingEval(false);
    }
  };

  const handleCopyPatch = () => {
    if (!patch.trim()) return;
    void navigator.clipboard?.writeText(patch).then(() => {
      setCopiedPatch(true);
      push('Patch copied to clipboard', 'success');
      window.setTimeout(() => setCopiedPatch(false), 1800);
    });
  };

  const allPass =
    session.total_tests > 0 &&
    session.failed_tests === 0 &&
    (attempts.length === 0 || (attempts[attempts.length - 1].result?.failed_suites ?? 0) === 0);

  const usedLabel = formatUsedDuration(
    session.started_at,
    session.submitted_at || session.updated_at,
  );

  const tabs: { id: ReportTab; label: string; Icon: typeof Sparkles }[] = [
    { id: 'eval', label: 'Evaluation', Icon: Sparkles },
    { id: 'tests', label: `Tests (${attempts.length})`, Icon: FlaskConical },
    { id: 'diff', label: 'Diff', Icon: FileCode2 },
    { id: 'transcript', label: `Pops (${transcript.length})`, Icon: MessageSquare },
  ];

  return (
    <div className="flex flex-col h-full bg-canvas overflow-hidden">
      {/* Unified compact header with inline tabs & live metrics */}
      <header className="px-4 h-[46px] border-b border-hair bg-panel flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Button variant="ghost" size="xs" onClick={onBack}>
            <ArrowLeft className="w-3.5 h-3.5" />
            Lab
          </Button>
          <span className="h-4 w-px bg-hair shrink-0" />
          <span className="text-[13px] font-semibold text-ink truncate">
            {session.challenge_title || session.challenge_id}
          </span>
          <span className="font-mono text-[10.5px] text-ink-4 hidden sm:inline shrink-0">
            v{session.challenge_version}
          </span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-control border border-hair bg-card text-ink-3 uppercase hidden md:inline shrink-0">
            {session.state}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden lg:flex items-center gap-2.5 font-mono text-[11px] text-ink-3 tabular-nums">
            {session.total_tests > 0 && (
              <span className={`inline-flex items-center gap-1 ${allPass ? 'text-ok' : 'text-bad'}`}>
                {allPass ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                {session.passed_tests}/{session.total_tests}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {usedLabel}
            </span>
            {session.created_at && (
              <span className="text-ink-4">{relativeTime(session.created_at)}</span>
            )}
          </div>

          {evaluation?.status === 'ready' && (
            <span
              className={`font-mono text-[11px] px-2 py-0.5 rounded-control border font-medium tabular-nums ${verdictClass(
                evaluation.verdict,
              )}`}
            >
              {evaluation.score}/100
            </span>
          )}

          <Button
            variant={evaluation?.status === 'ready' ? 'secondary' : 'primary'}
            size="xs"
            loading={requestingEval || evalGenerating}
            disabled={requestingEval || evalGenerating}
            onClick={() => void handleRunEval()}
          >
            {evaluation?.status === 'ready' ? (
              <RefreshCw className="w-3 h-3" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            {evaluation?.status === 'ready'
              ? 'Re-run Eval'
              : evalGenerating
                ? 'Evaluating…'
                : 'Run AI Eval'}
          </Button>
        </div>
      </header>

      {/* Underline tabs */}
      <div className="h-9 px-4 border-b border-hair bg-panel flex items-center gap-1 shrink-0 overflow-x-auto no-scrollbar">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`h-full px-3 text-[12px] font-medium flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
              tab === id
                ? 'border-accent text-ink'
                : 'border-transparent text-ink-3 hover:text-ink'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Full-width content area */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5">
        {tab === 'eval' && (
          <>
            {evalGenerating ? (
              <div className="rounded-card border border-hair bg-panel py-16 px-6 flex flex-col items-center justify-center gap-3 text-center">
                <Loader2 className="w-5 h-5 text-accent animate-spin" />
                <div className="text-[13.5px] font-medium text-ink">Generating AI evaluation…</div>
                <p className="text-[12px] text-ink-3">
                  Reviewing your test progression, final diff, and Pops transcript.
                </p>
              </div>
            ) : evaluation?.status === 'error' ? (
              <div className="rounded-card border border-bad-line bg-bad-bg p-5 space-y-3 max-w-2xl">
                <div className="flex items-start gap-2.5 text-bad">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-[13px] font-medium">AI evaluation failed</div>
                    <p className="mt-1 text-[12px] text-ink-2 break-words">
                      {evaluation.error || 'Could not generate evaluation.'}
                    </p>
                  </div>
                </div>
                <Button variant="secondary" size="xs" onClick={() => void handleRunEval()}>
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </Button>
              </div>
            ) : evaluation?.status === 'ready' ? (
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
                {/* Main written critique */}
                <div className="rounded-card border border-hair bg-panel p-5 sm:p-6 min-w-0">
                  {evaluation.markdown ? (
                    <Markdown content={evaluation.markdown} className="text-[13px] leading-[1.68]" />
                  ) : (
                    <div className="text-[12.5px] text-ink-4">No written feedback generated.</div>
                  )}
                </div>

                {/* Sticky right scorecard rail */}
                <aside className="space-y-3 lg:sticky lg:top-0">
                  <div className="rounded-card border border-hair bg-panel p-4 space-y-3">
                    <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-hair">
                      <div>
                        <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-ink-4">
                          Score
                        </div>
                        <div
                          className="mt-0.5 text-[28px] font-semibold leading-none tabular-nums"
                          style={{ color: scoreColorHex(evaluation.score) }}
                        >
                          {evaluation.score}
                          <span className="text-[13px] font-normal text-ink-4">/100</span>
                        </div>
                      </div>
                      {evaluation.verdict && (
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-control border ${verdictClass(
                            evaluation.verdict,
                          )}`}
                        >
                          {evaluation.verdict}
                        </span>
                      )}
                    </div>

                    {evaluation.subscores?.map((sub) => (
                      <div key={sub.criterion} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-ink">{sub.criterion}</span>
                          <span
                            className="font-mono text-[11.5px] font-semibold tabular-nums"
                            style={{ color: scoreColorHex(sub.score) }}
                          >
                            {sub.score}
                          </span>
                        </div>
                        <div className="h-1 rounded-sm bg-canvas overflow-hidden">
                          <div
                            className="h-full transition-all duration-300"
                            style={{
                              width: `${Math.max(0, Math.min(100, sub.score))}%`,
                              backgroundColor: scoreColorHex(sub.score),
                            }}
                          />
                        </div>
                        {sub.note && (
                          <p className="text-[11.5px] leading-relaxed text-ink-3">{sub.note}</p>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="rounded-card border border-hair bg-panel p-4 grid grid-cols-3 gap-2 text-center font-mono">
                    <div>
                      <div className="text-[10px] uppercase text-ink-4">Tests</div>
                      <div className={`mt-0.5 text-[12.5px] font-medium ${allPass ? 'text-ok' : 'text-ink'}`}>
                        {session.total_tests > 0 ? `${session.passed_tests}/${session.total_tests}` : '—'}
                      </div>
                    </div>
                    <div className="border-x border-hair">
                      <div className="text-[10px] uppercase text-ink-4">Time</div>
                      <div className="mt-0.5 text-[12.5px] font-medium text-ink">{usedLabel}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-ink-4">Tries</div>
                      <div className="mt-0.5 text-[12.5px] font-medium text-ink">{session.test_attempts}</div>
                    </div>
                  </div>
                </aside>
              </div>
            ) : (
              <div className="rounded-card border border-hair bg-panel py-16 px-6 text-center space-y-3">
                <Sparkles className="w-5 h-5 mx-auto text-accent" />
                <div className="text-[13.5px] font-medium text-ink">No AI evaluation yet</div>
                <p className="text-[12px] text-ink-3">
                  Review your test progression, final diff, and Pops transcript.
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  loading={requestingEval}
                  onClick={() => void handleRunEval()}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Run AI Eval
                </Button>
              </div>
            )}
          </>
        )}

        {tab === 'tests' && (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_420px] gap-5 items-start">
            <div className="rounded-card border border-hair bg-panel p-5 min-w-0">
              <Markdown
                content={details.report || '_No report generated for this session._'}
                className="text-[13px] leading-[1.65]"
              />
            </div>

            {attempts.length > 0 && (
              <div className="rounded-card border border-hair bg-panel overflow-hidden xl:sticky xl:top-0">
                <div className="px-4 py-2.5 border-b border-hair text-[12px] font-medium text-ink-2">
                  Attempt History ({attempts.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11.5px] font-mono">
                    <thead className="bg-card border-b border-hair text-[10px] uppercase text-ink-4">
                      <tr>
                        <th className="text-left px-3 py-2">#</th>
                        <th className="text-right px-3 py-2">Pass</th>
                        <th className="text-right px-3 py-2">Fail</th>
                        <th className="text-right px-3 py-2">Time</th>
                        <th className="text-right px-3 py-2">Reg</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hair">
                      {attempts.map((a) => (
                        <tr key={a.attempt} className="hover:bg-card/60">
                          <td className="px-3 py-2 text-ink">{a.attempt}</td>
                          <td className="px-3 py-2 text-right text-ok">{a.passed}</td>
                          <td className="px-3 py-2 text-right text-bad">{a.failed}</td>
                          <td className="px-3 py-2 text-right text-ink-3">{a.duration_ms}ms</td>
                          <td className="px-3 py-2 text-right text-ink-3">
                            {a.regressions?.length ? (
                              <span className="text-warn">{a.regressions.length}</span>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'diff' && (
          <div className="rounded-card border border-hair bg-panel overflow-hidden">
            <div className="px-4 py-2.5 border-b border-hair flex items-center justify-between gap-2">
              <span className="font-mono text-[11.5px] text-ink-2">final.patch</span>
              {patch.trim() && (
                <button
                  type="button"
                  onClick={handleCopyPatch}
                  className="h-6 px-2 rounded-control border border-hair bg-card hover:bg-card-hover text-[11px] font-medium text-ink-2 hover:text-ink inline-flex items-center gap-1 transition-colors"
                >
                  {copiedPatch ? (
                    <>
                      <Check className="w-3 h-3 text-ok" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy
                    </>
                  )}
                </button>
              )}
            </div>
            {patch.trim() ? (
              <pre className="py-2 font-mono text-[11.5px] leading-[1.6] overflow-x-auto bg-canvas">
                {patch.split('\n').map((line, i) => {
                  let cls = 'text-ink-2';
                  if (line.startsWith('diff --git')) {
                    cls = 'text-ink font-semibold bg-panel border-y border-hair py-1 mt-1.5 first:mt-0';
                  } else if (line.startsWith('+++') || line.startsWith('---')) {
                    cls = 'text-ink-2 font-medium';
                  } else if (line.startsWith('@@')) {
                    cls = 'text-info bg-info-bg/40';
                  } else if (line.startsWith('+')) {
                    cls = 'text-ok bg-ok-bg/55';
                  } else if (line.startsWith('-')) {
                    cls = 'text-bad bg-bad-bg/55';
                  }
                  return (
                    <div key={i} className={`flex px-3 ${cls}`}>
                      <span className="w-9 pr-3 select-none text-right text-ink-4/50 shrink-0 tabular-nums">
                        {i + 1}
                      </span>
                      <span className="whitespace-pre">{line || ' '}</span>
                    </div>
                  );
                })}
              </pre>
            ) : (
              <div className="py-12 px-6 text-center text-[12.5px] text-ink-4">
                No code changes recorded relative to the baseline commit.
              </div>
            )}
          </div>
        )}

        {tab === 'transcript' && (
          <div className="rounded-card border border-hair bg-panel overflow-hidden">
            <div className="px-4 py-2.5 border-b border-hair flex items-center justify-between text-[12px] font-medium text-ink-2">
              <span>Pops Transcript</span>
              <span className="font-mono text-[10.5px] text-ink-4">
                {transcript.length} {transcript.length === 1 ? 'message' : 'messages'}
              </span>
            </div>
            {transcript.length === 0 ? (
              <div className="py-12 px-6 text-center text-[12.5px] text-ink-4">
                Pops was not used during this session.
              </div>
            ) : (
              <div className="p-5 space-y-3 bg-canvas">
                {transcript.map((msg, i) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={`${msg.created_at}-${i}`}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.05em] text-ink-4">
                        <span>{isUser ? 'You' : 'Pops'}</span>
                        {msg.created_at && (
                          <span className="normal-case tracking-normal">
                            {formatMessageTime(msg.created_at)}
                          </span>
                        )}
                      </div>
                      <div
                        className={`max-w-[75%] rounded-card px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words border ${
                          isUser
                            ? 'bg-info-bg border-info-line text-ink'
                            : 'bg-panel border-hair text-ink-2'
                        }`}
                      >
                        {msg.content}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
