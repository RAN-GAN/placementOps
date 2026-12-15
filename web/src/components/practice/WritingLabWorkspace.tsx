import React, { useEffect, useMemo, useState } from 'react';
import {
  PracticeActivity,
  PracticeBrief,
  PracticeModuleMeta,
  PracticeSession,
} from '../../types';
import {
  createPracticeSession,
  evaluatePracticeSession,
} from '../../lib/api';
import { Banner, Button, Select } from '../../ui';
import { PracticeResultView } from './PracticeResultView';
import { Play, Sparkles } from 'lucide-react';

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

const TONES = ['Concise & Direct', 'Warm & Professional', 'Formal & Executive'];

function isDirectMessageChannel(brief?: PracticeBrief | null, topic?: string): boolean {
  const haystack = `${brief?.recipient || ''} ${brief?.setting || ''} ${topic || ''}`.toLowerCase();
  return /\b(linkedin|dm|slack|chat message)\b/.test(haystack) && !/\bemail\b/.test(haystack);
}

export const WritingLabWorkspace: React.FC<Props> = ({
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
  const [tone, setTone] = useState(TONES[0]);
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [starting, setStarting] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PracticeSession | null>(null);

  useEffect(() => {
    onSessionActiveChange?.(Boolean(session || result));
  }, [session, result, onSessionActiveChange]);

  useEffect(() => {
    return () => onSessionActiveChange?.(false);
  }, [onSessionActiveChange]);

  const activeBrief = session?.brief || selectedBrief;
  const isDM = useMemo(() => isDirectMessageChannel(activeBrief, session?.topic || topic), [activeBrief, session?.topic, topic]);

  const wordCount = useMemo(() => {
    const combined = `${isDM ? '' : subject} ${body}`.trim();
    return combined ? combined.split(/\s+/).length : 0;
  }, [subject, body, isDM]);

  const handleStart = async () => {
    if (starting) return;
    setStarting(true);
    setError('');
    try {
      const created = await createPracticeSession({
        module_id: mod.id,
        activity_type: activity.id,
        mode: 'writing',
        placement_id: placementId || undefined,
        topic: topic.trim() || selectedBrief?.title || '',
        brief: !topic.trim() ? selectedBrief || undefined : undefined,
        prompt_context: customContext,
        difficulty,
        tone,
      });
      setSession(created.session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to start writing exercise.');
    } finally {
      setStarting(false);
    }
  };

  const handleEvaluate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim() || evaluating || !session) return;
    setEvaluating(true);
    setError('');
    try {
      const submission = !isDM && subject.trim()
        ? `Subject: ${subject.trim()}\n\n${body.trim()}`
        : body.trim();
      const evaluated = await evaluatePracticeSession(session.id, {
        submission_text: submission,
        tone,
      });
      setResult(evaluated);
      onSessionCompleted();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to evaluate writing draft.');
    } finally {
      setEvaluating(false);
    }
  };

  if (result) {
    return (
      <PracticeResultView
        session={result}
        reEvaluating={evaluating}
        onRetryEvaluate={async () => {
          setEvaluating(true);
          try {
            const refreshed = await evaluatePracticeSession(result.id);
            setResult(refreshed);
            onSessionCompleted();
          } finally {
            setEvaluating(false);
          }
        }}
        onNewPractice={() => {
          setSession(null);
          setResult(null);
          setSubject('');
          setBody('');
          setError('');
        }}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
      <div className="min-w-0">
        {!session ? (
          <section className="rounded-card border border-hair bg-panel p-5 space-y-4">
            {error && <Banner tone="error">{error}</Banner>}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                {activity.title} · Writing Lab
              </div>
              <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink">
                {topic.trim() || selectedBrief?.title || 'Ready to start'}
              </h3>
              <p className="text-[12.5px] text-ink-3 leading-relaxed max-w-[60ch]">
                {activeBrief
                  ? 'Review the recipient, stakes, and constraints on the right, then open the editor to draft your message.'
                  : activity.description}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button variant="primary" size="lg" loading={starting} onClick={() => void handleStart()}>
                <Play className="h-4 w-4" />
                <span>Start Writing Exercise</span>
              </Button>
              <Select
                size="md"
                prefixLabel="Tone"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                aria-label="Target tone"
              >
                {TONES.map((t) => (
                  <option key={t} value={t} className="bg-panel text-ink">{t}</option>
                ))}
              </Select>
            </div>
          </section>
        ) : (
          <form onSubmit={handleEvaluate} className="rounded-card border border-hair bg-panel overflow-hidden">
            <div className="px-4 py-3 border-b border-hair flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                  {activity.title} {isDM ? '· Direct Message' : '· Email'}
                </div>
                <div className="text-[13.5px] font-semibold text-ink mt-0.5 truncate">
                  {session.topic || topic}
                </div>
              </div>
              <Select
                size="sm"
                prefixLabel="Tone"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                aria-label="Target tone"
              >
                {TONES.map((t) => (
                  <option key={t} value={t} className="bg-panel text-ink">{t}</option>
                ))}
              </Select>
            </div>

            <div className="p-4 space-y-3.5">
              {error && <Banner tone="error">{error}</Banner>}

              {!isDM && (
                <div>
                  <label className="block text-[11px] font-medium text-ink-3 mb-1.5">Subject Line</label>
                  <input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Clear, scannable subject line…"
                    className="w-full h-9 px-3 rounded-control border border-hair bg-canvas text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-medium text-ink-3">
                    {isDM ? 'Message Draft' : 'Email Body'}
                  </label>
                  <span className="font-mono text-[11px] text-ink-4">{wordCount} words</span>
                </div>
                <textarea
                  rows={11}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={isDM ? 'Write a crisp, high-signal message…' : 'Write your email here…'}
                  className="w-full rounded-control border border-hair bg-canvas p-3 text-[13px] leading-relaxed text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card resize-y"
                />
              </div>
            </div>

            <div className="px-4 py-3 border-t border-hair bg-canvas flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] text-ink-3">
                Evaluates clarity, tone, conciseness &amp; produces a polished rewrite.
              </span>
              <Button type="submit" variant="primary" size="lg" loading={evaluating} disabled={!body.trim()}>
                <Sparkles className="h-3.5 w-3.5" />
                <span>Evaluate Draft</span>
              </Button>
            </div>
          </form>
        )}
      </div>

      <div className="space-y-4">
        <section className="rounded-card border border-hair bg-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-ink">Writing Brief</span>
            <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3 capitalize">
              {difficulty}
            </span>
          </div>
          {activeBrief ? (
            <div className="space-y-2 text-[12px] leading-relaxed text-ink-2">
              {activeBrief.recipient && (
                <div>
                  <span className="text-ink-3">To: </span>
                  <span className="font-medium text-ink">{activeBrief.recipient}</span>
                </div>
              )}
              {activeBrief.candidate_role && (
                <div>
                  <span className="text-ink-3">As: </span>
                  <span>{activeBrief.candidate_role}</span>
                </div>
              )}
              <p className="text-ink-3">{activeBrief.setting}</p>
              {activeBrief.stakes && (
                <div className="rounded-control border border-hair bg-canvas px-2.5 py-2 text-[11.5px] text-ink-2">
                  <strong className="text-ink">Stakes:</strong> {activeBrief.stakes}
                </div>
              )}
              {activeBrief.constraints && activeBrief.constraints.length > 0 && (
                <ul className="space-y-1 text-[11.5px] text-ink-3">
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
