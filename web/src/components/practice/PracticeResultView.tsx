import React from 'react';
import { PracticeSession } from '../../types';
import { Markdown } from '../../lib/markdown';
import { relativeTime } from '../../lib/format';
import { Button, InlineActionError } from '../../ui';
import {
  Brain, CheckCircle2, Clock, Copy, Check, Loader2, MessageSquare, Plus, RefreshCw, Sparkles, User, Mic,
} from 'lucide-react';

interface Props {
  session: PracticeSession;
  audioUrl?: string | null;
  reEvaluating?: boolean;
  reEvaluateSucceeded?: boolean;
  reEvaluateError?: string | null;
  onRetryEvaluate?: () => void;
  extractingMemories?: boolean;
  onExtractMemories?: () => void;
  onNewPractice?: () => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function verdictClass(verdict?: string): string {
  const v = (verdict || '').toLowerCase();
  if (v.includes('strong') || v.includes('excellent')) return 'border-ok-line bg-ok-bg text-ok';
  if (v.includes('good') || v.includes('solid')) return 'border-info-line bg-info-bg text-info';
  if (v.includes('polish') || v.includes('borderline')) return 'border-warn-line bg-warn-bg text-warn';
  if (v.includes('weak') || v.includes('incomplete')) return 'border-bad-line bg-bad-bg text-bad';
  return 'border-hair-strong bg-card text-ink-2';
}

function speakerBadgeClass(speaker: string): string {
  switch (speaker) {
    case 'candidate':
      return 'border-hair-strong bg-elevated text-ink';
    case 'moderator':
      return 'border-info-line bg-info-bg text-info';
    case 'peer_1':
      return 'border-ok-line bg-ok-bg text-ok';
    case 'peer_2':
      return 'border-warn-line bg-warn-bg text-warn';
    default:
      return 'border-hair bg-card text-ink-2';
  }
}

export const PracticeResultView: React.FC<Props> = ({
  session,
  audioUrl,
  reEvaluating = false,
  reEvaluateSucceeded = false,
  reEvaluateError,
  onRetryEvaluate,
  extractingMemories = false,
  onExtractMemories,
  onNewPractice,
}) => {
  const [copiedDraft, setCopiedDraft] = React.useState(false);
  const [transcriptOpen, setTranscriptOpen] = React.useState(session.mode !== 'writing');

  const evaluating = session.feedback_status === 'pending' || session.feedback_status === 'generating';
  const visibleTurns = (session.turns || []).filter((t) => t.speaker !== 'system');
  const effectiveAudioUrl = audioUrl || visibleTurns.find((t) => t.audio_url)?.audio_url || null;

  const copyImprovedDraft = () => {
    if (!session.improved_draft) return;
    void navigator.clipboard?.writeText(session.improved_draft);
    setCopiedDraft(true);
    window.setTimeout(() => setCopiedDraft(false), 1600);
  };

  return (
    <div className="space-y-5">
      {/* Header Summary */}
      <section className="rounded-card border border-hair-strong bg-panel p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.07em] text-ink-3">
              <span>{session.module_id.replace(/_/g, ' ')}</span>
              <span>·</span>
              <span className="normal-case tracking-normal text-ink-3">{session.mode}</span>
              {session.created_at && (
                <>
                  <span>·</span>
                  <span className="normal-case tracking-normal text-ink-4">{relativeTime(session.created_at)}</span>
                </>
              )}
            </div>
            <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink truncate">
              {session.topic || 'Practice session'}
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
              <span className="capitalize">{session.difficulty}</span>
              {session.duration_seconds > 0 && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-ink-2">
                    <Clock className="h-3 w-3 text-ink-3" />
                    {formatDuration(session.duration_seconds)}
                  </span>
                </>
              )}
              {session.metrics && session.metrics.candidate_turns > 0 && (
                <>
                  <span>·</span>
                  <span className="font-mono text-ink-2">
                    {session.metrics.total_words} words · {session.metrics.filler_count} fillers
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {evaluating ? (
              <div className="inline-flex items-center gap-2 rounded-control border border-hair-strong bg-card px-3 py-1.5 text-[12px] text-ink-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" />
                Evaluating…
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 rounded-control border border-hair-strong bg-canvas px-3 py-1.5">
                  <span className="text-[11px] text-ink-3">Score</span>
                  <span className="font-mono text-[13px] font-semibold text-ink">
                    {session.feedback_status === 'ready' && session.verdict.toLowerCase() !== 'incomplete'
                      ? `${session.overall_score}/100`
                      : session.overall_score > 0
                        ? `${session.overall_score}/100`
                        : '—'}
                  </span>
                </div>
                {session.verdict && (
                  <span className={`rounded-control border px-2.5 py-1.5 text-[11.5px] font-medium ${verdictClass(session.verdict)}`}>
                    {session.verdict}
                  </span>
                )}
                {onRetryEvaluate && (
                  <>
                    <InlineActionError error={reEvaluateError} />
                    <Button
                      variant="secondary"
                      size="md"
                      loading={reEvaluating}
                      succeeded={reEvaluateSucceeded}
                      onClick={onRetryEvaluate}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Re-evaluate</span>
                    </Button>
                  </>
                )}
                {onExtractMemories && (
                  <Button
                    variant="secondary"
                    size="md"
                    loading={extractingMemories}
                    onClick={onExtractMemories}
                  >
                    <Brain className="h-3.5 w-3.5" />
                    <span>Extract Memories</span>
                  </Button>
                )}
              </>
            )}

            {onNewPractice && (
              <Button variant="primary" size="md" onClick={onNewPractice}>
                <Plus className="h-3.5 w-3.5" />
                New Session
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* Saved Audio Playback */}
      {effectiveAudioUrl && (
        <section className="rounded-card border border-hair bg-panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
              <Mic className="h-3.5 w-3.5 text-ok" />
              Your Recorded Audio
            </span>
            <span className="text-[11px] text-ink-3">Listen back to audit pronunciation, tone &amp; pacing</span>
          </div>
          <audio controls preload="none" src={effectiveAudioUrl} className="w-full h-9" />
        </section>
      )}

      {/* Subscores Grid */}
      {!evaluating && session.subscores && session.subscores.length > 0 && (
        <section className="rounded-card border border-hair bg-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-hair text-[13px] font-semibold text-ink">
            Rubric Breakdown
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-hair">
            {session.subscores.map((sub) => (
              <div key={sub.criterion} className="bg-panel p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-ink">{sub.criterion}</span>
                  <span className="font-mono text-[12.5px] font-semibold text-ink">{sub.score}/100</span>
                </div>
                <div className="h-1 bg-elevated rounded-full overflow-hidden">
                  <div
                    className={`h-full w-full origin-left rounded-full transition-transform duration-200 ${
                      sub.score >= 80 ? 'bg-ok' : sub.score >= 60 ? 'bg-info' : sub.score >= 40 ? 'bg-warn' : 'bg-bad'
                    }`}
                    style={{ transform: `scaleX(${Math.min(1, Math.max(0, sub.score / 100))})` }}
                  />
                </div>
                {sub.note && <p className="text-[11.5px] leading-relaxed text-ink-3">{sub.note}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Deterministic Speech / Turn Metrics */}
      {session.metrics && session.metrics.candidate_turns > 0 && (
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-px rounded-card border border-hair bg-hair overflow-hidden">
          <div className="bg-panel px-4 py-3">
            <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">Your Turns</div>
            <div className="mt-1 font-mono text-[18px] font-semibold text-ink">{session.metrics.candidate_turns}</div>
          </div>
          <div className="bg-panel px-4 py-3">
            <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">Total Words</div>
            <div className="mt-1 font-mono text-[18px] font-semibold text-ink">{session.metrics.total_words}</div>
          </div>
          <div className="bg-panel px-4 py-3">
            <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">Avg Words / Turn</div>
            <div className="mt-1 font-mono text-[18px] font-semibold text-ink">{session.metrics.avg_words_per_turn}</div>
          </div>
          <div className="bg-panel px-4 py-3">
            <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">Filler Words</div>
            <div className={`mt-1 font-mono text-[18px] font-semibold ${session.metrics.filler_count > 4 ? 'text-warn' : 'text-ok'}`}>
              {session.metrics.filler_count}
            </div>
          </div>
        </section>
      )}

      {/* Improved Writing Draft */}
      {!evaluating && session.improved_draft && (
        <section className="rounded-card border border-ok-line bg-panel overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-hair">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <CheckCircle2 className="h-4 w-4 text-ok" />
              <span>Polished Rewrite</span>
            </div>
            <Button variant="secondary" size="xs" onClick={copyImprovedDraft}>
              {copiedDraft ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
              {copiedDraft ? 'Copied' : 'Copy rewrite'}
            </Button>
          </div>
          <pre className="p-4 text-[12.5px] leading-relaxed text-ink-2 whitespace-pre-wrap font-sans">
            {session.improved_draft}
          </pre>
        </section>
      )}

      {/* Markdown Coaching Feedback */}
      <section className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <Sparkles className="h-4 w-4 text-ink-2" />
          <h3>Evaluation &amp; Coaching</h3>
        </div>
        {evaluating ? (
          <div className="flex items-center gap-2 py-4 text-[12.5px] text-ink-3">
            <Loader2 className="h-4 w-4 animate-spin" />
            Generating rubric scores and actionable coaching…
          </div>
        ) : session.feedback_status === 'failed' ? (
          <div className="rounded-control border border-bad-line bg-bad-bg p-3.5 flex flex-wrap items-center justify-between gap-3 text-[12px] text-bad">
            <span>{session.feedback_markdown ? 'Evaluation failed — retry below.' : 'Automated evaluation failed.'}</span>
            {onRetryEvaluate && (
              <div className="flex items-center gap-2">
                <InlineActionError error={reEvaluateError} />
                <Button
                  variant="secondary"
                  size="sm"
                  loading={reEvaluating}
                  succeeded={reEvaluateSucceeded}
                  onClick={onRetryEvaluate}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry Evaluation</span>
                </Button>
              </div>
            )}
          </div>
        ) : session.feedback_markdown ? (
          <Markdown content={session.feedback_markdown} />
        ) : (
          <p className="text-[12px] text-ink-3">No evaluation feedback recorded yet.</p>
        )}
      </section>

      {/* Transcript / Submission Log */}
      {(visibleTurns.length > 0 || session.submission_text) && (
        <section className="rounded-card border border-hair bg-panel overflow-hidden">
          <button
            type="button"
            onClick={() => setTranscriptOpen((v) => !v)}
            className="w-full px-4 py-3 border-b border-hair flex items-center justify-between text-left hover:bg-card-hover transition-colors duration-[120ms]"
          >
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink">
              <MessageSquare className="h-4 w-4 text-ink-2" />
              {session.mode === 'writing' ? 'Original Submission' : `Session Transcript (${visibleTurns.length} turns)`}
            </span>
            <span className="text-[11.5px] text-ink-3">{transcriptOpen ? 'Hide' : 'Show'}</span>
          </button>
          {transcriptOpen && (
            <div className="p-4 bg-canvas space-y-3">
              {session.mode === 'writing' ? (
                <pre className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2 font-sans">
                  {session.submission_text}
                </pre>
              ) : (
                visibleTurns.map((t, i) => {
                  const isCand = t.speaker === 'candidate';
                  const isNote = isCand && t.text.startsWith('[Note] ');
                  const displayBody = isNote ? t.text.slice(7) : t.text;
                  return (
                    <div key={`${t.timestamp}-${i}`} className={`flex flex-col ${isCand ? 'items-end' : 'items-start'}`}>
                      <div className={`w-full max-w-[74ch] rounded-card border px-3.5 py-2.5 ${speakerBadgeClass(t.speaker)}`}>
                        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold">
                          {isCand ? <User className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                          <span>{t.label || (isCand ? 'You' : 'Coach')}</span>
                          {isNote && (
                            <span className="rounded border border-hair-strong bg-card px-1.5 py-px font-mono text-[10px] uppercase tracking-wider text-ink-3">
                              Note
                            </span>
                          )}
                        </div>
                        <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">
                          {displayBody}
                        </div>
                        {isCand && t.audio_url && (
                          <audio controls preload="none" src={t.audio_url} className="w-full h-8 mt-2" />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
