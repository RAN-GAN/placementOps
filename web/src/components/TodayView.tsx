import React, { useMemo } from 'react';
import { Placement, CandidateProfile } from '../types';
import { formatRelativeDeadline } from '../lib/useFilters';
import { ArrowRight, Sparkles, Plus, Inbox } from 'lucide-react';

interface Props {
  placements: Placement[];
  profile: CandidateProfile | null;
  onOpen: (id: number) => void;
  onAdd: () => void;
  onAskAgy: () => void;
  onGoPipeline: () => void;
  onGoTable: (filters: any) => void;
}

type Bucket = { key: string; label: string; tone: string; items: { p: Placement; reason: string }[] };

function parseDate(s?: string): Date | null {
  if (!s?.trim()) return null;
  const d = new Date(s.trim().replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d;
}

export const TodayView: React.FC<Props> = ({ placements, profile, onOpen, onAdd, onAskAgy, onGoPipeline, onGoTable }) => {
  const now = Date.now();
  const day = 86400000;

  const buckets = useMemo<Bucket[]>(() => {
    const soon: Bucket = { key: 'soon', label: 'Next 48 hours', tone: 'text-warn', items: [] };
    const upcoming: Bucket = { key: 'upcoming', label: 'Upcoming (7 days)', tone: 'text-info', items: [] };
    const waiting: Bucket = { key: 'waiting', label: 'Waiting on them', tone: 'text-ink-2', items: [] };
    const stale: Bucket = { key: 'stale', label: 'Stale', tone: 'text-ink-3', items: [] };

    for (const p of placements) {
      const terminal = p.status === 'Offer' || p.status === 'Rejected';
      const dl = parseDate(p.deadline);
      const oa = parseDate(p.oa_date);
      const iv = parseDate(p.interview_date);
      const updated = parseDate(p.updated_at);

      if (!terminal && dl) {
        const diff = dl.getTime() - now;
        if (diff >= 0 && diff <= 2 * day) {
          soon.items.push({ p, reason: 'Deadline approaching' });
          continue;
        }
      }

      if (!terminal) {
        const nextEvent = [oa, iv].filter(Boolean).map((d) => d!.getTime()).filter((t) => t >= now && t <= now + 7 * day).sort((a, b) => a - b)[0];
        if (nextEvent) {
          const isOa = oa && oa.getTime() === nextEvent;
          upcoming.items.push({ p, reason: isOa ? 'Online assessment' : 'Interview' });
          continue;
        }
      }

      if ((p.status === 'Applied' || p.status === 'OA Scheduled') && updated) {
        const idle = now - updated.getTime();
        if (idle >= 7 * day) {
          waiting.items.push({ p, reason: `No update for ${Math.floor(idle / day)}d` });
          continue;
        }
      }

      if (!terminal && updated) {
        const idle = now - updated.getTime();
        if (idle >= 14 * day) {
          stale.items.push({ p, reason: `Stale for ${Math.floor(idle / day)}d` });
        }
      }
    }

    const byUrgency = (a: any, b: any) => (parseDate(a.p.deadline)?.getTime() ?? Infinity) - (parseDate(b.p.deadline)?.getTime() ?? Infinity);
    soon.items.sort(byUrgency); upcoming.items.sort(byUrgency);
    return [soon, upcoming, waiting, stale].filter((b) => b.items.length > 0);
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
    const applied = placements.filter((p) => p.status === 'Applied' || p.status === 'OA Scheduled' || p.status === 'Interview').length;
    const interviews = placements.filter((p) => p.status === 'Interview').length;
    const offers = placements.filter((p) => p.status === 'Offer').length;
    return { total: placements.length, active, applied, interviews, offers };
  }, [placements]);

  const hasAnything = placements.length > 0;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="max-w-[1400px] mx-auto p-3 sm:p-4 lg:p-5 space-y-4">
        {/* KPI strip */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-px rounded-lg border border-hair bg-hair overflow-hidden">
          {[
            { label: 'Active drives', value: stats.active, sub: `${stats.total} total` },
            { label: 'In process', value: stats.applied, sub: 'applied → interview' },
            { label: 'Interviews', value: stats.interviews, sub: 'needs prep' },
            { label: 'Offers', value: stats.offers, sub: stats.offers > 0 ? 'nice' : 'keep going', accent: stats.offers > 0 },
            { label: 'Next deadline', value: nextDeadlines[0] ? nextDeadlines[0].rel.label : '—', sub: nextDeadlines[0]?.p.company_name || 'none queued', mono: false },
          ].map((k) => (
            <div key={k.label} className="bg-panel px-3.5 py-3">
              <div className="text-[10px] uppercase tracking-[0.08em] text-ink-4">{k.label}</div>
              <div className={`mt-1.5 ${(k as any).mono === false ? 'text-[18px]' : 'text-[22px] font-mono'} font-semibold tracking-[-0.02em] ${(k as any).accent ? 'text-ok' : 'text-ink'}`}>{k.value}</div>
              <div className="mt-0.5 text-[11px] text-ink-3 truncate">{k.sub}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[1.5fr_1fr] gap-4 items-start">
          {/* Action queue */}
          <section className="rounded-lg border border-hair bg-panel">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-hair">
              <div>
                <h2 className="text-[14px] font-semibold text-ink tracking-[-0.01em]">Action queue</h2>
                <p className="text-[11px] text-ink-3 mt-0.5">What needs your attention now.</p>
              </div>
              <button onClick={onGoPipeline} className="text-[11px] text-ink-3 hover:text-ink inline-flex items-center gap-1">
                Open pipeline <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {!hasAnything ? (
              <div className="px-6 py-14 text-center">
                <div className="mx-auto w-10 h-10 rounded-full border border-hair grid place-items-center text-ink-3 mb-3">
                  <Inbox className="w-4 h-4" />
                </div>
                <h3 className="text-[16px] font-semibold text-ink tracking-[-0.01em]">No drives yet</h3>
                <p className="mt-1 text-[12px] text-ink-3 max-w-[340px] mx-auto leading-relaxed">
                  Paste a placement notice and Pops will evaluate your eligibility, extract details, and save it to your tracker automatically.
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button onClick={onAskAgy} className="h-8 px-3 rounded-control border border-white/20 bg-[#ededed] text-black text-[12px] font-semibold inline-flex items-center gap-1.5 hover:bg-white">
                    <Sparkles className="w-3.5 h-3.5" /> Paste a notice
                  </button>
                  <button onClick={onAdd} className="h-8 px-3 rounded-control border border-hair text-[12px] text-ink-2 hover:border-hair-strong hover:text-white inline-flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" /> Add manually
                  </button>
                </div>
              </div>
            ) : buckets.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <div className="text-[14px] font-medium text-ink">You're clear.</div>
                <p className="mt-1 text-[12px] text-ink-3">No imminent assessments, no stale drives.</p>
              </div>
            ) : (
              <div className="divide-y divide-hair">
                {buckets.map((b) => (
                  <div key={b.key} className="px-4 py-3">
                    <div className="flex items-center gap-2 mb-2">
                      <span className={`text-[11px] font-medium uppercase tracking-[0.06em] ${b.tone}`}>{b.label}</span>
                      <span className="font-mono text-[10px] text-ink-4">{b.items.length}</span>
                    </div>
                    <div className="space-y-1">
                      {b.items.slice(0, 5).map(({ p, reason }) => (
                        <button key={p.id} onClick={() => onOpen(p.id)}
                          className="w-full flex items-center gap-3 rounded-control px-2 py-2 text-left hover:bg-card-hover group">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-[13px] font-medium text-ink truncate">{p.company_name}</span>
                              <span className="text-[11px] text-ink-3 truncate">{p.role}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-ink-4 truncate">{reason} · {p.status}</div>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-ink-4 opacity-0 group-hover:opacity-100 shrink-0" />
                        </button>
                      ))}
                      {b.items.length > 5 && (
                        <button onClick={() => onGoTable({})} className="px-2 py-1 text-[11px] text-ink-3 hover:text-ink">
                          +{b.items.length - 5} more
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
            <section className="rounded-lg border border-hair bg-panel">
              <div className="px-4 py-3 border-b border-hair">
                <h2 className="text-[13px] font-semibold text-ink">Next deadlines</h2>
              </div>
              <div className="p-2">
                {nextDeadlines.length === 0 ? (
                  <div className="px-2 py-6 text-center text-[12px] text-ink-4">No upcoming deadlines.</div>
                ) : nextDeadlines.map(({ p, d, rel }) => (
                  <button key={p.id} onClick={() => onOpen(p.id)} className="w-full flex items-center gap-3 px-2 py-2 rounded-control hover:bg-card-hover text-left">
                    <div className="w-10 shrink-0 text-center">
                      <div className="font-mono text-[14px] font-semibold text-ink">{d.getDate()}</div>
                      <div className="text-[9px] uppercase tracking-[0.06em] text-ink-4">{d.toLocaleString(undefined, { month: 'short' })}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] text-ink truncate">{p.company_name}</div>
                      <div className="text-[10px] text-ink-4 truncate">{p.role}</div>
                    </div>
                    <span className={`font-mono text-[10px] shrink-0 ${rel.state === 'urgent' ? 'text-warn' : 'text-ink-3'}`}>{rel.label}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="rounded-lg border border-hair bg-panel">
              <div className="px-4 py-3 border-b border-hair flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-ink">Profile readiness</h2>
                <span className="font-mono text-[10px] text-ink-4">{profile ? 'from profile.json' : 'no profile'}</span>
              </div>
              <div className="px-4 py-3">
                {profile ? (
                  <div className="space-y-2 text-[12px]">
                    <div className="flex justify-between"><span className="text-ink-3">CGPA</span><span className="font-mono text-ink">{profile.education.cgpa.toFixed(2)}</span></div>
                    <div className="flex justify-between"><span className="text-ink-3">Backlogs</span><span className="font-mono text-ink">{profile.education.active_backlogs}</span></div>
                    <div className="flex justify-between"><span className="text-ink-3">Batch</span><span className="font-mono text-ink">{profile.education.graduation_year}</span></div>
                    <div className="flex justify-between"><span className="text-ink-3">Degree</span><span className="text-ink text-right ml-4 truncate">{profile.education.degree}</span></div>
                    <div className="pt-2 border-t border-hair">
                      <div className="text-[10px] uppercase tracking-[0.06em] text-ink-4 mb-1.5">Skills</div>
                      <div className="flex flex-wrap gap-1">
                        {[...profile.skills.languages, ...profile.skills.frontend, ...profile.skills.backend, ...profile.skills.tools_and_devops].slice(0, 10).map((s) => (
                          <span key={s} className="px-1.5 py-0.5 rounded border border-hair bg-card text-[10px] text-ink-2">{s}</span>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-[12px] text-ink-4">Load a profile.json to see readiness and enable eligibility checks.</div>
                )}
              </div>
            </section>

            <section className="rounded-lg border border-hair bg-panel p-3 flex gap-2">
              <button onClick={onAskAgy} className="flex-1 h-9 rounded-control border border-hair text-[12px] text-ink-2 hover:border-hair-strong hover:text-white inline-flex items-center justify-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Ask Pops
              </button>
              <button onClick={onAdd} className="flex-1 h-9 rounded-control border border-white/20 bg-[#ededed] text-black text-[12px] font-semibold hover:bg-white inline-flex items-center justify-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Add drive
              </button>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
