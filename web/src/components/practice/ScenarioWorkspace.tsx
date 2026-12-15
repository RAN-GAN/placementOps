import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PracticeActivity,
  PracticeBrief,
  PracticeModuleMeta,
  PracticeSession,
  PracticeTurn,
} from '../../types';
import {
  createPracticeSession,
  evaluatePracticeSession,
  streamPracticeTurn,
} from '../../lib/api';
import { Markdown } from '../../lib/markdown';
import { Banner, Button } from '../../ui';
import { PracticeResultView } from './PracticeResultView';
import { CheckCircle2, Loader2, Play, Send, Sparkles, User } from 'lucide-react';

interface Props {
  mod: PracticeModuleMeta;
  activity: PracticeActivity;
  topic: string;
  selectedBrief: PracticeBrief | null;
  difficulty: string;
  placementId?: number;
  customContext?: string;
  onSessionCompleted: () => void;
  onSessionActiveChange?: (active: boolean) => void;
}

export const ScenarioWorkspace: React.FC<Props> = ({
  mod,
  activity,
  topic,
  selectedBrief,
  difficulty,
  placementId,
  customContext,
  onSessionCompleted,
  onSessionActiveChange,
}) => {
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [turns, setTurns] = useState<PracticeTurn[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [failedTurnOpts, setFailedTurnOpts] = useState<{ message?: string; start?: boolean; retry?: boolean } | null>(null);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    onSessionActiveChange?.(Boolean(session));
  }, [session, onSessionActiveChange]);

  useEffect(() => {
    return () => onSessionActiveChange?.(false);
  }, [onSessionActiveChange]);

  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, streamingText]);

  const activeBrief = session?.brief || (!topic.trim() ? selectedBrief : null);

  const gdCounts = useMemo(() => {
    if (mod.id !== 'group_discussion') return null;
    let you = 0;
    let ananya = 0;
    let rohan = 0;
    for (const t of turns) {
      if (t.speaker === 'candidate') you += 1;
      else if (t.speaker === 'peer_1') ananya += 1;
      else if (t.speaker === 'peer_2') rohan += 1;
    }
    return { you, ananya, rohan };
  }, [mod.id, turns]);

  const runTurn = async (sessionId: string, opts: { message?: string; start?: boolean; retry?: boolean }) => {
    setStreaming(true);
    setStreamingText('');
    setError('');
    setFailedTurnOpts(null);
    const ac = new AbortController();
    abortRef.current = ac;

    let hadStreamError = false;
    try {
      await streamPracticeTurn(sessionId, opts, {
        signal: ac.signal,
        onEvent: (event, data) => {
          if (event === 'text' && data?.text) {
            setStreamingText((prev) => prev + String(data.text));
          } else if (event === 'turns' && Array.isArray(data?.turns)) {
            setTurns((prev) => [...prev, ...(data.turns as PracticeTurn[])]);
            setStreamingText('');
          } else if (event === 'error' && data?.message) {
            hadStreamError = true;
            setError(String(data.message));
            setFailedTurnOpts(opts);
          } else if (event === 'done') {
            if (data?.session) {
              setSession(data.session as PracticeSession);
            }
            if (data?.completed) {
              setCompleted(true);
            }
          }
        },
      });
    } catch (err: unknown) {
      if ((err as Error)?.name !== 'AbortError') {
        hadStreamError = true;
        setError(err instanceof Error ? err.message : 'Failed to run simulation turn.');
        setFailedTurnOpts(opts);
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setStreamingText('');
      if (!hadStreamError) {
        setFailedTurnOpts(null);
      }
    }
  };

  const handleStart = async () => {
    setStreaming(true);
    setError('');
    setCompleted(false);
    setTurns([]);
    try {
      const res = await createPracticeSession({
        module_id: mod.id,
        activity_type: activity.id,
        mode: 'text',
        placement_id: placementId || undefined,
        topic: topic.trim() || selectedBrief?.title || '',
        brief: !topic.trim() ? selectedBrief || undefined : undefined,
        prompt_context: customContext,
        difficulty,
      });
      setSession(res.session);
      if (res.session.turns && res.session.turns.length > 0) {
        setTurns(res.session.turns);
        setStreaming(false);
      } else {
        await runTurn(res.session.id, { start: true });
      }
    } catch (err: unknown) {
      setStreaming(false);
      setError(err instanceof Error ? err.message : 'Could not start scenario.');
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!session || streaming || !input.trim()) return;
    const msg = input.trim();
    setInput('');
    const optimistic: PracticeTurn = {
      speaker: 'candidate',
      label: 'You',
      text: msg,
      timestamp: Date.now(),
    };
    setTurns((prev) => [...prev, optimistic]);
    await runTurn(session.id, { message: msg });
  };

  const handleEvaluate = async () => {
    if (!session || evaluating) return;
    setEvaluating(true);
    setError('');
    try {
      const evaluated = await evaluatePracticeSession(session.id);
      setSession(evaluated);
      setCompleted(true);
      onSessionCompleted();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not evaluate session.');
    } finally {
      setEvaluating(false);
    }
  };

  useEffect(() => {
    if (completed && session && session.feedback_status === 'pending' && !evaluating) {
      void handleEvaluate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completed, session?.id]);

  if (session && completed && (session.feedback_status === 'ready' || session.feedback_status === 'failed')) {
    return (
      <PracticeResultView
        session={session}
        reEvaluating={evaluating}
        onRetryEvaluate={() => void handleEvaluate()}
        onNewPractice={() => {
          setSession(null);
          setTurns([]);
          setCompleted(false);
          setError('');
        }}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
      {/* Left Primary Simulation Stage */}
      <div className="min-w-0 space-y-3">
        {error && (
          <Banner
            tone="error"
            action={
              session && failedTurnOpts ? (
                <Button
                  variant="secondary"
                  size="xs"
                  loading={streaming}
                  onClick={() =>
                    void runTurn(
                      session.id,
                      failedTurnOpts.start ? { start: true } : { retry: true },
                    )
                  }
                >
                  Retry response
                </Button>
              ) : undefined
            }
          >
            {error}
          </Banner>
        )}

        {!session ? (
          <section className="rounded-card border border-hair bg-panel p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                {activity.title} · Scenario Simulation
              </div>
              <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink">
                {topic.trim() || activeBrief?.title || 'Fresh scenario on start'}
              </h3>
              <p className="text-[12.5px] text-ink-3 leading-relaxed max-w-[60ch]">
                {activity.prompt_style === 'rca_investigation'
                  ? 'Ask targeted diagnostic questions to uncover hidden metrics and isolate the root cause before proposing a fix.'
                  : mod.id === 'group_discussion'
                    ? 'Moderate your turns alongside Ananya (analytical) and Rohan (contrarian) across 4–6 contributions.'
                    : 'Respond in character across 4–6 exchanges under realistic constraints, then review your evidence-cited scorecard.'}
              </p>
            </div>
            <div className="pt-1 flex items-center gap-3">
              <Button variant="primary" size="lg" loading={streaming} onClick={() => void handleStart()}>
                <Play className="h-4 w-4" />
                <span>Start Scenario</span>
              </Button>
              <span className="text-[11.5px] text-ink-4 font-mono capitalize">{difficulty}</span>
            </div>
          </section>
        ) : (
          <section className="rounded-card border border-hair-strong bg-panel overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-hair flex items-center justify-between gap-2 bg-panel">
              <span className="text-[12.5px] font-semibold text-ink truncate">
                {activeBrief?.persona_name ? `Conversation with ${activeBrief.persona_name}` : 'Live Simulation'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-[11px] text-ink-3">
                  {turns.filter((t) => t.speaker === 'candidate').length} responses
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={evaluating}
                  disabled={streaming || turns.filter((t) => t.speaker === 'candidate').length === 0}
                  onClick={() => void handleEvaluate()}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Finish &amp; Evaluate</span>
                </Button>
              </div>
            </div>

            <div className="h-[460px] overflow-y-auto p-4 bg-canvas space-y-3.5">
              {turns.map((t, idx) => {
                const isCand = t.speaker === 'candidate';
                return (
                  <div key={`${t.timestamp}-${idx}`} className={`flex flex-col ${isCand ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[74ch] rounded-card border px-3.5 py-3 ${
                        isCand
                          ? 'border-hair-strong bg-elevated text-ink'
                          : t.speaker === 'peer_1'
                            ? 'border-ok-line bg-ok-bg text-ink'
                            : t.speaker === 'peer_2'
                              ? 'border-warn-line bg-warn-bg text-ink'
                              : t.speaker === 'moderator'
                                ? 'border-info-line bg-info-bg text-ink'
                                : 'border-hair bg-panel text-ink'
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-ink-2">
                        {isCand ? <User className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
                        <span>{t.label || (isCand ? 'You' : 'Partner')}</span>
                      </div>
                      <Markdown content={t.text} />
                    </div>
                  </div>
                );
              })}

              {streaming && (
                <div className="max-w-[74ch] rounded-card border border-hair bg-panel px-3.5 py-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-3">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{activeBrief?.persona_name || 'Responding'}…</span>
                  </div>
                  {streamingText && <Markdown content={streamingText} />}
                </div>
              )}
              <div ref={endRef} />
            </div>

            <form onSubmit={handleSend} className="border-t border-hair bg-panel p-3 flex items-end gap-2">
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                disabled={streaming || evaluating}
                placeholder={
                  activity.prompt_style === 'rca_investigation'
                    ? 'Ask a diagnostic question or propose a hypothesis to test… (Enter to send)'
                    : 'Write your decision, message, or response… (Enter to send)'
                }
                className="flex-1 min-h-[54px] max-h-32 resize-none rounded-control border border-hair bg-canvas px-3 py-2 text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
              />
              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={streaming || evaluating || !input.trim()}
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </Button>
            </form>
          </section>
        )}
      </div>

      {/* Right Reference Rail */}
      <div className="space-y-4">
        <section className="rounded-card border border-hair bg-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-ink">Scenario Brief</span>
            <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3 capitalize">
              {difficulty}
            </span>
          </div>
          {activeBrief ? (
            <div className="space-y-2 text-[12px] leading-relaxed">
              {(activeBrief.persona_name || activeBrief.persona_role) && (
                <div className="rounded-control border border-hair bg-canvas px-2.5 py-1.5 text-ink-2">
                  <span className="text-ink-3">Counterpart: </span>
                  <span className="font-medium text-ink">
                    {[activeBrief.persona_name, activeBrief.persona_role].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
              <p className="text-ink-3">{activeBrief.setting}</p>
              {activeBrief.stakes && (
                <div className="rounded-control border border-hair bg-canvas px-2.5 py-2 text-[11.5px] text-ink-2">
                  <span className="font-medium text-ink">Stakes: </span>
                  {activeBrief.stakes}
                </div>
              )}
              {activeBrief.constraints && activeBrief.constraints.length > 0 && (
                <ul className="space-y-1 text-[11.5px] text-ink-3 pt-1.5 border-t border-hair">
                  {activeBrief.constraints.map((c, idx) => (
                    <li key={idx}>• {c}</li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="text-[12px] leading-relaxed text-ink-3">{activity.description}</p>
          )}
        </section>

        {gdCounts && session && (
          <section className="rounded-card border border-hair bg-panel p-4 space-y-2.5">
            <div className="text-[12.5px] font-semibold text-ink">Discussion Balance</div>
            <div className="grid grid-cols-3 gap-2 text-center font-mono text-[11px]">
              <div className="rounded-control border border-hair bg-canvas py-1.5">
                <div className="text-ink-3">You</div>
                <div className="text-ink font-semibold">{gdCounts.you}</div>
              </div>
              <div className="rounded-control border border-ok-line bg-ok-bg py-1.5">
                <div className="text-ok">Ananya</div>
                <div className="text-ink font-semibold">{gdCounts.ananya}</div>
              </div>
              <div className="rounded-control border border-warn-line bg-warn-bg py-1.5">
                <div className="text-warn">Rohan</div>
                <div className="text-ink font-semibold">{gdCounts.rohan}</div>
              </div>
            </div>
          </section>
        )}

        <section className="rounded-card border border-hair bg-panel p-4 space-y-2.5">
          <div className="text-[12.5px] font-semibold text-ink">Evaluation Rubric</div>
          <ul className="space-y-1.5 text-[12px] text-ink-2">
            {mod.rubric_criteria.map((c) => (
              <li key={c} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-ink-3 shrink-0" />
                <span>{c}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
};
