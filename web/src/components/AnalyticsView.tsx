import React from 'react';
import { PlacementMetrics, CandidateProfile } from '../types';
import { 
  TrendingUp, 
  Award, 
  Briefcase, 
  CheckCircle2, 
  Send, 
  Layers, 
  DollarSign, 
  Code2
} from 'lucide-react';

interface AnalyticsViewProps {
  metrics: PlacementMetrics;
  profile: CandidateProfile | null;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ metrics, profile }) => {
  const appliedRate = metrics.total_drives > 0
    ? Math.round((metrics.applied_count / metrics.total_drives) * 100)
    : 0;

  const oaRate = metrics.applied_count > 0
    ? Math.round((metrics.oa_count / metrics.applied_count) * 100)
    : 0;

  const interviewRate = metrics.oa_count > 0
    ? Math.round((metrics.interview_count / metrics.oa_count) * 100)
    : 0;

  const offerRate = metrics.interview_count > 0
    ? Math.round((metrics.offer_count / metrics.interview_count) * 100)
    : 0;

  return (
    <div className="space-y-6">
      {/* Top Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-4 shadow-sm flex items-center gap-4">
          <div className="p-3 bg-catppuccin-blue/15 text-catppuccin-blue rounded-lg">
            <Briefcase className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-catppuccin-subtext font-medium">Total Drives</div>
            <div className="text-2xl font-bold text-catppuccin-text">{metrics.total_drives}</div>
            <div className="text-[11px] text-catppuccin-green mt-0.5">
              {metrics.eligible_count} eligible ({metrics.total_drives > 0 ? Math.round((metrics.eligible_count / metrics.total_drives) * 100) : 0}%)
            </div>
          </div>
        </div>

        <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-4 shadow-sm flex items-center gap-4">
          <div className="p-3 bg-catppuccin-green/15 text-catppuccin-green rounded-lg">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-catppuccin-subtext font-medium">Offers Received</div>
            <div className="text-2xl font-bold text-catppuccin-green">{metrics.offer_count}</div>
            <div className="text-[11px] text-catppuccin-subtext mt-0.5">
              {metrics.interview_count} reached interviews
            </div>
          </div>
        </div>

        <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-4 shadow-sm flex items-center gap-4">
          <div className="p-3 bg-catppuccin-mauve/15 text-catppuccin-mauve rounded-lg">
            <DollarSign className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-catppuccin-subtext font-medium">Average CTC</div>
            <div className="text-2xl font-bold text-catppuccin-mauve">
              {metrics.avg_ctc > 0 ? `${metrics.avg_ctc.toFixed(1)} LPA` : '-'}
            </div>
            <div className="text-[11px] text-catppuccin-subtext mt-0.5">
              Peak: {metrics.max_ctc > 0 ? `${metrics.max_ctc.toFixed(1)} LPA` : '-'}
            </div>
          </div>
        </div>

        <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-4 shadow-sm flex items-center gap-4">
          <div className="p-3 bg-catppuccin-peach/15 text-catppuccin-peach rounded-lg">
            <TrendingUp className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-catppuccin-subtext font-medium">Active Pipeline</div>
            <div className="text-2xl font-bold text-catppuccin-peach">
              {metrics.applied_count + metrics.oa_count + metrics.interview_count}
            </div>
            <div className="text-[11px] text-catppuccin-subtext mt-0.5">
              {metrics.oa_count} OA • {metrics.interview_count} Interview
            </div>
          </div>
        </div>
      </div>

      {/* Funnel Velocity & Top Skills Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Placement Season Funnel */}
        <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-5 shadow-sm">
          <h3 className="font-semibold text-base text-catppuccin-text mb-4 flex items-center gap-2">
            <Layers className="w-5 h-5 text-catppuccin-blue" />
            Recruitment Funnel Velocity
          </h3>

          <div className="space-y-4">
            {/* Step 1: Discovered */}
            <div>
              <div className="flex justify-between text-xs text-catppuccin-subtext mb-1">
                <span className="font-medium text-catppuccin-text">1. Drives Evaluated</span>
                <span>{metrics.total_drives}</span>
              </div>
              <div className="w-full bg-catppuccin-surface0 h-3 rounded-full overflow-hidden">
                <div className="bg-catppuccin-blue h-full rounded-full w-full" />
              </div>
            </div>

            {/* Step 2: Applied */}
            <div>
              <div className="flex justify-between text-xs text-catppuccin-subtext mb-1">
                <span className="font-medium text-catppuccin-text">2. Applications Submitted</span>
                <span>{metrics.applied_count} ({appliedRate}%)</span>
              </div>
              <div className="w-full bg-catppuccin-surface0 h-3 rounded-full overflow-hidden">
                <div
                  className="bg-catppuccin-sky h-full rounded-full"
                  style={{ width: `${Math.min(100, appliedRate)}%` }}
                />
              </div>
            </div>

            {/* Step 3: OA */}
            <div>
              <div className="flex justify-between text-xs text-catppuccin-subtext mb-1">
                <span className="font-medium text-catppuccin-text">3. Online Assessments (OA)</span>
                <span>{metrics.oa_count} ({oaRate}% of applied)</span>
              </div>
              <div className="w-full bg-catppuccin-surface0 h-3 rounded-full overflow-hidden">
                <div
                  className="bg-catppuccin-yellow h-full rounded-full"
                  style={{ width: `${Math.min(100, oaRate)}%` }}
                />
              </div>
            </div>

            {/* Step 4: Interview */}
            <div>
              <div className="flex justify-between text-xs text-catppuccin-subtext mb-1">
                <span className="font-medium text-catppuccin-text">4. Technical Interviews</span>
                <span>{metrics.interview_count} ({interviewRate}% of OA)</span>
              </div>
              <div className="w-full bg-catppuccin-surface0 h-3 rounded-full overflow-hidden">
                <div
                  className="bg-catppuccin-mauve h-full rounded-full"
                  style={{ width: `${Math.min(100, interviewRate)}%` }}
                />
              </div>
            </div>

            {/* Step 5: Offer */}
            <div>
              <div className="flex justify-between text-xs text-catppuccin-subtext mb-1">
                <span className="font-medium text-catppuccin-green font-semibold">5. Job Offers</span>
                <span className="text-catppuccin-green font-bold">{metrics.offer_count} ({offerRate}% of interviews)</span>
              </div>
              <div className="w-full bg-catppuccin-surface0 h-3 rounded-full overflow-hidden">
                <div
                  className="bg-catppuccin-green h-full rounded-full"
                  style={{ width: `${Math.min(100, offerRate)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Top Demanded Skills Cloud */}
        <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-5 shadow-sm">
          <h3 className="font-semibold text-base text-catppuccin-text mb-4 flex items-center gap-2">
            <Code2 className="w-5 h-5 text-catppuccin-mauve" />
            Most Demanded Tech Skills
          </h3>

          {metrics.top_skills && metrics.top_skills.length > 0 ? (
            <div className="flex flex-wrap gap-2.5">
              {metrics.top_skills.map((st) => (
                <div
                  key={st.skill}
                  className="px-3 py-1.5 rounded-lg bg-catppuccin-surface0 border border-catppuccin-surface1 text-xs text-catppuccin-text flex items-center gap-2"
                >
                  <span className="font-medium text-catppuccin-lavender">{st.skill}</span>
                  <span className="px-1.5 py-0.2 rounded bg-catppuccin-surface1 text-[11px] text-catppuccin-peach font-mono">
                    {st.count}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-catppuccin-overlay0 text-sm py-8 text-center">
              No skills logged yet. Evaluate notices with <code>/placement &lt;msg&gt;</code> to view trends!
            </div>
          )}

          {profile && (
            <div className="mt-6 pt-4 border-t border-catppuccin-surface0">
              <div className="text-xs font-semibold text-catppuccin-subtext uppercase tracking-wider mb-2">
                Candidate Profile Benchmarks
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="bg-catppuccin-base p-2 rounded border border-catppuccin-surface0">
                  <span className="text-catppuccin-overlay0">CGPA:</span>{' '}
                  <span className="font-semibold text-catppuccin-green">{profile.education.cgpa}</span>
                </div>
                <div className="bg-catppuccin-base p-2 rounded border border-catppuccin-surface0">
                  <span className="text-catppuccin-overlay0">Branch:</span>{' '}
                  <span className="font-semibold text-catppuccin-text">{profile.education.branch_code}</span>
                </div>
                <div className="bg-catppuccin-base p-2 rounded border border-catppuccin-surface0">
                  <span className="text-catppuccin-overlay0">Grad Year:</span>{' '}
                  <span className="font-semibold text-catppuccin-text">{profile.education.graduation_year}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
