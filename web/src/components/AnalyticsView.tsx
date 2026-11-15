import React from 'react';
import { PlacementMetrics, CandidateProfile } from '../types';

interface AnalyticsViewProps {
  metrics: PlacementMetrics;
  profile: CandidateProfile | null;
}

const PanelHead: React.FC<{ title: string; sub?: string; right?: React.ReactNode }> = ({ title, sub, right }) => (
  <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-hair">
    <h3 className="text-[12.5px] font-semibold tracking-[-0.01em] text-ink">{title}</h3>
    {right}
    {sub && <span className="ml-auto font-mono text-[10px] text-ink-4">{sub}</span>}
  </div>
);

const pctOf = (value: number, total: number): string =>
  total > 0 ? `${Math.round((value / total) * 100)}%` : '—';

const ratio = (value: number, total: number): number =>
  total > 0 ? Math.min(100, (value / total) * 100) : 0;

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ metrics, profile }) => {
  const year = new Date().getFullYear();
  const season = `${year}–${String(year + 1).slice(2)}`;

  const total = metrics.total_drives;
  const appliedRate = pctOf(metrics.applied_count, total);
  const oaRate = pctOf(metrics.oa_count, metrics.applied_count);
  const interviewRate = pctOf(metrics.interview_count, metrics.oa_count);
  const offerRate = pctOf(metrics.offer_count, metrics.interview_count);
  const endToEnd = total > 0 ? ((metrics.offer_count / total) * 100).toFixed(1) : '0.0';

  const kpis = [
    {
      label: 'Total drives',
      value: String(total),
      sub: `${metrics.eligible_count} eligible · ${Math.max(0, total - metrics.eligible_count)} not`,
    },
    { label: 'Applied', value: String(metrics.applied_count), sub: `${appliedRate} of drives` },
    {
      label: 'Assessments',
      value: String(metrics.oa_count),
      sub: metrics.applied_count > 0 ? `${oaRate} of applied` : 'no applications yet',
    },
    {
      label: 'Interviews',
      value: String(metrics.interview_count),
      sub: metrics.oa_count > 0 ? `${interviewRate} of OA` : 'no assessments yet',
    },
    {
      label: 'Offers',
      value: String(metrics.offer_count),
      sub: metrics.interview_count > 0 ? `${offerRate} of interviews` : 'no interviews yet',
      accent: 'text-[#34d399]',
    },
    {
      label: 'Package',
      value: metrics.avg_ctc > 0 ? metrics.avg_ctc.toFixed(1) : '—',
      unit: metrics.avg_ctc > 0 ? 'LPA' : undefined,
      sub: metrics.max_ctc > 0 ? `avg · peak ${metrics.max_ctc.toFixed(1)}` : 'no packages yet',
    },
  ];

  const steps = [
    { label: 'Drives evaluated', value: total },
    { label: 'Applications submitted', value: metrics.applied_count },
    { label: 'Online assessments', value: metrics.oa_count },
    { label: 'Interview rounds', value: metrics.interview_count },
    { label: 'Offers secured', value: metrics.offer_count },
  ];

  const cutoffs = [
    { name: 'Super dream', range: '>20 LPA', min: 7.5 },
    { name: 'Dream', range: '10–20 LPA', min: 7.0 },
    { name: 'Core', range: '6–10 LPA', min: 6.5 },
  ];

  const sortedSkills = React.useMemo(
    () => [...(metrics.top_skills ?? [])].sort((a, b) => b.count - a.count),
    [metrics.top_skills],
  );

  const maxSkill = sortedSkills[0]?.count ?? 1;

  const degree = profile?.education?.degree ?? '';
  const branch = profile?.education?.branch ?? '';
  const showBranch = branch.length > 0 && !degree.toLowerCase().includes(branch.toLowerCase());

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      <div className="h-11 flex-none flex items-center gap-3 px-3 sm:px-[18px] border-b border-hair">
        <span className="text-[12.5px] font-semibold tracking-[-0.01em]">Season {season}</span>
        <span className="font-mono text-[10.5px] text-ink-4">
          {total} evaluated {total === 1 ? 'drive' : 'drives'}
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-[18px] py-3 space-y-3">
        {/* KPI strip */}
        <div className="rounded-lg border border-hair bg-hair overflow-hidden grid grid-cols-3 lg:grid-cols-6 gap-px">
          {kpis.map((k) => (
            <div key={k.label} className="bg-panel px-3.5 py-3">
              <div className="text-[9.5px] uppercase tracking-[0.09em] text-ink-4">{k.label}</div>
              <div className={`mt-1.5 font-mono text-[21px] font-medium tracking-[-0.03em] ${k.accent ?? 'text-[#f0f0f0]'}`}>
                {k.value}
                {k.unit && <span className="ml-1 font-mono text-[10px] font-normal tracking-normal text-ink-4">{k.unit}</span>}
              </div>
              <div className="mt-0.5 text-[10.5px] text-ink-3">{k.sub}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-3 items-start">
          {/* Funnel */}
          <div className="rounded-lg border border-hair bg-panel">
            <PanelHead title="Recruitment funnel" sub="bar = share of drives evaluated" />
            <div className="px-3.5 pt-1 pb-3">
              {steps.map((s, i) => {
                const last = i === steps.length - 1;
                return (
                  <div key={s.label}>
                    <div className="grid grid-cols-[16px_1fr_40px_46px] gap-2 items-center pt-2">
                      <span className="font-mono text-[9.5px] text-ink-4">{String(i + 1).padStart(2, '0')}</span>
                      <span className={`text-[11.5px] ${last ? 'text-[#a7f3d0]' : 'text-ink-2'}`}>{s.label}</span>
                      <span className={`text-right font-mono text-[11.5px] ${last ? 'text-[#34d399]' : 'text-[#dcdcdc]'}`}>
                        {s.value}
                      </span>
                      <span className={`text-right font-mono text-[10px] ${last ? 'text-ok' : 'text-ink-4'}`}>
                        {pctOf(s.value, total)}
                      </span>
                    </div>
                    <div className="h-[3px] bg-[#1a1a1d] rounded-full mt-1 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${last ? 'bg-ok' : 'bg-[#6b6b6b]'}`}
                        style={{ width: `${last ? Math.max(ratio(s.value, total), s.value > 0 ? 1.5 : 0) : ratio(s.value, total)}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-hair text-[10.5px] text-ink-3">
                <span>End-to-end conversion</span>
                <span className="font-mono text-[#dcdcdc]">{endToEnd}%</span>
              </div>
            </div>
          </div>

          {/* Candidate standing */}
          <div className="rounded-lg border border-hair bg-panel">
            <PanelHead
              title="Candidate standing"
              right={<span className="ml-auto font-mono text-[10px] text-ok">verified</span>}
            />

            {profile ? (
              <>
                <div className="px-3.5 pt-3">
                  <div className="text-[12.5px] font-semibold text-ink">{profile.name}</div>
                  <div className="text-[10.5px] text-ink-3 mt-0.5">{profile.education.college}</div>
                  <div className="font-mono text-[10px] text-ink-4 mt-1 leading-relaxed">
                    {degree}{showBranch && ` · ${branch}`}
                  </div>

                  <div className="grid grid-cols-3 border-y border-hair mt-3 divide-x divide-hair">
                    <div className="py-2.5">
                      <div className="text-[9.5px] uppercase tracking-[0.08em] text-ink-4">CGPA</div>
                      <div className="mt-1 font-mono text-[16px] font-medium text-[#34d399]">
                        {profile.education.cgpa.toFixed(2)}
                      </div>
                    </div>
                    <div className="py-2.5 pl-3.5">
                      <div className="text-[9.5px] uppercase tracking-[0.08em] text-ink-4">Backlogs</div>
                      <div className="mt-1 font-mono text-[16px] font-medium text-[#34d399]">
                        {profile.education.active_backlogs}
                      </div>
                    </div>
                    <div className="py-2.5 pl-3.5">
                      <div className="text-[9.5px] uppercase tracking-[0.08em] text-ink-4">Batch</div>
                      <div className="mt-1 font-mono text-[16px] font-medium text-ink">
                        {profile.education.graduation_year}
                      </div>
                    </div>
                  </div>

                  <div className="py-2">
                    {cutoffs.map((c) => {
                      const qualified = profile.education.cgpa >= c.min;
                      return (
                        <div key={c.name} className="flex items-center justify-between gap-3 py-1.5 text-[11px] text-ink-2">
                          <span className="truncate">
                            {c.name}
                            <span className="text-ink-4"> · {c.range} · ≥{c.min.toFixed(2)}</span>
                          </span>
                          <span className={`shrink-0 font-mono text-[10.5px] ${qualified ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                            {qualified ? 'qualified' : 'below'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="px-3.5 py-2 border-t border-hair font-mono text-[10px] text-[#3f3f46]">
                  source · profile.json
                </div>
              </>
            ) : (
              <div className="px-3.5 py-8 text-center text-[11.5px] text-ink-4">
                Candidate profile not loaded.
              </div>
            )}
          </div>
        </div>

        {/* Skills */}
        <div className="rounded-lg border border-hair bg-panel">
          <PanelHead title="Most demanded skills" sub={`across ${total} evaluated ${total === 1 ? 'drive' : 'drives'}`} />
          {sortedSkills.length > 0 ? (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-[18px] px-3.5 pb-3">
              {sortedSkills.slice(0, 16).map((s) => (
                <div key={s.skill} className="flex items-center gap-2 py-1.5 border-b border-[#141417] text-[11px] text-ink-2">
                  <span className="truncate">{s.skill}</span>
                  <span className="w-[34px] h-[2px] bg-[#202024] shrink-0 overflow-hidden">
                    <span className="block h-[2px] bg-[#6b6b6b]" style={{ width: `${ratio(s.count, maxSkill)}%` }} />
                  </span>
                  <span className="ml-auto font-mono text-[10px] text-ink-4">{s.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3.5 py-8 text-center text-[11.5px] text-ink-4">
              No skills recorded yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
