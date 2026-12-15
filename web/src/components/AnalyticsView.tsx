import React, { useMemo } from 'react';
import { BarChart3, Pencil } from 'lucide-react';
import { PlacementMetrics, CandidateProfile, Placement } from '../types';
import { EmptyState } from '../ui';

interface Props {
  metrics: PlacementMetrics;
  profile: CandidateProfile | null;
  placements?: Placement[];
  onEditProfile?: () => void;
}

const PanelHead: React.FC<{ title: string; sub?: string; right?: React.ReactNode }> = ({ title, sub, right }) => (
  <div className="flex items-center gap-2 px-4 py-3 border-b border-hair">
    <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-ink">{title}</h3>
    {right}
    {sub && <span className="ml-auto font-mono text-[10.5px] text-ink-3">{sub}</span>}
  </div>
);

const pctOf = (value: number, total: number) => (total > 0 ? `${Math.round((value / total) * 100)}%` : '—');
const ratio = (value: number, total: number) => (total > 0 ? Math.min(100, (value / total) * 100) : 0);

export const AnalyticsView: React.FC<Props> = ({ metrics, profile, placements = [], onEditProfile }) => {
  const total = metrics.total_drives;

  const stageLabel: Record<string, string> = {
    Discovered: 'Drives evaluated',
    Applied: 'Applications submitted',
    'OA Scheduled': 'Online assessments',
    Interview: 'Interview rounds',
    Offer: 'Offers secured',
  };

  const funnel = useMemo(() => {
    if (metrics.funnel_stages && metrics.funnel_stages.length > 0) {
      return metrics.funnel_stages;
    }
    return [
      { stage: 'Discovered', reached_count: total, conversion_pct: total > 0 ? 100 : 0, step_conversion_pct: total > 0 ? 100 : 0 },
      { stage: 'Applied', reached_count: metrics.applied_count, conversion_pct: ratio(metrics.applied_count, total), step_conversion_pct: ratio(metrics.applied_count, total) },
      { stage: 'OA Scheduled', reached_count: metrics.oa_count, conversion_pct: ratio(metrics.oa_count, total), step_conversion_pct: ratio(metrics.oa_count, metrics.applied_count) },
      { stage: 'Interview', reached_count: metrics.interview_count, conversion_pct: ratio(metrics.interview_count, total), step_conversion_pct: ratio(metrics.interview_count, metrics.oa_count) },
      { stage: 'Offer', reached_count: metrics.offer_count, conversion_pct: ratio(metrics.offer_count, total), step_conversion_pct: ratio(metrics.offer_count, metrics.interview_count) },
    ];
  }, [metrics, total]);

  const stageCount = (name: string, fallback: number) =>
    funnel.find((f) => f.stage === name)?.reached_count ?? fallback;

  const reachedApplied = stageCount('Applied', metrics.applied_count);
  const reachedOA = stageCount('OA Scheduled', metrics.oa_count);
  const reachedInterview = stageCount('Interview', metrics.interview_count);
  const reachedOffer = stageCount('Offer', metrics.offer_count);

  const appliedRate = pctOf(reachedApplied, total);
  const oaRate = pctOf(reachedOA, reachedApplied);
  const interviewRate = pctOf(reachedInterview, reachedOA);
  const offerRate = pctOf(reachedOffer, reachedInterview);
  const endToEnd = total > 0 ? ((reachedOffer / total) * 100).toFixed(1) : '0.0';

  const offerPkgs = placements
    .filter((p) => p.status === 'Offer' && (p.ctc_numeric || 0) > 0)
    .map((p) => p.ctc_numeric);
  const offerAvg = offerPkgs.length ? offerPkgs.reduce((a, b) => a + b, 0) / offerPkgs.length : 0;
  const offerMax = offerPkgs.length ? Math.max(...offerPkgs) : 0;

  const kpis = [
    { label: 'Total drives', value: String(total), sub: `${metrics.eligible_count} eligible` },
    { label: 'Applied', value: String(reachedApplied), sub: `${appliedRate} of drives` },
    { label: 'Assessments', value: String(reachedOA), sub: reachedApplied > 0 ? `${oaRate} of applied` : 'no applications yet' },
    { label: 'Interviews', value: String(reachedInterview), sub: reachedOA > 0 ? `${interviewRate} of assessments` : 'no assessments yet' },
    {
      label: 'Offers',
      value: String(reachedOffer),
      sub: reachedInterview > 0 ? `${offerRate} of interviews` : 'no interviews yet',
      accent: reachedOffer > 0 ? 'text-ok' : 'text-ink',
    },
    {
      label: 'Offer package',
      value: offerAvg > 0 ? offerAvg.toFixed(1) : '—',
      unit: offerAvg > 0 ? 'LPA' : undefined,
      sub:
        offerAvg > 0
          ? `avg of ${offerPkgs.length} offer${offerPkgs.length === 1 ? '' : 's'} · peak ${offerMax.toFixed(1)}`
          : 'no offers yet',
    },
  ];

  const matchedSkills = useMemo(() => [...(metrics.matched_skills ?? [])].sort((a, b) => b.count - a.count), [metrics.matched_skills]);
  const missingSkills = useMemo(() => [...(metrics.missing_skills ?? [])].sort((a, b) => b.count - a.count), [metrics.missing_skills]);
  const maxMatched = matchedSkills[0]?.count ?? 1;
  const maxMissing = missingSkills[0]?.count ?? 1;

  const degree = profile?.education?.degree ?? '';
  const branch = profile?.education?.branch ?? '';
  const showBranch = branch.length > 0 && !degree.toLowerCase().includes(branch.toLowerCase());
  const cgpaTone = !profile ? 'text-ink' : profile.education.cgpa >= 7.5 ? 'text-ok' : profile.education.cgpa >= 6.0 ? 'text-warn' : 'text-bad';
  const backlogTone = !profile ? 'text-ink' : profile.education.active_backlogs > 0 ? 'text-bad' : 'text-ok';

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      <div className="h-11 flex-none flex items-center gap-3 px-4 sm:px-5 border-b border-hair bg-canvas">
        <span className="text-[13px] font-semibold tracking-[-0.015em] text-ink">Season overview</span>
        <span className="font-mono text-[11px] text-ink-3">
          {total} evaluated {total === 1 ? 'drive' : 'drives'}
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-[1320px] mx-auto space-y-5">
          {/* KPI Grid */}
          <div className="rounded-card border border-hair bg-hair overflow-hidden grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px">
            {kpis.map((k) => (
              <div key={k.label} className="bg-panel px-4 py-3.5">
                <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3">{k.label}</div>
                <div className={`mt-2 font-mono text-[22px] font-semibold tracking-[-0.03em] ${k.accent ?? 'text-ink'}`}>
                  {k.value}
                  {k.unit && <span className="ml-1 text-[11px] font-normal tracking-normal text-ink-3">{k.unit}</span>}
                </div>
                <div className="mt-1 text-[11.5px] text-ink-3">{k.sub}</div>
              </div>
            ))}
          </div>

          {total === 0 ? (
            <div className="rounded-card border border-hair bg-panel">
              <EmptyState
                icon={<BarChart3 className="w-4 h-4" />}
                title="No season analytics yet"
                description="Add placement drives and advance them through stages to unlock funnel conversion rates, stage velocity, and skill gap analysis."
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-5 items-start">
                <div className="rounded-card border border-hair bg-panel overflow-hidden">
                  <PanelHead title="Recruitment funnel & velocity" sub="stage-reached from status history" />
                  <div className="px-4 pt-2 pb-4">
                    {funnel.map((s, i) => {
                      const last = i === funnel.length - 1;
                      const med = typeof s.median_days === 'number' ? `${s.median_days.toFixed(1)}d med` : '—';
                      return (
                        <div key={s.stage}>
                          <div className="grid grid-cols-[22px_1fr_44px_52px_68px] gap-2 items-center pt-3">
                            <span className="font-mono text-[10.5px] text-ink-4">{String(i + 1).padStart(2, '0')}</span>
                            <span className={`text-[12.5px] truncate ${last ? 'text-ok font-medium' : 'text-ink-2'}`}>
                              {stageLabel[s.stage] || s.stage}
                            </span>
                            <span className={`text-right font-mono text-[12.5px] font-medium ${last ? 'text-ok' : 'text-ink'}`}>
                              {s.reached_count}
                            </span>
                            <span className={`text-right font-mono text-[11px] ${last ? 'text-ok' : 'text-ink-3'}`}>
                              {pctOf(s.reached_count, total)}
                            </span>
                            <span
                              className="text-right font-mono text-[10.5px] text-ink-3"
                              title="Median days spent in this stage before advancing"
                            >
                              {med}
                            </span>
                          </div>
                          <div className="h-1 bg-elevated rounded-full mt-1.5 overflow-hidden">
                            <div
                              className={`h-full w-full origin-left rounded-full transition-transform duration-200 ${last ? 'bg-ok' : 'bg-ink-3'}`}
                              style={{
                                transform: `scaleX(${
                                  (last
                                    ? Math.max(ratio(s.reached_count, total), s.reached_count > 0 ? 1.5 : 0)
                                    : ratio(s.reached_count, total)) / 100
                                })`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                    <div className="flex items-center justify-between mt-4 pt-3 border-t border-hair text-[12px] text-ink-2">
                      <span>End-to-end conversion</span>
                      <span className="font-mono font-medium text-ink">{endToEnd}%</span>
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-ink-3 leading-relaxed">
                      Counts every drive that reached each stage in status history, even if later closed.
                    </p>
                  </div>
                </div>

                <div className="rounded-card border border-hair bg-panel overflow-hidden">
                  <PanelHead
                    title="Candidate standing"
                    right={
                      onEditProfile && (
                        <button
                          type="button"
                          onClick={onEditProfile}
                          className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-ink-3 hover:text-ink transition-colors"
                          title="Edit profile.json"
                        >
                          <Pencil className="h-3 w-3" />
                          profile.json
                        </button>
                      )
                    }
                  />
                  {profile ? (
                    <div className="px-4 py-3.5">
                      <div className="text-[14px] font-semibold text-ink">{profile.name}</div>
                      <div className="text-[12px] text-ink-2 mt-0.5">{profile.education.college}</div>
                      <div className="font-mono text-[11px] text-ink-3 mt-1 leading-relaxed">
                        {degree}
                        {showBranch && ` · ${branch}`}
                      </div>
                      <div className="grid grid-cols-3 border-y border-hair mt-3.5 divide-x divide-hair">
                        <div className="py-3 pr-3">
                          <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">CGPA</div>
                          <div className={`mt-1 font-mono text-[18px] font-semibold ${cgpaTone}`}>
                            {profile.education.cgpa.toFixed(2)}
                          </div>
                        </div>
                        <div className="py-3 px-4">
                          <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">Backlogs</div>
                          <div className={`mt-1 font-mono text-[18px] font-semibold ${backlogTone}`}>
                            {profile.education.active_backlogs}
                          </div>
                        </div>
                        <div className="py-3 pl-4">
                          <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">Batch</div>
                          <div className="mt-1 font-mono text-[18px] font-semibold text-ink">
                            {profile.education.graduation_year}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="px-4 py-10 text-center text-[12px] text-ink-3">
                      Candidate profile not loaded.
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="rounded-card border border-hair bg-panel overflow-hidden">
                  <PanelHead title="Matched skills" sub={`${matchedSkills.length} unique across ${total} drives`} />
                  {matchedSkills.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 px-4 pb-3 pt-1">
                      {matchedSkills.slice(0, 12).map((s) => (
                        <div key={s.skill} className="flex items-center gap-2.5 py-2 border-b border-hair/70 text-[12px] text-ink-2">
                          <span className="truncate flex-1">{s.skill}</span>
                          <span className="w-12 h-1 bg-elevated shrink-0 overflow-hidden rounded-full">
                            <span className="block h-full bg-ok rounded-full" style={{ width: `${ratio(s.count, maxMatched)}%` }} />
                          </span>
                          <span className="w-5 text-right font-mono text-[11px] text-ink-3">{s.count}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-4 py-10 text-center text-[12px] text-ink-3">No matched skills recorded yet.</div>
                  )}
                </div>

                <div className="rounded-card border border-hair bg-panel overflow-hidden">
                  <PanelHead title="Missing skills / focus areas" sub={`${missingSkills.length} unique across ${total} drives`} />
                  {missingSkills.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 px-4 pb-3 pt-1">
                      {missingSkills.slice(0, 12).map((s) => (
                        <div key={s.skill} className="flex items-center gap-2.5 py-2 border-b border-hair/70 text-[12px] text-ink-2">
                          <span className="truncate flex-1">{s.skill}</span>
                          <span className="w-12 h-1 bg-elevated shrink-0 overflow-hidden rounded-full">
                            <span className="block h-full bg-warn rounded-full" style={{ width: `${ratio(s.count, maxMissing)}%` }} />
                          </span>
                          <span className="w-5 text-right font-mono text-[11px] text-ink-3">{s.count}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-4 py-10 text-center text-[12px] text-ink-3">No missing skills recorded yet.</div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
