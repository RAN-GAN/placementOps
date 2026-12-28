import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MCQAssessment,
  MCQAttempt,
  MCQQuestion,
  MCQTag,
  PrepUserProgress,
} from '../../types';
import {
  fetchMCQAssessmentDetail,
  fetchMCQAssessments,
  fetchMCQAttempts,
  fetchMCQPracticeQuestions,
  fetchMCQTags,
  saveMCQAttempt,
} from '../../lib/api';
import { relativeTime } from '../../lib/format';
import {
  BottomSheet,
  Button,
  ConfirmDialog,
  EmptyState,
  Kbd,
  SearchInput,
  SegmentedControl,
  Select,
  SkeletonBar,
  useToast,
} from '../../ui';
import { SafeHtml } from './SafeHtml';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  History,
  LayoutGrid,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';

interface PrepMCQViewProps {
  requestedAssessmentId?: number | null;
  requestedCompanySlug?: string | null;
  userProgress?: PrepUserProgress;
  onSelectAssessment?: (assessmentId: number | null) => void;
  onClearRequest?: () => void;
}

type LobbyTab = 'assessments' | 'drills' | 'attempts';
type RunnerMode = 'exam' | 'practice';
type ReviewFilter = 'all' | 'incorrect' | 'marked';

interface ActiveSession {
  assessmentId: number;
  title: string;
  tag: string;
  mode: RunnerMode;
  durationSeconds: number;
  isNegativeMarking: boolean;
  negativeWeightage: number;
  questions: MCQQuestion[];
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function arraysEqualSorted(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  return sa.every((v, i) => v === sb[i]);
}

function optionLetter(idx: number): string {
  return String.fromCharCode(65 + idx);
}

export const PrepMCQView: React.FC<PrepMCQViewProps> = ({
  requestedAssessmentId,
  requestedCompanySlug,
  userProgress,
  onSelectAssessment,
  onClearRequest,
}) => {
  const { push } = useToast();

  // Lobby state
  const [tab, setTab] = useState<LobbyTab>('assessments');
  const [tags, setTags] = useState<MCQTag[]>([]);
  const [selectedTag, setSelectedTag] = useState<string>('ALL');
  const [companyFilter, setCompanyFilter] = useState<string>(requestedCompanySlug || '');
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [assessments, setAssessments] = useState<MCQAssessment[]>([]);
  const [totalAssessments, setTotalAssessments] = useState(0);
  const [page, setPage] = useState(0);
  const [attempts, setAttempts] = useState<MCQAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingStart, setLoadingStart] = useState(false);

  // Drill config
  const [drillCount, setDrillCount] = useState(20);
  const [drillMode, setDrillMode] = useState<RunnerMode>('practice');

  // Active runner state
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number[]>>({});
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>({});
  const [markedMap, setMarkedMap] = useState<Record<number, boolean>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [railOpen, setRailOpen] = useState(true);
  const [mobileGridOpen, setMobileGridOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [submittedAttempt, setSubmittedAttempt] = useState<MCQAttempt | null>(null);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const loadedAssessmentRef = useRef<number | null>(null);

  const pageSize = 30;

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(searchQ.trim());
      setPage(0);
    }, 200);
    return () => clearTimeout(t);
  }, [searchQ]);

  useEffect(() => {
    if (requestedCompanySlug !== undefined && requestedCompanySlug !== null) {
      setCompanyFilter(requestedCompanySlug);
      setPage(0);
    }
  }, [requestedCompanySlug]);

  const loadLobbyMeta = useCallback(async () => {
    try {
      const [tgs, atts] = await Promise.all([
        fetchMCQTags(),
        fetchMCQAttempts(0, 50),
      ]);
      setTags(tgs);
      setAttempts(atts);
    } catch {
      // handled gracefully
    }
  }, []);

  const loadAssessments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchMCQAssessments({
        tag: selectedTag === 'ALL' ? '' : selectedTag,
        q: debouncedQ,
        company: companyFilter,
        featured: featuredOnly,
        limit: pageSize,
        offset: page * pageSize,
      });
      setAssessments(res.items);
      setTotalAssessments(res.total);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to load assessments', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedTag, debouncedQ, companyFilter, featuredOnly, page, push]);

  useEffect(() => {
    void loadLobbyMeta();
  }, [loadLobbyMeta]);

  useEffect(() => {
    void loadAssessments();
  }, [loadAssessments]);

  const beginSession = useCallback((next: ActiveSession) => {
    if (next.questions.length === 0) {
      push('This assessment has no questions.', 'error');
      return;
    }
    setSession(next);
    setCurrentIdx(0);
    setAnswers({});
    setCheckedMap({});
    setMarkedMap({});
    setSubmittedAttempt(null);
    setReviewFilter('all');
    setMobileGridOpen(false);
    setSecondsLeft(next.durationSeconds);
    setElapsedSeconds(0);
  }, [push]);

  const startAssessment = useCallback(async (id: number, mode: RunnerMode, syncUrl = true) => {
    setLoadingStart(true);
    try {
      const detail = await fetchMCQAssessmentDetail(id);
      beginSession({
        assessmentId: detail.assessment.id,
        title: detail.assessment.name,
        tag: detail.assessment.tag_name || detail.assessment.category_name || 'Assessment',
        mode,
        durationSeconds: Math.max(5, detail.assessment.duration_minutes || 30) * 60,
        isNegativeMarking: detail.assessment.is_negative_marking,
        negativeWeightage: detail.assessment.negative_weightage || 0,
        questions: detail.questions || [],
      });
      loadedAssessmentRef.current = id;
      if (syncUrl) onSelectAssessment?.(id);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not open assessment', 'error');
    } finally {
      setLoadingStart(false);
    }
  }, [beginSession, push, onSelectAssessment]);

  useEffect(() => {
    if (requestedAssessmentId && requestedAssessmentId > 0) {
      if (loadedAssessmentRef.current === requestedAssessmentId) return;
      void startAssessment(requestedAssessmentId, 'exam', false);
      onClearRequest?.();
    } else if (!requestedAssessmentId && loadedAssessmentRef.current !== null) {
      loadedAssessmentRef.current = null;
      setSession(null);
      setSubmittedAttempt(null);
    }
  }, [requestedAssessmentId, startAssessment, onClearRequest]);

  const startTopicDrill = useCallback(async (tagName: string) => {
    setLoadingStart(true);
    try {
      const res = await fetchMCQPracticeQuestions({
        tag: tagName === 'ALL' ? '' : tagName,
        limit: drillCount,
        shuffle: true,
      });
      beginSession({
        assessmentId: 0,
        title: tagName === 'ALL' ? `Mixed Drill (${res.questions.length} Qs)` : `${tagName} Drill`,
        tag: tagName === 'ALL' ? 'Mixed' : tagName,
        mode: drillMode,
        durationSeconds: Math.max(10, Math.round(res.questions.length * 1.2)) * 60,
        isNegativeMarking: false,
        negativeWeightage: 0,
        questions: res.questions || [],
      });
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not start drill', 'error');
    } finally {
      setLoadingStart(false);
    }
  }, [beginSession, drillCount, drillMode, push]);

  const finalizeSession = useCallback(async () => {
    if (!session || submittedAttempt) return;
    let correct = 0;
    let wrong = 0;
    let skipped = 0;
    let score = 0;
    let maxScore = 0;

    const answersPayload: Record<string, number[]> = {};
    for (const q of session.questions) {
      const w = q.weightage > 0 ? q.weightage : 1;
      maxScore += w;
      const chosen = answers[q.id] || [];
      if (chosen.length > 0) {
        answersPayload[String(q.id)] = chosen;
      }
      if (chosen.length === 0) {
        skipped++;
      } else if (!q.answer_missing && arraysEqualSorted(chosen, q.correct_seqs || [])) {
        correct++;
        score += w;
      } else {
        wrong++;
        if (session.isNegativeMarking && session.negativeWeightage > 0) {
          score -= session.negativeWeightage;
        }
      }
    }

    const roundedScore = Math.round(score * 100) / 100;
    const attempt: MCQAttempt = {
      assessment_id: session.assessmentId,
      mode: session.assessmentId === 0 ? 'drill' : session.mode,
      title: session.title,
      tag: session.tag,
      total_questions: session.questions.length,
      correct_count: correct,
      wrong_count: wrong,
      skipped_count: skipped,
      score: roundedScore,
      max_score: maxScore,
      duration_seconds: elapsedSeconds,
      answers: answersPayload,
    };

    try {
      const saved = await saveMCQAttempt(attempt);
      setSubmittedAttempt(saved);
      void loadLobbyMeta();
      void loadAssessments();
    } catch {
      setSubmittedAttempt(attempt);
    }
  }, [session, submittedAttempt, answers, elapsedSeconds, loadLobbyMeta, loadAssessments]);

  // Countdown & elapsed clock
  useEffect(() => {
    if (!session || submittedAttempt) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
      if (session.mode === 'exam') {
        setSecondsLeft((prev) => {
          if (prev <= 1) {
            void finalizeSession();
            return 0;
          }
          return prev - 1;
        });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [session, submittedAttempt, finalizeSession]);

  const currentQ = session?.questions[currentIdx] || null;

  const selectOption = useCallback((q: MCQQuestion, seq: number) => {
    if (!session || submittedAttempt) return;
    if (session.mode === 'practice' && checkedMap[q.id]) return;

    setAnswers((prev) => {
      const cur = prev[q.id] || [];
      if (q.type === 'multi') {
        const next = cur.includes(seq) ? cur.filter((x) => x !== seq) : [...cur, seq];
        return { ...prev, [q.id]: next };
      }
      return { ...prev, [q.id]: [seq] };
    });
  }, [session, submittedAttempt, checkedMap]);

  // Keyboard shortcuts inside active runner (modifier-safe)
  useEffect(() => {
    if (!session || submittedAttempt || !currentQ) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;

      if (e.key === 'ArrowRight' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        setCurrentIdx((i) => Math.min(session.questions.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        setCurrentIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        setMarkedMap((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }));
      } else if (e.key >= '1' && e.key <= '9') {
        const opt = currentQ.options[parseInt(e.key, 10) - 1];
        if (opt) {
          e.preventDefault();
          selectOption(currentQ, opt.seq);
        }
      } else if (e.key === 'Enter' && session.mode === 'practice' && (answers[currentQ.id]?.length || 0) > 0) {
        e.preventDefault();
        setCheckedMap((prev) => ({ ...prev, [currentQ.id]: true }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session, submittedAttempt, currentQ, answers, selectOption]);

  const exitToLobby = () => {
    loadedAssessmentRef.current = null;
    setSession(null);
    setSubmittedAttempt(null);
    setMobileGridOpen(false);
    setExitConfirmOpen(false);
    onSelectAssessment?.(null);
  };

  const requestExitSession = () => {
    if (!session || submittedAttempt) {
      exitToLobby();
      return;
    }
    const answeredCount = session.questions.filter((q) => (answers[q.id] || []).length > 0).length;
    if (answeredCount > 0 || elapsedSeconds > 10 || session.mode === 'exam') {
      setExitConfirmOpen(true);
    } else {
      exitToLobby();
    }
  };

  // ── Render: Post-Submit Review Screen ──────────────────────────────────
  if (session && submittedAttempt) {
    const accuracy = submittedAttempt.total_questions > 0
      ? Math.round((submittedAttempt.correct_count / submittedAttempt.total_questions) * 100)
      : 0;

    const reviewQuestions = session.questions.filter((q) => {
      const chosen = answers[q.id] || [];
      const isCorrect = !q.answer_missing && arraysEqualSorted(chosen, q.correct_seqs || []);
      if (reviewFilter === 'incorrect') return !isCorrect;
      if (reviewFilter === 'marked') return Boolean(markedMap[q.id]);
      return true;
    });

    return (
      <div className="flex-1 min-h-0 flex flex-col bg-canvas anim-apple-enter">
        <div className="h-11 flex-none flex items-center justify-between px-5 border-b border-hair bg-panel/95 backdrop-blur-sm">
          <div className="flex items-center gap-3 min-w-0">
            <Button variant="ghost" size="sm" onClick={exitToLobby}>
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to MCQs
            </Button>
            <span className="h-3.5 w-px bg-hair" />
            <h2 className="text-[13px] font-semibold tracking-tight text-ink truncate">{session.title}</h2>
            <span className="font-mono text-[11px] text-ink-3">Review</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => beginSession({ ...session })}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retake
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6">
          <div className="max-w-[780px] mx-auto space-y-6">
            {/* Summary strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-card border border-hair bg-panel p-3.5">
                <div className="text-[11px] font-medium text-ink-3">Score</div>
                <div className="mt-1 text-[20px] font-semibold tracking-tight text-ink tabular-nums">
                  {submittedAttempt.score} <span className="text-[13px] font-normal text-ink-3">/ {submittedAttempt.max_score}</span>
                </div>
              </div>
              <div className="rounded-card border border-hair bg-panel p-3.5">
                <div className="text-[11px] font-medium text-ink-3">Accuracy</div>
                <div className={`mt-1 text-[20px] font-semibold tracking-tight tabular-nums ${accuracy >= 70 ? 'text-ok' : accuracy >= 45 ? 'text-warn' : 'text-bad'}`}>
                  {accuracy}%
                </div>
              </div>
              <div className="rounded-card border border-hair bg-panel p-3.5">
                <div className="text-[11px] font-medium text-ink-3">Breakdown</div>
                <div className="mt-1.5 flex items-center gap-2 font-mono text-[12px] tabular-nums">
                  <span className="text-ok">{submittedAttempt.correct_count} right</span>
                  <span className="text-ink-4">·</span>
                  <span className="text-bad">{submittedAttempt.wrong_count} wrong</span>
                  <span className="text-ink-4">·</span>
                  <span className="text-ink-3">{submittedAttempt.skipped_count} skip</span>
                </div>
              </div>
              <div className="rounded-card border border-hair bg-panel p-3.5">
                <div className="text-[11px] font-medium text-ink-3">Time Taken</div>
                <div className="mt-1 text-[20px] font-semibold tracking-tight text-ink font-mono tabular-nums">
                  {formatClock(submittedAttempt.duration_seconds)}
                </div>
              </div>
            </div>

            {/* Filter bar */}
            <div className="flex items-center justify-between border-b border-hair pb-3">
              <SegmentedControl<ReviewFilter>
                value={reviewFilter}
                onChange={setReviewFilter}
                surface="panel"
                ariaLabel="Filter reviewed questions"
                options={[
                  { id: 'all', label: `All (${session.questions.length})` },
                  { id: 'incorrect', label: 'Incorrect / Skipped' },
                  { id: 'marked', label: 'Marked' },
                ]}
              />
            </div>

            {/* Question breakdown */}
            <div className="space-y-4">
              {reviewQuestions.map((q) => {
                const qIndex = session.questions.findIndex((item) => item.id === q.id);
                const chosen = answers[q.id] || [];
                const isSkipped = chosen.length === 0;
                const isCorrect = !isSkipped && !q.answer_missing && arraysEqualSorted(chosen, q.correct_seqs || []);

                return (
                  <div key={q.id} className="rounded-card border border-hair bg-panel p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-ink-3">Question {qIndex + 1}</span>
                      <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                        isSkipped ? 'text-ink-3' : isCorrect ? 'text-ok' : 'text-bad'
                      }`}>
                        {isSkipped ? 'Skipped' : isCorrect ? (
                          <><CheckCircle2 className="w-3.5 h-3.5" /> Correct</>
                        ) : (
                          <><XCircle className="w-3.5 h-3.5" /> Incorrect</>
                        )}
                      </span>
                    </div>

                    <SafeHtml html={q.question_html} className="text-ink text-[14px]" />

                    <div className="space-y-1.5 pt-1">
                      {q.options.map((opt, oIdx) => {
                        const isCorrOpt = (q.correct_seqs || []).includes(opt.seq);
                        const isUserOpt = chosen.includes(opt.seq);
                        let cls = 'border-hair bg-card text-ink-2';
                        if (isCorrOpt) cls = 'border-ok-line bg-ok-bg text-ink';
                        else if (isUserOpt && !isCorrOpt) cls = 'border-bad-line bg-bad-bg text-bad';

                        return (
                          <div
                            key={opt.seq}
                            className={`flex items-start gap-2.5 rounded-control border px-3 py-2 text-[12.5px] ${cls}`}
                          >
                            <span className="font-mono text-[11px] text-ink-3 mt-0.5 shrink-0">
                              {optionLetter(oIdx)}
                            </span>
                            <div className="flex-1 min-w-0">
                              <SafeHtml html={opt.text} />
                            </div>
                            {isCorrOpt && <Check className="w-3.5 h-3.5 text-ok shrink-0 mt-0.5" aria-label="Correct option" />}
                            {isUserOpt && !isCorrOpt && <X className="w-3.5 h-3.5 text-bad shrink-0 mt-0.5" aria-label="Your incorrect selection" />}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Render: Active Distraction-Free MCQ Runner ─────────────────────────
  if (session && currentQ) {
    const chosen = answers[currentQ.id] || [];
    const isChecked = session.mode === 'practice' && Boolean(checkedMap[currentQ.id]);
    const isMarked = Boolean(markedMap[currentQ.id]);
    const answeredCount = session.questions.filter((q) => (answers[q.id] || []).length > 0).length;
    const markedCount = session.questions.filter((q) => markedMap[q.id]).length;
    const timerTone = session.mode === 'exam'
      ? secondsLeft <= 30 ? 'text-bad border-bad-line bg-bad-bg' : secondsLeft <= 120 ? 'text-warn border-warn-line bg-warn-bg' : 'text-ink border-hair bg-card'
      : 'text-ink-2 border-hair bg-card';

    const renderQuestionGrid = (onPick?: () => void) => (
      <>
        <div className="grid grid-cols-5 gap-1.5 py-3 overflow-y-auto">
          {session.questions.map((q, idx) => {
            const active = idx === currentIdx;
            const ans = (answers[q.id] || []).length > 0;
            const mk = Boolean(markedMap[q.id]);
            let cls = 'border-hair bg-card text-ink-3 hover:border-hair-strong hover:text-ink';
            if (active) cls = 'border-ink bg-ink text-canvas font-semibold';
            else if (mk) cls = 'border-warn-line bg-warn-bg text-warn';
            else if (ans) cls = 'border-hair-strong bg-elevated text-ink';

            return (
              <button
                key={q.id}
                type="button"
                aria-label={`Question ${idx + 1}${active ? ' (current)' : mk ? ' (marked)' : ans ? ' (answered)' : ''}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => {
                  setCurrentIdx(idx);
                  onPick?.();
                }}
                className={`prep-touch-target h-8 rounded-control border font-mono text-[11.5px] tabular-nums transition-colors ${cls}`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>
        <div className="mt-auto pt-3 border-t border-hair space-y-1.5 text-[11px] text-ink-3 font-mono tabular-nums">
          <div className="flex justify-between"><span>Answered</span><span className="text-ink">{answeredCount}</span></div>
          <div className="flex justify-between"><span>Marked</span><span className="text-warn">{markedCount}</span></div>
          <div className="flex justify-between"><span>Remaining</span><span>{session.questions.length - answeredCount}</span></div>
        </div>
      </>
    );

    return (
      <div className="flex-1 min-h-0 flex flex-col bg-canvas anim-apple-enter">
        {/* Screen reader timer threshold announcements */}
        <div className="sr-only" aria-live="polite">
          {session.mode === 'exam' && secondsLeft === 120 && 'Two minutes remaining in exam.'}
          {session.mode === 'exam' && secondsLeft === 30 && 'Thirty seconds remaining in exam.'}
        </div>

        {/* Runner Header */}
        <div className="h-11 flex-none flex items-center justify-between gap-3 px-4 border-b border-hair bg-panel/95 backdrop-blur-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={requestExitSession}
              aria-label="Exit assessment"
              title="Exit assessment"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Exit</span>
            </Button>
            <span className="h-3.5 w-px bg-hair" />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold tracking-tight text-ink truncate">{session.title}</div>
            </div>
            <span className="hidden md:inline-flex rounded border border-hair bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-ink-3">
              {session.mode === 'exam' ? 'Exam' : 'Practice'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[12px] text-ink-2 tabular-nums">
              {currentIdx + 1} / {session.questions.length}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-control border px-2.5 h-7 font-mono text-[12px] tabular-nums transition-colors ${timerTone}`}
              aria-label={session.mode === 'exam' ? `Time remaining ${formatClock(secondsLeft)}` : `Elapsed ${formatClock(elapsedSeconds)}`}
            >
              <Clock className="w-3.5 h-3.5 opacity-75" />
              {session.mode === 'exam' ? formatClock(secondsLeft) : formatClock(elapsedSeconds)}
            </span>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setRailOpen((v) => !v)}
              title="Toggle question navigator"
              aria-label="Toggle question navigator"
              aria-pressed={railOpen}
              className="hidden md:inline-flex"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setMobileGridOpen(true)}
              title="Open question grid"
              aria-label="Open question grid"
              className="md:hidden"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </Button>
            <Button variant="primary" size="sm" onClick={() => void finalizeSession()}>
              Submit
            </Button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Question Canvas */}
          <div className="flex-1 min-w-0 flex flex-col overflow-y-auto px-4 sm:px-8 py-6">
            <div className="w-full max-w-[720px] mx-auto flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2 pb-4 border-b border-hair">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">
                    Question {currentIdx + 1}
                  </span>
                  <span className="text-ink-4">·</span>
                  <span className="font-mono text-[11px] text-ink-3">
                    {currentQ.type === 'multi' ? 'Select all that apply' : 'Single choice'}
                  </span>
                  {session.isNegativeMarking && session.negativeWeightage > 0 && (
                    <>
                      <span className="text-ink-4">·</span>
                      <span className="font-mono text-[11px] text-warn">
                        -{session.negativeWeightage} negative
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setMarkedMap((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }))}
                  aria-pressed={isMarked}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-control border text-[11.5px] transition-colors ${
                    isMarked
                      ? 'border-warn-line bg-warn-bg text-warn'
                      : 'border-hair bg-panel text-ink-3 hover:text-ink hover:border-hair-strong'
                  }`}
                >
                  <Bookmark className="w-3 h-3" />
                  <span>{isMarked ? 'Marked' : 'Mark'}</span>
                  <Kbd className="hidden sm:inline-flex">M</Kbd>
                </button>
              </div>

              {/* Question Stem */}
              <div className="py-5">
                <SafeHtml html={currentQ.question_html} className="text-[14.5px] leading-[1.65] text-ink" />
              </div>

              {/* Options */}
              <div
                role={currentQ.type === 'multi' ? 'group' : 'radiogroup'}
                aria-label={`Options for question ${currentIdx + 1}`}
                className="space-y-2.5"
              >
                {currentQ.options.map((opt, idx) => {
                  const selected = chosen.includes(opt.seq);
                  const isCorrectOpt = (currentQ.correct_seqs || []).includes(opt.seq);

                  let cardCls = 'border-hair bg-panel hover:bg-card-hover hover:border-hair-strong text-ink-2';
                  if (isChecked) {
                    if (isCorrectOpt) cardCls = 'border-ok-line bg-ok-bg text-ink';
                    else if (selected && !isCorrectOpt) cardCls = 'border-bad-line bg-bad-bg text-bad';
                  } else if (selected) {
                    cardCls = 'border-ink-2 bg-elevated text-ink';
                  }

                  return (
                    <button
                      key={opt.seq}
                      type="button"
                      role={currentQ.type === 'multi' ? 'checkbox' : 'radio'}
                      aria-checked={selected}
                      onClick={() => selectOption(currentQ, opt.seq)}
                      className={`w-full flex items-start gap-3 rounded-card border px-3.5 py-3 text-left transition-colors ${cardCls}`}
                    >
                      <span
                        className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center border font-mono text-[11px] ${
                          currentQ.type === 'multi' ? 'rounded-[4px]' : 'rounded-full'
                        } ${
                          selected
                            ? 'border-ink bg-ink text-canvas font-semibold'
                            : 'border-hair-strong bg-canvas text-ink-3'
                        }`}
                      >
                        {optionLetter(idx)}
                      </span>
                      <div className="flex-1 min-w-0 text-[13px] leading-relaxed">
                        <SafeHtml html={opt.text} />
                      </div>
                      <Kbd className="hidden sm:inline-flex mt-0.5 shrink-0 opacity-60">{idx + 1}</Kbd>
                    </button>
                  );
                })}
              </div>

              {/* Practice Check Bar */}
              {session.mode === 'practice' && (
                <div className="mt-5 flex items-center justify-between gap-3">
                  {!isChecked ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={chosen.length === 0}
                      onClick={() => setCheckedMap((prev) => ({ ...prev, [currentQ.id]: true }))}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Check Answer
                    </Button>
                  ) : (
                    <div className={`text-[12.5px] font-medium ${
                      arraysEqualSorted(chosen, currentQ.correct_seqs || []) ? 'text-ok' : 'text-bad'
                    }`}>
                      {arraysEqualSorted(chosen, currentQ.correct_seqs || [])
                        ? 'Correct.'
                        : `Incorrect — correct answer: ${currentQ.correct_option || 'see highlighted option'}`}
                    </div>
                  )}
                </div>
              )}

              {/* Footer Nav */}
              <div className="mt-auto pt-8 flex items-center justify-between gap-2 border-t border-hair">
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={currentIdx === 0}
                    onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="ghost"
                    size="md"
                    disabled={chosen.length === 0 || isChecked}
                    onClick={() => setAnswers((prev) => {
                      const copy = { ...prev };
                      delete copy[currentQ.id];
                      return copy;
                    })}
                  >
                    Clear
                  </Button>
                </div>

                {currentIdx < session.questions.length - 1 ? (
                  <Button
                    variant="primary"
                    size="md"
                    onClick={() => setCurrentIdx((i) => Math.min(session.questions.length - 1, i + 1))}
                  >
                    Next
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                ) : (
                  <Button variant="primary" size="md" onClick={() => void finalizeSession()}>
                    Finish &amp; Grade
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Desktop Question Navigator Rail */}
          {railOpen && (
            <aside className="hidden md:flex w-[236px] shrink-0 flex-col border-l border-hair bg-panel p-3.5">
              <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3 pb-2.5 border-b border-hair">
                Question Grid
              </div>
              {renderQuestionGrid()}
            </aside>
          )}
        </div>

        {/* Mobile Question Grid BottomSheet */}
        <BottomSheet
          open={mobileGridOpen}
          onClose={() => setMobileGridOpen(false)}
          ariaLabel="Question navigator"
          wrapperClassName="md:hidden"
          panelClassName="rounded-t-sheet border-t border-hair-strong bg-panel p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] max-h-[75vh] flex flex-col"
        >
          <div className="flex items-center justify-between pb-2.5 border-b border-hair">
            <span className="text-[13px] font-semibold text-ink">Question Grid</span>
            <Button variant="ghost" size="sm" iconOnly aria-label="Close question grid" onClick={() => setMobileGridOpen(false)}>
              <X className="w-4 h-4" />
            </Button>
          </div>
          {renderQuestionGrid(() => setMobileGridOpen(false))}
        </BottomSheet>

        <ConfirmDialog
          open={exitConfirmOpen}
          onClose={() => setExitConfirmOpen(false)}
          title="Exit this assessment?"
          body="Your current answers and timer progress will not be saved unless you submit first."
          confirmLabel="Exit without saving"
          danger
          onConfirm={exitToLobby}
        />
      </div>
    );
  }

  // ── Render: MCQ Lobby ──────────────────────────────────────────────────
  const totalPages = Math.max(1, Math.ceil(totalAssessments / pageSize));

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-canvas">
      {/* Toolbar */}
      <div className="flex-none border-b border-hair bg-panel px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl<LobbyTab>
            value={tab}
            onChange={setTab}
            ariaLabel="MCQ sections"
            options={[
              {
                id: 'assessments',
                label: 'Assessments',
                badge: <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{totalAssessments}</span>,
              },
              {
                id: 'drills',
                label: 'Topic Drills',
                badge: <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{tags.length}</span>,
              },
              {
                id: 'attempts',
                label: 'History',
                badge: <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{attempts.length}</span>,
              },
            ]}
          />
          {userProgress && userProgress.mcq_attempts > 0 && (
            <span className="hidden xl:inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-3 tabular-nums border-l border-hair pl-3">
              <span className="text-ink-2">{userProgress.mcq_attempts}</span> completed
            </span>
          )}
        </div>

        {tab === 'assessments' && (
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={searchQ}
              onChange={setSearchQ}
              placeholder="Search assessments…"
              enableSlashShortcut
              inputClassName="w-[200px] sm:w-[240px]"
            />
            <Select
              size="md"
              prefixLabel="Topic"
              value={selectedTag}
              onChange={(e) => { setSelectedTag(e.target.value); setPage(0); }}
            >
              <option value="ALL">All topics</option>
              {tags.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name} ({t.assessment_count})
                </option>
              ))}
            </Select>
            <button
              type="button"
              onClick={() => { setFeaturedOnly((v) => !v); setPage(0); }}
              aria-pressed={featuredOnly}
              className={`h-8 px-2.5 rounded-control border text-[12px] transition-colors ${
                featuredOnly ? 'border-hair-strong bg-elevated text-ink font-medium' : 'border-hair bg-canvas text-ink-3 hover:text-ink'
              }`}
            >
              Featured
            </button>
            {companyFilter && (
              <button
                type="button"
                onClick={() => { setCompanyFilter(''); setPage(0); }}
                aria-label={`Clear company filter ${companyFilter}`}
                className="h-8 px-2.5 rounded-control border border-info-line bg-info-bg text-[12px] text-info inline-flex items-center gap-1.5"
              >
                <span>Company: {companyFilter}</span>
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {tab === 'drills' && (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              size="md"
              prefixLabel="Questions"
              value={drillCount}
              onChange={(e) => setDrillCount(Number(e.target.value))}
            >
              <option value={10}>10 Qs</option>
              <option value={20}>20 Qs</option>
              <option value={30}>30 Qs</option>
              <option value={50}>50 Qs</option>
            </Select>
            <Select
              size="md"
              prefixLabel="Mode"
              value={drillMode}
              onChange={(e) => setDrillMode(e.target.value as RunnerMode)}
            >
              <option value="practice">Practice (instant check)</option>
              <option value="exam">Timed Exam</option>
            </Select>
            <Button
              variant="primary"
              size="md"
              loading={loadingStart}
              onClick={() => void startTopicDrill('ALL')}
            >
              <Play className="w-3.5 h-3.5" />
              Quick Mixed Drill
            </Button>
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-[1120px] mx-auto anim-apple-enter">
          {tab === 'assessments' && (
            <>
              {loading ? (
                <div className="space-y-2">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <SkeletonBar key={i} className="h-12 w-full rounded-card" />
                  ))}
                </div>
              ) : assessments.length === 0 ? (
                <EmptyState
                  icon={<SlidersHorizontal className="w-5 h-5" />}
                  title="No matching assessments"
                  description="Try clearing your search or switching topic filters."
                />
              ) : (
                <div className="rounded-card border border-hair bg-panel overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-hair text-[11px] font-medium uppercase tracking-[0.06em] text-ink-4">
                        <th className="py-2.5 px-4">Assessment</th>
                        <th className="py-2.5 px-3 hidden md:table-cell">Topic</th>
                        <th className="py-2.5 px-3 text-right">Questions</th>
                        <th className="py-2.5 px-3 text-right hidden sm:table-cell">Duration</th>
                        <th className="py-2.5 px-3 text-right hidden lg:table-cell">Best</th>
                        <th className="py-2.5 px-4 text-right">Start</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hair">
                      {assessments.map((a) => (
                        <tr key={a.id} className="hover:bg-card-hover transition-colors">
                          <td className="py-2.5 px-4">
                            <div className="text-[13px] font-medium text-ink">{a.name}</div>
                            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-3">
                              <span>{a.category_name || a.tag_name || 'General'}</span>
                              {a.is_negative_marking && (
                                <span className="font-mono text-warn">-{a.negative_weightage}</span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 hidden md:table-cell text-[12px] text-ink-2">
                            {a.tag_name || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[12px] text-ink-2 tabular-nums">
                            {a.question_count}
                          </td>
                          <td className="py-2.5 px-3 text-right hidden sm:table-cell font-mono text-[12px] text-ink-3 tabular-nums">
                            {a.duration_minutes}m
                          </td>
                          <td className="py-2.5 px-3 text-right hidden lg:table-cell font-mono text-[12px] tabular-nums">
                            {a.best_score !== undefined ? (
                              <span className="text-ok">{a.best_score} / {a.max_score}</span>
                            ) : (
                              <span className="text-ink-4">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={loadingStart}
                                onClick={() => void startAssessment(a.id, 'practice')}
                              >
                                Practice
                              </Button>
                              <Button
                                variant="secondary"
                                size="xs"
                                disabled={loadingStart}
                                onClick={() => void startAssessment(a.id, 'exam')}
                              >
                                Exam
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-[12px] text-ink-3">
                  <span className="font-mono tabular-nums">
                    Page {page + 1} of {totalPages} · {totalAssessments} assessments
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={page === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={page + 1 >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'drills' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {tags.map((t) => (
                <div
                  key={t.name}
                  className="rounded-card border border-hair bg-panel p-4 flex flex-col justify-between hover:border-hair-strong transition-colors"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[13.5px] font-semibold text-ink">{t.name}</h3>
                      <span className="font-mono text-[11px] text-ink-3 tabular-nums">
                        {t.question_count} Qs
                      </span>
                    </div>
                    {t.description && (
                      <p className="mt-1.5 text-[12px] text-ink-3 line-clamp-2 leading-relaxed">
                        {t.description}
                      </p>
                    )}
                  </div>
                  <div className="mt-4 pt-3 border-t border-hair flex items-center justify-between">
                    <span className="font-mono text-[11px] text-ink-4 tabular-nums">
                      {t.assessment_count} sets
                    </span>
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={loadingStart}
                      onClick={() => void startTopicDrill(t.name)}
                    >
                      <Play className="w-3 h-3" />
                      Start {drillCount} Qs
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'attempts' && (
            attempts.length === 0 ? (
              <EmptyState
                icon={<History className="w-5 h-5" />}
                title="No MCQ attempts yet"
                description="Complete a practice drill or timed assessment to track your accuracy over time."
              />
            ) : (
              <div className="rounded-card border border-hair bg-panel overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-hair text-[11px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      <th className="py-2.5 px-4">Title</th>
                      <th className="py-2.5 px-3">Mode</th>
                      <th className="py-2.5 px-3 text-right">Score</th>
                      <th className="py-2.5 px-3 text-right">Accuracy</th>
                      <th className="py-2.5 px-3 text-right hidden sm:table-cell">Duration</th>
                      <th className="py-2.5 px-4 text-right">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hair">
                    {attempts.map((att, i) => {
                      const acc = att.total_questions > 0
                        ? Math.round((att.correct_count / att.total_questions) * 100)
                        : 0;
                      return (
                        <tr key={att.id || i} className="hover:bg-card-hover transition-colors">
                          <td className="py-2.5 px-4">
                            <div className="text-[13px] font-medium text-ink">{att.title}</div>
                            <div className="text-[11px] text-ink-3">{att.tag}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-ink-3 capitalize">{att.mode}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-[12px] text-ink tabular-nums">
                            {att.score} / {att.max_score}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-mono text-[12px] tabular-nums ${acc >= 70 ? 'text-ok' : acc >= 45 ? 'text-warn' : 'text-bad'}`}>
                            {acc}%
                          </td>
                          <td className="py-2.5 px-3 text-right hidden sm:table-cell font-mono text-[12px] text-ink-3 tabular-nums">
                            {formatClock(att.duration_seconds)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-[11px] text-ink-3">
                            {att.created_at ? relativeTime(att.created_at) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
