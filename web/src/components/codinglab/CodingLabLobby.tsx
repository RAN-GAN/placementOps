import React, { useMemo, useState } from 'react';
import {
  Play,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  XCircle,
  Search,
  ChevronRight,
  X,
  Clock,
  Download,
} from 'lucide-react';
import { Button, Modal } from '../../ui';
import { relativeTime } from '../../lib/format';
import { ChallengeManifest, CodingLabStatus, CodingSession } from './api';
import { BriefPane } from './BriefPane';
import {
  DIFFICULTY_RANK,
  buildChallengeStatsMap,
  formatUsedDuration,
  getDifficultyMeta,
  getRepoPresentation,
  scoreColorHex,
  shortChallengeTitle,
} from './labUtils';

interface CodingLabLobbyProps {
  status: CodingLabStatus | null;
  challenges: ChallengeManifest[];
  history: CodingSession[];
  loading: boolean;
  startingId: string | null;
  loadingHistoryId: string | null;
  settingUpDocker: boolean;
  syncingChallenges: boolean;
  copiedCmd: string | null;
  briefChallenge: ChallengeManifest | null;
  onSetBriefChallenge: (ch: ChallengeManifest | null) => void;
  onRefresh: () => void;
  onSyncChallenges: () => void;
  onLaunch: (ch: ChallengeManifest) => void;
  onOpenHistory: (sessionId: string) => void;
  onCopyCommand: (cmd: string) => void;
  onDockerSetup: () => void;
}

type DiffFilter = 'all' | 'beginner' | 'intermediate' | 'advanced';
type HistoryFilter = 'all' | 'passed' | 'evaluated';

export const CodingLabLobby: React.FC<CodingLabLobbyProps> = ({
  status,
  challenges,
  history,
  loading,
  startingId,
  loadingHistoryId,
  settingUpDocker,
  syncingChallenges,
  copiedCmd,
  briefChallenge,
  onSetBriefChallenge,
  onRefresh,
  onSyncChallenges,
  onLaunch,
  onOpenHistory,
  onCopyCommand,
  onDockerSetup,
}) => {
  const [diffFilter, setDiffFilter] = useState<DiffFilter>('all');
  const [query, setQuery] = useState('');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [dockerDetailsOpen, setDockerDetailsOpen] = useState(false);

  const dockerOK = !!status?.docker?.available;
  const statsMap = useMemo(() => buildChallengeStatsMap(history), [history]);

  const summary = useMemo(() => {
    const solved = challenges.filter((c) => statsMap[`${c.id}@${c.version}`]?.solved).length;
    const ready = history.filter((r) => r.eval_status === 'ready' && typeof r.eval_score === 'number');
    const avgScore =
      ready.length > 0
        ? Math.round(ready.reduce((sum, r) => sum + (r.eval_score || 0), 0) / ready.length)
        : null;
    return { solved, total: challenges.length, avgScore, runs: history.length };
  }, [challenges, history, statsMap]);

  const availableDiffs = useMemo(() => {
    const present = new Set(challenges.map((c) => c.difficulty.toLowerCase()));
    const ordered: DiffFilter[] = ['all'];
    if (present.has('beginner')) ordered.push('beginner');
    if (present.has('intermediate')) ordered.push('intermediate');
    if (present.has('advanced')) ordered.push('advanced');
    return ordered;
  }, [challenges]);

  const filteredChallenges = useMemo(() => {
    const q = query.trim().toLowerCase();
    return challenges.filter((ch) => {
      if (diffFilter !== 'all' && ch.difficulty.toLowerCase() !== diffFilter) return false;
      if (!q) return true;
      const repo = getRepoPresentation(ch);
      return (
        ch.title.toLowerCase().includes(q) ||
        ch.id.toLowerCase().includes(q) ||
        ch.language.toLowerCase().includes(q) ||
        repo.name.toLowerCase().includes(q) ||
        repo.stack.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [challenges, diffFilter, query]);

  const repoGroups = useMemo(() => {
    const groups = new Map<string, ChallengeManifest[]>();
    for (const ch of filteredChallenges) {
      const list = groups.get(ch.id) || [];
      list.push(ch);
      groups.set(ch.id, list);
    }
    return Array.from(groups.entries()).map(([id, items]) => {
      const sorted = [...items].sort((a, b) => {
        const ra = DIFFICULTY_RANK[a.difficulty.toLowerCase()] ?? 1;
        const rb = DIFFICULTY_RANK[b.difficulty.toLowerCase()] ?? 1;
        if (ra !== rb) return ra - rb;
        return a.version.localeCompare(b.version);
      });
      const totalInRepo = challenges.filter((c) => c.id === id).length;
      const solvedInRepo = challenges.filter(
        (c) => c.id === id && statsMap[`${c.id}@${c.version}`]?.solved,
      ).length;
      return {
        id,
        presentation: getRepoPresentation(sorted[0]),
        items: sorted,
        totalInRepo,
        solvedInRepo,
      };
    });
  }, [filteredChallenges, challenges, statsMap]);

  const filteredHistory = useMemo(() => {
    return history.filter((run) => {
      if (historyFilter === 'passed') return run.total_tests > 0 && run.failed_tests === 0;
      if (historyFilter === 'evaluated') return run.eval_status === 'ready';
      return true;
    });
  }, [history, historyFilter]);

  const showHistoryRail = !loading && history.length > 0;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-canvas">
      {/* Full-width compact top bar */}
      <header className="px-5 py-3 border-b border-hair bg-panel flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-baseline gap-3 min-w-0">
          <h1 className="text-[16px] font-semibold text-ink tracking-[-0.01em] shrink-0">
            Coding Lab
          </h1>
          <span className="text-[12px] text-ink-4 truncate hidden sm:inline">
            Debug real repositories in isolated containers
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!loading && challenges.length > 0 && (
            <div className="hidden md:flex items-center gap-3 font-mono text-[11.5px] text-ink-3 tabular-nums pr-3 border-r border-hair">
              <span>
                <span className="text-ink">{summary.solved}</span>/{summary.total} solved
              </span>
              {summary.avgScore !== null && (
                <span>
                  avg{' '}
                  <span style={{ color: scoreColorHex(summary.avgScore) }}>
                    {summary.avgScore}
                  </span>
                </span>
              )}
              <span>{summary.runs} runs</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setDockerDetailsOpen((v) => !v)}
            className={`h-7 px-2.5 rounded-control border text-[11.5px] font-mono inline-flex items-center gap-2 transition-colors ${
              dockerOK
                ? 'border-hair bg-card text-ink-3 hover:text-ink hover:border-hair-strong'
                : 'border-warn-line bg-warn-bg text-warn'
            }`}
            title={dockerOK ? 'Docker details' : 'Docker setup required'}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dockerOK ? 'bg-ok' : 'bg-warn'}`} />
            {loading && !status
              ? 'Checking…'
              : dockerOK
                ? `${status?.docker?.binary || 'docker'} ${status?.docker?.version?.split(',')[0] || ''}`.trim()
                : 'Docker setup'}
          </button>

          <button
            type="button"
            onClick={onSyncChallenges}
            disabled={syncingChallenges}
            aria-label="Sync challenges from GitHub"
            title="Sync challenges from GitHub"
            className="h-7 px-2.5 rounded-control border border-hair bg-card hover:bg-card-hover hover:border-hair-strong text-[11.5px] font-medium text-ink-3 hover:text-ink inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <Download className={`w-3.5 h-3.5 ${syncingChallenges ? 'animate-pulse' : ''}`} />
            <span className="hidden sm:inline">{syncingChallenges ? 'Syncing…' : 'Sync'}</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh Coding Lab"
            title="Refresh"
            className="h-7 w-7 rounded-control border border-hair bg-card hover:bg-card-hover hover:border-hair-strong text-ink-3 hover:text-ink grid place-items-center transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* Main full-bleed split workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left: Challenges catalog (scrolls independently) */}
        <div className="flex-1 min-w-0 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          {/* Docker banner: only shown when unavailable or toggled */}
          {(!dockerOK || dockerDetailsOpen) && status && (
            <section
              className={`rounded-card border p-4 space-y-3 ${
                dockerOK ? 'border-hair bg-panel' : 'border-warn-line bg-warn-bg'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  {dockerOK ? (
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-ink">
                      {dockerOK
                        ? 'Docker ready'
                        : status.docker?.headline || 'Docker needs a quick setup'}
                    </div>
                    <p className="mt-0.5 text-[12px] text-ink-2">
                      {dockerOK
                        ? `${status.docker.binary} ${status.docker.version || ''} · ${status.active_sessions ?? 0} active`
                        : status.docker?.hint || 'Start Docker to launch practice sessions.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!dockerOK && status.docker?.download_url && (
                    <a
                      href={status.docker.download_url}
                      target="_blank"
                      rel="noreferrer"
                      className="h-7 px-2.5 rounded-control border border-hair-strong bg-card hover:bg-card-hover text-[11.5px] font-medium text-ink inline-flex items-center gap-1"
                    >
                      Download
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {!dockerOK && status.docker?.can_auto_fix && (
                    <Button
                      variant="primary"
                      size="sm"
                      loading={settingUpDocker}
                      disabled={settingUpDocker}
                      onClick={onDockerSetup}
                    >
                      {status.docker.auto_fix_label || 'Start Docker'}
                    </Button>
                  )}
                  {!dockerOK && (
                    <Button variant="secondary" size="sm" loading={loading} onClick={onRefresh}>
                      Check again
                    </Button>
                  )}
                  {dockerOK && (
                    <button
                      type="button"
                      onClick={() => setDockerDetailsOpen(false)}
                      className="h-6 w-6 rounded-control grid place-items-center text-ink-3 hover:text-ink hover:bg-card"
                      aria-label="Close"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {!dockerOK && status.docker?.steps && status.docker.steps.length > 0 && (
                <ol className="space-y-2 pl-7 list-decimal text-[12px] text-ink-2">
                  {status.docker.steps.map((step, idx) => (
                    <li key={idx} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{step.label}</span>
                        {step.requires_reboot && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-control border border-warn-line bg-canvas text-warn">
                            Restart required
                          </span>
                        )}
                      </div>
                      {step.command && (
                        <div className="flex items-center gap-2 rounded-control border border-hair bg-canvas px-2.5 py-1.5 font-mono text-[11.5px] text-ink">
                          <code className="flex-1 overflow-x-auto whitespace-nowrap">{step.command}</code>
                          <button
                            type="button"
                            onClick={() => onCopyCommand(step.command!)}
                            className="shrink-0 inline-flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink"
                          >
                            {copiedCmd === step.command ? (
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
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {!dockerOK && status.docker?.error && (
                <details className="pl-7 text-[11px] text-ink-4">
                  <summary className="cursor-pointer hover:text-ink-3 select-none">
                    Technical details
                  </summary>
                  <pre className="mt-1.5 rounded-control border border-hair bg-canvas p-2.5 font-mono text-[10.5px] text-ink-3 whitespace-pre-wrap break-words">
                    {status.docker.error}
                  </pre>
                </details>
              )}
            </section>
          )}

          {/* Filter & search toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div role="tablist" aria-label="Filter by difficulty" className="flex items-center gap-1">
              {availableDiffs.map((d) => {
                const active = diffFilter === d;
                const label = d === 'all' ? 'All' : d.charAt(0).toUpperCase() + d.slice(1);
                return (
                  <button
                    key={d}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setDiffFilter(d)}
                    className={`h-7 px-2.5 rounded-control text-[12px] font-medium transition-colors border ${
                      active
                        ? 'bg-elevated text-ink border-hair-strong'
                        : 'text-ink-3 hover:text-ink hover:bg-panel border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
              <span className="ml-2 font-mono text-[11px] text-ink-4 tabular-nums">
                {filteredChallenges.length}
              </span>
            </div>

            <div className="relative sm:w-56">
              <Search className="w-3.5 h-3.5 text-ink-4 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search repos or stack…"
                className="w-full h-7 pl-8 pr-6 rounded-control border border-hair bg-panel text-[12px] text-ink placeholder:text-ink-4 focus:outline-none focus:border-accent"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Repository groups: 2-column grid on wide screens when there's room */}
          {loading ? (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {[0, 1, 2].map((n) => (
                <div key={n} className="h-44 rounded-card border border-hair bg-panel/60 animate-pulse" />
              ))}
            </div>
          ) : filteredChallenges.length === 0 ? (
            <div className="rounded-card border border-hair bg-panel py-14 px-6 text-center space-y-3">
              <div className="text-[13px] text-ink-3">
                {challenges.length === 0
                  ? 'No local challenges installed yet.'
                  : 'No matching challenges.'}
              </div>
              {challenges.length === 0 && (
                <div className="flex items-center justify-center">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={syncingChallenges}
                    disabled={syncingChallenges}
                    onClick={onSyncChallenges}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Sync challenges from GitHub
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div
              className={`grid grid-cols-1 gap-4 items-start ${
                showHistoryRail ? '2xl:grid-cols-2' : 'xl:grid-cols-2'
              }`}
            >
              {repoGroups.map((group) => (
                <div
                  key={group.id}
                  className="rounded-card border border-hair bg-panel overflow-hidden"
                >
                  {/* Repo header */}
                  <div className="px-4 py-2.5 border-b border-hair bg-card flex items-center justify-between gap-3">
                    <div className="flex items-baseline gap-2.5 min-w-0">
                      <h2 className="text-[13px] font-semibold text-ink truncate">
                        {group.presentation.name}
                      </h2>
                      <span className="text-[11px] font-mono text-ink-4 truncate">
                        {group.presentation.shortTag}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-ink-4 tabular-nums shrink-0">
                      {group.solvedInRepo}/{group.totalInRepo}
                    </span>
                  </div>

                  {/* Challenge rows */}
                  <div className="divide-y divide-hair">
                    {group.items.map((ch) => {
                      const key = `${ch.id}@${ch.version}`;
                      const busy = startingId === key;
                      const diff = getDifficultyMeta(ch.difficulty);
                      const st = statsMap[key];
                      const shortTitle = shortChallengeTitle(ch.title, group.presentation.name);

                      return (
                        <div
                          key={key}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-card-hover/50 transition-colors"
                        >
                          <div className="min-w-0 flex-1 flex items-center gap-2.5">
                            {st?.solved ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0" />
                            ) : (
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 mx-1 ${diff.dot}`} />
                            )}
                            <span className="text-[13px] font-medium text-ink truncate">
                              {shortTitle}
                            </span>
                            <span className="font-mono text-[10.5px] text-ink-4 shrink-0 hidden sm:inline">
                              v{ch.version}
                            </span>
                            {st?.bestEvalScore !== null && st?.bestEvalScore !== undefined && (
                              <span
                                className="font-mono text-[10.5px] tabular-nums shrink-0 px-1.5 py-px rounded-control border border-hair bg-canvas"
                                style={{ color: scoreColorHex(st.bestEvalScore) }}
                              >
                                {st.bestEvalScore}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <span className="hidden md:inline text-[11px] text-ink-3 w-[78px] text-right">
                              {diff.label}
                            </span>
                            <span className="font-mono text-[11px] text-ink-4 w-8 text-right tabular-nums">
                              {ch.duration_minutes}m
                            </span>
                            <div className="flex items-center gap-1">
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => onSetBriefChallenge(ch)}
                              >
                                Brief
                              </Button>
                              <Button
                                variant="secondary"
                                size="xs"
                                loading={busy}
                                disabled={!dockerOK || !!startingId}
                                onClick={() => onLaunch(ch)}
                              >
                                <Play className="w-3 h-3" />
                                Start
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Dedicated Recent Runs rail (always visible on desktop!) */}
        {showHistoryRail && (
          <aside className="lg:w-[340px] xl:w-[380px] shrink-0 border-t lg:border-t-0 lg:border-l border-hair bg-panel flex flex-col min-h-0 max-h-[300px] lg:max-h-none">
            <div className="px-4 h-10 border-b border-hair flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[12.5px] font-semibold text-ink">Recent Runs</h2>
                <span className="font-mono text-[10.5px] text-ink-4 tabular-nums">
                  {history.length}
                </span>
              </div>

              <div className="flex items-center gap-0.5">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'passed', label: 'Passed' },
                    { id: 'evaluated', label: 'Eval' },
                  ] as { id: HistoryFilter; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setHistoryFilter(item.id)}
                    className={`h-6 px-2 rounded-control text-[11px] font-medium transition-colors ${
                      historyFilter === item.id
                        ? 'bg-elevated text-ink'
                        : 'text-ink-4 hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-hair">
              {filteredHistory.length === 0 ? (
                <div className="py-10 px-4 text-center text-[12px] text-ink-4">
                  No runs match this filter.
                </div>
              ) : (
                filteredHistory.slice(0, 30).map((run) => {
                  const passedAll = run.total_tests > 0 && run.failed_tests === 0;
                  const evalReady = run.eval_status === 'ready';
                  const isOpening = loadingHistoryId === run.id;
                  const used = formatUsedDuration(run.started_at, run.submitted_at || run.updated_at);

                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => onOpenHistory(run.id)}
                      disabled={isOpening}
                      className="w-full px-4 py-2.5 flex items-start justify-between gap-3 text-left hover:bg-card-hover/60 transition-colors group disabled:opacity-60"
                    >
                      <div className="min-w-0 flex-1 flex items-start gap-2.5">
                        <div className="mt-0.5 shrink-0">
                          {passedAll ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-ok" />
                          ) : run.total_tests > 0 ? (
                            <XCircle className="w-3.5 h-3.5 text-bad" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-ink-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-[12.5px] font-medium text-ink truncate">
                            {run.challenge_title || run.challenge_id}
                          </div>
                          <div className="font-mono text-[10.5px] text-ink-3 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                            <span>
                              {run.total_tests > 0
                                ? `${run.passed_tests}/${run.total_tests}`
                                : run.last_error
                                  ? 'failed'
                                  : 'no tests'}
                            </span>
                            <span className="text-ink-4">·</span>
                            <span className="text-ink-4">{used}</span>
                            <span className="text-ink-4">·</span>
                            <span className="text-ink-4">{relativeTime(run.created_at)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 mt-0.5">
                        {evalReady && typeof run.eval_score === 'number' ? (
                          <span
                            className="font-mono text-[11.5px] font-semibold tabular-nums"
                            style={{ color: scoreColorHex(run.eval_score) }}
                          >
                            {run.eval_score}
                          </span>
                        ) : run.eval_status === 'generating' ? (
                          <span className="font-mono text-[10.5px] text-info">…</span>
                        ) : null}
                        <ChevronRight className="w-3.5 h-3.5 text-ink-4 group-hover:text-ink transition-colors" />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Challenge Brief Modal */}
      <Modal
        open={briefChallenge !== null}
        onClose={() => onSetBriefChallenge(null)}
        ariaLabel={briefChallenge ? `Problem brief: ${briefChallenge.title}` : 'Problem brief'}
        panelClassName="w-full max-w-2xl max-h-[85vh] rounded-sheet border border-hair-strong bg-panel shadow-2xl flex flex-col overflow-hidden"
      >
        {briefChallenge && (
          <>
            <BriefPane
              title={briefChallenge.title}
              version={briefChallenge.version}
              difficulty={briefChallenge.difficulty}
              durationMinutes={briefChallenge.duration_minutes}
              language={briefChallenge.language}
              brief={briefChallenge.brief}
              description={briefChallenge.description}
              className="flex-1 min-h-0 p-6"
            />
            <div className="px-6 py-3.5 border-t border-hair bg-card flex items-center justify-end gap-2 shrink-0">
              <Button variant="secondary" size="sm" onClick={() => onSetBriefChallenge(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={startingId === `${briefChallenge.id}@${briefChallenge.version}`}
                disabled={!dockerOK || !!startingId}
                onClick={() => onLaunch(briefChallenge)}
              >
                <Play className="w-3.5 h-3.5" />
                Start Session
              </Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
};
