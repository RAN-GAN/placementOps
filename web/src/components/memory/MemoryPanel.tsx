import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  ChevronDown,
  ChevronUp,
  Edit3,
  Loader2,
  Pin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { CandidateMemory, MemoryCategory, MemoryStats } from '../../types';
import { createMemory, deleteMemory, fetchMemories, updateMemory } from '../../lib/api';
import { relativeTime } from '../../lib/format';
import { Banner, Button, ConfirmDialog, EmptyState, Select } from '../../ui';

interface MemoryPanelProps {
  onStatsChange?: (stats: MemoryStats) => void;
}

const CATEGORY_TABS: { id: 'all' | MemoryCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'project', label: 'Projects' },
  { id: 'experience', label: 'Experience' },
  { id: 'story', label: 'Stories' },
  { id: 'technical_claim', label: 'Claims' },
  { id: 'weakness_gap', label: 'Weak Spots' },
  { id: 'fact', label: 'Facts' },
];

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  project: 'Project',
  experience: 'Experience',
  story: 'Story',
  technical_claim: 'Technical Claim',
  weakness_gap: 'Weak Spot',
  fact: 'Fact',
};

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitComma(raw: string): string[] {
  return raw
    .split(/,|\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface EditorState {
  id?: string;
  category: MemoryCategory;
  subject: string;
  summary: string;
  techStackText: string;
  architecture: string;
  userOwnership: string;
  metricsText: string;
  tradeOffsText: string;
  bugsText: string;
  weakSpotsText: string;
  followUpsText: string;
  pinned: boolean;
}

function emptyEditor(): EditorState {
  return {
    category: 'project',
    subject: '',
    summary: '',
    techStackText: '',
    architecture: '',
    userOwnership: '',
    metricsText: '',
    tradeOffsText: '',
    bugsText: '',
    weakSpotsText: '',
    followUpsText: '',
    pinned: true,
  };
}

function editorFromMemory(m: CandidateMemory): EditorState {
  return {
    id: m.id,
    category: m.category,
    subject: m.subject,
    summary: m.summary,
    techStackText: (m.details?.tech_stack || []).join(', '),
    architecture: m.details?.architecture || '',
    userOwnership: m.details?.user_ownership || '',
    metricsText: (m.details?.metrics || []).join('\n'),
    tradeOffsText: (m.details?.trade_offs || []).join('\n'),
    bugsText: (m.details?.bugs_or_challenges || []).join('\n'),
    weakSpotsText: (m.weak_spots || []).join('\n'),
    followUpsText: (m.follow_ups || []).join('\n'),
    pinned: Boolean(m.pinned),
  };
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({ onStatsChange }) => {
  const [memories, setMemories] = useState<CandidateMemory[]>([]);
  const [stats, setStats] = useState<MemoryStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CandidateMemory | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchMemories({
        category: categoryFilter,
        q: search.trim() || undefined,
      });
      setMemories(res.memories || []);
      setStats(res.stats || null);
      if (res.stats) onStatsChange?.(res.stats);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load learned memories.');
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, search, onStatsChange]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void load();
    }, 120);
    return () => window.clearTimeout(t);
  }, [load]);

  const handleTogglePin = async (m: CandidateMemory) => {
    try {
      const res = await updateMemory(m.id, {
        category: m.category,
        subject: m.subject,
        summary: m.summary,
        details: m.details,
        follow_ups: m.follow_ups,
        weak_spots: m.weak_spots,
        pinned: !m.pinned,
      });
      setMemories((prev) => prev.map((it) => (it.id === m.id ? res.memory : it)));
      setStats(res.stats);
      onStatsChange?.(res.stats);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update pin state.');
    }
  };

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor || (!editor.subject.trim() && !editor.summary.trim())) return;
    setSaving(true);
    setError('');
    const payload = {
      category: editor.category,
      subject: editor.subject.trim(),
      summary: editor.summary.trim(),
      details: {
        tech_stack: splitComma(editor.techStackText),
        architecture: editor.architecture.trim(),
        user_ownership: editor.userOwnership.trim(),
        metrics: splitLines(editor.metricsText),
        trade_offs: splitLines(editor.tradeOffsText),
        bugs_or_challenges: splitLines(editor.bugsText),
      },
      weak_spots: splitLines(editor.weakSpotsText),
      follow_ups: splitLines(editor.followUpsText),
      pinned: editor.pinned,
    };
    try {
      if (editor.id) {
        const res = await updateMemory(editor.id, payload);
        setMemories((prev) => prev.map((it) => (it.id === editor.id ? res.memory : it)));
        setStats(res.stats);
        onStatsChange?.(res.stats);
      } else {
        const res = await createMemory({ ...payload, source_type: 'manual' });
        setStats(res.stats);
        onStatsChange?.(res.stats);
        await load();
      }
      setEditor(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save memory.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    try {
      const res = await deleteMemory(target.id);
      setMemories((prev) => prev.filter((it) => it.id !== target.id));
      setStats(res.stats);
      onStatsChange?.(res.stats);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not delete memory.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <section className="rounded-card border border-hair bg-panel p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-ok" />
              <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">
                Voice &amp; Interview Memory
              </h2>
              {stats && (
                <span className="rounded-control border border-hair bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink-3">
                  {stats.projects} {stats.projects === 1 ? 'project' : 'projects'} · {stats.follow_ups} follow-ups · {stats.total} total
                </span>
              )}
            </div>
            <p className="text-[12px] text-ink-3 leading-relaxed">
              Automatically saved from what you tell the voice agent during Mock Interviews and Soft Skills Practice.
              The agent uses these memories to avoid forgetting earlier details and to drill deeper into unexplored trade-offs and weak spots.
            </p>
          </div>
          <Button type="button" variant="primary" size="md" onClick={() => setEditor(emptyEditor())}>
            <Plus className="h-3.5 w-3.5" />
            Add Memory
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1">
            {CATEGORY_TABS.map((tab) => {
              const active = categoryFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`h-7 px-2.5 rounded-control border text-[11.5px] transition-colors ${
                    active
                      ? 'border-hair-strong bg-elevated text-ink font-medium'
                      : 'border-hair bg-canvas text-ink-3 hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-4" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects, stack, gaps…"
              className="w-full h-8 pl-8 pr-3 rounded-control border border-hair bg-canvas text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
            />
          </div>
        </div>
      </section>

      {error && (
        <Banner tone="error" icon={<AlertCircle className="h-4 w-4" />}>
          {error}
        </Banner>
      )}

      {/* Inline Editor Modal / Card */}
      {editor && (
        <form onSubmit={handleSaveEditor} className="rounded-card border border-hair-strong bg-panel p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13.5px] font-semibold text-ink">
              {editor.id ? 'Edit Memory' : 'Add Project / Experience Memory'}
            </h3>
            <button
              type="button"
              onClick={() => setEditor(null)}
              className="grid h-7 w-7 place-items-center rounded-control text-ink-3 hover:bg-card-hover hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[180px_minmax(0,1fr)] gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Category</span>
              <Select
                size="md"
                wrapperClassName="w-full"
                value={editor.category}
                onChange={(e) => setEditor({ ...editor, category: e.target.value as MemoryCategory })}
              >
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k} className="bg-panel">
                    {v}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Subject / Project Title</span>
              <input
                value={editor.subject}
                onChange={(e) => setEditor({ ...editor, subject: e.target.value })}
                placeholder="e.g., Distributed Rate Limiter"
                className="w-full h-8 px-2.5 rounded-control border border-hair bg-canvas text-[12.5px] text-ink outline-none focus:border-hair-strong focus:bg-card"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-ink-2">Core Summary (what you explained)</span>
            <textarea
              rows={2}
              value={editor.summary}
              onChange={(e) => setEditor({ ...editor, summary: e.target.value })}
              placeholder="Concise facts about what it does, scale, and key design choices…"
              className="w-full rounded-control border border-hair bg-canvas p-2.5 text-[12.5px] text-ink outline-none focus:border-hair-strong focus:bg-card"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Tech Stack (comma-separated)</span>
              <input
                value={editor.techStackText}
                onChange={(e) => setEditor({ ...editor, techStackText: e.target.value })}
                placeholder="Go, Redis, Kafka, PostgreSQL"
                className="w-full h-8 px-2.5 rounded-control border border-hair bg-canvas text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Personal Ownership (what YOU built)</span>
              <input
                value={editor.userOwnership}
                onChange={(e) => setEditor({ ...editor, userOwnership: e.target.value })}
                placeholder="Designed Lua token bucket & gateway middleware"
                className="w-full h-8 px-2.5 rounded-control border border-hair bg-canvas text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-ink-2">Architecture &amp; Data Flow</span>
            <textarea
              rows={2}
              value={editor.architecture}
              onChange={(e) => setEditor({ ...editor, architecture: e.target.value })}
              placeholder="How requests/data flow end-to-end…"
              className="w-full rounded-control border border-hair bg-canvas p-2.5 text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Metrics / Scale (one per line)</span>
              <textarea
                rows={2}
                value={editor.metricsText}
                onChange={(e) => setEditor({ ...editor, metricsText: e.target.value })}
                placeholder="10k RPS&#10;p99 < 4ms"
                className="w-full rounded-control border border-hair bg-canvas p-2 text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Trade-offs &amp; Alternatives (one per line)</span>
              <textarea
                rows={2}
                value={editor.tradeOffsText}
                onChange={(e) => setEditor({ ...editor, tradeOffsText: e.target.value })}
                placeholder="Chose local fallback over strict global lock"
                className="w-full rounded-control border border-hair bg-canvas p-2 text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Hardest Bugs / Challenges (one per line)</span>
              <textarea
                rows={2}
                value={editor.bugsText}
                onChange={(e) => setEditor({ ...editor, bugsText: e.target.value })}
                placeholder="Fixed hot-key contention via sharded buckets"
                className="w-full rounded-control border border-hair bg-canvas p-2 text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink-2">Weak Spots / Next Deep Follow-Up Questions</span>
              <textarea
                rows={2}
                value={editor.followUpsText}
                onChange={(e) => setEditor({ ...editor, followUpsText: e.target.value })}
                placeholder="How do you handle Redis cluster failover?"
                className="w-full rounded-control border border-hair bg-canvas p-2 text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-ink-2">Observed Weak Spots (one per line)</span>
            <textarea
              rows={2}
              value={editor.weakSpotsText}
              onChange={(e) => setEditor({ ...editor, weakSpotsText: e.target.value })}
              placeholder="Skipped exact clock-skew bounds"
              className="w-full rounded-control border border-hair bg-canvas p-2 text-[12px] text-ink outline-none focus:border-hair-strong focus:bg-card"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editor.pinned}
                onChange={(e) => setEditor({ ...editor, pinned: e.target.checked })}
                className="rounded border-hair-strong bg-card accent-ink"
              />
              Pin memory (prioritize in every future interview &amp; practice prompt)
            </label>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditor(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="md" loading={saving}>
                Save Memory
              </Button>
            </div>
          </div>
        </form>
      )}

      {/* List */}
      {loading ? (
        <div className="rounded-card border border-hair bg-panel p-8 flex items-center justify-center gap-2 text-[12.5px] text-ink-3">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading saved memories…
        </div>
      ) : memories.length === 0 ? (
        <div className="rounded-card border border-hair bg-panel">
          <EmptyState
            icon={<Brain className="w-4 h-4" />}
            title="No memories saved yet"
            description="Complete a voice interview or soft-skills drill, click 'Save to Memory' on any response during a session, or add a project manually."
            actions={
              <Button size="sm" onClick={() => setEditor(emptyEditor())}>
                <Plus className="h-3.5 w-3.5" />
                Add First Memory
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {memories.map((m) => {
            const expanded = expandedId === m.id;
            const hasDetails = Boolean(
              m.details?.architecture ||
                m.details?.user_ownership ||
                m.details?.metrics?.length ||
                m.details?.trade_offs?.length ||
                m.details?.bugs_or_challenges?.length ||
                m.weak_spots?.length ||
                m.follow_ups?.length,
            );
            return (
              <article
                key={m.id}
                className={`rounded-card border bg-panel p-4 space-y-2.5 ${
                  m.pinned ? 'border-ok-line' : 'border-hair'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-control border border-hair-strong bg-canvas px-1.5 py-0.5 text-[10.5px] font-medium uppercase tracking-wider text-ink-2">
                        {CATEGORY_LABELS[m.category] || m.category}
                      </span>
                      {m.pinned && (
                        <span className="inline-flex items-center gap-1 rounded-control border border-ok-line bg-ok-bg px-1.5 py-0.5 text-[10.5px] font-medium text-ok">
                          <Pin className="h-2.5 w-2.5" />
                          Pinned
                        </span>
                      )}
                      <span className="text-[11px] text-ink-4">
                        {m.source_type === 'mock_interview'
                          ? 'Mock Interview'
                          : m.source_type === 'practice'
                            ? 'Soft Skills'
                            : 'Manual'}
                        {' · '}
                        {relativeTime(m.last_discussed_at || m.updated_at)}
                      </span>
                    </div>
                    <h3 className="text-[14px] font-semibold text-ink">{m.subject}</h3>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTogglePin(m)}
                      title={m.pinned ? 'Unpin memory' : 'Pin memory'}
                      className={`grid h-7 w-7 place-items-center rounded-control border transition-colors ${
                        m.pinned
                          ? 'border-ok-line bg-ok-bg text-ok'
                          : 'border-hair bg-canvas text-ink-3 hover:text-ink'
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditor(editorFromMemory(m))}
                      title="Edit memory"
                      className="grid h-7 w-7 place-items-center rounded-control border border-hair bg-canvas text-ink-3 hover:text-ink"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(m)}
                      title="Delete memory"
                      className="grid h-7 w-7 place-items-center rounded-control border border-hair bg-canvas text-ink-4 hover:border-bad-line hover:bg-bad-bg hover:text-bad"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {m.summary && <p className="text-[12.5px] leading-relaxed text-ink-2">{m.summary}</p>}

                {m.details?.tech_stack && m.details.tech_stack.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {m.details.tech_stack.map((tech) => (
                      <span
                        key={tech}
                        className="rounded-control border border-hair bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink-2"
                      >
                        {tech}
                      </span>
                    ))}
                  </div>
                )}

                {m.follow_ups && m.follow_ups.length > 0 && (
                  <div className="rounded-control border border-hair bg-canvas/70 px-3 py-2 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-2">
                      <Sparkles className="h-3 w-3 text-ok" />
                      <span>Next Deep Follow-Ups</span>
                    </div>
                    <ul className="space-y-0.5 text-[12px] text-ink-3 list-disc pl-4">
                      {m.follow_ups.map((q, idx) => (
                        <li key={idx}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {hasDetails && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : m.id)}
                      className="inline-flex items-center gap-1 text-[11.5px] text-ink-3 hover:text-ink"
                    >
                      {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      <span>{expanded ? 'Hide details' : 'Show architecture, trade-offs & gaps'}</span>
                    </button>

                    {expanded && (
                      <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-hair pt-2.5 text-[12px]">
                        {m.details?.user_ownership && (
                          <div>
                            <div className="text-[10.5px] uppercase tracking-wider text-ink-4">Personal Ownership</div>
                            <div className="text-ink-2 mt-0.5">{m.details.user_ownership}</div>
                          </div>
                        )}
                        {m.details?.architecture && (
                          <div>
                            <div className="text-[10.5px] uppercase tracking-wider text-ink-4">Architecture</div>
                            <div className="text-ink-2 mt-0.5">{m.details.architecture}</div>
                          </div>
                        )}
                        {m.details?.metrics && m.details.metrics.length > 0 && (
                          <div>
                            <div className="text-[10.5px] uppercase tracking-wider text-ink-4">Metrics</div>
                            <div className="text-ink-2 mt-0.5">{m.details.metrics.join(' · ')}</div>
                          </div>
                        )}
                        {m.details?.trade_offs && m.details.trade_offs.length > 0 && (
                          <div>
                            <div className="text-[10.5px] uppercase tracking-wider text-ink-4">Trade-offs</div>
                            <ul className="list-disc pl-4 text-ink-2 mt-0.5 space-y-0.5">
                              {m.details.trade_offs.map((t, idx) => (
                                <li key={idx}>{t}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {m.details?.bugs_or_challenges && m.details.bugs_or_challenges.length > 0 && (
                          <div>
                            <div className="text-[10.5px] uppercase tracking-wider text-ink-4">Bugs / Challenges</div>
                            <ul className="list-disc pl-4 text-ink-2 mt-0.5 space-y-0.5">
                              {m.details.bugs_or_challenges.map((b, idx) => (
                                <li key={idx}>{b}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {m.weak_spots && m.weak_spots.length > 0 && (
                          <div>
                            <div className="text-[10.5px] uppercase tracking-wider text-warn">Weak Spots to Drill</div>
                            <ul className="list-disc pl-4 text-ink-2 mt-0.5 space-y-0.5">
                              {m.weak_spots.map((w, idx) => (
                                <li key={idx}>{w}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete memory?"
        body={pendingDelete ? `This permanently removes "${pendingDelete.subject}" from learned memory.` : ''}
        confirmLabel="Delete memory"
        danger
        onClose={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
};
