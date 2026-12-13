import React, { useEffect, useRef, useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict, ResumeRecord } from '../types';
import { Markdown } from '../lib/markdown';
import {
  fetchResumes,
  streamTailorPlacementResume,
  uploadResumePDF,
} from '../lib/api';
import { compileToPDF } from '../lib/typstCompiler';
import {
  X, ExternalLink, Clock, CheckCircle2, AlertTriangle, XCircle, FileText,
  Save, Trash2, Copy, Check, History, Loader2, Download, Pencil, Sparkles, FileCode2, Mic,
} from 'lucide-react';

interface Props {
  placement: Placement;
  onClose: () => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onNotesUpdate: (id: number, notes: string) => Promise<void> | void;
  onUpdateDetails: (id: number, patch: Partial<Placement>) => Promise<void>;
  onAskAgy: (placement: Placement, mode?: 'assist' | 'reverify') => void;
  onMockInterview?: (placement: Placement) => void;
  onOpenResume?: (resumeId: number) => void;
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

const EDIT_FIELD = 'w-full h-8 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong';
const EDIT_LABEL = 'block text-[10px] uppercase tracking-[0.06em] text-ink-4 mb-1';

type EditFormState = {
  company_name: string;
  role: string;
  job_type: string;
  tier: string;
  location: string;
  ctc: string;
  stipend: string;
  apply_url: string;
  deadline: string;
  oa_date: string;
  interview_date: string;
  follow_up_date: string;
  eligibility_verdict: EligibilityVerdict;
  match_score: number;
  min_cgpa: number;
  min_tenth_percentage: number;
  min_twelfth_percentage: number;
  max_active_backlogs: string;
  graduation_year: number;
  allowed_degrees: string;
  allowed_branches: string;
  source: string;
  contact_person: string;
  contact_email: string;
  uploaded_files_path: string;
  round_notes: string;
  rejection_reason: string;
};

function toEditForm(p: Placement): EditFormState {
  return {
    company_name: p.company_name || '',
    role: p.role || '',
    job_type: p.job_type || 'Full-time',
    tier: p.tier || 'Dream',
    location: p.location || '',
    ctc: p.ctc || '',
    stipend: p.stipend || '',
    apply_url: p.apply_url || '',
    deadline: p.deadline || '',
    oa_date: p.oa_date || '',
    interview_date: p.interview_date || '',
    follow_up_date: p.follow_up_date || '',
    eligibility_verdict: p.eligibility_verdict || 'ELIGIBLE',
    match_score: p.match_score ?? 0,
    min_cgpa: p.min_cgpa ?? 0,
    min_tenth_percentage: p.min_tenth_percentage ?? 0,
    min_twelfth_percentage: p.min_twelfth_percentage ?? 0,
    max_active_backlogs: p.max_active_backlogs !== undefined && p.max_active_backlogs !== null ? String(p.max_active_backlogs) : '',
    graduation_year: p.graduation_year ?? 0,
    allowed_degrees: (p.allowed_degrees || []).join(', '),
    allowed_branches: (p.allowed_branches || []).join(', '),
    source: p.source || '',
    contact_person: p.contact_person || '',
    contact_email: p.contact_email || '',
    uploaded_files_path: p.uploaded_files_path || '',
    round_notes: p.round_notes || '',
    rejection_reason: p.rejection_reason || '',
  };
}

function splitCsv(s: string): string[] {
  return s.split(',').map((item) => item.trim()).filter(Boolean);
}

export const PlacementDetail: React.FC<Props> = ({ placement, onClose, onStatusChange, onNotesUpdate, onUpdateDetails, onAskAgy, onMockInterview, onOpenResume, onDelete }) => {
  const [notes, setNotes] = useState(placement.notes || '');
  const [savedNotes, setSavedNotes] = useState(placement.notes || '');
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'prep' | 'report' | 'history' | 'raw'>('overview');
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyErr, setHistoryErr] = useState('');
  const [reportMarkdown, setReportMarkdown] = useState<string | null>(null);
  const [reportErr, setReportErr] = useState('');
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<EditFormState>(() => toEditForm(placement));
  const [isSavingDetails, setIsSavingDetails] = useState(false);
  const [editError, setEditError] = useState('');
  const [tailoredResume, setTailoredResume] = useState<ResumeRecord | null>(null);
  const [tailoring, setTailoring] = useState(false);
  const [tailorStatus, setTailorStatus] = useState('');
  const [tailorError, setTailorError] = useState('');
  const tailorAbortRef = useRef<AbortController | null>(null);

  useEffect(() => { setNotes(placement.notes || ''); setSavedNotes(placement.notes || ''); setSaveError(''); }, [placement.id, placement.notes]);

  useEffect(() => {
    setEditForm(toEditForm(placement));
    setEditError('');
  }, [placement]);

  useEffect(() => {
    setEditing(false);
    setHistory(null);
    setHistoryErr('');
    setReportMarkdown(null);
    setReportErr('');
    setCopiedReport(false);
    setTailoredResume(null);
    setTailoring(false);
    setTailorStatus('');
    setTailorError('');
    tailorAbortRef.current?.abort();

    let cancelled = false;
    void fetchResumes(placement.id)
      .then((list) => {
        if (!cancelled && Array.isArray(list) && list.length > 0) {
          setTailoredResume(list[0]);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      tailorAbortRef.current?.abort();
    };
  }, [placement.id]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editing) { setEditing(false); return; }
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, editing]);

  useEffect(() => {
    if (activeTab !== 'history' || history !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/placements/${placement.id}/history`);
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        if (!cancelled) setHistory(Array.isArray(data) ? data : (data.history || []));
      } catch (e: any) {
        if (!cancelled) {
          setHistoryErr(e?.message || 'Could not load history.');
          setHistory([]);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [activeTab, history, placement.id]);

  useEffect(() => {
    if (activeTab !== 'report' || reportMarkdown !== null || reportErr) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/reports/${placement.id}`);
        if (!res.ok) throw new Error((await res.text()).trim() || `HTTP ${res.status}`);
        const md = await res.text();
        if (!cancelled) setReportMarkdown(md);
      } catch (e: any) {
        if (!cancelled) setReportErr(e?.message || 'Could not load evaluation report.');
      }
    })();
    return () => { cancelled = true; };
  }, [activeTab, reportMarkdown, reportErr, placement.id]);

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

  const copyReport = async () => {
    if (!reportMarkdown) return;
    await navigator.clipboard.writeText(reportMarkdown);
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 2000);
  };

  const handleGenerateTailoredPDF = async () => {
    if (tailoring) return;
    setTailoring(true);
    setTailorError('');
    setTailorStatus('Tailoring resume with Pops…');
    setActiveTab('overview');

    const ac = new AbortController();
    tailorAbortRef.current = ac;

    let generatedResume: ResumeRecord | null = null;
    let generatedSource = '';

    try {
      await streamTailorPlacementResume(
        placement.id,
        {},
        {
          signal: ac.signal,
          onEvent: (event, data) => {
            if (event === 'status' && data?.message) {
              setTailorStatus(String(data.message));
            } else if (event === 'tool' && data?.name) {
              setTailorStatus(`Pops running ${String(data.name)}…`);
            } else if (event === 'text') {
              setTailorStatus('Composing tailored Typst resume…');
            } else if (event === 'tailored_resume' && data?.resume) {
              generatedResume = data.resume as ResumeRecord;
              generatedSource = String(data.source_content || '');
              setTailoredResume(generatedResume);
            } else if (event === 'error' && data?.message) {
              setTailorError(String(data.message));
            } else if (event === 'done' && data?.status === 'error' && data?.error) {
              setTailorError(String(data.error));
            }
          },
        },
      );

      if (generatedResume && generatedSource.trim()) {
        setTailorStatus('Compiling PDF in browser…');
        try {
          const pdfRes = await compileToPDF(generatedSource);
          const updated = await uploadResumePDF(
            (generatedResume as ResumeRecord).id,
            pdfRes.pdf,
            pdfRes.pageCount,
          );
          setTailoredResume(updated);
        } catch (compileErr: any) {
          setTailorError(
            `Typst compiled with warning — open in Resume Editor to adjust: ${
              compileErr?.message || 'compile failed'
            }`,
          );
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setTailorError(err?.message || 'Failed to tailor resume.');
      }
    } finally {
      tailorAbortRef.current = null;
      setTailoring(false);
      setTailorStatus('');
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editForm.company_name.trim() || !editForm.role.trim()) {
      setEditError('Company name and role are required.');
      return;
    }
    setIsSavingDetails(true);
    setEditError('');
    try {
      const numMatch = editForm.ctc.match(/([0-9.]+)/);
      const ctcNumeric = numMatch ? parseFloat(numMatch[1]) : 0;
      const maxBacklogsTrim = editForm.max_active_backlogs.trim();
      const maxBacklogs = maxBacklogsTrim === '' ? null : Math.max(0, parseInt(maxBacklogsTrim, 10) || 0);
      await onUpdateDetails(placement.id, {
        company_name: editForm.company_name.trim(),
        role: editForm.role.trim(),
        job_type: editForm.job_type.trim(),
        tier: editForm.tier.trim(),
        location: editForm.location.trim(),
        ctc: editForm.ctc.trim(),
        ctc_numeric: ctcNumeric,
        stipend: editForm.stipend.trim(),
        apply_url: editForm.apply_url.trim(),
        deadline: editForm.deadline.trim(),
        oa_date: editForm.oa_date.trim(),
        interview_date: editForm.interview_date.trim(),
        follow_up_date: editForm.follow_up_date.trim(),
        eligibility_verdict: editForm.eligibility_verdict,
        match_score: Math.min(100, Math.max(0, Number(editForm.match_score) || 0)),
        min_cgpa: Math.max(0, Math.min(10, Number(editForm.min_cgpa) || 0)),
        min_tenth_percentage: Math.max(0, Math.min(100, Number(editForm.min_tenth_percentage) || 0)),
        min_twelfth_percentage: Math.max(0, Math.min(100, Number(editForm.min_twelfth_percentage) || 0)),
        max_active_backlogs: maxBacklogs,
        graduation_year: Number(editForm.graduation_year) || 0,
        allowed_degrees: splitCsv(editForm.allowed_degrees),
        allowed_branches: splitCsv(editForm.allowed_branches),
        source: editForm.source.trim(),
        contact_person: editForm.contact_person.trim(),
        contact_email: editForm.contact_email.trim(),
        uploaded_files_path: editForm.uploaded_files_path.trim(),
        round_notes: editForm.round_notes.trim(),
        rejection_reason: editForm.rejection_reason.trim(),
        needs_reverify: false,
      });
      setEditing(false);
    } catch (err: any) {
      setEditError(err?.message || 'Failed to update drive details.');
    } finally {
      setIsSavingDetails(false);
    }
  };

  const verdict = VERDICT[placement.eligibility_verdict];
  const fit = Math.min(100, Math.max(0, placement.match_score || 0));

  const attrs = [
    { label: 'CTC / package', value: placement.ctc || 'Not specified', tone: 'text-ok' },
    { label: 'Intern stipend', value: placement.stipend || 'None', tone: 'text-ink' },
    { label: 'Location', value: placement.location || '—', tone: 'text-ink-2' },
    { label: 'Cutoff CGPA', value: placement.min_cgpa > 0 ? placement.min_cgpa.toFixed(2) : 'None', tone: 'text-ink' },
    {
      label: '10th / 12th %',
      value: (placement.min_tenth_percentage || 0) > 0 || (placement.min_twelfth_percentage || 0) > 0
        ? `${placement.min_tenth_percentage || 0}% / ${placement.min_twelfth_percentage || 0}%`
        : 'None',
      tone: 'text-ink',
    },
    {
      label: 'Max backlogs',
      value: placement.max_active_backlogs !== undefined && placement.max_active_backlogs !== null
        ? String(placement.max_active_backlogs)
        : 'Any',
      tone: 'text-ink',
    },
    { label: 'Batch year', value: String(placement.graduation_year || '—'), tone: 'text-ink' },
    { label: 'Deadline', value: placement.deadline || '—', tone: 'text-ink-2' },
    { label: 'OA date', value: placement.oa_date || '—', tone: 'text-ink-2' },
    { label: 'Interview date', value: placement.interview_date || '—', tone: 'text-ink-2' },
    { label: 'Follow-up', value: placement.follow_up_date || '—', tone: 'text-ink-2' },
    { label: 'Source', value: placement.source || '—', tone: 'text-ink-3' },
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
          <button type="button" onClick={() => setEditing((v) => !v)} title="Edit details" aria-label="Edit details"
            className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-control border text-[12px] transition-colors ${editing ? 'border-hair-strong bg-[#141416] text-white' : 'border-hair text-ink-2 hover:text-white hover:border-hair-strong'}`}>
            <Pencil className="w-3.5 h-3.5" /><span className="hidden sm:inline">{editing ? 'Cancel edit' : 'Edit details'}</span>
          </button>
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
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={tailoring}
              onClick={() => void handleGenerateTailoredPDF()}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border border-white/20 bg-[#ededed] text-[12px] font-semibold text-black hover:bg-white disabled:opacity-50 transition-colors"
            >
              {tailoring ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileCode2 className="w-3 h-3" />}
              <span>{tailoring ? 'Tailoring…' : 'Generate Tailored PDF'}</span>
            </button>
            <button type="button" onClick={() => onAskAgy(placement, placement.needs_reverify ? 'reverify' : 'assist')}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border border-hair text-[12px] text-ink-2 hover:border-hair-strong hover:text-white transition-colors">
              <Sparkles className="w-3 h-3" />Ask Pops
            </button>
            {onMockInterview && (
              <button type="button" onClick={() => onMockInterview(placement)}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border border-hair text-[12px] text-ink-2 hover:border-hair-strong hover:text-white transition-colors">
                <Mic className="w-3 h-3" />Mock Interview
              </button>
            )}
            <button type="button" onClick={() => { setEditing(false); setActiveTab('report'); }}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border text-[12px] transition-colors ${activeTab === 'report' && !editing ? 'border-hair-strong bg-[#141416] text-white' : 'border-hair text-ink-2 hover:border-hair-strong hover:text-white'}`}>
              <FileText className="w-3 h-3" />Open report
            </button>
            {placement.apply_url && (
              <a href={placement.apply_url} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border border-hair-strong bg-[#141416] text-[12px] text-ink hover:bg-[#1a1a1d] hover:text-white transition-colors">
                Apply <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>

        {editing ? (
          <form onSubmit={handleSaveDetails} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {editError && (
                <div className="rounded-control border border-[#3b1d1d] bg-[#170d0d] px-3 py-2 text-[12px] text-bad">{editError}</div>
              )}

              <Section title="Role & compensation">
                <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><label className={EDIT_LABEL}>Company name *</label><input value={editForm.company_name} onChange={(e) => setEditForm({ ...editForm, company_name: e.target.value })} className={EDIT_FIELD} /></div>
                  <div><label className={EDIT_LABEL}>Role *</label><input value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })} className={EDIT_FIELD} /></div>
                  <div><label className={EDIT_LABEL}>Job type</label><input value={editForm.job_type} onChange={(e) => setEditForm({ ...editForm, job_type: e.target.value })} className={EDIT_FIELD} /></div>
                  <div>
                    <label className={EDIT_LABEL}>Tier</label>
                    <select value={editForm.tier} onChange={(e) => setEditForm({ ...editForm, tier: e.target.value })} className={EDIT_FIELD}>
                      <option value="Super Dream" className="bg-panel">Super Dream</option>
                      <option value="Dream" className="bg-panel">Dream</option>
                      <option value="Core" className="bg-panel">Core</option>
                      <option value="Mass" className="bg-panel">Mass</option>
                    </select>
                  </div>
                  <div><label className={EDIT_LABEL}>Location</label><input value={editForm.location} onChange={(e) => setEditForm({ ...editForm, location: e.target.value })} className={EDIT_FIELD} /></div>
                  <div><label className={EDIT_LABEL}>CTC / package</label><input value={editForm.ctc} onChange={(e) => setEditForm({ ...editForm, ctc: e.target.value })} className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Intern stipend</label><input value={editForm.stipend} onChange={(e) => setEditForm({ ...editForm, stipend: e.target.value })} className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Apply URL</label><input value={editForm.apply_url} onChange={(e) => setEditForm({ ...editForm, apply_url: e.target.value })} className={EDIT_FIELD} /></div>
                </div>
              </Section>

              <Section title="Schedule & tracking">
                <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><label className={EDIT_LABEL}>Deadline</label><input value={editForm.deadline} onChange={(e) => setEditForm({ ...editForm, deadline: e.target.value })} placeholder="YYYY-MM-DD HH:MM" className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>OA date</label><input value={editForm.oa_date} onChange={(e) => setEditForm({ ...editForm, oa_date: e.target.value })} placeholder="YYYY-MM-DD" className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Interview date</label><input value={editForm.interview_date} onChange={(e) => setEditForm({ ...editForm, interview_date: e.target.value })} placeholder="YYYY-MM-DD" className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Follow-up date</label><input value={editForm.follow_up_date} onChange={(e) => setEditForm({ ...editForm, follow_up_date: e.target.value })} placeholder="YYYY-MM-DD" className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Source</label><input value={editForm.source} onChange={(e) => setEditForm({ ...editForm, source: e.target.value })} placeholder="WhatsApp, TNP Portal…" className={EDIT_FIELD} /></div>
                  <div><label className={EDIT_LABEL}>Uploaded files path</label><input value={editForm.uploaded_files_path} onChange={(e) => setEditForm({ ...editForm, uploaded_files_path: e.target.value })} placeholder="data/uploads/..." className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Contact person</label><input value={editForm.contact_person} onChange={(e) => setEditForm({ ...editForm, contact_person: e.target.value })} className={EDIT_FIELD} /></div>
                  <div><label className={EDIT_LABEL}>Contact email</label><input value={editForm.contact_email} onChange={(e) => setEditForm({ ...editForm, contact_email: e.target.value })} className={EDIT_FIELD} /></div>
                </div>
              </Section>

              <Section title="Eligibility & cutoffs">
                <div className="p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={EDIT_LABEL}>Verdict</label>
                    <select value={editForm.eligibility_verdict} onChange={(e) => setEditForm({ ...editForm, eligibility_verdict: e.target.value as EligibilityVerdict })} className={EDIT_FIELD}>
                      <option value="ELIGIBLE" className="bg-panel">ELIGIBLE</option>
                      <option value="BORDERLINE" className="bg-panel">BORDERLINE</option>
                      <option value="INELIGIBLE" className="bg-panel">INELIGIBLE</option>
                    </select>
                  </div>
                  <div><label className={EDIT_LABEL}>Match score %</label><input type="number" min="0" max="100" value={editForm.match_score} onChange={(e) => setEditForm({ ...editForm, match_score: parseInt(e.target.value, 10) || 0 })} className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Batch year</label><input type="number" value={editForm.graduation_year} onChange={(e) => setEditForm({ ...editForm, graduation_year: parseInt(e.target.value, 10) || 0 })} className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Min CGPA</label><input type="number" step="0.1" min="0" max="10" value={editForm.min_cgpa} onChange={(e) => setEditForm({ ...editForm, min_cgpa: parseFloat(e.target.value) || 0 })} className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Min 10th %</label><input type="number" step="0.1" min="0" max="100" value={editForm.min_tenth_percentage} onChange={(e) => setEditForm({ ...editForm, min_tenth_percentage: parseFloat(e.target.value) || 0 })} className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Min 12th %</label><input type="number" step="0.1" min="0" max="100" value={editForm.min_twelfth_percentage} onChange={(e) => setEditForm({ ...editForm, min_twelfth_percentage: parseFloat(e.target.value) || 0 })} className={`${EDIT_FIELD} font-mono`} /></div>
                  <div><label className={EDIT_LABEL}>Max backlogs</label><input type="number" min="0" value={editForm.max_active_backlogs} onChange={(e) => setEditForm({ ...editForm, max_active_backlogs: e.target.value })} placeholder="Blank = any" className={`${EDIT_FIELD} font-mono`} /></div>
                  <div className="sm:col-span-2"><label className={EDIT_LABEL}>Allowed degrees (comma-separated)</label><input value={editForm.allowed_degrees} onChange={(e) => setEditForm({ ...editForm, allowed_degrees: e.target.value })} placeholder="B.Tech, B.E, M.Tech" className={EDIT_FIELD} /></div>
                  <div className="sm:col-span-3"><label className={EDIT_LABEL}>Allowed branches (comma-separated)</label><input value={editForm.allowed_branches} onChange={(e) => setEditForm({ ...editForm, allowed_branches: e.target.value })} placeholder="CSE, IT, ECE" className={EDIT_FIELD} /></div>
                </div>
              </Section>

              <Section title="Round & outcome notes">
                <div className="p-3 space-y-3">
                  <div>
                    <label className={EDIT_LABEL}>Round notes</label>
                    <textarea rows={2} value={editForm.round_notes} onChange={(e) => setEditForm({ ...editForm, round_notes: e.target.value })}
                      placeholder="Shortlist updates, interview feedback, slot timings…"
                      className="w-full rounded-control border border-hair bg-[#08080a] p-2.5 text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong" />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Rejection reason</label>
                    <input value={editForm.rejection_reason} onChange={(e) => setEditForm({ ...editForm, rejection_reason: e.target.value })} placeholder="If closed/rejected, record reason…" className={EDIT_FIELD} />
                  </div>
                </div>
              </Section>
            </div>
            <div className="flex-none flex items-center justify-end gap-2 border-t border-hair bg-panel px-4 py-3">
              <button type="button" onClick={() => setEditing(false)} className="h-8 rounded-control border border-hair px-3 text-[12px] text-ink-2 hover:border-hair-strong hover:text-white">Cancel</button>
              <button type="submit" disabled={isSavingDetails} className="inline-flex items-center gap-1.5 h-8 rounded-control bg-[#ededed] px-3 text-[12px] font-semibold text-black hover:bg-white disabled:opacity-40">
                {isSavingDetails ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                {isSavingDetails ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        ) : (
        <>
        <div className="flex-none flex items-stretch gap-4 px-4 border-b border-hair bg-panel">
          {([
            { id: 'overview', label: 'Overview' },
            { id: 'prep', label: `Prep (${placement.prep_insights?.length || 0})` },
            { id: 'report', label: 'Report' },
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
              {placement.needs_reverify && (
                <div className="rounded-card border border-[#3b3015] bg-[#161208] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[12px] text-warn">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Profile updated — re-verify eligibility and skill match for this drive.</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => onAskAgy(placement, 'reverify')}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-control border border-[#4a3512] bg-[#1f190b] text-[11px] font-medium text-[#fcd34d] hover:text-white">
                      <Sparkles className="w-3 h-3" />Re-verify with Pops
                    </button>
                    <button type="button" onClick={() => void onUpdateDetails(placement.id, { company_name: placement.company_name, role: placement.role, needs_reverify: false })}
                      className="h-7 px-2 rounded-control text-[11px] text-ink-3 hover:text-white">
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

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

              {((placement.allowed_degrees?.length ?? 0) > 0 || (placement.allowed_branches?.length ?? 0) > 0 ||
                placement.contact_person || placement.contact_email || placement.round_notes || placement.rejection_reason || placement.uploaded_files_path) && (
                <Section title="Eligibility & tracking details">
                  <div className="p-3 space-y-2.5 text-[12px]">
                    {(placement.allowed_degrees?.length ?? 0) > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-ink-4 mr-1">Degrees:</span>
                        {placement.allowed_degrees!.map((d) => <span key={d} className="px-1.5 py-0.5 rounded border border-hair bg-card text-[11px] text-ink-2">{d}</span>)}
                      </div>
                    )}
                    {(placement.allowed_branches?.length ?? 0) > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-ink-4 mr-1">Branches:</span>
                        {placement.allowed_branches.map((b) => <span key={b} className="px-1.5 py-0.5 rounded border border-hair bg-card text-[11px] text-ink-2">{b}</span>)}
                      </div>
                    )}
                    {(placement.contact_person || placement.contact_email) && (
                      <div className="text-ink-2">
                        <span className="text-ink-4">Contact: </span>
                        {[placement.contact_person, placement.contact_email].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {placement.round_notes && (
                      <div className="text-ink-2 whitespace-pre-wrap"><span className="text-ink-4">Round notes: </span>{placement.round_notes}</div>
                    )}
                    {placement.rejection_reason && (
                      <div className="text-bad"><span className="text-ink-4">Rejection reason: </span>{placement.rejection_reason}</div>
                    )}
                    {placement.uploaded_files_path && (
                      <div className="font-mono text-[11px] text-ink-3 break-all"><span className="text-ink-4">Attachment: </span>{placement.uploaded_files_path}</div>
                    )}
                  </div>
                </Section>
              )}

              <Section title="Tailored Resume">
                <div className="p-3 space-y-2.5">
                  {tailoring && (
                    <div className="flex items-center gap-2 rounded-control border border-hair-strong bg-card px-2.5 py-2 text-[12px] text-ink-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="truncate">{tailorStatus || 'Generating tailored resume…'}</span>
                    </div>
                  )}

                  {tailorError && (
                    <div className="rounded-control border border-[#3b1d1d] bg-[#170d0d] px-2.5 py-2 text-[11px] text-bad">
                      {tailorError}
                    </div>
                  )}

                  {tailoredResume ? (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-ink truncate">
                            {tailoredResume.name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-ink-4">
                            <span className={tailoredResume.page_count === 1 ? 'text-ok' : tailoredResume.page_count > 1 ? 'text-warn' : 'text-ink-3'}>
                              {tailoredResume.page_count > 0 ? `${tailoredResume.page_count} page${tailoredResume.page_count === 1 ? '' : 's'}` : tailoredResume.compile_status}
                            </span>
                            {tailoredResume.last_compiled_at && (
                              <span>· compiled {tailoredResume.last_compiled_at.slice(0, 16).replace('T', ' ')}</span>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tailoredResume.pdf_path && (
                            <a
                              href={`/api/resumes/${tailoredResume.id}/pdf?download=1&t=${Date.now()}`}
                              download
                              className="inline-flex h-7 items-center gap-1 rounded-control bg-[#ededed] px-2.5 text-[11px] font-semibold text-black hover:bg-white"
                            >
                              <Download className="w-3 h-3" />
                              Download PDF
                            </a>
                          )}
                          {onOpenResume && (
                            <button
                              type="button"
                              onClick={() => onOpenResume(tailoredResume.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-control border border-hair-strong bg-card px-2.5 text-[11px] text-ink hover:bg-card-hover"
                            >
                              <FileCode2 className="w-3 h-3" />
                              Open in Resume Editor
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={tailoring}
                            onClick={() => void handleGenerateTailoredPDF()}
                            className="inline-flex h-7 items-center gap-1 rounded-control border border-hair px-2 text-[11px] text-ink-3 hover:border-hair-strong hover:text-ink disabled:opacity-40"
                          >
                            Regenerate
                          </button>
                        </div>
                      </div>
                      {tailoredResume.tailor_notes && (
                        <div className="rounded-control border border-hair bg-card px-2.5 py-2 text-[11px] leading-relaxed text-ink-3 whitespace-pre-wrap">
                          {tailoredResume.tailor_notes}
                        </div>
                      )}
                    </div>
                  ) : (
                    !tailoring && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-3">
                        <span>
                          Selects top matching projects from your Master Resume & cv.md and compiles a 1-page PDF.
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleGenerateTailoredPDF()}
                          className="inline-flex h-7 items-center gap-1.5 rounded-control border border-hair-strong bg-card px-2.5 text-[11px] font-medium text-ink hover:bg-card-hover"
                        >
                          <Sparkles className="w-3 h-3" />
                          Generate Tailored PDF
                        </button>
                      </div>
                    )
                  )}
                </div>
              </Section>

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

          {activeTab === 'report' && (
            <Section>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-hair">
                <h4 className="text-[12px] font-semibold text-ink">Evaluation report · #{String(placement.report_number).padStart(3, '0')}</h4>
                <div className="flex items-center gap-1.5">
                  {reportMarkdown && (
                    <button type="button" onClick={copyReport}
                      className="inline-flex items-center gap-1.5 h-7 px-2 rounded-control border border-hair text-[11px] text-ink-2 hover:text-white hover:border-hair-strong transition-colors">
                      {copiedReport ? <Check className="w-3 h-3 text-ok" /> : <Copy className="w-3 h-3" />}
                      {copiedReport ? 'Copied' : 'Copy'}
                    </button>
                  )}
                  <a href={`/api/reports/${placement.id}?download=1`} download
                    className="inline-flex items-center gap-1.5 h-7 px-2 rounded-control border border-hair text-[11px] text-ink-2 hover:text-white hover:border-hair-strong transition-colors">
                    <Download className="w-3 h-3" />Download .md
                  </a>
                  <a href={`/api/reports/${placement.id}`} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1 h-7 px-2 rounded-control border border-hair text-[11px] text-ink-3 hover:text-white hover:border-hair-strong transition-colors">
                    Raw <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>
              {reportErr ? (
                <div className="px-3 py-8 text-center space-y-3">
                  <div className="text-[12px] text-bad">{reportErr}</div>
                  <a href={`/api/reports/${placement.id}?download=1`} download
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control border border-hair text-[12px] text-ink-2 hover:text-white hover:border-hair-strong">
                    <Download className="w-3.5 h-3.5" />Download raw report (.md)
                  </a>
                </div>
              ) : reportMarkdown === null ? (
                <div className="px-3 py-10 flex items-center justify-center gap-2 text-[12px] text-ink-4">
                  <Loader2 className="w-4 h-4 animate-spin" />Loading report…
                </div>
              ) : (
                <div className="p-3.5">
                  <Markdown content={reportMarkdown} />
                </div>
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
        </>
        )}
      </div>
    </div>
  );
};
