import React, { useMemo } from 'react';
import { Pencil } from 'lucide-react';
import { PlacementMetrics, CandidateProfile, Placement } from '../types';

interface Props {
  metrics: PlacementMetrics;
  profile: CandidateProfile | null;
  placements?: Placement[];
  onEditProfile?: () => void;
}

const PanelHead: React.FC<{ title: string; sub?: string; right?: React.ReactNode }> = ({ title, sub, right }) => (
  <div className="flex items-center gap-2 px-4 py-3 border-b border-hair">
    <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">{title}</h3>
    {right}
    {sub && <span className="ml-auto font-mono text-[10px] text-ink-4">{sub}</span>}
  </div>
);

const pctOf = (value: number, total: number) => (total > 0 ? `${Math.round((value / total) * 100)}%` : '—');
const ratio = (value: number, total: number) => (total > 0 ? Math.min(100, (value / total) * 100) : 0);

export const AnalyticsView: React.FC<Props> = ({ metrics, profile, placements = [], onEditProfile }) => {
  const total = metrics.total_drives;
  const appliedRate = pctOf(metrics.applied_count, total);
  const oaRate = pctOf(metrics.oa_count, metrics.applied_count);
  const interviewRate = pctOf(metrics.interview_count, metrics.oa_count);
  const offerRate = pctOf(metrics.offer_count, metrics.interview_count);
  const endToEnd = total > 0 ? ((metrics.offer_count / total) * 100).toFixed(1) : '0.0';

  // Honest package stats: offers vs advertised
  const offerPkgs = placements.filter((p) => p.status === 'Offer' && (p.ctc_numeric || 0) > 0).map((p) => p.ctc_numeric);
  const offerAvg = offerPkgs.length ? offerPkgs.reduce((a, b) => a + b, 0) / offerPkgs.length : 0;
  const offerMax = offerPkgs.length ? Math.max(...offerPkgs) : 0;

  const kpis = [
    { label: 'Total drives', value: String(total), sub: `${metrics.eligible_count} eligible` },
    { label: 'Applied', value: String(metrics.applied_count), sub: `${appliedRate} of drives` },
    { label: 'Assessments', value: String(metrics.oa_count), sub: metrics.applied_count > 0 ? `${oaRate} of applied` : 'no applications yet' },
    { label: 'Interviews', value: String(metrics.interview_count), sub: metrics.oa_count > 0 ? `${interviewRate} of assessments` : 'no assessments yet' },
    { label: 'Offers', value: String(metrics.offer_count), sub: metrics.interview_count > 0 ? `${offerRate} of interviews` : 'no interviews yet', accent: 'text-ok' },
    { label: 'Offer package', value: offerAvg > 0 ? offerAvg.toFixed(1) : '—', unit: offerAvg > 0 ? 'LPA' : undefined, sub: offerAvg > 0 ? `avg of ${offerPkgs.length} offer${offerPkgs.length === 1 ? '' : 's'} · peak ${offerMax.toFixed(1)}` : 'no offers yet' },
  ];

  const steps = [
    { label: 'Drives evaluated', value: total },
    { label: 'Applications submitted', value: metrics.applied_count },
    { label: 'Online assessments', value: metrics.oa_count },
    { label: 'Interview rounds', value: metrics.interview_count },
    { label: 'Offers secured', value: metrics.offer_count },
  ];

  const sortedSkills = useMemo(() => [...(metrics.top_skills ?? [])].sort((a, b) => b.count - a.count), [metrics.top_skills]);
  const maxSkill = sortedSkills[0]?.count ?? 1;

  const degree = profile?.education?.degree ?? '';
  const branch = profile?.education?.branch ?? '';
  const showBranch = branch.length > 0 && !degree.toLowerCase().includes(branch.toLowerCase());

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      <div className="h-11 flex-none flex items-center gap-3 px-3 sm:px-4 border-b border-hair">
        <span className="text-[13px] font-semibold tracking-[-0.01em]">Season overview</span>
        <span className="font-mono text-[11px] text-ink-4">{total} evaluated {total === 1 ? 'drive' : 'drives'}</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-4 space-y-4">
        <div className="rounded-lg border border-hair bg-hair overflow-hidden grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px">
          {kpis.map((k) => (
            <div key={k.label} className="bg-panel px-4 py-3.5">
              <div className="text-[10px] uppercase tracking-[0.08em] text-ink-4">{k.label}</div>
              <div className={`mt-2 font-mono text-[22px] font-semibold tracking-[-0.03em] ${k.accent ?? 'text-ink'}`}>
                {k.value}{k.unit && <span className="ml-1 text-[11px] font-normal tracking-normal text-ink-4">{k.unit}</span>}
              </div>
              <div className="mt-1 text-[11px] text-ink-3">{k.sub}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-4 items-start">
          <div className="rounded-lg border border-hair bg-panel">
            <PanelHead title="Recruitment funnel" sub="snapshot by current stage" />
            <div className="px-4 pt-1 pb-4">
              {steps.map((s, i) => {
                const last = i === steps.length - 1;
                return (
                  <div key={s.label}>
                    <div className="grid grid-cols-[20px_1fr_44px_52px] gap-2 items-center pt-2.5">
                      <span className="font-mono text-[10px] text-ink-4">{String(i + 1).padStart(2, '0')}</span>
                      <span className={`text-[12px] ${last ? 'text-[#a7f3d0]' : 'text-ink-2'}`}>{s.label}</span>
                      <span className={`text-right font-mono text-[12px] ${last ? 'text-ok' : 'text-ink'}`}>{s.value}</span>
                      <span className={`text-right font-mono text-[11px] ${last ? 'text-ok' : 'text-ink-4'}`}>{pctOf(s.value, total)}</span>
                    </div>
                    <div className="h-[4px] bg-[#1a1a1d] rounded-full mt-1.5 overflow-hidden">
                      <div className={`h-full rounded-full ${last ? 'bg-ok' : 'bg-[#6b6b6b]'}`} style={{ width: `${last ? Math.max(ratio(s.value, total), s.value > 0 ? 1.5 : 0) : ratio(s.value, total)}%` }} />
                    </div>
                  </div>
                );
              })}
              <div className="flex items-center justify-between mt-4 pt-3 border-t border-hair text-[12px] text-ink-3">
                <span>End-to-end conversion</span>
                <span className="font-mono text-ink">{endToEnd}%</span>
              </div>
              <p className="mt-2 text-[11px] text-ink-4">Note: this is a current-status snapshot. A drive that reached Offer and later moved to Closed is counted as Closed.</p>
            </div>
          </div>

          <div className="rounded-lg border border-hair bg-panel">
            <PanelHead title="Candidate standing" right={<button type="button" onClick={onEditProfile} className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] text-ok hover:text-white" title="Edit profile.json"><Pencil className="h-2.5 w-2.5" />profile.json</button>} />
            {profile ? (
              <div className="px-4 py-3">
                <div className="text-[14px] font-semibold text-ink">{profile.name}</div>
                <div className="text-[12px] text-ink-3 mt-0.5">{profile.education.college}</div>
                <div className="font-mono text-[11px] text-ink-4 mt-1 leading-relaxed">{degree}{showBranch && ` · ${branch}`}</div>
                <div className="grid grid-cols-3 border-y border-hair mt-3 divide-x divide-hair">
                  <div className="py-3"><div className="text-[10px] uppercase tracking-[0.08em] text-ink-4">CGPA</div><div className="mt-1 font-mono text-[18px] font-semibold text-ok">{profile.education.cgpa.toFixed(2)}</div></div>
                  <div className="py-3 pl-4"><div className="text-[10px] uppercase tracking-[0.08em] text-ink-4">Backlogs</div><div className="mt-1 font-mono text-[18px] font-semibold text-ok">{profile.education.active_backlogs}</div></div>
                  <div className="py-3 pl-4"><div className="text-[10px] uppercase tracking-[0.08em] text-ink-4">Batch</div><div className="mt-1 font-mono text-[18px] font-semibold text-ink">{profile.education.graduation_year}</div></div>
                </div>
              </div>
            ) : (
              <div className="px-4 py-10 text-center text-[12px] text-ink-4">Candidate profile not loaded.</div>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-hair bg-panel">
          <PanelHead title="Most demanded skills" sub={`across ${total} evaluated ${total === 1 ? 'drive' : 'drives'}`} />
          {sortedSkills.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-x-6 px-4 pb-3">
              {sortedSkills.slice(0, 16).map((s) => (
                <div key={s.skill} className="flex items-center gap-2 py-2 border-b border-[#141417] text-[12px] text-ink-2">
                  <span className="truncate flex-1">{s.skill}</span>
                  <span className="w-10 h-[3px] bg-[#202024] shrink-0 overflow-hidden rounded-full">
                    <span className="block h-[3px] bg-[#6b6b6b] rounded-full" style={{ width: `${ratio(s.count, maxSkill)}%` }} />
                  </span>
                  <span className="w-5 text-right font-mono text-[11px] text-ink-4">{s.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-4 py-10 text-center text-[12px] text-ink-4">No skills recorded yet.</div>
          )}
        </div>
      </div>
    </div>
  );
};
