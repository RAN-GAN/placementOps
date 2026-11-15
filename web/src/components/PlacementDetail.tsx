import React, { useState, useEffect } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import {
  X,
  ExternalLink,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  FileText,
  Save,
  Trash2,
  Copy,
  Check,
} from 'lucide-react';
import { deadlineClass, deadlineState } from '../lib/format';

interface PlacementDetailProps {
  placement: Placement;
  onClose: () => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onNotesUpdate: (id: number, notes: string) => void;
  onDelete: (id: number) => void;
}

const STATUSES: PlacementStatus[] = [
  'Discovered',
  'Applied',
  'OA Scheduled',
  'Interview',
  'Offer',
  'Rejected',
];

const VERDICT_META: Record<EligibilityVerdict, {
  Icon: typeof CheckCircle2;
  label: string;
  text: string;
  accent: string;
  tint: string;
}> = {
  ELIGIBLE: {
    Icon: CheckCircle2,
    label: 'Eligible',
    text: 'text-[#34d399]',
    accent: 'border-l-[#10b981]',
    tint: 'bg-[#0a1512]',
  },
  BORDERLINE: {
    Icon: AlertTriangle,
    label: 'Borderline',
    text: 'text-[#fbbf24]',
    accent: 'border-l-[#f59e0b]',
    tint: 'bg-[#161208]',
  },
  INELIGIBLE: {
    Icon: XCircle,
    label: 'Ineligible',
    text: 'text-[#f87171]',
    accent: 'border-l-[#ef4444]',
    tint: 'bg-[#170d0d]',
  },
};

const Section: React.FC<{ title?: string; className?: string; children: React.ReactNode }> = ({
  title,
  className = '',
  children,
}) => (
  <section className={`rounded-md border border-hair bg-panel ${className}`}>
    {title && (
      <h4 className="px-3 py-2 border-b border-hair text-[12px] font-semibold text-ink">{title}</h4>
    )}
    {children}
  </section>
);

export const PlacementDetail: React.FC<PlacementDetailProps> = ({
  placement,
  onClose,
  onStatusChange,
  onNotesUpdate,
  onDelete,
}) => {
  const [notes, setNotes] = useState(placement.notes || '');
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'prep' | 'raw'>('overview');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleSaveNotes = async () => {
    setIsSavingNotes(true);
    await onNotesUpdate(placement.id, notes);
    setTimeout(() => setIsSavingNotes(false), 500);
  };

  const copyNotice = () => {
    if (placement.raw_message) {
      navigator.clipboard.writeText(placement.raw_message);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2000);
    }
  };

  const verdict = VERDICT_META[placement.eligibility_verdict];
  const dlState = deadlineState(placement.deadline);
  const fit = Math.min(100, Math.max(0, placement.match_score || 0));

  const attributes = [
    { label: 'CTC / package', value: placement.ctc || 'Not specified', tone: 'text-[#34d399]' },
    { label: 'Intern stipend', value: placement.stipend || 'None', tone: 'text-ink' },
    { label: 'Location', value: placement.location || 'On-campus', tone: 'text-ink-2' },
    { label: 'Cutoff CGPA', value: placement.min_cgpa > 0 ? placement.min_cgpa.toFixed(2) : 'None', tone: 'text-ink' },
    { label: 'Batch year', value: String(placement.graduation_year || 2028), tone: 'text-ink' },
    { label: 'Deadline', value: placement.deadline || '—', tone: deadlineClass[dlState] },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 anim-fade flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${placement.company_name} evaluation detail`}
        className="w-full max-w-[560px] bg-panel border-l border-hair-strong h-full flex flex-col anim-drawer"
      >
        {/* Header */}
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <span className="shrink-0 font-mono text-[10.5px] text-ink-3 border border-hair rounded px-1.5 py-0.5">
            #{String(placement.report_number).padStart(3, '0')}
          </span>
          <div className="min-w-0">
            <h2 className="text-[13.5px] font-semibold text-ink truncate">{placement.company_name}</h2>
            <div className="text-[11px] text-ink-3 truncate">
              {placement.role}
              <span className="text-ink-4"> · {placement.tier || 'Core'}</span>
              {placement.job_type && <span className="text-ink-4"> · {placement.job_type}</span>}
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1 shrink-0">
            <button
              onClick={() => {
                if (confirm(`Delete placement record for ${placement.company_name}?`)) {
                  onDelete(placement.id);
                  onClose();
                }
              }}
              title="Delete record"
              aria-label="Delete record"
              className="grid place-items-center h-7 w-7 rounded-md text-ink-3 hover:text-[#f87171] hover:bg-[#1a1a1d] transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              title="Close"
              aria-label="Close detail"
              className="grid place-items-center h-7 w-7 rounded-md text-ink-2 hover:text-white hover:bg-[#1a1a1d] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Stage & actions */}
        <div className="flex-none flex items-center gap-3 px-4 py-2 bg-canvas border-b border-hair">
          <label className="flex items-center gap-2 text-[11px] text-ink-3">
            Stage
            <span className="relative inline-flex">
              <select
                value={placement.status}
                onChange={(e) => onStatusChange(placement.id, e.target.value as PlacementStatus)}
                aria-label="Recruitment stage"
                className="appearance-none h-[26px] pl-2 pr-6 rounded-control border border-hair bg-transparent text-[11.5px] text-ink outline-none cursor-pointer hover:border-hair-strong"
              >
                {STATUSES.map((st) => (
                  <option key={st} value={st} className="bg-panel text-ink">{st}</option>
                ))}
              </select>
              <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[9px] text-ink-3">▾</span>
            </span>
          </label>

          <div className="ml-auto">
            {placement.apply_url && (
              <a
                href={placement.apply_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-control border border-hair-strong bg-[#141416] text-[11.5px] text-ink hover:bg-[#1a1a1d] hover:text-white transition-colors"
              >
                Application portal
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>

        {/* Tabs */}
        <div className="flex-none flex items-stretch gap-1 px-4 border-b border-hair bg-panel">
          {([
            { id: 'overview', label: 'Overview & eligibility' },
            { id: 'prep', label: `Prep insights (${placement.prep_insights?.length || 0})` },
            { id: 'raw', label: 'Raw notice' },
          ] as const).map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              aria-current={activeTab === t.id ? 'page' : undefined}
              className={`h-9 text-[11.5px] border-b transition-colors ${
                activeTab === t.id
                  ? 'text-white border-white'
                  : 'text-ink-3 border-transparent hover:text-ink-2'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {activeTab === 'overview' && (
            <>
              {/* Verdict */}
              <div className={`rounded-md border border-hair border-l-2 ${verdict.accent} ${verdict.tint} p-3`}>
                <div className={`flex items-center gap-2 text-[11px] font-semibold tracking-[0.04em] ${verdict.text}`}>
                  <verdict.Icon className="w-3.5 h-3.5" />
                  {verdict.label.toUpperCase()}
                </div>
                {placement.eligibility_reasons && placement.eligibility_reasons.length > 0 && (
                  <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-ink-2">
                    {placement.eligibility_reasons.map((r, i) => (
                      <li key={i} className="flex gap-2">
                        <span aria-hidden className="mt-[7px] w-1 h-px bg-ink-4 shrink-0" />
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Attributes */}
              <div className="rounded-md border border-hair overflow-hidden grid grid-cols-2 sm:grid-cols-3 gap-px bg-hair">
                {attributes.map((a) => (
                  <div key={a.label} className="bg-panel px-2.5 py-2">
                    <div className="text-[9.5px] uppercase tracking-[0.08em] text-ink-4">{a.label}</div>
                    <div className={`mt-1 font-mono text-[11.5px] truncate ${a.tone}`}>{a.value}</div>
                  </div>
                ))}
              </div>

              {/* Skill fit */}
              <Section>
                <div className="p-3 space-y-2.5">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[12px] font-medium text-ink">Candidate skill match</span>
                    <span className="font-mono text-[12px] font-medium text-ink">{fit}%</span>
                  </div>

                  <div className="w-full h-[3px] bg-[#1a1a1d] rounded-full overflow-hidden">
                    <div className="h-[3px] bg-[#d4d4d4] rounded-full" style={{ width: `${fit}%` }} />
                  </div>

                  {placement.matching_skills && placement.matching_skills.length > 0 && (
                    <div className="pt-1">
                      <div className="flex items-center gap-1.5 mb-1.5 text-[10.5px] text-[#34d399]">
                        <CheckCircle2 className="w-3 h-3" />
                        Matching profile skills
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {placement.matching_skills.map((s) => (
                          <span
                            key={s}
                            className="px-1.5 py-0.5 rounded border border-[#1e3b32] bg-[#0a1512] text-[10.5px] text-[#6ee7b7]"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {placement.missing_skills && placement.missing_skills.length > 0 && (
                    <div className="pt-1">
                      <div className="flex items-center gap-1.5 mb-1.5 text-[10.5px] text-[#fbbf24]">
                        <AlertTriangle className="w-3 h-3" />
                        Focus preparation topics
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {placement.missing_skills.map((s) => (
                          <span
                            key={s}
                            className="px-1.5 py-0.5 rounded border border-[#3b3015] bg-[#161208] text-[10.5px] text-[#fcd34d]"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </Section>

              {/* Selection rounds */}
              {placement.selection_rounds && placement.selection_rounds.length > 0 && (
                <Section title="Hiring process">
                  <ol>
                    {placement.selection_rounds.map((round, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 px-3 py-2 border-b border-[#141417] last:border-b-0 text-[11px] text-ink-2"
                      >
                        <span className="font-mono text-[10px] text-ink-4 mt-px">{String(idx + 1).padStart(2, '0')}</span>
                        <span className="leading-relaxed">{round}</span>
                      </li>
                    ))}
                  </ol>
                </Section>
              )}
            </>
          )}

          {activeTab === 'prep' && (
            <Section title={`Preparation roadmap · ${placement.company_name}`}>
              {placement.prep_insights && placement.prep_insights.length > 0 ? (
                <ul>
                  {placement.prep_insights.map((insight, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 px-3 py-2.5 border-b border-[#141417] last:border-b-0 text-[11px] text-ink-2 leading-relaxed"
                    >
                      <span className="font-mono text-[10px] text-ink-4 mt-px">{String(idx + 1).padStart(2, '0')}</span>
                      <span>{insight}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="px-3 py-8 text-center text-[11.5px] text-ink-4">
                  No preparation insights recorded for this drive.
                </div>
              )}
            </Section>
          )}

          {activeTab === 'raw' && (
            <Section
              title="Original broadcast notice"
            >
              <div className="p-3">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <span className="text-[10.5px] text-ink-4">Stored verbatim from the source announcement.</span>
                  <button
                    onClick={copyNotice}
                    className="inline-flex items-center gap-1.5 h-[24px] px-2 rounded-control border border-hair text-[10.5px] text-ink-2 hover:text-white hover:border-hair-strong transition-colors"
                  >
                    {copiedNotice ? <Check className="w-3 h-3 text-ok" /> : <Copy className="w-3 h-3" />}
                    {copiedNotice ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-3 rounded border border-hair bg-[#070709] text-[10.5px] leading-relaxed font-mono text-ink-2 whitespace-pre-wrap overflow-x-auto">
                  {placement.raw_message || 'No raw broadcast message stored.'}
                </pre>
              </div>
            </Section>
          )}

          {/* Notes */}
          <Section>
            <div className="flex items-center justify-between px-3 py-2 border-b border-hair">
              <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-2">
                <FileText className="w-3.5 h-3.5 text-ink-3" />
                Personal notes &amp; follow-up journal
              </span>
              <button
                onClick={handleSaveNotes}
                disabled={isSavingNotes}
                className="inline-flex items-center gap-1.5 h-[24px] px-2 rounded-control bg-[#ededed] text-[10.5px] font-semibold text-black hover:bg-white disabled:opacity-50 transition-colors"
              >
                <Save className="w-3 h-3" />
                {isSavingNotes ? 'Saving…' : 'Save notes'}
              </button>
            </div>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Record test scores, interview questions, or next action items…"
              aria-label="Personal notes"
              className="w-full bg-transparent p-3 text-[11.5px] text-ink placeholder:text-ink-4 outline-none resize-none"
            />
          </Section>

          <div className="flex items-center gap-1.5 pt-1 pb-4 text-[10px] text-[#3f3f46]">
            <Clock className="w-3 h-3" />
            <span className="font-mono">created {placement.created_at?.slice(0, 16) || '—'}</span>
            <span>·</span>
            <span className="font-mono">updated {placement.updated_at?.slice(0, 16) || '—'}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
