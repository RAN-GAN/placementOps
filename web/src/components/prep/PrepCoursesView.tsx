import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PrepChapter,
  PrepChapterQuiz,
  PrepCourse,
  PrepLesson,
  PrepProject,
  PrepUserProgress,
} from '../../types';
import {
  fetchPrepChapterQuiz,
  fetchPrepCourseDetail,
  fetchPrepCourses,
  fetchPrepLesson,
  savePrepLessonProgress,
} from '../../lib/api';
import { Markdown } from '../../lib/markdown';
import {
  BottomSheet,
  Button,
  EmptyState,
  SearchInput,
  SkeletonBar,
  useToast,
} from '../../ui';
import { SafeHtml } from './SafeHtml';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  FolderKanban,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  XCircle,
} from 'lucide-react';

interface PrepCoursesViewProps {
  requestedSlug?: string | null;
  requestedLessonId?: string | null;
  requestedMode?: string | null;
  userProgress?: PrepUserProgress;
  onSelectCourse?: (opts: { slug?: string | null; lessonId?: string | null; mode?: string | null }) => void;
  onClearRequest?: () => void;
}

const ConceptVisualSvg: React.FC<{ visual: any }> = ({ visual }) => {
  if (!visual || !Array.isArray(visual.nodes) || visual.nodes.length === 0) return null;
  const width = Number(visual.viewBoxWidth) || 720;
  const height = Number(visual.viewBoxHeight) || 240;
  const nodesMap = new Map<string, any>();
  for (const n of visual.nodes) {
    if (n?.id) nodesMap.set(String(n.id), n);
  }
  const edges = Array.isArray(visual.edges) ? visual.edges : [];
  const title = visual.title || 'Architecture Diagram';

  return (
    <div className="rounded-card border border-hair bg-panel p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-ink">{title}</span>
        {visual.calloutBadge && (
          <span className="rounded border border-hair bg-card px-2 py-0.5 font-mono text-[10.5px] text-ink-3">
            {visual.calloutBadge}
          </span>
        )}
      </div>
      <div className="overflow-x-auto">
        <svg
          role="img"
          aria-label={title}
          viewBox={`0 0 ${width} ${height}`}
          className="w-full max-w-full h-auto rounded-control bg-canvas border border-hair"
        >
          <defs>
            <marker id="prep-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text-4)" />
            </marker>
          </defs>
          {edges.map((e: any, idx: number) => {
            const from = nodesMap.get(String(e.from));
            const to = nodesMap.get(String(e.to));
            if (!from || !to) return null;
            return (
              <g key={idx}>
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke="var(--line-strong)"
                  strokeWidth="1.5"
                  markerEnd="url(#prep-arrow)"
                />
                {e.label && (
                  <text
                    x={(from.x + to.x) / 2}
                    y={(from.y + to.y) / 2 - 6}
                    textAnchor="middle"
                    fill="var(--text-3)"
                    fontSize="10"
                    fontFamily="Geist Mono, monospace"
                  >
                    {e.label}
                  </text>
                )}
              </g>
            );
          })}
          {visual.nodes.map((n: any) => {
            const state = String(n.state || 'default');
            const stroke =
              state === 'active' || state === 'highlight'
                ? 'var(--accent)'
                : state === 'found'
                  ? 'var(--ok)'
                  : 'var(--line-strong)';
            const fill = state === 'highlight' ? 'var(--info-bg)' : 'var(--card)';
            const labelLines = String(n.label || '').split('\n');
            const boxW = Math.min(180, Math.max(115, Math.max(...labelLines.map((l) => l.length)) * 7.2 + 24));
            const boxH = Math.max(40, labelLines.length * 16 + 18);

            return (
              <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
                <rect
                  x={-boxW / 2}
                  y={-boxH / 2}
                  width={boxW}
                  height={boxH}
                  rx="6"
                  fill={fill}
                  stroke={stroke}
                  strokeWidth="1.25"
                />
                {labelLines.map((line, lIdx) => (
                  <text
                    key={lIdx}
                    x={0}
                    y={(lIdx - (labelLines.length - 1) / 2) * 14 + 4}
                    textAnchor="middle"
                    fill="var(--text-1)"
                    fontSize="11"
                    fontFamily="Geist, sans-serif"
                  >
                    {line}
                  </text>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

const StepperBlock: React.FC<{ title?: string; steps: any[] }> = ({ title, steps }) => {
  const [idx, setIdx] = useState(0);
  useEffect(() => setIdx(0), [steps]);
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const cur = steps[Math.min(idx, steps.length - 1)];

  return (
    <div className="rounded-card border border-hair bg-panel p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[12.5px] font-semibold text-ink">{title || cur.title || 'Step-by-Step Walkthrough'}</div>
          {cur.title && title && <div className="text-[11.5px] text-ink-3 mt-0.5">{cur.title}</div>}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-ink-3 tabular-nums mr-1">
            {idx + 1} / {steps.length}
          </span>
          <Button
            variant="secondary"
            size="xs"
            aria-label="Previous step"
            disabled={idx === 0}
            onClick={() => setIdx((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="secondary"
            size="xs"
            aria-label="Next step"
            disabled={idx + 1 >= steps.length}
            onClick={() => setIdx((i) => Math.min(steps.length - 1, i + 1))}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {Array.isArray(cur.cells) && cur.cells.length > 0 && (
        <div className="space-y-1.5">
          {cur.cellsLabel && <div className="font-mono text-[10.5px] text-ink-4 uppercase">{cur.cellsLabel}</div>}
          <div className="flex flex-wrap gap-1.5">
            {cur.cells.map((c: any, cIdx: number) => {
              const st = String(c.state || 'default');
              const cls = st === 'active'
                ? 'border-info-line bg-info-bg text-info'
                : st === 'found'
                  ? 'border-ok-line bg-ok-bg text-ok'
                  : st === 'compare'
                    ? 'border-warn-line bg-warn-bg text-warn'
                    : 'border-hair bg-card text-ink-2';
              return (
                <div key={cIdx} className={`rounded-control border px-2.5 py-1.5 font-mono text-[11.5px] ${cls}`}>
                  {String(c.value ?? c)}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(cur.explanation || cur.description) && (
        <p className="text-[13px] text-ink-2 leading-relaxed">{cur.explanation || cur.description}</p>
      )}
    </div>
  );
};

const CodeSnippetBox: React.FC<{ title?: string; files?: Record<string, string>; singleCode?: string; langLabel?: string }> = ({
  title,
  files,
  singleCode,
  langLabel,
}) => {
  const { push } = useToast();
  const keys = useMemo(() => (files ? Object.keys(files).filter((k) => Boolean(files[k]?.trim())) : []), [files]);
  const [activeKey, setActiveKey] = useState(keys[0] || '');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setActiveKey(keys[0] || '');
  }, [keys]);

  const displayed = files ? (files[activeKey] || '') : (singleCode || '');
  if (!displayed.trim()) return null;

  const handleCopy = () => {
    void navigator.clipboard?.writeText(displayed);
    setCopied(true);
    push('Code copied.', 'info');
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="rounded-card border border-hair bg-panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-hair bg-card">
        <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar">
          {title && <span className="text-[12px] font-medium text-ink truncate shrink-0">{title}</span>}
          {keys.length > 0 && (
            <div role="tablist" aria-label={title || 'Language tabs'} className="flex items-center gap-1 ml-1">
              {keys.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={activeKey === k}
                  onClick={() => setActiveKey(k)}
                  className={`px-2 py-0.5 rounded font-mono text-[10.5px] transition-colors shrink-0 ${
                    activeKey === k ? 'bg-elevated text-ink border border-hair-strong' : 'text-ink-3 hover:text-ink'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
          )}
          {!keys.length && langLabel && (
            <span className="font-mono text-[10.5px] text-ink-3">{langLabel}</span>
          )}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code"
          className="grid h-7 w-7 place-items-center rounded text-ink-3 hover:text-ink hover:bg-card-hover shrink-0 transition-colors"
          title="Copy code"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      </div>
      <pre className="p-3.5 font-mono text-[12px] leading-relaxed text-ink-2 overflow-x-auto bg-canvas">
        <code>{displayed}</code>
      </pre>
    </div>
  );
};

export const PrepCoursesView: React.FC<PrepCoursesViewProps> = ({
  requestedSlug,
  requestedLessonId,
  requestedMode,
  userProgress,
  onSelectCourse,
  onClearRequest,
}) => {
  const { push } = useToast();

  const [courses, setCourses] = useState<PrepCourse[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [projects, setProjects] = useState<PrepProject[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>(requestedMode === 'projects' ? '__projects__' : 'ALL');
  const [searchQ, setSearchQ] = useState('');
  const [loading, setLoading] = useState(true);

  // Project reader
  const [activeProject, setActiveProject] = useState<PrepProject | null>(null);

  // Course reader
  const [activeCourse, setActiveCourse] = useState<PrepCourse | null>(null);
  const [chapters, setChapters] = useState<PrepChapter[]>([]);
  const [collapsedChapters, setCollapsedChapters] = useState<Record<string, boolean>>({});
  const [activeLesson, setActiveLesson] = useState<PrepLesson | null>(null);
  const [activeQuiz, setActiveQuiz] = useState<PrepChapterQuiz | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [tocOpen, setTocOpen] = useState(true);
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [showChallengeHint, setShowChallengeHint] = useState(false);
  const [brokenDiagramUrl, setBrokenDiagramUrl] = useState<string | null>(null);

  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const loadedCourseRef = useRef<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchPrepCourses({
        category: selectedCategory === 'ALL' || selectedCategory === '__projects__' ? '' : selectedCategory,
        q: searchQ.trim(),
      });
      setCourses(res.courses || []);
      if (res.categories?.length) setCategories(res.categories);
      if (res.projects?.length) setProjects(res.projects);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to load courses', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedCategory, searchQ, push]);

  useEffect(() => {
    const t = setTimeout(() => void loadCatalog(), 160);
    return () => clearTimeout(t);
  }, [loadCatalog]);

  useEffect(() => {
    if (requestedMode === 'projects') setSelectedCategory('__projects__');
  }, [requestedMode]);

  const openLesson = useCallback(async (lessonId: string, courseSlug?: string, syncUrl = true) => {
    try {
      const les = await fetchPrepLesson(lessonId);
      setActiveLesson(les);
      setActiveQuiz(null);
      setShowChallengeHint(false);
      setBrokenDiagramUrl(null);
      setMobileTocOpen(false);
      readerScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      const resolvedSlug = courseSlug || les.course_slug;
      if (resolvedSlug) {
        loadedCourseRef.current = `${resolvedSlug}:${lessonId}`;
      }
      if (syncUrl && resolvedSlug) {
        onSelectCourse?.({ slug: resolvedSlug, lessonId });
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not open lesson', 'error');
    }
  }, [push, onSelectCourse]);

  const openCourse = useCallback(async (slug: string, lessonId?: string | null, syncUrl = true) => {
    try {
      const detail = await fetchPrepCourseDetail(slug);
      setActiveCourse(detail.course);
      setChapters(detail.chapters || []);
      setCollapsedChapters({});
      const firstLessonId = lessonId
        || detail.chapters?.[0]?.lessons?.[0]?.id
        || null;
      if (firstLessonId) {
        await openLesson(firstLessonId, slug, syncUrl);
      } else {
        loadedCourseRef.current = `${slug}:`;
        if (syncUrl) onSelectCourse?.({ slug, lessonId: null });
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not load course', 'error');
    }
  }, [openLesson, push, onSelectCourse]);

  useEffect(() => {
    if (requestedSlug) {
      const targetKey = `${requestedSlug}:${requestedLessonId || ''}`;
      if (loadedCourseRef.current === targetKey || loadedCourseRef.current?.startsWith(`${requestedSlug}:`) && !requestedLessonId) {
        return;
      }
      void openCourse(requestedSlug, requestedLessonId, false);
      onClearRequest?.();
    } else if (!requestedSlug && loadedCourseRef.current !== null) {
      loadedCourseRef.current = null;
      setActiveCourse(null);
      setActiveLesson(null);
      setActiveQuiz(null);
    }
  }, [requestedSlug, requestedLessonId, openCourse, onClearRequest]);

  const openChapterQuiz = async (quizId: string) => {
    try {
      const qz = await fetchPrepChapterQuiz(quizId);
      setActiveQuiz(qz);
      setActiveLesson(null);
      setQuizAnswers({});
      setQuizSubmitted(false);
      setMobileTocOpen(false);
      readerScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not load quiz', 'error');
    }
  };

  const toggleLessonComplete = async (lesson: PrepLesson) => {
    const next = !lesson.completed;
    try {
      await savePrepLessonProgress(lesson.id, {
        course_slug: lesson.course_slug,
        completed: next,
        bookmarked: Boolean(lesson.bookmarked),
      });
      setActiveLesson((prev) => prev ? { ...prev, completed: next } : prev);
      setChapters((prev) =>
        prev.map((ch) => ({
          ...ch,
          lessons: ch.lessons?.map((l) => (l.id === lesson.id ? { ...l, completed: next } : l)),
        })),
      );
      void loadCatalog();
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not save progress', 'error');
    }
  };

  const flatLessons = useMemo(
    () => chapters.flatMap((ch) => ch.lessons || []),
    [chapters],
  );

  // Keyboard lesson navigation (`[` / `]`) inside Course Reader
  useEffect(() => {
    if (!activeCourse || !activeLesson) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;

      const idx = flatLessons.findIndex((l) => l.id === activeLesson.id);
      if (idx < 0) return;
      if (e.key === '[' && idx > 0) {
        e.preventDefault();
        void openLesson(flatLessons[idx - 1].id, activeCourse.slug);
      } else if (e.key === ']' && idx + 1 < flatLessons.length) {
        e.preventDefault();
        void openLesson(flatLessons[idx + 1].id, activeCourse.slug);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeCourse, activeLesson, flatLessons, openLesson]);

  // ── Project Detail View ─────────────────────────────────────────────────
  if (activeProject) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-canvas anim-apple-enter">
        <div className="h-11 flex-none flex items-center gap-3 px-5 border-b border-hair bg-panel/95 backdrop-blur-sm">
          <Button variant="ghost" size="sm" onClick={() => setActiveProject(null)}>
            <ArrowLeft className="w-3.5 h-3.5" />
            Projects
          </Button>
          <span className="h-3.5 w-px bg-hair" />
          <h2 className="text-[13px] font-semibold tracking-tight text-ink truncate">{activeProject.title}</h2>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-6">
          <div className="max-w-[740px] mx-auto space-y-5">
            {activeProject.short_desc_html && (
              <div className="rounded-card border border-hair-strong bg-card p-4">
                <SafeHtml html={activeProject.short_desc_html} />
              </div>
            )}
            <div className="rounded-card border border-hair bg-panel p-5">
              <SafeHtml html={activeProject.long_desc_html} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Course Reader ───────────────────────────────────────────────────────
  if (activeCourse) {
    const curLesIdx = activeLesson ? flatLessons.findIndex((l) => l.id === activeLesson.id) : -1;
    const prevLes = curLesIdx > 0 ? flatLessons[curLesIdx - 1] : null;
    const nextLes = curLesIdx >= 0 && curLesIdx + 1 < flatLessons.length ? flatLessons[curLesIdx + 1] : null;
    const c = activeLesson?.content || {};

    const renderTocContent = () => (
      <div className="space-y-3">
        {chapters.map((ch) => {
          const isCollapsed = Boolean(collapsedChapters[ch.id]);
          const doneCount = (ch.lessons || []).filter((l) => l.completed).length;
          const totalCount = (ch.lessons || []).length;

          return (
            <div key={ch.id} className="space-y-1">
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsedChapters((prev) => ({ ...prev, [ch.id]: !prev[ch.id] }))}
                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-control text-left hover:bg-card-hover transition-colors"
              >
                <span className="text-[11px] font-semibold text-ink-2 leading-snug">{ch.title}</span>
                <span className="inline-flex items-center gap-1 shrink-0 font-mono text-[10px] text-ink-4 tabular-nums">
                  <span>{doneCount}/{totalCount}</span>
                  <ChevronDown className={`w-3 h-3 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                </span>
              </button>

              {!isCollapsed && (
                <div className="space-y-0.5 pl-0.5">
                  {(ch.lessons || []).map((l) => {
                    const active = activeLesson?.id === l.id;
                    return (
                      <button
                        key={l.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => void openLesson(l.id, activeCourse.slug)}
                        className={`prep-touch-target w-full flex items-start gap-2 px-2 py-1.5 rounded-control text-left text-[12px] transition-colors ${
                          active ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:bg-card-hover hover:text-ink'
                        }`}
                      >
                        <span className="mt-0.5 shrink-0">
                          {l.completed ? (
                            <Check className="w-3.5 h-3.5 text-ok" />
                          ) : (
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-hair-strong mx-1 my-1" />
                          )}
                        </span>
                        <span className="flex-1 leading-snug">{l.title}</span>
                      </button>
                    );
                  })}
                  {ch.quiz && (
                    <button
                      type="button"
                      onClick={() => void openChapterQuiz(ch.quiz!.id)}
                      className={`prep-touch-target w-full flex items-center gap-2 px-2 py-1.5 rounded-control text-left text-[11.5px] transition-colors ${
                        activeQuiz?.id === ch.quiz.id
                          ? 'bg-info-bg text-info border border-info-line font-medium'
                          : 'text-info hover:bg-card-hover'
                      }`}
                    >
                      <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Chapter Quiz ({ch.quiz.question_count})</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );

    return (
      <div className="flex-1 min-h-0 flex flex-col bg-canvas anim-apple-enter">
        <div className="h-11 flex-none flex items-center justify-between gap-3 px-4 border-b border-hair bg-panel/95 backdrop-blur-sm">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                loadedCourseRef.current = null;
                setActiveCourse(null);
                setActiveLesson(null);
                setActiveQuiz(null);
                onSelectCourse?.({ slug: null, lessonId: null });
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Courses</span>
            </Button>
            <span className="h-3.5 w-px bg-hair" />
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setTocOpen((v) => !v)}
              aria-label={tocOpen ? 'Hide table of contents' : 'Show table of contents'}
              aria-pressed={tocOpen}
              title="Toggle table of contents"
              className="hidden md:inline-flex"
            >
              {tocOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setMobileTocOpen(true)}
              aria-label="Open chapters and lessons"
              title="Chapters"
              className="md:hidden"
            >
              <PanelLeftOpen className="w-3.5 h-3.5" />
            </Button>
            <h2 className="text-[13px] font-semibold tracking-tight text-ink truncate">{activeCourse.title}</h2>
          </div>

          {activeLesson && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="hidden sm:inline font-mono text-[11px] text-ink-3 tabular-nums">
                {activeLesson.read_time_minutes} min read
              </span>
              <Button
                variant={activeLesson.completed ? 'secondary' : 'primary'}
                size="sm"
                onClick={() => void toggleLessonComplete(activeLesson)}
              >
                <CheckCircle2 className={`w-3.5 h-3.5 ${activeLesson.completed ? 'text-ok' : ''}`} />
                <span>{activeLesson.completed ? 'Completed' : 'Mark Complete'}</span>
              </Button>
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 flex overflow-hidden">
          {tocOpen && (
            <aside className="hidden md:flex w-[276px] shrink-0 flex-col border-r border-hair bg-panel overflow-y-auto p-3">
              {renderTocContent()}
            </aside>
          )}

          {/* Center Reading / Quiz Canvas */}
          <div ref={readerScrollRef} className="flex-1 min-w-0 overflow-y-auto px-5 sm:px-8 py-7">
            {activeQuiz ? (
              <div className="max-w-[720px] mx-auto space-y-6 anim-apple-enter">
                <div className="border-b border-hair pb-4">
                  <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-ink-3">
                    {activeQuiz.chapter_title}
                  </div>
                  <h1 className="mt-1 text-[20px] font-semibold tracking-tight text-ink">{activeQuiz.title}</h1>
                  {activeQuiz.subtitle && <p className="mt-1 text-[13px] text-ink-2">{activeQuiz.subtitle}</p>}
                </div>

                {quizSubmitted && (() => {
                  const qs = activeQuiz.questions || [];
                  const right = qs.filter((q: any, idx: number) => quizAnswers[idx] === q.correctOptionIndex).length;
                  const pct = qs.length ? Math.round((right / qs.length) * 100) : 0;
                  const passed = pct >= (activeQuiz.passing_score_pct || 70);
                  return (
                    <div className={`rounded-card border p-4 flex items-center justify-between ${
                      passed ? 'border-ok-line bg-ok-bg text-ok' : 'border-warn-line bg-warn-bg text-warn'
                    }`}>
                      <span className="text-[13px] font-medium">
                        Score: {right} / {qs.length} ({pct}%) — {passed ? 'Passed' : `Target ${activeQuiz.passing_score_pct}%`}
                      </span>
                      <Button variant="secondary" size="xs" onClick={() => { setQuizAnswers({}); setQuizSubmitted(false); }}>
                        Retake
                      </Button>
                    </div>
                  );
                })()}

                <div className="space-y-4">
                  {(activeQuiz.questions || []).map((q: any, qIdx: number) => {
                    const chosen = quizAnswers[qIdx];
                    const corr = q.correctOptionIndex;
                    return (
                      <div key={q.id || qIdx} className="rounded-card border border-hair bg-panel p-4 space-y-3">
                        <div className="flex items-center justify-between text-[11px] font-mono text-ink-3">
                          <span>Question {qIdx + 1}</span>
                          {q.topicTag && <span>{q.topicTag}</span>}
                        </div>
                        <div className="text-[13.5px] font-medium text-ink leading-relaxed">{q.question}</div>
                        <div role="radiogroup" aria-label={`Question ${qIdx + 1} options`} className="space-y-1.5">
                          {(q.options || []).map((opt: string, oIdx: number) => {
                            const selected = chosen === oIdx;
                            let cls = 'border-hair bg-card text-ink-2 hover:border-hair-strong';
                            if (quizSubmitted) {
                              if (oIdx === corr) cls = 'border-ok-line bg-ok-bg text-ink';
                              else if (selected && oIdx !== corr) cls = 'border-bad-line bg-bad-bg text-bad';
                            } else if (selected) {
                              cls = 'border-ink-2 bg-elevated text-ink';
                            }
                            return (
                              <button
                                key={oIdx}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                disabled={quizSubmitted}
                                onClick={() => setQuizAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))}
                                className={`w-full flex items-start gap-2.5 rounded-control border px-3 py-2 text-left text-[12.5px] transition-colors ${cls}`}
                              >
                                <span className="font-mono text-[11px] text-ink-3 mt-0.5">{String.fromCharCode(65 + oIdx)}</span>
                                <span className="flex-1">{opt}</span>
                                {quizSubmitted && oIdx === corr && <Check className="w-3.5 h-3.5 text-ok shrink-0 mt-0.5" />}
                                {quizSubmitted && selected && oIdx !== corr && <XCircle className="w-3.5 h-3.5 text-bad shrink-0 mt-0.5" />}
                              </button>
                            );
                          })}
                        </div>
                        {quizSubmitted && q.explanation && (
                          <div className="rounded-control border border-hair bg-canvas px-3 py-2 text-[12px] text-ink-2">
                            {q.explanation}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {!quizSubmitted && (
                  <div className="pt-2 flex justify-end">
                    <Button variant="primary" size="md" onClick={() => setQuizSubmitted(true)}>
                      Submit Quiz
                    </Button>
                  </div>
                )}
              </div>
            ) : activeLesson ? (
              <article key={activeLesson.id} className="max-w-[740px] mx-auto space-y-6 pb-10 anim-apple-enter">
                <header className="border-b border-hair pb-5 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-ink-3">
                    <span>{activeLesson.chapter_title}</span>
                    {activeLesson.pattern_tag && (
                      <>
                        <span>·</span>
                        <span className="text-info">{activeLesson.pattern_tag}</span>
                      </>
                    )}
                  </div>
                  <h1 className="text-[20px] font-semibold tracking-tight text-ink">{activeLesson.title}</h1>
                  {activeLesson.subtitle && (
                    <p className="text-[14px] leading-relaxed text-ink-2">{activeLesson.subtitle}</p>
                  )}
                  {activeLesson.asked_at?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-ink-4">Asked at:</span>
                      {activeLesson.asked_at.map((co) => (
                        <span key={co} className="rounded border border-hair bg-panel px-2 py-0.5 text-[11px] text-ink-2">
                          {co}
                        </span>
                      ))}
                    </div>
                  )}
                </header>

                {c.inShortSummary && (
                  <div className="rounded-card border border-hair-strong bg-card p-4 space-y-1.5">
                    <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3">In Short</div>
                    <Markdown content={String(c.inShortSummary)} />
                  </div>
                )}

                {Array.isArray(c.whatYouWillLearn) && c.whatYouWillLearn.length > 0 && (
                  <div className="rounded-card border border-hair bg-panel p-4 space-y-2">
                    <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3">What You Will Learn</div>
                    <ul className="list-disc pl-5 space-y-1 text-[13.5px] leading-relaxed text-ink-2">
                      {c.whatYouWillLearn.map((item: string, idx: number) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {Array.isArray(c.hookParagraphs) && c.hookParagraphs.length > 0 && (
                  <div className="space-y-3">
                    {c.hookParagraphs.map((p: string, idx: number) => (
                      <Markdown key={idx} content={p} />
                    ))}
                  </div>
                )}

                {c.conceptDiagram?.imageUrl && brokenDiagramUrl !== c.conceptDiagram.imageUrl && (
                  <figure className="rounded-card border border-hair bg-panel p-4 space-y-2">
                    {c.conceptDiagram.title && (
                      <div className="text-[12.5px] font-semibold text-ink">{c.conceptDiagram.title}</div>
                    )}
                    <div className="rounded-control bg-canvas border border-hair p-3 flex justify-center">
                      <img
                        src={c.conceptDiagram.imageUrl}
                        alt={c.conceptDiagram.altText || c.conceptDiagram.title || 'Diagram'}
                        className="max-w-full h-auto"
                        loading="lazy"
                        onError={() => setBrokenDiagramUrl(c.conceptDiagram.imageUrl)}
                      />
                    </div>
                    {c.conceptDiagram.caption && (
                      <figcaption className="text-[12px] text-ink-3 leading-relaxed">{c.conceptDiagram.caption}</figcaption>
                    )}
                  </figure>
                )}

                {c.coreConceptVisual && <ConceptVisualSvg visual={c.coreConceptVisual} />}

                {c.coreVisuals && typeof c.coreVisuals === 'object' && !Array.isArray(c.coreVisuals) && (
                  <div className="space-y-4">
                    {Object.values(c.coreVisuals).map((v: any, idx: number) => (
                      <ConceptVisualSvg key={idx} visual={v} />
                    ))}
                  </div>
                )}

                {(c.coreSectionTitle || c.coreSectionLead || (Array.isArray(c.coreParagraphs) && c.coreParagraphs.length > 0)) && (
                  <section className="space-y-3">
                    {c.coreSectionTitle && (
                      <h2 className="text-[15.5px] font-semibold tracking-tight text-ink">{c.coreSectionTitle}</h2>
                    )}
                    {c.coreSectionLead && <Markdown content={String(c.coreSectionLead)} />}
                    {Array.isArray(c.coreParagraphs) && c.coreParagraphs.map((p: string, idx: number) => (
                      <Markdown key={idx} content={p} />
                    ))}
                  </section>
                )}

                {Array.isArray(c.sections) && c.sections.map((sec: any, idx: number) => (
                  <section key={sec.id || idx} className="space-y-2.5">
                    {sec.title && <h2 className="text-[15.5px] font-semibold tracking-tight text-ink">{sec.title}</h2>}
                    {sec.content && <Markdown content={String(sec.content)} />}
                  </section>
                ))}

                {Array.isArray(c.dryRunSteps) && c.dryRunSteps.length > 0 && (
                  <StepperBlock title="Dry Run" steps={c.dryRunSteps} />
                )}

                {Array.isArray(c.animationSteps) && c.animationSteps.length > 0 && (
                  <StepperBlock title={c.animationTitle || 'Animation Walkthrough'} steps={c.animationSteps} />
                )}

                {(c.deepDiveTitle || (Array.isArray(c.deepDiveParagraphs) && c.deepDiveParagraphs.length > 0)) && (
                  <section className="space-y-3">
                    {c.deepDiveTitle && (
                      <h2 className="text-[15.5px] font-semibold tracking-tight text-ink">{c.deepDiveTitle}</h2>
                    )}
                    {Array.isArray(c.deepDiveParagraphs) && c.deepDiveParagraphs.map((p: string, idx: number) => (
                      <Markdown key={idx} content={p} />
                    ))}
                  </section>
                )}

                {Array.isArray(c.comparisonTable) && c.comparisonTable.length > 0 && (
                  <div className="rounded-card border border-hair bg-panel overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12px]">
                      <thead>
                        <tr className="border-b border-hair text-[11px] font-medium text-ink-3">
                          {Object.keys(c.comparisonTable[0]).map((h) => (
                            <th key={h} className="py-2 px-3 capitalize">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-hair">
                        {c.comparisonTable.map((row: any, rIdx: number) => (
                          <tr key={rIdx}>
                            {Object.keys(c.comparisonTable[0]).map((h) => (
                              <td key={h} className="py-2 px-3 text-ink-2 align-top">{String(row[h] ?? '')}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {c.codePlayground && (
                  <CodeSnippetBox
                    title={c.codePlayground.title || 'Code Example'}
                    files={
                      Object.fromEntries(
                        Object.entries(c.codePlayground).filter(([k, v]) => k !== 'title' && typeof v === 'string'),
                      ) as Record<string, string>
                    }
                  />
                )}

                {c.multiLangCode && typeof c.multiLangCode === 'object' && (
                  <CodeSnippetBox title="Multi-Language Implementation" files={c.multiLangCode} />
                )}

                {c.webPlayground?.files && (
                  <CodeSnippetBox title={c.webPlayground.title || 'Web Playground'} files={c.webPlayground.files} />
                )}

                {c.lldSandbox?.files && (
                  <CodeSnippetBox title={c.lldSandbox.title || 'LLD Blueprint'} files={c.lldSandbox.files} />
                )}

                {(c.challenge || c.webChallenge) && (() => {
                  const ch = c.challenge || c.webChallenge;
                  return (
                    <div className="rounded-card border border-info-line bg-info-bg/40 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-ink">
                          Practice Challenge: {ch.title || 'Apply What You Learned'}
                        </span>
                        {ch.difficulty && (
                          <span className="font-mono text-[11px] text-info">{ch.difficulty}</span>
                        )}
                      </div>
                      {ch.problemStatement && <Markdown content={String(ch.problemStatement)} />}
                      {ch.bugDescription && <p className="text-[12.5px] text-ink-2">{ch.bugDescription}</p>}
                      {ch.hint && (
                        <div>
                          <Button variant="ghost" size="xs" onClick={() => setShowChallengeHint((v) => !v)}>
                            {showChallengeHint ? 'Hide Hint' : 'Show Hint'}
                          </Button>
                          {showChallengeHint && (
                            <div className="mt-2 rounded-control border border-hair bg-canvas p-3 text-[12px] text-ink-2">
                              {ch.hint}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {Array.isArray(c.keyTakeaways) && c.keyTakeaways.length > 0 && (
                  <div className="rounded-card border border-hair-strong bg-card p-4 space-y-2">
                    <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3">Key Takeaways</div>
                    <ul className="list-disc pl-5 space-y-1 text-[13.5px] leading-relaxed text-ink-2">
                      {c.keyTakeaways.map((t: string, idx: number) => (
                        <li key={idx}>{t}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <footer className="pt-6 border-t border-hair flex items-center justify-between gap-2">
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={!prevLes}
                    title="Previous lesson ([)"
                    onClick={() => prevLes && void openLesson(prevLes.id, activeCourse.slug)}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Previous Lesson
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    disabled={!nextLes}
                    title="Next lesson (])"
                    onClick={() => nextLes && void openLesson(nextLes.id, activeCourse.slug)}
                  >
                    Next Lesson
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </footer>
              </article>
            ) : null}
          </div>
        </div>

        {/* Mobile Table of Contents Sheet */}
        <BottomSheet
          open={mobileTocOpen}
          onClose={() => setMobileTocOpen(false)}
          ariaLabel="Course chapters and lessons"
          wrapperClassName="md:hidden"
          panelClassName="rounded-t-sheet border-t border-hair-strong bg-panel p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] max-h-[78vh] flex flex-col"
        >
          <div className="flex items-center justify-between pb-2.5 mb-2 border-b border-hair">
            <span className="text-[13px] font-semibold text-ink truncate">{activeCourse.title}</span>
            <Button variant="ghost" size="sm" iconOnly aria-label="Close chapters" onClick={() => setMobileTocOpen(false)}>
              <X className="w-4 h-4" />
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto">
            {renderTocContent()}
          </div>
        </BottomSheet>
      </div>
    );
  }

  // ── Courses & Projects Catalog ──────────────────────────────────────────
  const showProjects = selectedCategory === '__projects__';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-canvas">
      <div className="flex-none border-b border-hair bg-panel px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 overflow-x-auto no-scrollbar max-w-full">
          <div role="tablist" aria-label="Course categories" className="inline-flex items-center rounded-control border border-hair bg-canvas p-0.5 gap-0.5">
            <button
              type="button"
              role="tab"
              aria-selected={selectedCategory === 'ALL'}
              onClick={() => setSelectedCategory('ALL')}
              className={`h-7 px-3 rounded-[5px] text-[12px] whitespace-nowrap transition-all duration-150 ${
                selectedCategory === 'ALL'
                  ? 'bg-elevated text-ink font-medium shadow-[0_1px_2px_rgba(0,0,0,0.45)]'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              All ({courses.length})
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={selectedCategory === cat}
                onClick={() => setSelectedCategory(cat)}
                className={`h-7 px-3 rounded-[5px] text-[12px] whitespace-nowrap transition-all duration-150 ${
                  selectedCategory === cat
                    ? 'bg-elevated text-ink font-medium shadow-[0_1px_2px_rgba(0,0,0,0.45)]'
                    : 'text-ink-3 hover:text-ink'
                }`}
              >
                {cat}
              </button>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={showProjects}
              onClick={() => setSelectedCategory('__projects__')}
              className={`h-7 px-3 rounded-[5px] text-[12px] whitespace-nowrap inline-flex items-center gap-1.5 transition-all duration-150 ${
                showProjects
                  ? 'bg-elevated text-ink font-medium shadow-[0_1px_2px_rgba(0,0,0,0.45)]'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              <FolderKanban className="w-3.5 h-3.5" />
              Projects ({projects.length})
            </button>
          </div>

          {userProgress && userProgress.lessons_completed > 0 && (
            <span className="hidden xl:inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-3 tabular-nums border-l border-hair pl-3 shrink-0">
              <span className="text-ok">{userProgress.lessons_completed}</span> lessons done
            </span>
          )}
        </div>

        {!showProjects && (
          <SearchInput
            value={searchQ}
            onChange={setSearchQ}
            placeholder="Search courses…"
            enableSlashShortcut
            inputClassName="w-[220px]"
          />
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-[1120px] mx-auto anim-apple-enter">
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {Array.from({ length: 6 }).map((_, i) => <SkeletonBar key={i} className="h-40 rounded-card" />)}
            </div>
          ) : showProjects ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActiveProject(p)}
                  className="text-left rounded-card border border-hair bg-panel p-4 hover:border-hair-strong hover:bg-card-hover transition-colors flex flex-col justify-between"
                >
                  <div>
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Project Brief</div>
                    <h3 className="mt-1 text-[14px] font-semibold text-ink">{p.title}</h3>
                    <div className="mt-2 line-clamp-3">
                      <SafeHtml html={p.short_desc_html} className="text-[12px] text-ink-3" />
                    </div>
                  </div>
                  <div className="mt-4 pt-3 border-t border-hair flex items-center justify-between text-[11.5px] text-ink-2">
                    <span>View specification</span>
                    <ArrowRight className="w-3.5 h-3.5 text-ink-3" />
                  </div>
                </button>
              ))}
            </div>
          ) : courses.length === 0 ? (
            <EmptyState icon={<BookOpen className="w-5 h-5" />} title="No matching courses" description="Try clearing your filter or search query." />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {courses.map((course) => {
                const pct = course.total_lessons > 0
                  ? Math.round(((course.completed_count || 0) / course.total_lessons) * 100)
                  : 0;
                return (
                  <button
                    key={course.slug}
                    type="button"
                    onClick={() => void openCourse(course.slug)}
                    className="text-left rounded-card border border-hair bg-panel p-4 hover:border-hair-strong hover:bg-card-hover transition-colors flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-ink-3">
                        <span>{course.category}</span>
                        {course.estimated_hours > 0 && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" />
                            {course.estimated_hours}h
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1.5 text-[14px] font-semibold text-ink leading-snug">{course.title}</h3>
                      {course.subtitle && (
                        <p className="mt-1.5 text-[12px] text-ink-3 line-clamp-2 leading-relaxed">{course.subtitle}</p>
                      )}
                    </div>

                    <div className="mt-4 pt-3 border-t border-hair space-y-2">
                      <div className="flex items-center justify-between font-mono text-[11px] text-ink-3 tabular-nums">
                        <span>{course.total_chapters} ch · {course.total_lessons} lessons</span>
                        <span className={pct === 100 ? 'text-ok' : ''}>{pct}%</span>
                      </div>
                      <div className="h-1 w-full rounded-full bg-canvas overflow-hidden">
                        <div
                          className={`h-full w-full origin-left transition-transform duration-300 ${pct === 100 ? 'bg-ok' : 'bg-ink-2'}`}
                          style={{ transform: `scaleX(${Math.max(0, Math.min(1, pct / 100))})` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
