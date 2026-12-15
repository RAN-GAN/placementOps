import React, { useMemo } from 'react';
import { Placement, CandidateProfile } from '../types';
import { formatRelativeDeadline } from '../lib/useFilters';
import { Button, EmptyState, rowMotionClass, SkeletonBar, STAGE_LABELS, useAnimatedRows } from '../ui';
import { ArrowRight, CheckCircle2, ExternalLink, Inbox, Pencil, Plus, Sparkles } from 'lucide-react';

interface Props {
  placements: Placement[];
  profile: CandidateProfile | null;
  isLoading?: boolean;
  onOpen: (id: number) => void;
  onAdd: () => void;
  onAskAgy: () => void;
  onGoPipeline: () => void;
  onGoTable: (filters: Record<string, string>) => void;
  onEditProfile: () => void;
}

type BucketItem = { p: Placement; reason: string; dueLabel?: string; dueTone?: string };
type Bucket = { key: string; label: string; tone: string; dot: string; items: BucketItem[] };

function parseDate(s?: string): Date | null {
  if (!s?.trim()) return null;
  const d = new Date(s.trim().replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d;
}

export const TodayView: React.FC<Props> = ({
  placements,
  profile,
  isLoading,
  onOpen,
  onAdd,
  onAskAgy,
  onGoPipeline,
  onGoTable,
  onEditProfile,
}) => {
  const now = Date.now();
  const day = 86_400_000;

  const buckets = useMemo<Bucket[]>(() => {
    const overdue: Bucket = { key: 'overdue', label: 'Overdue', tone: 'text-bad', dot: 'bg-bad', items: [] };
    const soon: Bucket = { key: 'soon', label: 'Due within 48h', tone: 'text-warn', dot: 'bg-warn', items: [] };
    const upcoming: Bucket = { key: 'upcoming', label: 'Upcoming (7 days)', tone: 'text-info', dot: 'bg-info', items: [] };
    const waiting: Bucket = { key: 'waiting', label: 'Waiting on response', tone: 'text-ink-2', dot: 'bg-ink-3', items: [] };
    const stale: Bucket = { key: 'stale', label: 'Needs review', tone: 'text-ink-3', dot: 'bg-ink-4', items: [] };

    for (const p of placements) {
      const terminal = p.status === 'Offer' || p.status === 'Rejected';
      const dl = parseDate(p.deadline);
      const oa = parseDate(p.oa_date);
      const iv = parseDate(p.interview_date);
      const updated = parseDate(p.updated_at);
      const rel = formatRelativeDeadline(p.deadline);

      if (p.status === 'Discovered' && dl && dl.getTime() < now) {
        overdue.items.push({
          p,
          reason: 'Deadline passed while still Discovered',
          dueLabel: rel.label,
          dueTone: 'text-bad',
        });
        continue;
      }

      if (!terminal && dl) {
        const diff = dl.getTime() - now;
        if (diff >= 0 && diff <= 2 * day) {
          soon.items.push({
            p,
            reason: 'Application deadline',
            dueLabel: rel.label,
            dueTone: 'text-warn',
          });
          continue;
        }
      }

      if (!terminal) {
        const nextEvent = [oa, iv]
          .filter(Boolean)
          .map((d) => d!.getTime())
          .filter((t) => t >= now && t <= now + 7 * day)
          .sort((a, b) => a - b)[0];
        if (nextEvent) {
          const isOa = oa && oa.getTime() === nextEvent;
          const eventRel = formatRelativeDeadline(isOa ? p.oa_date : p.interview_date);
          upcoming.items.push({
            p,
            reason: isOa ? 'Online assessment scheduled' : 'Interview scheduled',
            dueLabel: eventRel.label,
            dueTone: 'text-info',
          });
          continue;
        }
      }

      if ((p.status === 'Applied' || p.status === 'OA Scheduled') && updated) {
        const idle = now - updated.getTime();
        if (idle >= 7 * day) {
          waiting.items.push({
            p,
            reason: `No status update for ${Math.floor(idle / day)}d`,
          });
          continue;
        }
      }

      if (!terminal && updated) {
        const idle = now - updated.getTime();
        if (idle >= 14 * day) {
          stale.items.push({
            p,
            reason: `Unchanged for ${Math.floor(idle / day)}d`,
          });
        }
      }
    }

    const byDeadline = (a: BucketItem, b: BucketItem) =>
      (parseDate(a.p.deadline)?.getTime() ?? Infinity) - (parseDate(b.p.deadline)?.getTime() ?? Infinity);
    overdue.items.sort(byDeadline);
    soon.items.sort(byDeadline);
    upcoming.items.sort(byDeadline);
    return [overdue, soon, upcoming, waiting, stale].filter((b) => b.items.length > 0);
  }, [placements, now]);

  const nextDeadlines = useMemo(() => {
    return placements
      .filter((p) => !['Offer', 'Rejected'].includes(p.status) && parseDate(p.deadline))
      .map((p) => ({ p, d: parseDate(p.deadline)!, rel: formatRelativeDeadline(p.deadline) }))
      .filter((x) => x.d.getTime() >= now)
      .sort((a, b) => a.d.getTime() - b.d.getTime())
      .slice(0, 5);
  }, [placements, now]);

  const stats = useMemo(() => {
    const active = placements.filter((p) => !['Offer', 'Rejected'].includes(p.status)).length;
    const inProcess = placements.filter((p) =>
      p.status === 'Applied' || p.status === 'OA Scheduled' || p.status === 'Interview',
    ).length;
    const interviews = placements.filter((p) => p.status === 'Interview').length;
    const offers = placements.filter((p) => p.status === 'Offer').length;
    return { total: placements.length, active, inProcess, interviews, offers };
  }, [placements]);

  if (isLoading && placements.length === 0) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-[1320px] mx-auto p-4 sm:p-6 space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-px rounded-card border border-hair bg-hair overflow-hidden">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="bg-panel p-4 space-y-2.5">
                <SkeletonBar className="h-3 w-20" />
                <SkeletonBar className="h-6 w-12" />
                <SkeletonBar className="h-3 w-24" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-[1.5fr_1fr] gap-5">
            <div className="rounded-card border border-hair bg-panel p-5 space-y-3">
              <SkeletonBar className="h-4 w-32" />
              <SkeletonBar className="h-12 w-full" />
              <SkeletonBar className="h-12 w-full" />
              <SkeletonBar className="h-12 w-full" />
            </div>
            <div className="rounded-card border border-hair bg-panel p-5 space-y-3">
              <SkeletonBar className="h-4 w-32" />
              <SkeletonBar className="h-10 w-full" />
              <SkeletonBar className="h-10 w-full" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const animatedDeadlines = useAnimatedRows(nextDeadlines, (x) => x.p._uiKey ?? x.p.id, {
    isLoading,
  });

  const totalActionable = buckets.reduce((acc, b) => acc + b.items.length, 0);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="max-w-[1320px] mx-auto p-4 sm:p-6 space-y-5">
        {/* KPI strip */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-px rounded-card border border-hair bg-hair overflow-hidden">
          {[
            { label: 'Active drives', value: stats.active, sub: `${stats.total} tracked` },
            { label: 'In process', value: stats.inProcess, sub: 'applied to interview' },
            { label: 'Interviews', value: stats.interviews, sub: stats.interviews > 0 ? 'active rounds' : 'none scheduled' },
            {
              label: 'Offers',
              value: stats.offers,
              sub: stats.offers > 0 ? `${stats.offers} secured` : 'none yet',
              accent: stats.offers > 0,
            },
            {
              label: 'Next deadline',
              value: nextDeadlines[0] ? nextDeadlines[0].rel.label : '—',
              sub: nextDeadlines[0]?.p.company_name || 'no upcoming due',
              monoText: true,
            },
          ].map((k) => (
            <div key={k.label} className="bg-panel px-4 py-3.5">
              <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3">
                {k.label}
              </div>
              <div
                className={`mt-1.5 font-mono font-semibold tracking-[-0.025em] ${
                  k.monoText ? 'text-[19px] leading-7' : 'text-[22px] leading-7'
                } ${k.accent ? 'text-ok' : 'text-ink'}`}
              >
                {k.value}
              </div>
              <div className="mt-1 text-[11.5px] text-ink-3 truncate">{k.sub}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[1.55fr_1fr] gap-5 items-start">
          {/* Action queue */}
          <section className="rounded-card border border-hair bg-panel overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-hair">
              <div className="flex items-center gap-2.5">
                <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">Action queue</h2>
                {totalActionable > 0 && (
                  <span className="font-mono text-[11px] text-ink-3">{totalActionable}</span>
                )}
              </div>
              <button
                type="button"
                onClick={onGoPipeline}
                className="inline-flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink transition-colors"
              >
                Open pipeline
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {placements.length === 0 ? (
              <EmptyState
                icon={<Inbox className="w-4 h-4" />}
                title="No drives tracked yet"
                description="Paste a placement notice for Pops to evaluate against your profile, or record a drive manually."
                actions={
                  <>
                    <Button variant="primary" size="md" onClick={onAskAgy}>
                      <Sparkles className="w-3.5 h-3.5" />
                      Paste a notice
                    </Button>
                    <Button variant="secondary" size="md" onClick={onAdd}>
                      <Plus className="w-3.5 h-3.5" />
                      Add manually
                    </Button>
                  </>
                }
              />
            ) : buckets.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 className="w-4 h-4 text-ok" />}
                title="All caught up"
                description="No overdue deadlines, upcoming assessments in the next 7 days, or stalled drives."
                actions={
                  <Button variant="secondary" size="sm" onClick={onGoPipeline}>
                    View full pipeline
                  </Button>
                }
              />
            ) : (
              <div className="divide-y divide-hair">
                {buckets.map((b) => (
                  <div key={b.key} className="px-4 py-3.5">
                    <div className="flex items-center gap-2 mb-2">
                      <span className={`h-1.5 w-1.5 rounded-full ${b.dot}`} aria-hidden />
                      <span className={`text-[11px] font-semibold uppercase tracking-[0.06em] ${b.tone}`}>
                        {b.label}
                      </span>
                      <span className="font-mono text-[11px] text-ink-4">{b.items.length}</span>
                    </div>

                    <div className="space-y-0.5">
                      {b.items.slice(0, 5).map(({ p, reason, dueLabel, dueTone }) => (
                        <div
                          key={p.id}
                          className="group flex items-center gap-3 rounded-control px-2.5 py-2 hover:bg-card-hover transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => onOpen(p.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-[13px] font-medium text-ink truncate">
                                {p.company_name}
                              </span>
                              <span className="text-[12px] text-ink-3 truncate">{p.role}</span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-ink-3 truncate">
                              <span>{reason}</span>
                              <span className="text-ink-4">·</span>
                              <span className="text-ink-3">{STAGE_LABELS[p.status] || p.status}</span>
                            </div>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            {dueLabel && (
                              <span
                                title={p.deadline}
                                className={`font-mono text-[11.5px] ${dueTone || 'text-ink-3'}`}
                              >
                                {dueLabel}
                              </span>
                            )}
                            {p.apply_url && p.status === 'Discovered' && (
                              <a
                                href={p.apply_url}
                                target="_blank"
                                rel="noreferrer"
                                title={`Apply to ${p.company_name}`}
                                aria-label={`Apply to ${p.company_name}`}
                                className="grid h-7 w-7 place-items-center rounded-control text-ink-3 hover:bg-card hover:text-ink opacity-80 group-hover:opacity-100"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpen(p.id)}
                              aria-label={`Open ${p.company_name}`}
                              className="grid h-7 w-7 place-items-center rounded-control text-ink-4 group-hover:text-ink transition-colors"
                            >
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}

                      {b.items.length > 5 && (
                        <button
                          type="button"
                          onClick={() => onGoTable({})}
                          className="px-2.5 py-1.5 text-[11.5px] text-ink-3 hover:text-ink transition-colors"
                        >
                          View all {b.items.length} in Table →
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Right column */}
          <div className="space-y-4">
            <section className="rounded-card border border-hair bg-panel overflow-hidden">
              <div className="px-4 py-3 border-b border-hair flex items-center justify-between">
                <h2 className="text-[13.5px] font-semibold tracking-[-0.015em] text-ink">
                  Upcoming deadlines
                </h2>
                <span className="font-mono text-[11px] text-ink-4">
                  {nextDeadlines.length} queued
                </span>
              </div>
              <div className="p-2">
                {animatedDeadlines.length === 0 ? (
                  <div className="px-3 py-8 text-center text-[12px] text-ink-3">
                    No upcoming deadlines recorded.
                  </div>
                ) : (
                  animatedDeadlines.map(({ item: { p, d, rel }, key, motion }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onOpen(p.id)}
                      className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-control hover:bg-card-hover transition-colors duration-[120ms] text-left ${rowMotionClass(motion)}`}
                    >
                      <div className="w-10 h-10 rounded-control border border-hair bg-card shrink-0 flex flex-col items-center justify-center">
                        <span className="font-mono text-[13px] font-semibold leading-none text-ink">
                          {d.getDate()}
                        </span>
                        <span className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.06em] text-ink-3">
                          {d.toLocaleString(undefined, { month: 'short' })}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-medium text-ink truncate">
                          {p.company_name}
                        </div>
                        <div className="text-[11.5px] text-ink-3 truncate">{p.role}</div>
                      </div>
                      <span
                        title={p.deadline}
                        className={`font-mono text-[11px] shrink-0 ${
                          rel.state === 'urgent' ? 'text-warn' : rel.state === 'soon' ? 'text-info' : 'text-ink-3'
                        }`}
                      >
                        {rel.label}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-card border border-hair bg-panel overflow-hidden">
              <div className="px-4 py-3 border-b border-hair flex items-center justify-between gap-2">
                <h2 className="text-[13.5px] font-semibold tracking-[-0.015em] text-ink">
                  Academic readiness
                </h2>
                <button
                  type="button"
                  onClick={onEditProfile}
                  className="inline-flex items-center gap-1 text-[11.5px] text-ink-3 hover:text-ink transition-colors"
                >
                  <Pencil className="w-3 h-3" />
                  Edit
                </button>
              </div>
              <div className="px-4 py-3.5">
                {profile ? (
                  <div className="space-y-3 text-[12px]">
                    <div className="grid grid-cols-3 gap-px rounded-control border border-hair bg-hair overflow-hidden">
                      <div className="bg-card px-3 py-2">
                        <div className="text-[10px] uppercase tracking-[0.06em] text-ink-4">CGPA</div>
                        <div className="mt-0.5 font-mono text-[14px] font-semibold text-ink">
                          {profile.education.cgpa.toFixed(2)}
                        </div>
                      </div>
                      <div className="bg-card px-3 py-2">
                        <div className="text-[10px] uppercase tracking-[0.06em] text-ink-4">Backlogs</div>
                        <div className="mt-0.5 font-mono text-[14px] font-semibold text-ink">
                          {profile.education.active_backlogs}
                        </div>
                      </div>
                      <div className="bg-card px-3 py-2">
                        <div className="text-[10px] uppercase tracking-[0.06em] text-ink-4">Batch</div>
                        <div className="mt-0.5 font-mono text-[14px] font-semibold text-ink">
                          {profile.education.graduation_year}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-3 text-[12px]">
                      <span className="text-ink-3 shrink-0">Program</span>
                      <span className="text-ink text-right truncate">{profile.education.degree}</span>
                    </div>

                    {(() => {
                      const topSkills = [
                        ...(profile.skills?.languages || []),
                        ...(profile.skills?.frontend || []),
                        ...(profile.skills?.backend || []),
                        ...(profile.skills?.tools_and_devops || []),
                      ].slice(0, 10);
                      if (topSkills.length === 0) return null;
                      return (
                        <div className="pt-2.5 border-t border-hair">
                          <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-4 mb-2">
                            Core skills
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {topSkills.map((s) => (
                              <span
                                key={s}
                                className="px-2 py-0.5 rounded-control border border-hair bg-card text-[11px] text-ink-2"
                              >
                                {s}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="py-4 text-center space-y-2.5">
                    <p className="text-[12px] text-ink-3">
                      Configure your profile to enable automatic eligibility and skill-fit scoring.
                    </p>
                    <Button variant="secondary" size="sm" onClick={onEditProfile}>
                      Set up profile
                    </Button>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
