import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  InterviewStatus,
  MemoryStats,
  ModuleProgressSummary,
  Placement,
  PracticeActivity,
  PracticeBrief,
  PracticeModuleID,
  PracticeModuleMeta,
  PracticeSession,
} from '../../types';
import {
  deletePracticeSession,
  evaluatePracticeSession,
  extractMemoriesFromSession,
  fetchPracticeModules,
  fetchPracticeSession,
  fetchPracticeSessions,
  generatePracticeBriefs,
} from '../../lib/api';
import { relativeTime } from '../../lib/format';
import {
  Banner, Button, ConfirmDialog, EmptyState, rowMotionClass, Select, SkeletonBar, useAnimatedRows, useAsyncAction, useToast,
} from '../../ui';
import { VoicePracticeWorkspace } from './VoicePracticeWorkspace';
import { ScenarioWorkspace } from './ScenarioWorkspace';
import { WritingLabWorkspace } from './WritingLabWorkspace';
import { PracticeResultView } from './PracticeResultView';
import { MemoryPanel } from '../memory/MemoryPanel';
import {
  ArrowLeft, ArrowRight, Brain, CheckCircle2, ChevronDown, ChevronUp, History, Loader2, RefreshCw, Sparkles, Trash2,
} from 'lucide-react';

interface Props {
  placements: Placement[];
  requestedModuleId?: PracticeModuleID | null;
  requestedDriveId?: number | null;
  onSelectModule?: (moduleId: PracticeModuleID | null) => void;
}

type SoftSkillsTab = 'studio' | 'history' | 'memory';
type PracticeMode = 'voice' | 'text' | 'writing';
type CategoryFilter = 'all' | PracticeModuleMeta['category'];

const CATEGORY_LABELS: Record<PracticeModuleMeta['category'], string> = {
  spoken: 'Spoken',
  interpersonal: 'Interpersonal',
  reasoning: 'Reasoning',
  written: 'Written',
};

const CATEGORY_FILTERS: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'spoken', label: 'Spoken' },
  { id: 'interpersonal', label: 'Interpersonal' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'written', label: 'Written' },
];

const MODE_LABELS: Record<PracticeMode, string> = {
  voice: 'Voice',
  text: 'Scenario',
  writing: 'Writing Lab',
};

const DIFFICULTIES = ['Foundation', 'Standard', 'Challenging'];

function scorePillClass(score: number): string {
  if (score >= 80) return 'border-ok-line bg-ok-bg text-ok';
  if (score >= 60) return 'border-info-line bg-info-bg text-info';
  if (score >= 40) return 'border-warn-line bg-warn-bg text-warn';
  return 'border-bad-line bg-bad-bg text-bad';
}

export const SoftSkillsView: React.FC<Props> = ({
  placements,
  requestedModuleId,
  requestedDriveId,
  onSelectModule,
}) => {
  const { push } = useToast();

  const [tab, setTab] = useState<SoftSkillsTab>('studio');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [modules, setModules] = useState<PracticeModuleMeta[]>([]);
  const [stats, setStats] = useState<Partial<Record<PracticeModuleID, ModuleProgressSummary>>>({});
  const [voiceStatus, setVoiceStatus] = useState<InterviewStatus | null>(null);
  const [agentAvailable, setAgentAvailable] = useState<boolean>(true);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [selectedModuleId, setSelectedModuleId] = useState<PracticeModuleID | null>(requestedModuleId ?? null);
  const [selectedActivityId, setSelectedActivityId] = useState<string>('');
  const [selectedMode, setSelectedMode] = useState<PracticeMode>('voice');
  const [difficulty, setDifficulty] = useState<string>('Standard');
  const [placementId, setPlacementId] = useState<number | undefined>(requestedDriveId ?? undefined);
  const [topic, setTopic] = useState<string>('');
  const [customContext, setCustomContext] = useState<string>('');
  const [showBrief, setShowBrief] = useState<boolean>(false);
  const [includeMemory, setIncludeMemory] = useState<boolean>(true);
  const [memoryStats, setMemoryStats] = useState<MemoryStats | null>(null);
  const [extractingMemories, setExtractingMemories] = useState<boolean>(false);
  const [sessionActive, setSessionActive] = useState<boolean>(false);
  const [briefs, setBriefs] = useState<PracticeBrief[]>([]);
  const [selectedBriefIdx, setSelectedBriefIdx] = useState<number>(0);
  const [loadingBriefs, setLoadingBriefs] = useState<boolean>(false);
  const [briefError, setBriefError] = useState<string>('');

  // History state
  const [historyFilter, setHistoryFilter] = useState<string>('all');
  const [historySessions, setHistorySessions] = useState<PracticeSession[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [activeHistorySession, setActiveHistorySession] = useState<PracticeSession | null>(null);
  const [loadingSessionDetail, setLoadingSessionDetail] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PracticeSession | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const data = await fetchPracticeModules();
      setModules(data.modules || []);
      setStats(data.stats || {});
      setVoiceStatus(data.voice_status || null);
      setAgentAvailable(data.agent_available ?? true);
      if (data.memory_stats) setMemoryStats(data.memory_stats);
      setCatalogError('');
    } catch (e: unknown) {
      setCatalogError(e instanceof Error ? e.message : 'Failed to load practice modules');
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  const loadHistory = useCallback(async (moduleFilter: string) => {
    setLoadingHistory(true);
    try {
      const rows = await fetchPracticeSessions(
        moduleFilter === 'all' ? undefined : moduleFilter,
        undefined,
        60,
      );
      setHistorySessions(rows || []);
      setSelectedHistoryId((prev) => {
        if (prev && rows.some((r) => r.id === prev)) return prev;
        return rows.length > 0 ? rows[0].id : null;
      });
    } catch (e: unknown) {
      push(e instanceof Error ? e.message : 'Could not load history', 'error');
    } finally {
      setLoadingHistory(false);
    }
  }, [push]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (requestedModuleId !== undefined) {
      setSelectedModuleId(requestedModuleId);
      setSessionActive(false);
      if (requestedModuleId) setTab('studio');
    }
  }, [requestedModuleId]);

  useEffect(() => {
    if (requestedDriveId) {
      setPlacementId(requestedDriveId);
    }
  }, [requestedDriveId]);

  useEffect(() => {
    if (tab === 'history') {
      void loadHistory(historyFilter);
    }
  }, [tab, historyFilter, loadHistory]);

  useEffect(() => {
    if (tab !== 'history' || !selectedHistoryId) {
      setActiveHistorySession(null);
      return;
    }
    let cancelled = false;
    setLoadingSessionDetail(true);
    fetchPracticeSession(selectedHistoryId)
      .then((sess) => {
        if (!cancelled) setActiveHistorySession(sess);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          push(e instanceof Error ? e.message : 'Failed to load session', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSessionDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, selectedHistoryId, push]);

  const selectedModule = useMemo(
    () => modules.find((m) => m.id === selectedModuleId) ?? null,
    [modules, selectedModuleId],
  );

  const visibleModules = useMemo(
    () => (categoryFilter === 'all' ? modules : modules.filter((m) => m.category === categoryFilter)),
    [modules, categoryFilter],
  );

  useEffect(() => {
    if (!selectedModule) return;
    const firstAct = selectedModule.activities[0];
    setSelectedActivityId(firstAct?.id || '');
    setSelectedMode(firstAct?.default_mode || selectedModule.default_mode);
    setTopic('');
    setCustomContext('');
    setShowBrief(false);
    setSessionActive(false);
    setBriefs([]);
    setSelectedBriefIdx(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedModule?.id]);

  const selectedActivity: PracticeActivity | null = useMemo(() => {
    if (!selectedModule) return null;
    return (
      selectedModule.activities.find((a) => a.id === selectedActivityId) ??
      selectedModule.activities[0] ??
      null
    );
  }, [selectedModule, selectedActivityId]);

  const handleSelectActivity = (actId: string) => {
    setSelectedActivityId(actId);
    const act = selectedModule?.activities.find((a) => a.id === actId);
    if (act) {
      setSelectedMode(act.default_mode || selectedModule?.default_mode || 'text');
    }
    setTopic('');
  };

  const openModule = (modId: PracticeModuleID | null) => {
    setSelectedModuleId(modId);
    setTopic('');
    setSessionActive(false);
    setTab('studio');
    onSelectModule?.(modId);
  };

  const handleSessionCompleted = useCallback(() => {
    void loadCatalog();
    if (tab === 'history') {
      void loadHistory(historyFilter);
    }
  }, [loadCatalog, loadHistory, historyFilter, tab]);

  const retryEvaluate = useAsyncAction(async () => {
    if (!activeHistorySession) return;
    const updated = await evaluatePracticeSession(activeHistorySession.id, {
      submission_text: activeHistorySession.submission_text || undefined,
      tone: activeHistorySession.tone || undefined,
      duration_seconds: activeHistorySession.duration_seconds || undefined,
    });
    setActiveHistorySession(updated);
    setHistorySessions((prev) =>
      prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
    );
    void loadCatalog();
  });

  const confirmDeleteSession = async () => {
    if (!pendingDelete) return;
    const id = pendingDelete.id;
    const prevSessions = historySessions;
    const prevSelectedId = selectedHistoryId;
    const prevActiveSession = activeHistorySession;
    setPendingDelete(null);
    setHistorySessions((prev) => prev.filter((s) => s.id !== id));
    if (selectedHistoryId === id) {
      setSelectedHistoryId(null);
      setActiveHistorySession(null);
    }
    try {
      await deletePracticeSession(id);
      void loadCatalog();
      push('Session deleted', 'success');
    } catch (e: unknown) {
      setHistorySessions(prevSessions);
      setSelectedHistoryId(prevSelectedId);
      setActiveHistorySession(prevActiveSession);
      push(e instanceof Error ? e.message : 'Delete failed', 'error');
    }
  };

  const animatedHistorySessions = useAnimatedRows(historySessions, (s) => s.id, {
    isLoading: loadingHistory,
    resetKey: historyFilter,
  });

  const readiness = useMemo(() => {
    let totalSessions = 0;
    let evaluatedTotal = 0;
    let weightedSum = 0;
    let strongest: { title: string; score: number } | null = null;
    let weakest: { title: string; score: number } | null = null;
    let firstUnpracticed: string | null = null;

    for (const mod of modules) {
      const st = stats[mod.id];
      if (!st || st.total_sessions === 0) {
        if (!firstUnpracticed) firstUnpracticed = mod.title;
        continue;
      }
      totalSessions += st.total_sessions;
      if (st.evaluated_count > 0) {
        evaluatedTotal += st.evaluated_count;
        weightedSum += st.avg_score * st.evaluated_count;
        if (!strongest || st.avg_score > strongest.score) {
          strongest = { title: mod.title, score: st.avg_score };
        }
        if (!weakest || st.avg_score < weakest.score) {
          weakest = { title: mod.title, score: st.avg_score };
        }
      }
    }

    const avgScore = evaluatedTotal > 0 ? Math.round(weightedSum / evaluatedTotal) : null;
    const focusArea =
      weakest && strongest && weakest.title !== strongest.title
        ? `${weakest.title} (${Math.round(weakest.score)})`
        : firstUnpracticed
          ? firstUnpracticed
          : weakest
            ? `${weakest.title} (${Math.round(weakest.score)})`
            : '—';

    return {
      totalSessions,
      avgScore,
      strongestLabel: strongest ? `${strongest.title} (${Math.round(strongest.score)})` : '—',
      focusArea,
    };
  }, [modules, stats]);

  const moduleTitleMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of modules) map[m.id] = m.title;
    return map;
  }, [modules]);

  const placementOptions = useMemo(
    () => [
      { value: '', label: 'General practice (no drive)' },
      ...placements.map((p) => ({
        value: String(p.id),
        label: `${p.company_name} — ${p.role}`,
      })),
    ],
    [placements],
  );

  const selectedDriveLabel = useMemo(() => {
    if (!placementId) return 'General practice';
    const match = placements.find((p) => p.id === placementId);
    return match ? `${match.company_name} — ${match.role}` : 'Selected drive';
  }, [placementId, placements]);

  const availableModes: PracticeMode[] = useMemo(() => {
    if (!selectedActivity) return selectedModule?.supported_modes ?? ['text'];
    return selectedActivity.modes.length > 0
      ? selectedActivity.modes
      : selectedModule?.supported_modes ?? ['text'];
  }, [selectedActivity, selectedModule]);

  const loadScenarioBriefs = useCallback(
    async (exclude: string[] = [], signal?: AbortSignal) => {
      if (!selectedModule || !selectedActivity) return;
      setLoadingBriefs(true);
      setBriefError('');
      setBriefs([]);
      setSelectedBriefIdx(0);
      try {
        const list = await generatePracticeBriefs(
          {
            module_id: selectedModule.id,
            activity_type: selectedActivity.id,
            difficulty,
            placement_id: placementId || undefined,
            prompt_context: customContext.trim() || undefined,
            count: 3,
            exclude_topics: exclude,
          },
          signal,
        );
        setBriefs(list);
        setSelectedBriefIdx(0);
      } catch (e: unknown) {
        if ((e as Error)?.name !== 'AbortError') {
          setBriefError(e instanceof Error ? e.message : 'Could not preview scenarios.');
        }
      } finally {
        setLoadingBriefs(false);
      }
    },
    [selectedModule, selectedActivity, difficulty, placementId, customContext],
  );

  useEffect(() => {
    if (tab !== 'studio' || !selectedModule || !selectedActivity) {
      setBriefs([]);
      return;
    }
    const ac = new AbortController();
    void loadScenarioBriefs([], ac.signal);
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selectedModule?.id, selectedActivity?.id, difficulty, placementId]);

  const selectedBrief = useMemo(
    () => (briefs.length > 0 ? briefs[Math.min(selectedBriefIdx, briefs.length - 1)] : null),
    [briefs, selectedBriefIdx],
  );

  const voiceReady = Boolean(voiceStatus?.available && voiceStatus?.pty_supported);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-canvas">
      {/* Sub-header toolbar */}
      <div className="flex-none border-b border-hair bg-panel px-4 sm:px-5 py-2.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-control border border-hair bg-canvas p-0.5">
          <button
            type="button"
            onClick={() => setTab('studio')}
            className={`btn-interactive h-7 px-3 rounded-[4px] text-[12px] ${
              tab === 'studio' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
            }`}
          >
            Studio
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`btn-interactive inline-flex items-center gap-1.5 h-7 px-3 rounded-[4px] text-[12px] ${
              tab === 'history' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>History</span>
            {readiness.totalSessions > 0 && (
              <span className="font-mono text-[10.5px] text-ink-3">{readiness.totalSessions}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('memory')}
            className={`btn-interactive inline-flex items-center gap-1.5 h-7 px-3 rounded-[4px] text-[12px] ${
              tab === 'memory' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
            }`}
          >
            <Brain className="h-3.5 w-3.5" />
            <span>Memory</span>
            {memoryStats && memoryStats.total > 0 && (
              <span className="font-mono text-[10.5px] text-ink-3">{memoryStats.total}</span>
            )}
          </button>
        </div>

        {tab === 'studio' && selectedModule && (
          <>
            <span className="hidden sm:inline-block h-4 w-px bg-hair" aria-hidden />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => openModule(null)}
              className="shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All modules</span>
            </Button>
            <div className="min-w-0 flex items-center gap-2">
              <span className="text-[13px] font-semibold tracking-[-0.015em] text-ink truncate">
                {selectedModule.title}
              </span>
              <span className="hidden md:inline-block text-[11px] uppercase tracking-[0.06em] text-ink-4">
                {CATEGORY_LABELS[selectedModule.category]}
              </span>
            </div>
          </>
        )}

        {tab === 'studio' && !selectedModule && (
          <>
            <span className="hidden md:inline-block h-4 w-px bg-hair" aria-hidden />
            <div className="hidden md:flex items-center gap-1">
              {CATEGORY_FILTERS.map((cat) => {
                const active = categoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={`btn-interactive h-7 px-2.5 rounded-control border text-[11.5px] ${
                      active
                        ? 'border-hair-strong bg-elevated text-ink font-medium'
                        : 'border-transparent text-ink-3 hover:bg-card-hover hover:text-ink'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="ml-auto flex items-center gap-2">
          {(voiceStatus || agentAvailable) && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-[11px] ${
                agentAvailable
                  ? 'border-ok-line bg-ok-bg text-ok'
                  : 'border-hair-strong bg-card text-ink-3'
              }`}
            >
              <CheckCircle2 className="h-3 w-3 shrink-0" />
              <span>
                {agentAvailable
                  ? voiceReady
                    ? 'Live & Recorded Voice Ready'
                    : 'Recorded Voice & Text Ready'
                  : 'Scenario & Writing Ready'}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Scrollable workspace */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-[1320px] mx-auto p-4 sm:p-6 space-y-5">
          {catalogError && (
            <Banner
              tone="error"
              action={
                <Button variant="ghost" size="xs" onClick={() => setCatalogError('')}>
                  Dismiss
                </Button>
              }
            >
              Unable to load Soft Skills catalog: {catalogError}
            </Banner>
          )}

          {/* DIRECTORY VIEW */}
          {tab === 'studio' && !selectedModule && (
            <div className="space-y-5">
              {loadingCatalog ? (
                <div className="space-y-5">
                  <SkeletonBar className="h-[74px] w-full rounded-card" />
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <SkeletonBar key={i} className="h-[156px] w-full rounded-card" />
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {/* 4-cell Readiness Strip (matches TodayView KPI strip) */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-px rounded-card border border-hair bg-hair overflow-hidden">
                    <div className="bg-panel px-4 py-3.5">
                      <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3">
                        Sessions
                      </div>
                      <div className="mt-1.5 font-mono text-[22px] font-semibold leading-7 tracking-[-0.025em] text-ink tabular-nums">
                        {readiness.totalSessions}
                      </div>
                    </div>
                    <div className="bg-panel px-4 py-3.5">
                      <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3">
                        Avg score
                      </div>
                      <div className="mt-1.5 font-mono text-[22px] font-semibold leading-7 tracking-[-0.025em] text-ink tabular-nums">
                        {readiness.avgScore !== null ? `${readiness.avgScore}/100` : '—'}
                      </div>
                    </div>
                    <div className="bg-panel px-4 py-3.5">
                      <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3">
                        Strongest
                      </div>
                      <div className="mt-2 text-[13.5px] font-medium text-ink truncate" title={readiness.strongestLabel}>
                        {readiness.strongestLabel}
                      </div>
                    </div>
                    <div className="bg-panel px-4 py-3.5">
                      <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3">
                        Focus area
                      </div>
                      <div className="mt-2 text-[13.5px] font-medium text-ink truncate" title={readiness.focusArea}>
                        {readiness.focusArea}
                      </div>
                    </div>
                  </div>

                  {/* Mobile category chips */}
                  <div className="flex md:hidden items-center gap-1 overflow-x-auto no-scrollbar">
                    {CATEGORY_FILTERS.map((cat) => {
                      const active = categoryFilter === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setCategoryFilter(cat.id)}
                          className={`btn-interactive h-7 shrink-0 px-2.5 rounded-control border text-[11.5px] ${
                            active
                              ? 'border-hair-strong bg-elevated text-ink font-medium'
                              : 'border-hair bg-panel text-ink-3'
                          }`}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Module Cards Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                    {visibleModules.map((mod) => {
                      const st = stats[mod.id];
                      const hasScore = st && st.evaluated_count > 0;
                      const total = st?.total_sessions ?? 0;
                      return (
                        <button
                          key={mod.id}
                          type="button"
                          onClick={() => openModule(mod.id)}
                          className="btn-interactive group text-left bg-panel border border-hair hover:border-hair-strong hover:bg-card-hover rounded-card p-4 flex flex-col justify-between min-h-[156px]"
                        >
                          <div className="w-full">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10.5px] uppercase tracking-[0.07em] text-ink-4 font-medium">
                                {CATEGORY_LABELS[mod.category]}
                              </span>
                              {hasScore ? (
                                <span
                                  className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-control border ${scorePillClass(
                                    st.latest_score || st.avg_score,
                                  )}`}
                                >
                                  {Math.round(st.latest_score || st.avg_score)}
                                </span>
                              ) : (
                                <span className="text-[10.5px] text-ink-4">Not started</span>
                              )}
                            </div>
                            <div className="mt-2 text-[14px] font-semibold tracking-[-0.015em] text-ink">
                              {mod.title}
                            </div>
                            <p className="mt-1 text-[12px] text-ink-3 leading-relaxed line-clamp-2">
                              {mod.subtitle}
                            </p>
                          </div>

                          <div className="w-full mt-4 pt-2.5 border-t border-hair flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-ink-3 truncate">
                              {mod.supported_modes.map((m) => MODE_LABELS[m]).join(' · ')}
                            </span>
                            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-ink-4 shrink-0 group-hover:text-ink-2 transition-colors duration-[120ms]">
                              <span>{total} {total === 1 ? 'run' : 'runs'}</span>
                              <ArrowRight className="w-3 h-3 text-ink-4 group-hover:text-ink transition-colors duration-[120ms]" />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* MODULE WORKSPACE VIEW */}
          {tab === 'studio' && selectedModule && selectedActivity && (
            <div className="space-y-5">
              {sessionActive ? (
                <div className="rounded-card border border-hair bg-panel px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-medium text-ink">{selectedActivity.title}</span>
                    <span className="text-ink-4">·</span>
                    <span className="text-ink-2">{MODE_LABELS[selectedMode]}</span>
                    <span className="text-ink-4">·</span>
                    <span className="text-ink-3">{difficulty}</span>
                    <span className="text-ink-4">·</span>
                    <span className="text-ink-3 truncate max-w-[260px]">{selectedDriveLabel}</span>
                  </div>
                  <span className="font-mono text-[11px] text-ink-4">Session in progress</span>
                </div>
              ) : (
                <section className="rounded-card border border-hair bg-panel overflow-hidden">
                  <div className="px-4 py-3 border-b border-hair flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[13.5px] font-semibold tracking-[-0.015em] text-ink">
                        Configure drill
                      </h2>
                      <p className="text-[11.5px] text-ink-3 truncate mt-0.5">
                        {selectedActivity.description}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        loading={loadingBriefs}
                        onClick={() => void loadScenarioBriefs(briefs.map((b) => b.title))}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>New scenarios</span>
                      </Button>
                      <Button
                        type="button"
                        variant={showBrief ? 'secondary' : 'ghost'}
                        size="xs"
                        onClick={() => setShowBrief((v) => !v)}
                        aria-expanded={showBrief}
                      >
                        {showBrief ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        <span>Context</span>
                      </Button>
                    </div>
                  </div>

                  {/* Aligned 12-col Controls Row (all controls h-8 = 32px) */}
                  <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
                    <div className="lg:col-span-4">
                      <label className="block text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-3 mb-1.5">
                        Activity
                      </label>
                      <Select
                        size="md"
                        wrapperClassName="w-full"
                        value={selectedActivity.id}
                        onChange={(e) => handleSelectActivity(e.target.value)}
                      >
                        {selectedModule.activities.map((a) => (
                          <option key={a.id} value={a.id} className="bg-panel text-ink">
                            {a.title}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="lg:col-span-3">
                      <label className="block text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-3 mb-1.5">
                        Format
                      </label>
                      {availableModes.length > 1 ? (
                        <div className="flex items-center rounded-control border border-hair bg-canvas p-0.5 h-8">
                          {availableModes.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => {
                                setSelectedMode(m);
                                setTopic('');
                              }}
                              className={`btn-interactive flex-1 h-full px-2 text-[11.5px] rounded-[4px] truncate ${
                                selectedMode === m
                                  ? 'bg-elevated text-ink font-medium'
                                  : 'text-ink-3 hover:text-ink'
                              }`}
                            >
                              {MODE_LABELS[m]}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="h-8 px-2.5 flex items-center rounded-control border border-hair bg-canvas text-[12px] text-ink-2">
                          {MODE_LABELS[selectedMode]}
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-2">
                      <label className="block text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-3 mb-1.5">
                        Difficulty
                      </label>
                      <Select
                        size="md"
                        wrapperClassName="w-full"
                        value={difficulty}
                        onChange={(e) => setDifficulty(e.target.value)}
                      >
                        {DIFFICULTIES.map((d) => (
                          <option key={d} value={d} className="bg-panel text-ink">
                            {d}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="lg:col-span-3">
                      <label className="block text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-3 mb-1.5">
                        Target drive
                      </label>
                      <Select
                        size="md"
                        wrapperClassName="w-full"
                        value={placementId ? String(placementId) : ''}
                        onChange={(e) => setPlacementId(e.target.value ? Number(e.target.value) : undefined)}
                      >
                        {placementOptions.map((opt) => (
                          <option key={opt.value} value={opt.value} className="bg-panel text-ink">
                            {opt.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  {/* Scenario Picker + Custom Focus */}
                  <div className="px-4 pb-4 pt-3.5 border-t border-hair bg-canvas/40 space-y-3">
                    {briefError && (
                      <div className="text-[11.5px] text-warn">
                        {briefError} (you can still start or enter a custom topic below)
                      </div>
                    )}

                    {loadingBriefs && briefs.length === 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        {Array.from({ length: 3 }).map((_, i) => (
                          <SkeletonBar key={i} className="h-[88px] w-full rounded-card" />
                        ))}
                      </div>
                    ) : briefs.length > 0 && !topic.trim() ? (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        {briefs.map((b, idx) => {
                          const active = idx === selectedBriefIdx;
                          return (
                            <button
                              key={`${b.title}-${idx}`}
                              type="button"
                              onClick={() => setSelectedBriefIdx(idx)}
                              className={`btn-interactive h-full text-left rounded-card border p-3 flex flex-col justify-between gap-1.5 ${
                                active
                                  ? 'border-ink-3 bg-elevated text-ink'
                                  : 'border-hair bg-panel text-ink-2 hover:border-hair-strong hover:bg-card-hover'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-ink-3 w-full">
                                <Sparkles className="h-3 w-3 shrink-0 text-ink-3" />
                                <span className="truncate">
                                  {b.persona_name
                                    ? `${b.persona_name}${b.persona_role ? ` · ${b.persona_role}` : ''}`
                                    : `Scenario ${idx + 1}`}
                                </span>
                              </div>
                              <div className="text-[12.5px] font-medium text-ink line-clamp-1 w-full">
                                {b.title}
                              </div>
                              <div className="text-[11px] text-ink-3 line-clamp-2 leading-snug w-full">
                                {b.setting}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    <input
                      type="text"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      placeholder="Or type a custom topic / scenario focus…"
                      className="w-full h-8 px-3 rounded-control bg-canvas border border-hair focus:border-hair-strong focus:bg-card text-[12px] text-ink placeholder:text-ink-4 outline-none transition-colors"
                    />

                    <label className="inline-flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeMemory}
                        onChange={(e) => setIncludeMemory(e.target.checked)}
                        className="rounded border-hair-strong bg-card accent-ink"
                      />
                      <span>Use Learned Memory</span>
                      {memoryStats && memoryStats.total > 0 && (
                        <span className="rounded-control border border-ok-line bg-ok-bg px-1.5 py-px font-mono text-[10.5px] text-ok">
                          {memoryStats.projects} proj · {memoryStats.follow_ups} follow-ups
                        </span>
                      )}
                    </label>

                    {showBrief && (
                      <textarea
                        value={customContext}
                        onChange={(e) => setCustomContext(e.target.value)}
                        rows={2}
                        placeholder="Optional role context, counterpart persona, constraints, or specific weakness you want tested…"
                        className="w-full px-3 py-2 rounded-control bg-canvas border border-hair focus:border-hair-strong focus:bg-card text-[12px] text-ink placeholder:text-ink-4 outline-none resize-y transition-colors"
                      />
                    )}
                  </div>
                </section>
              )}

              {/* Active Workspace */}
              {selectedMode === 'voice' && (
                <VoicePracticeWorkspace
                  key={`${selectedModule.id}:${selectedActivity.id}:voice`}
                  mod={selectedModule}
                  activity={selectedActivity}
                  topic={topic}
                  selectedBrief={selectedBrief}
                  difficulty={difficulty}
                  placementId={placementId}
                  customContext={customContext.trim() || undefined}
                  includeMemory={includeMemory}
                  voiceStatus={voiceStatus}
                  agentAvailable={agentAvailable}
                  onSessionCompleted={handleSessionCompleted}
                  onSessionActiveChange={setSessionActive}
                />
              )}

              {selectedMode === 'text' && (
                <ScenarioWorkspace
                  key={`${selectedModule.id}:${selectedActivity.id}:text`}
                  mod={selectedModule}
                  activity={selectedActivity}
                  topic={topic}
                  selectedBrief={selectedBrief}
                  difficulty={difficulty}
                  placementId={placementId}
                  customContext={customContext.trim() || undefined}
                  onSessionCompleted={handleSessionCompleted}
                  onSessionActiveChange={setSessionActive}
                />
              )}

              {selectedMode === 'writing' && (
                <WritingLabWorkspace
                  key={`${selectedModule.id}:${selectedActivity.id}:writing`}
                  mod={selectedModule}
                  activity={selectedActivity}
                  topic={topic}
                  selectedBrief={selectedBrief}
                  difficulty={difficulty}
                  placementId={placementId}
                  customContext={customContext.trim() || undefined}
                  onSessionCompleted={handleSessionCompleted}
                  onSessionActiveChange={setSessionActive}
                />
              )}
            </div>
          )}

          {/* MEMORY VIEW */}
          {tab === 'memory' && <MemoryPanel onStatsChange={setMemoryStats} />}

          {/* HISTORY VIEW */}
          {tab === 'history' && (
            <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-5 items-start">
              {/* Session List */}
              <div className="space-y-2.5 lg:sticky lg:top-0">
                <Select
                  size="md"
                  wrapperClassName="w-full"
                  value={historyFilter}
                  onChange={(e) => setHistoryFilter(e.target.value)}
                  aria-label="Filter history by module"
                >
                  <option value="all" className="bg-panel text-ink">
                    All modules
                  </option>
                  {modules.map((m) => (
                    <option key={m.id} value={m.id} className="bg-panel text-ink">
                      {m.title}
                    </option>
                  ))}
                </Select>

                <section className="bg-panel border border-hair rounded-card overflow-hidden">
                  <div className="border-b border-hair px-3.5 py-2.5 flex items-center justify-between">
                    <h2 className="text-[13px] font-semibold text-ink">Saved Sessions</h2>
                    <span className="font-mono text-[11px] text-ink-4">{historySessions.length}</span>
                  </div>
                  {loadingHistory ? (
                    <div className="p-3 space-y-2">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <SkeletonBar key={i} className="h-[58px] w-full rounded-control" />
                      ))}
                    </div>
                  ) : animatedHistorySessions.length === 0 ? (
                    <div className="p-6">
                      <EmptyState
                        title="No sessions recorded"
                        description="Complete a voice, scenario, or writing exercise to inspect feedback and transcripts here."
                        actions={
                          <Button size="sm" onClick={() => setTab('studio')}>
                            Open Studio
                          </Button>
                        }
                      />
                    </div>
                  ) : (
                    <div className="divide-y divide-hair max-h-[calc(100dvh-250px)] overflow-y-auto">
                      {animatedHistorySessions.map(({ item: sess, motion }) => {
                        const active = sess.id === selectedHistoryId;
                        const modTitle = moduleTitleMap[sess.module_id] || sess.module_id;
                        const hasScore = sess.feedback_status === 'ready' && (sess.verdict || '').toLowerCase() !== 'incomplete';
                        return (
                          <div
                            key={sess.id}
                            className={`group flex items-start justify-between gap-2 px-3.5 py-3 transition-colors duration-[120ms] cursor-pointer ${rowMotionClass(motion)} ${
                              active ? 'bg-elevated' : 'hover:bg-card-hover'
                            }`}
                            onClick={() => setSelectedHistoryId(sess.id)}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
                                <span className="text-ink-2 font-medium truncate">{modTitle}</span>
                                <span>·</span>
                                <span className="shrink-0">{MODE_LABELS[sess.mode] || sess.mode}</span>
                              </div>
                              <div className="mt-0.5 text-[12.5px] font-medium text-ink truncate">
                                {sess.topic || sess.activity_type || 'Untitled session'}
                              </div>
                              <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-4">
                                <span>{relativeTime(sess.created_at)}</span>
                                {hasScore ? (
                                  <span
                                    className={`px-1.5 py-px rounded-control border font-mono tabular-nums text-[10.5px] ${scorePillClass(
                                      sess.overall_score,
                                    )}`}
                                  >
                                    {sess.overall_score}/100
                                  </span>
                                ) : (
                                  <span className="text-[10.5px] text-ink-3">{sess.feedback_status || sess.status}</span>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              aria-label="Delete session"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPendingDelete(sess);
                              }}
                              className="btn-interactive grid h-7 w-7 place-items-center rounded-control text-ink-4 hover:text-bad hover:bg-bad-bg opacity-60 group-hover:opacity-100 focus-visible:opacity-100 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Session Detail */}
              <div className="min-w-0">
                {loadingSessionDetail ? (
                  <div className="bg-panel border border-hair rounded-card p-10 flex items-center justify-center gap-2 text-[12.5px] text-ink-3">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading session details…
                  </div>
                ) : activeHistorySession ? (
                  <PracticeResultView
                    session={activeHistorySession}
                    reEvaluating={retryEvaluate.pending}
                    reEvaluateSucceeded={retryEvaluate.succeeded}
                    reEvaluateError={retryEvaluate.error}
                    onRetryEvaluate={() => void retryEvaluate.run()}
                    extractingMemories={extractingMemories}
                    onExtractMemories={() => {
                      if (extractingMemories) return;
                      setExtractingMemories(true);
                      void extractMemoriesFromSession('practice', activeHistorySession.id)
                        .then((res) => {
                          setMemoryStats(res.stats);
                          push(
                            res.count > 0
                              ? `Extracted ${res.count} ${res.count === 1 ? 'memory' : 'memories'} into Memory.`
                              : 'No new project or experience claims found in this session.',
                            'success',
                          );
                        })
                        .catch((err: unknown) => {
                          push(err instanceof Error ? err.message : 'Could not extract memories.', 'error');
                        })
                        .finally(() => setExtractingMemories(false));
                    }}
                    onNewPractice={() => openModule(activeHistorySession.module_id)}
                  />
                ) : (
                  <div className="bg-panel border border-hair rounded-card">
                    <EmptyState
                      icon={<History className="w-4 h-4" />}
                      title="Select a practice session"
                      description="Choose any session on the left to review its score breakdown, feedback report, and transcript."
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete practice session?"
        body={
          pendingDelete
            ? `This permanently deletes "${pendingDelete.topic || pendingDelete.activity_type}" and its transcript.`
            : ''
        }
        confirmLabel="Delete"
        danger
        onConfirm={() => void confirmDeleteSession()}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
};
