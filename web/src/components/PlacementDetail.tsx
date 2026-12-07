import React, { useEffect, useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import { X, ExternalLink, Clock, CheckCircle2, AlertTriangle, XCircle, FileText, Save, Trash2, Copy, Check, History, Loader2 } from 'lucide-react';

interface Props {
  placement: Placement;
  onClose: () => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onNotesUpdate: (id: number, notes: string) => Promise<void> | void;
  onDelete: (id: number) => void;
}

const STATUSES: { value: PlacementStatus; label: string }[] = [
  { value: 'Discovered', label: 'Discovered' },
  { value: 'Applied', label: 'Applied' },
  { value: 'OA Scheduled', label: 'Assessment' },
  { value: 'Interview', label: 'Interview' },
  { value: 'Offer', label: 'Offer' },
  { value: 'Rejected', label: 'Closed' },
];

const VERDICT: Record<EligibilityVerdict, { Icon: typeof CheckCircle2; label: string; text: string; accent: string; tint: string }> = {
  ELIGIBLE: { Icon: CheckCircle2, label: 'Eligible', text: 'text-ok', accent: 'border-l-ok', tint: 'bg-[#0a1512]' },
  BORDERLINE: { Icon: AlertTriangle, label: 'Borderline', text: 'text-warn', accent: 'border-l-warn', tint: 'bg-[#161208]' },
  INELIGIBLE: { Icon: XCircle, label: 'Ineligible', text: 'text-bad', accent: 'border-l-bad', tint: 'bg-[#170d0d]' },
};

type HistoryRow = { status: string; note?: string; source?: string; created_at: string };

const Section: React.FC<{ title?: string; className?: string; children: React.ReactNode }> = ({ title, className = '', children }) => (
  <section className={`rounded-card border border-hair bg-panel ${className}`}>
    {title && <h4 className="px-3 py-2 border-b border-hair text-[12px] font-semibold text-ink">{title}</h4>}
    {children}
  </section>
);

export const PlacementDetail: React.FC<Props> = ({ placement, onClose, onStatusChange, onNotesUpdate, onDelete }) => {
  const [notes, setNotes] = useState(placement.notes || '');
  const [savedNotes, setSavedNotes] = useState(placement.notes || '');
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'prep' | 'history' | 'raw'>('overview');
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyErr, setHistoryErr] = useState('');

  useEffect(() => { setNotes(placement.notes || ''); setSavedNotes(placement.notes || ''); setSaveError(''); }, [placement.id, placement.notes]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (activeTab !== 'history' || history !== null) return;
    (async () => {
      try {
        const res = await fetch(`/api/placements/${placement.id}/history`);
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        setHistory(Array.isArray(data) ? data : (data.history || []));
      } catch (e: any) {
        setHistoryErr(e?.message || 'Could not load history.');
        setHistory([]);
      }
    })();
  }, [activeTab, history, placement.id]);

  const dirty = notes !== savedNotes;

  const handleSaveNotes = async () => {
    setIsSavingNotes(true);
    setSaveError('');
    try {
      await onNotesUpdate(placement.id, notes);
      setSavedNotes(notes);
    } catch (e: any) {
      setSaveError(e?.message || 'Failed to save notes.');
    } finally {
      setIsSavingNotes(false);
    }
  };

  const copyNotice = async () => {
    if (!placement.raw_message) return;
    await navigator.clipboard.writeText(placement.raw_message);
    setCopiedNotice(true);
    setTimeout(() => setCopiedNotice(false), 2000);
  };

  const verdict = VERDICT[placement.eligibility_verdict];
  const fit = Math.min(100, Math.max(0, placement.match_score || 0));

  const attrs = [
    { label: 'CTC / package', value: placement.ctc || 'Not specified', tone: 'text-ok' },
    { label: 'Intern stipend', value: placement.stipend || 'None', tone: 'text-ink' },
    { label: 'Location', value: placement.location || '—', tone: 'text-ink-2' },
    { label: 'Cutoff CGPA', value: placement.min_cgpa > 0 ? placement.min_cgpa.toFixed(2) : 'None', tone: 'text-ink' },
    { label: 'Batch year', value: String(placement.graduation_year || '—'), tone: 'text-ink' },
  ];

  return (
    <div className="fixed inset-0 z-sheet bg-black/75 anim-fade flex justify-end" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={`${placement.company_name} evaluation detail`} className="w-full max-w-[600px] bg-panel border-l border-hair-strong h-full flex flex-col anim-drawer">
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <span className="shrink-0 font-mono text-[11px] text-ink-3 border border-hair rounded px-1.5 py-0.5">#{String(placement.report_number).padStart(3, '0')}</span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-ink truncate tracking-[-0.01em]">{placement.company_name}</h2>
            <div className="text-[12px] text-ink-3 truncate">
              {placement.role}
              <span className="text-ink-4"> · {placement.tier || 'Core'}</span>
              {placement.job_type && <span className="text-ink-4"> · {placement.job_type}</span>}
            </div>
          </div>
          <button onClick={() => onDelete(placement.id)} title="Delete record" aria-label="Delete record"
            className="grid place-items-center h-8 w-8 rounded-control text-ink-3 hover:text-bad hover:bg-[#1a1a1d] transition-colors">
            <Trash2 className="w-4 h-4" />
          </button>
          <button onClick={onClose} title="Close" aria-label="Close detail"
            className="grid place-items-center h-8 w-8 rounded-control text-ink-2 hover:text-white hover:bg-[#1a1a1d] transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-none flex flex-wrap items-center gap-3 px-4 py-2.5 bg-canvas border-b border-hair">
          <label className="flex items-center gap-2 text-[12px] text-ink-3">
            Stage
            <span className="relative inline-flex">
              <select value={placement.status} onChange={(e) => onStatusChange(placement.id, e.target.value as PlacementStatus)} aria-label="Recruitment stage"
                className="appearance-none h-8 pl-2.5 pr-7 rounded-control border border-hair bg-transparent text-[12px] text-ink outline-none cursor-pointer hover:border-hair-strong">
                {STATUSES.map((s) => <option key={s.value} value={s.value} className="bg-panel text-ink">{s.label}</option>)}
              </select>
              <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-ink-3">▾</span>
            </span>
          </label>
          <div className="ml-auto flex items-center gap-2">
            {placement.report_number > 0 && (
              <a href={`/api/reports/${placement.report_number}`} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border border-hair text-[12px] text-ink-2 hover:border-hair-strong hover:text-white">
                Open report
              </a>
            )}
            {placement.apply_url && (
              <a href={placement.apply_url} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border border-hair-strong bg-[#141416] text-[12px] text-ink hover:bg-[#1a1a1d] hover:text-white transition-colors">
                Apply <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>

        <div className="flex-none flex items-stretch gap-4 px-4 border-b border-hair bg-panel">
          {([
            { id: 'overview', label: 'Overview' },
            { id: 'prep', label: `Prep (${placement.prep_insights?.length || 0})` },
            { id: 'history', label: 'History' },
            { id: 'raw', label: 'Raw notice' },
          ] as const).map((t) => (
            <button key={t.id} onClick={() => setActiveTab(t.id)} aria-current={activeTab === t.id ? 'page' : undefined}
              className={`h-10 text-[12px] border-b transition-colors ${activeTab === t.id ? 'text-white border-white' : 'text-ink-3 border-transparent hover:text-ink-2'}`}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {activeTab === 'overview' && (
            <>
              <div className={`rounded-card border border-hair border-l-2 ${verdict.accent} ${verdict.tint} p-3`}>
                <div className={`flex items-center gap-2 text-[12px] font-semibold tracking-[0.02em] ${verdict.text}`}>
                  <verdict.Icon className="w-4 h-4" />{verdict.label.toUpperCase()}
                </div>
                {placement.eligibility_reasons?.length > 0 && (
                  <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-ink-2">
                    {placement.eligibility_reasons.map((r, i) => (
                      <li key={i} className="flex gap-2"><span aria-hidden className="mt-[8px] w-1 h-px bg-ink-4 shrink-0" /><span>{r}</span></li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-card border border-hair overflow-hidden grid grid-cols-2 sm:grid-cols-3 gap-px bg-hair">
                {attrs.map((a) => (
                  <div key={a.label} className="bg-panel px-3 py-2.5">
                    <div className="text-[10px] uppercase tracking-[0.08em] text-ink-4">{a.label}</div>
                    <div className={`mt-1 font-mono text-[12px] truncate ${a.tone}`} title={a.value}>{a.value}</div>
                  </div>
                ))}

              </div>

              <Section>
                <div className="p-3 space-y-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[13px] font-medium text-ink">Candidate skill match</span>
                    <span className="font-mono text-[13px] font-medium text-ink">{fit}%</span>
                  </div>
                  <div className="w-full h-[4px] bg-[#1a1a1d] rounded-full overflow-hidden">
                    <div className="h-[4px] bg-[#d4d4d4] rounded-full" style={{ width: `${fit}%` }} />
                  </div>
                  {placement.matching_skills?.length > 0 && (
                    <div>
                      <div className="flex items-center gap-1.5 mb-1.5 text-[11px] text-ok"><CheckCircle2 className="w-3 h-3" />Matching skills</div>
                      <div className="flex flex-wrap gap-1">
                        {placement.matching_skills.map((s) => <span key={s} className="px-1.5 py-0.5 rounded border border-[#1e3b32] bg-[#0a1512] text-[11px] text-[#6ee7b7]">{s}</span>)}
                      </div>
                    </div>
                  )}
                  {placement.missing_skills?.length > 0 && (
                    <div>
                      <div className="flex items-center gap-1.5 mb-1.5 text-[11px] text-warn"><AlertTriangle className="w-3 h-3" />Focus areas</div>
                      <div className="flex flex-wrap gap-1">
                        {placement.missing_skills.map((s) => <span key={s} className="px-1.5 py-0.5 rounded border border-[#3b3015] bg-[#161208] text-[11px] text-[#fcd34d]">{s}</span>)}
                      </div>
                    </div>
                  )}
                </div>
              </Section>

              {placement.selection_rounds?.length > 0 && (
                <Section title="Hiring process">
                  <ol>
                    {placement.selection_rounds.map((round, idx) => (
                      <li key={idx} className="flex items-start gap-3 px-3 py-2.5 border-b border-[#141417] last:border-b-0 text-[12px] text-ink-2">
                        <span className="font-mono text-[10px] text-ink-4 mt-0.5">{String(idx + 1).padStart(2, '0')}</span>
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
              {placement.prep_insights?.length > 0 ? (
                <ul>
                  {placement.prep_insights.map((insight, idx) => (
                    <li key={idx} className="flex items-start gap-3 px-3 py-3 border-b border-[#141417] last:border-b-0 text-[12px] text-ink-2 leading-relaxed">
                      <span className="font-mono text-[10px] text-ink-4 mt-0.5">{String(idx + 1).padStart(2, '0')}</span>
                      <span>{insight}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="px-3 py-10 text-center text-[12px] text-ink-4">No preparation insights recorded for this drive.</div>
              )}
            </Section>
          )}

          {activeTab === 'history' && (
            <Section title="Status history">
              {history === null ? (
                <div className="px-3 py-8 flex items-center justify-center gap-2 text-[12px] text-ink-4"><Loader2 className="w-4 h-4 animate-spin" />Loading…</div>
              ) : history.length === 0 ? (
                <div className="px-3 py-10 text-center text-[12px] text-ink-4">
                  {historyErr ? <span className="text-bad">{historyErr}</span> : 'No status history recorded yet.'}
                </div>
              ) : (
                <ul>
                  {history.map((h, i) => (
                    <li key={i} className="px-3 py-2.5 border-b border-[#141417] last:border-b-0 flex items-start gap-3">
                      <History className="w-3.5 h-3.5 text-ink-4 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="text-[12px] text-ink">{h.status}</span>
                          <span className="font-mono text-[10px] text-ink-4">{h.created_at?.slice(0, 16).replace('T', ' ')}</span>
                        </div>
                        {h.note && <div className="mt-0.5 text-[11px] text-ink-3">{h.note}</div>}
                        {h.source && <div className="mt-0.5 text-[10px] text-ink-4">source: {h.source}</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          {activeTab === 'raw' && (
            <Section title="Original notice">
              <div className="p-3">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <span className="text-[11px] text-ink-4">Stored verbatim from the source announcement.</span>
                  <button onClick={copyNotice} className="inline-flex items-center gap-1.5 h-7 px-2 rounded-control border border-hair text-[11px] text-ink-2 hover:text-white hover:border-hair-strong transition-colors">
                    {copiedNotice ? <Check className="w-3 h-3 text-ok" /> : <Copy className="w-3 h-3" />}
                    {copiedNotice ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-3 rounded border border-hair bg-[#070709] text-[11px] leading-relaxed font-mono text-ink-2 whitespace-pre-wrap overflow-x-auto">
                  {placement.raw_message || 'No raw broadcast message stored.'}
                </pre>
              </div>
            </Section>
          )}

          <Section>
            <div className="flex items-center justify-between px-3 py-2 border-b border-hair gap-3">
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
                <FileText className="w-3.5 h-3.5 text-ink-3" />Personal notes
                {dirty && <span className="text-[10px] text-warn">(unsaved)</span>}
              </span>
              <div className="flex items-center gap-2">
                {saveError && <span className="text-[11px] text-bad">{saveError}</span>}
                <button onClick={handleSaveNotes} disabled={isSavingNotes || !dirty}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-control bg-[#ededed] text-[11px] font-semibold text-black hover:bg-white disabled:opacity-40 transition-colors">
                  {isSavingNotes ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                  {isSavingNotes ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
            <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="Record test scores, interview questions, or next action items…"
              aria-label="Personal notes"
              className="w-full bg-transparent p-3 text-[12px] text-ink placeholder:text-ink-4 outline-none resize-y min-h-[96px]" />
          </Section>

          <div className="flex items-center gap-2 pt-1 pb-4 text-[11px] text-ink-4">
            <Clock className="w-3.5 h-3.5" />
            <span className="font-mono">created {placement.created_at?.slice(0, 16).replace('T',' ') || '—'}</span>
            <span>·</span>
            <span className="font-mono">updated {placement.updated_at?.slice(0, 16).replace('T',' ') || '—'}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
