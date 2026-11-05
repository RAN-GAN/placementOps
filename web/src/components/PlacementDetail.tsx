import React, { useState } from 'react';
import { Placement, PlacementStatus } from '../types';
import { 
  X, 
  ExternalLink, 
  Building2, 
  Clock, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  Sparkles, 
  FileText,
  Save,
  Trash2
} from 'lucide-react';

interface PlacementDetailProps {
  placement: Placement;
  onClose: () => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onNotesUpdate: (id: number, notes: string) => void;
  onDelete: (id: number) => void;
}

export const PlacementDetail: React.FC<PlacementDetailProps> = ({
  placement,
  onClose,
  onStatusChange,
  onNotesUpdate,
  onDelete,
}) => {
  const [notes, setNotes] = useState(placement.notes || '');
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'prep' | 'raw'>('overview');

  const statuses: PlacementStatus[] = [
    'Discovered',
    'Applied',
    'OA Scheduled',
    'Interview',
    'Offer',
    'Rejected'
  ];

  const handleSaveNotes = async () => {
    setIsSavingNotes(true);
    await onNotesUpdate(placement.id, notes);
    setTimeout(() => setIsSavingNotes(false), 500);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end">
      <div className="w-full max-w-2xl bg-catppuccin-mantle border-l border-catppuccin-surface0 h-full flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
        {/* Header Bar */}
        <div className="flex items-center justify-between p-5 border-b border-catppuccin-surface0 bg-catppuccin-base/50">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono px-2 py-0.5 rounded bg-catppuccin-surface1 text-catppuccin-subtext">
              #{String(placement.report_number).padStart(3, '0')}
            </span>
            <div>
              <h2 className="text-lg font-bold text-catppuccin-text flex items-center gap-2">
                <Building2 className="w-5 h-5 text-catppuccin-mauve" />
                {placement.company_name}
              </h2>
              <div className="text-xs text-catppuccin-subtext">
                {placement.role} • {placement.job_type} • {placement.tier || 'Dream'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (confirm(`Delete placement notice for ${placement.company_name}?`)) {
                  onDelete(placement.id);
                  onClose();
                }
              }}
              className="p-2 text-catppuccin-overlay0 hover:text-catppuccin-red rounded-lg hover:bg-catppuccin-surface0 transition-colors"
              title="Delete Placement"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 text-catppuccin-subtext hover:text-catppuccin-text rounded-lg hover:bg-catppuccin-surface0 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Action & Status Bar */}
        <div className="flex items-center justify-between p-4 bg-catppuccin-base/80 border-b border-catppuccin-surface0 gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs text-catppuccin-subtext font-medium">Status:</span>
            <select
              value={placement.status}
              onChange={(e) => onStatusChange(placement.id, e.target.value as PlacementStatus)}
              className="bg-catppuccin-surface0 text-xs font-medium text-catppuccin-text border border-catppuccin-surface1 rounded-lg px-2.5 py-1.5 focus:border-catppuccin-mauve outline-none"
            >
              {statuses.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            {placement.apply_url && (
              <a
                href={placement.apply_url}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg bg-catppuccin-mauve hover:bg-catppuccin-lavender text-catppuccin-base font-semibold text-xs flex items-center gap-1.5 transition-colors shadow-sm"
              >
                <span>Apply Now</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        {/* Subtabs: Overview | Prep Roadmap | Raw Notice */}
        <div className="flex border-b border-catppuccin-surface0 px-5 gap-4 bg-catppuccin-mantle">
          <button
            onClick={() => setActiveTab('overview')}
            className={`py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'overview'
                ? 'border-catppuccin-mauve text-catppuccin-mauve'
                : 'border-transparent text-catppuccin-subtext hover:text-catppuccin-text'
            }`}
          >
            Overview & Eligibility
          </button>
          <button
            onClick={() => setActiveTab('prep')}
            className={`py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'prep'
                ? 'border-catppuccin-mauve text-catppuccin-mauve'
                : 'border-transparent text-catppuccin-subtext hover:text-catppuccin-text'
            }`}
          >
            Prep Roadmap ({placement.prep_insights?.length || 0})
          </button>
          <button
            onClick={() => setActiveTab('raw')}
            className={`py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'raw'
                ? 'border-catppuccin-mauve text-catppuccin-mauve'
                : 'border-transparent text-catppuccin-subtext hover:text-catppuccin-text'
            }`}
          >
            Raw Notice
          </button>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {activeTab === 'overview' && (
            <>
              {/* Key Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-catppuccin-base p-3 rounded-xl border border-catppuccin-surface0">
                  <div className="text-[11px] text-catppuccin-subtext">Package (CTC)</div>
                  <div className="font-bold text-catppuccin-green text-sm sm:text-base mt-0.5">
                    {placement.ctc || 'Not specified'}
                  </div>
                </div>

                <div className="bg-catppuccin-base p-3 rounded-xl border border-catppuccin-surface0">
                  <div className="text-[11px] text-catppuccin-subtext">Profile Match</div>
                  <div className="font-bold text-catppuccin-peach text-sm sm:text-base mt-0.5">
                    {placement.match_score}%
                  </div>
                </div>

                <div className="bg-catppuccin-base p-3 rounded-xl border border-catppuccin-surface0">
                  <div className="text-[11px] text-catppuccin-subtext">Min CGPA</div>
                  <div className="font-bold text-catppuccin-sky text-sm sm:text-base mt-0.5">
                    {placement.min_cgpa > 0 ? placement.min_cgpa.toFixed(2) : 'No min'}
                  </div>
                </div>

                <div className="bg-catppuccin-base p-3 rounded-xl border border-catppuccin-surface0">
                  <div className="text-[11px] text-catppuccin-subtext">Eligibility</div>
                  <div className="mt-0.5 font-bold text-sm">
                    {placement.eligibility_verdict === 'ELIGIBLE' && (
                      <span className="text-catppuccin-green flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Eligible
                      </span>
                    )}
                    {placement.eligibility_verdict === 'BORDERLINE' && (
                      <span className="text-catppuccin-yellow flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Borderline
                      </span>
                    )}
                    {placement.eligibility_verdict === 'INELIGIBLE' && (
                      <span className="text-catppuccin-red flex items-center gap-1">
                        <XCircle className="w-3.5 h-3.5" /> Ineligible
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Eligibility Reasons Breakdown */}
              <div className="bg-catppuccin-base p-4 rounded-xl border border-catppuccin-surface0">
                <h4 className="text-xs font-semibold text-catppuccin-text uppercase tracking-wider mb-2">
                  Eligibility Evaluation
                </h4>
                {placement.eligibility_reasons && placement.eligibility_reasons.length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-catppuccin-subtext">
                    {placement.eligibility_reasons.map((r, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="text-catppuccin-mauve">•</span>
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-xs text-catppuccin-subtext">Standard eligibility criteria applies.</div>
                )}
                {placement.allowed_branches && placement.allowed_branches.length > 0 && (
                  <div className="mt-3 text-xs">
                    <span className="text-catppuccin-overlay0">Allowed branches:</span>{' '}
                    <span className="text-catppuccin-text">{placement.allowed_branches.join(', ')}</span>
                  </div>
                )}
              </div>

              {/* Skill Match Breakdown */}
              <div className="bg-catppuccin-base p-4 rounded-xl border border-catppuccin-surface0 space-y-3">
                <h4 className="text-xs font-semibold text-catppuccin-text uppercase tracking-wider">
                  Skills Assessment
                </h4>

                <div>
                  <div className="text-[11px] text-catppuccin-green font-medium mb-1.5 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> Matching Profile Skills
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {placement.matching_skills && placement.matching_skills.length > 0 ? (
                      placement.matching_skills.map((s) => (
                        <span
                          key={s}
                          className="px-2 py-0.5 rounded bg-catppuccin-green/15 text-catppuccin-green text-xs"
                        >
                          {s}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-catppuccin-overlay0">No direct skills matched</span>
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-catppuccin-red font-medium mb-1.5 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> Missing / Target Focus
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {placement.missing_skills && placement.missing_skills.length > 0 ? (
                      placement.missing_skills.map((s) => (
                        <span
                          key={s}
                          className="px-2 py-0.5 rounded bg-catppuccin-red/15 text-catppuccin-red text-xs"
                        >
                          {s}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-catppuccin-green">All key requested skills present!</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Deadlines & Dates */}
              {(placement.deadline || placement.oa_date || placement.interview_date) && (
                <div className="bg-catppuccin-base p-4 rounded-xl border border-catppuccin-surface0 space-y-2 text-xs">
                  <h4 className="font-semibold text-catppuccin-text uppercase tracking-wider text-[11px] mb-1">
                    Schedule & Deadlines
                  </h4>
                  {placement.deadline && (
                    <div className="flex items-center gap-2 text-catppuccin-peach">
                      <Clock className="w-4 h-4" />
                      <span><b>Deadline:</b> {placement.deadline}</span>
                    </div>
                  )}
                  {placement.oa_date && (
                    <div className="flex items-center gap-2 text-catppuccin-yellow">
                      <Sparkles className="w-4 h-4" />
                      <span><b>OA Scheduled:</b> {placement.oa_date}</span>
                    </div>
                  )}
                  {placement.interview_date && (
                    <div className="flex items-center gap-2 text-catppuccin-mauve">
                      <Building2 className="w-4 h-4" />
                      <span><b>Interview Date:</b> {placement.interview_date}</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {activeTab === 'prep' && (
            <div className="bg-catppuccin-base p-4 rounded-xl border border-catppuccin-surface0 space-y-4">
              <h4 className="text-xs font-semibold text-catppuccin-text uppercase tracking-wider flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-catppuccin-yellow" />
                Tailored Campus Preparation Strategy
              </h4>

              {placement.prep_insights && placement.prep_insights.length > 0 ? (
                <div className="space-y-3">
                  {placement.prep_insights.map((insight, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-lg bg-catppuccin-surface0/60 border border-catppuccin-surface1 text-xs text-catppuccin-text leading-relaxed flex items-start gap-2.5"
                    >
                      <span className="text-catppuccin-mauve font-bold">#{idx + 1}</span>
                      <span>{insight}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-catppuccin-overlay0 py-4">
                  No specific prep insights generated for this role.
                </div>
              )}
            </div>
          )}

          {activeTab === 'raw' && (
            <div className="bg-catppuccin-base p-4 rounded-xl border border-catppuccin-surface0">
              <h4 className="text-xs font-semibold text-catppuccin-text uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-catppuccin-subtext" />
                Archived Message Text
              </h4>
              <pre className="text-xs font-mono text-catppuccin-subtext whitespace-pre-wrap p-3 bg-catppuccin-mantle rounded-lg overflow-x-auto border border-catppuccin-surface1">
                {placement.raw_message || 'No raw message text stored.'}
              </pre>
            </div>
          )}

          {/* Personal Notes Section */}
          <div className="bg-catppuccin-base p-4 rounded-xl border border-catppuccin-surface0 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-catppuccin-text uppercase tracking-wider">
                Personal Application Notes
              </h4>
              <button
                onClick={handleSaveNotes}
                disabled={isSavingNotes}
                className="px-2.5 py-1 rounded bg-catppuccin-surface0 hover:bg-catppuccin-surface1 text-catppuccin-mauve text-xs flex items-center gap-1 transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSavingNotes ? 'Saving...' : 'Save Notes'}</span>
              </button>
            </div>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add your interview rounds notes, test questions asked, or follow-up reminders..."
              className="w-full bg-catppuccin-mantle border border-catppuccin-surface1 rounded-lg p-3 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none resize-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
