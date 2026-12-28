import React, { useEffect, useRef, useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict, ResumeRecord, PrepCompany } from '../types';
import { Markdown } from '../lib/markdown';
import {
  fetchResumes,
  matchPrepCompany,
  streamTailorPlacementResume,
  uploadResumePDF,
} from '../lib/api';
import { compileToPDF } from '../lib/typstCompiler';
import { Banner, Button, Drawer, InlineActionError, Kbd, useAsyncAction, VERDICT_META } from '../ui';
import {
  Archive, ArchiveRestore, X, ExternalLink, Clock, CheckCircle2, AlertTriangle, XCircle, FileText,
  Save, Trash2, Copy, Check, History, Loader2, Download, Pencil, Sparkles, FileCode2, Mic,
} from 'lucide-react';

interface Props {
  placement: Placement | null;
  open?: boolean;
  onClose: () => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onArchive?: (id: number, archived: boolean) => void;
  onNotesUpdate: (id: number, notes: string) => Promise<void> | void;
  onUpdateDetails: (id: number, patch: Partial<Placement>) => Promise<void>;
  onAskAgy: (placement: Placement, mode?: 'assist' | 'reverify') => void;
  onMockInterview?: (placement: Placement) => void;
  onOpenResume?: (resumeId: number) => void;
  onOpenCompanyPrep?: (companySlug: string) => void;
  prepAvailable?: boolean;
  onDelete: (id: number) => void;
}

const PROGRESS_STEPS: { value: PlacementStatus; label: string }[] = [
  { value: 'Discovered', label: 'Discovered' },
  { value: 'Applied', label: 'Applied' },
  { value: 'OA Scheduled', label: 'Assessment' },
  { value: 'Interview', label: 'Interview' },
  { value: 'Offer', label: 'Offer' },
];

const VERDICT_ICON: Record<EligibilityVerdict, typeof CheckCircle2> = {
  ELIGIBLE: CheckCircle2,
  BORDERLINE: AlertTriangle,
  INELIGIBLE: XCircle,
};

type HistoryRow = { status: string; note?: string; source?: string; created_at: string };

const Section: React.FC<{ title?: string; className?: string; children: React.ReactNode }> = ({
  title,
  className = '',
  children,
}) => (
  <section className={`rounded-card border border-hair bg-panel overflow-hidden ${className}`}>
    {title && (
      <h4 className="px-3.5 py-2.5 border-b border-hair text-[12px] font-semibold tracking-[-0.01em] text-ink">
        {title}
      </h4>
    )}
    {children}
  </section>
);

const EDIT_FIELD =
  'w-full h-8 px-2.5 rounded-control border border-hair bg-canvas text-[12px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-card';
const EDIT_LABEL = 'block text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3 mb-1';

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
    max_active_backlogs:
      p.max_active_backlogs !== undefined && p.max_active_backlogs !== null
        ? String(p.max_active_backlogs)
        : '',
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

export const PlacementDetail: React.FC<Props> = ({
  placement,
  open,
  onClose,
  ...rest
}) => {
  const isOpen = open ?? Boolean(placement);
  const lastPlacementRef = useRef<Placement | null>(placement);
  if (placement) {
    lastPlacementRef.current = placement;
  }
  const activePlacement = placement ?? lastPlacementRef.current;
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!isOpen) setEditing(false);
  }, [isOpen]);

  if (!activePlacement) return null;

  return (
    <Drawer
      open={isOpen}
      onClose={onClose}
      ariaLabel={`${activePlacement.company_name} evaluation detail`}
      zClass="z-sheet"
      onEscape={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (editing) setEditing(false);
        else onClose();
      }}
      panelClassName="w-full max-w-[620px] bg-panel border-l border-hair-strong h-full flex flex-col shadow-2xl"
    >
      <PlacementDetailContent
        placement={activePlacement}
        editing={editing}
        setEditing={setEditing}
        onClose={onClose}
        {...rest}
      />
    </Drawer>
  );
};

interface ContentProps extends Omit<Props, 'placement' | 'open'> {
  placement: Placement;
  editing: boolean;
  setEditing: React.Dispatch<React.SetStateAction<boolean>>;
}

const PlacementDetailContent: React.FC<ContentProps> = ({
  placement,
  editing,
  setEditing,
  onClose,
  onStatusChange,
  onArchive,
  onNotesUpdate,
  onUpdateDetails,
  onAskAgy,
  onMockInterview,
  onOpenResume,
  onOpenCompanyPrep,
  prepAvailable,
  onDelete,
}) => {
  const [notes, setNotes] = useState(placement.notes || '');
  const [savedNotes, setSavedNotes] = useState(placement.notes || '');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'prep' | 'report' | 'history' | 'raw'>('overview');
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyErr, setHistoryErr] = useState('');
  const [reportMarkdown, setReportMarkdown] = useState<string | null>(null);
  const [reportErr, setReportErr] = useState('');
  const [editForm, setEditForm] = useState<EditFormState>(() => toEditForm(placement));
  const [isSavingDetails, setIsSavingDetails] = useState(false);
  const [detailsSucceeded, setDetailsSucceeded] = useState(false);
  const [editError, setEditError] = useState('');
  const [tailoredResume, setTailoredResume] = useState<ResumeRecord | null>(null);
  const [tailoring, setTailoring] = useState(false);
  const [tailorSucceeded, setTailorSucceeded] = useState(false);
  const [tailorStatus, setTailorStatus] = useState('');
  const [tailorError, setTailorError] = useState('');
  const [matchedPrepCompany, setMatchedPrepCompany] = useState<PrepCompany | null>(null);
  const tailorAbortRef = useRef<AbortController | null>(null);
  const tailorTimerRef = useRef<number | null>(null);
  const detailsTimerRef = useRef<number | null>(null);

  const notesAction = useAsyncAction(async () => {
    await onNotesUpdate(placement.id, notes);
    setSavedNotes(notes);
  });

  const dismissAction = useAsyncAction(async () => {
    await onUpdateDetails(placement.id, {
      company_name: placement.company_name,
      role: placement.role,
      needs_reverify: false,
    });
  });

  useEffect(() => {
    return () => {
      if (tailorTimerRef.current !== null) window.clearTimeout(tailorTimerRef.current);
      if (detailsTimerRef.current !== null) window.clearTimeout(detailsTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setNotes(placement.notes || '');
    setSavedNotes(placement.notes || '');
    notesAction.clearError();
  }, [placement.id, placement.notes]);

  useEffect(() => {
    setEditForm(toEditForm(placement));
    setEditError('');
    setDetailsSucceeded(false);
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
    setTailorSucceeded(false);
    setTailorStatus('');
    setTailorError('');
    dismissAction.clearError();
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
    let cancelled = false;
    if (!placement?.company_name || !prepAvailable) {
      setMatchedPrepCompany(null);
      return;
    }
    matchPrepCompany(placement.company_name).then((c) => {
      if (!cancelled) setMatchedPrepCompany(c);
    }).catch(() => {
      if (!cancelled) setMatchedPrepCompany(null);
    });
    return () => { cancelled = true; };
  }, [placement.company_name, prepAvailable]);

  useEffect(() => {
    if (activeTab !== 'history' || history !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/placements/${placement.id}/history`);
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        if (!cancelled) setHistory(Array.isArray(data) ? data : (data.history || []));
      } catch (e: unknown) {
        if (!cancelled) {
          setHistoryErr(e instanceof Error ? e.message : 'Could not load history.');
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
      } catch (e: unknown) {
        if (!cancelled) setReportErr(e instanceof Error ? e.message : 'Could not load evaluation report.');
      }
    })();
    return () => { cancelled = true; };
  }, [activeTab, reportMarkdown, reportErr, placement.id]);

  const dirty = notes !== savedNotes;

  const handleSaveNotes = async () => {
    if (!dirty || notesAction.pending) return;
    await notesAction.run();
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
    if (tailorTimerRef.current !== null) {
      window.clearTimeout(tailorTimerRef.current);
      tailorTimerRef.current = null;
    }
    setTailoring(true);
    setTailorSucceeded(false);
    setTailorError('');
    setTailorStatus('Tailoring resume with Pops…');
    setActiveTab('overview');

    const ac = new AbortController();
    tailorAbortRef.current = ac;

    let generatedResume: ResumeRecord | null = null;
    let generatedSource = '';
    let hadError = false;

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
              hadError = true;
              setTailorError(String(data.message));
            } else if (event === 'done' && data?.status === 'error' && data?.error) {
              hadError = true;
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
        } catch (compileErr: unknown) {
          hadError = true;
          setTailorError(
            `Typst compiled with warning — open in Resume Studio to adjust: ${
              compileErr instanceof Error ? compileErr.message : 'compile failed'
            }`,
          );
        }
      }

      if (!hadError) {
        setTailorSucceeded(true);
        tailorTimerRef.current = window.setTimeout(() => {
          tailorTimerRef.current = null;
          setTailorSucceeded(false);
        }, 600);
      }
    } catch (err: unknown) {
      if ((err as Error)?.name !== 'AbortError') {
        setTailorError(err instanceof Error ? err.message : 'Failed to tailor resume.');
      }
    } finally {
      tailorAbortRef.current = null;
      setTailoring(false);
      setTailorStatus('');
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingDetails || detailsSucceeded) return;
    if (!editForm.company_name.trim() || !editForm.role.trim()) {
      setEditError('Company name and role are required.');
      return;
    }
    setIsSavingDetails(true);
    setDetailsSucceeded(false);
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
      setDetailsSucceeded(true);
      detailsTimerRef.current = window.setTimeout(() => {
        detailsTimerRef.current = null;
        setDetailsSucceeded(false);
        setEditing(false);
      }, 600);
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Failed to update drive details.');
    } finally {
      setIsSavingDetails(false);
    }
  };

  const verdictMeta = VERDICT_META[placement.eligibility_verdict] ?? VERDICT_META.BORDERLINE;
  const VerdictIcon = VERDICT_ICON[placement.eligibility_verdict] ?? AlertTriangle;
  const fit = Math.min(100, Math.max(0, placement.match_score || 0));
  const currentStepIdx = PROGRESS_STEPS.findIndex((s) => s.value === placement.status);
  const isClosed = placement.status === 'Rejected';

  const attrs = [
    { label: 'CTC / package', value: placement.ctc || 'Not specified', tone: 'text-ok' },
    { label: 'Intern stipend', value: placement.stipend || 'None', tone: 'text-ink' },
    { label: 'Location', value: placement.location || '—', tone: 'text-ink-2' },
    { label: 'Cutoff CGPA', value: placement.min_cgpa > 0 ? placement.min_cgpa.toFixed(2) : 'None', tone: 'text-ink' },
    {
      label: '10th / 12th %',
      value:
        (placement.min_tenth_percentage || 0) > 0 || (placement.min_twelfth_percentage || 0) > 0
          ? `${placement.min_tenth_percentage || 0}% / ${placement.min_twelfth_percentage || 0}%`
          : 'None',
      tone: 'text-ink',
    },
    {
      label: 'Max backlogs',
      value:
        placement.max_active_backlogs !== undefined && placement.max_active_backlogs !== null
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
    <>
        {/* Header */}
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <span className="shrink-0 font-mono text-[11px] text-ink-3 border border-hair bg-card rounded-control px-1.5 py-0.5">
            #{String(placement.report_number).padStart(3, '0')}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-ink truncate tracking-[-0.015em]">
              {placement.company_name}
            </h2>
            <div className="text-[12px] text-ink-3 truncate">
              {placement.role}
              <span className="text-ink-4"> · {placement.tier || 'Core'}</span>
              {placement.job_type && <span className="text-ink-4"> · {placement.job_type}</span>}
            </div>
          </div>
          <Button
            type="button"
            variant={editing ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setEditing((v) => !v)}
            title="Edit details"
            aria-label="Edit details"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{editing ? 'Editing' : 'Edit'}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={() => onDelete(placement.id)}
            title="Delete record"
            aria-label="Delete record"
            className="hover:text-bad hover:bg-bad-bg"
          >
            <Trash2 className="w-4 h-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close detail"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Interactive Stage Stepper & Actions */}
        <div className="flex-none border-b border-hair bg-canvas px-4 py-3 space-y-2.5">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <div className="flex flex-1 min-w-0 items-center rounded-control border border-hair bg-panel p-0.5">
              {PROGRESS_STEPS.map((step, idx) => {
                const active = placement.status === step.value;
                const passed = !isClosed && currentStepIdx >= 0 && idx < currentStepIdx;
                return (
                  <button
                    key={step.value}
                    type="button"
                    onClick={() => onStatusChange(placement.id, step.value)}
                    aria-current={active ? 'step' : undefined}
                    className={`flex-1 min-w-0 h-7 px-2 rounded-[4px] text-[11px] font-medium truncate transition-colors ${
                      active
                        ? 'bg-ink text-canvas font-semibold'
                        : passed
                          ? 'text-ink-2 hover:bg-card-hover'
                          : 'text-ink-3 hover:bg-card-hover hover:text-ink-2'
                    }`}
                  >
                    {step.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => onStatusChange(placement.id, 'Rejected')}
              className={`h-8 px-2.5 rounded-control border text-[11px] font-medium shrink-0 transition-colors ${
                isClosed
                  ? 'border-bad-line bg-bad-bg text-bad'
                  : 'border-hair bg-panel text-ink-3 hover:border-hair-strong hover:text-ink'
              }`}
            >
              Closed
            </button>
            {isClosed && onArchive && (
              <button
                type="button"
                onClick={() => onArchive(placement.id, !placement.archived)}
                title={placement.archived ? 'Restore from archive' : 'Archive closed drive'}
                aria-label={placement.archived ? 'Restore from archive' : 'Archive closed drive'}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-control border border-hair bg-panel text-[11px] font-medium text-ink-3 hover:border-hair-strong hover:text-ink shrink-0 transition-colors"
              >
                {placement.archived ? (
                  <>
                    <ArchiveRestore className="w-3.5 h-3.5" />
                    <span>Unarchive</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archive</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {placement.apply_url && (
              <a
                href={placement.apply_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-control border border-transparent bg-[var(--btn-primary-bg)] text-[11.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] transition-colors"
              >
                Apply <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <Button
              type="button"
              variant={placement.apply_url ? 'secondary' : 'primary'}
              size="sm"
              loading={tailoring}
              succeeded={tailorSucceeded}
              onClick={() => void handleGenerateTailoredPDF()}
            >
              <FileCode2 className="w-3 h-3" />
              <span>Tailored PDF</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onAskAgy(placement, placement.needs_reverify ? 'reverify' : 'assist')}
            >
              <Sparkles className="w-3 h-3" />
              Ask Pops
            </Button>
            {onMockInterview && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onMockInterview(placement)}
              >
                <Mic className="w-3 h-3" />
                Mock Interview
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => { setEditing(false); setActiveTab('report'); }}
              className={activeTab === 'report' && !editing ? 'bg-elevated text-ink' : ''}
            >
              <FileText className="w-3 h-3" />
              Report
            </Button>
            <InlineActionError error={tailorError} />
          </div>
        </div>

        {editing ? (
          <form onSubmit={handleSaveDetails} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {editError && <Banner tone="error">{editError}</Banner>}

              <Section title="Role & compensation">
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={EDIT_LABEL}>Company name *</label>
                    <input value={editForm.company_name} onChange={(e) => setEditForm({ ...editForm, company_name: e.target.value })} className={EDIT_FIELD} />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Role *</label>
                    <input value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })} className={EDIT_FIELD} />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Job type</label>
                    <input value={editForm.job_type} onChange={(e) => setEditForm({ ...editForm, job_type: e.target.value })} className={EDIT_FIELD} />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Tier</label>
                    <select value={editForm.tier} onChange={(e) => setEditForm({ ...editForm, tier: e.target.value })} className={EDIT_FIELD}>
                      <option value="Super Dream" className="bg-panel">Super Dream</option>
                      <option value="Dream" className="bg-panel">Dream</option>
                      <option value="Core" className="bg-panel">Core</option>
                      <option value="Mass" className="bg-panel">Mass</option>
                    </select>
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Location</label>
                    <input value={editForm.location} onChange={(e) => setEditForm({ ...editForm, location: e.target.value })} className={EDIT_FIELD} />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>CTC / package</label>
                    <input value={editForm.ctc} onChange={(e) => setEditForm({ ...editForm, ctc: e.target.value })} className={`${EDIT_FIELD} font-mono`} />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Intern stipend</label>
                    <input value={editForm.stipend} onChange={(e) => setEditForm({ ...editForm, stipend: e.target.value })} className={`${EDIT_FIELD} font-mono`} />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Apply URL</label>
                    <input value={editForm.apply_url} onChange={(e) => setEditForm({ ...editForm, apply_url: e.target.value })} className={EDIT_FIELD} />
                  </div>
                </div>
              </Section>

              <Section title="Schedule & tracking">
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                <div className="p-3.5 space-y-3">
                  <div>
                    <label className={EDIT_LABEL}>Round notes</label>
                    <textarea
                      rows={2}
                      value={editForm.round_notes}
                      onChange={(e) => setEditForm({ ...editForm, round_notes: e.target.value })}
                      placeholder="Shortlist updates, interview feedback, slot timings…"
                      className="w-full rounded-control border border-hair bg-canvas p-2.5 text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
                    />
                  </div>
                  <div>
                    <label className={EDIT_LABEL}>Rejection reason</label>
                    <input value={editForm.rejection_reason} onChange={(e) => setEditForm({ ...editForm, rejection_reason: e.target.value })} placeholder="If closed/rejected, record reason…" className={EDIT_FIELD} />
                  </div>
                </div>
              </Section>
            </div>
            <div className="flex-none flex flex-wrap items-center justify-end gap-2 border-t border-hair bg-panel px-4 py-3">
              <InlineActionError error={editError} className="mr-auto" />
              <Button type="button" variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={isSavingDetails} succeeded={detailsSucceeded} disabled={detailsSucceeded}>
                <Save className="w-3.5 h-3.5" />
                <span>Save changes</span>
              </Button>
            </div>
          </form>
        ) : (
          <>
            {/* Navigation Tabs */}
            <div className="flex-none flex items-stretch gap-5 px-4 border-b border-hair bg-panel overflow-x-auto no-scrollbar">
              {([
                { id: 'overview', label: 'Overview' },
                { id: 'prep', label: `Prep (${placement.prep_insights?.length || 0})` },
                { id: 'report', label: 'Report' },
                { id: 'history', label: 'History' },
                { id: 'raw', label: 'Raw notice' },
              ] as const).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  aria-current={activeTab === t.id ? 'page' : undefined}
                  className={`h-10 shrink-0 text-[12px] font-medium border-b-2 transition-colors ${
                    activeTab === t.id
                      ? 'text-ink border-ink'
                      : 'text-ink-3 border-transparent hover:text-ink-2'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5">
              {activeTab === 'overview' && (
                <>
                  {placement.needs_reverify && (
                    <Banner
                      tone="warn"
                      icon={<AlertTriangle className="w-4 h-4" />}
                      action={
                        <>
                          <InlineActionError error={dismissAction.error} />
                          <Button variant="secondary" size="xs" onClick={() => onAskAgy(placement, 'reverify')}>
                            <Sparkles className="w-3 h-3" />
                            Re-verify
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            loading={dismissAction.pending}
                            succeeded={dismissAction.succeeded}
                            onClick={() => void dismissAction.run()}
                          >
                            Dismiss
                          </Button>
                        </>
                      }
                    >
                      Profile updated — re-verify eligibility and skill match.
                    </Banner>
                  )}

                  {/* Verdict Callout */}
                  <div className={`rounded-card border ${verdictMeta.line} border-l-2 ${verdictMeta.bg} p-3.5`}>
                    <div className={`flex items-center gap-2 text-[12px] font-semibold tracking-[0.04em] ${verdictMeta.text}`}>
                      <VerdictIcon className="w-4 h-4" />
                      <span>{verdictMeta.label.toUpperCase()}</span>
                    </div>
                    {placement.eligibility_reasons?.length > 0 && (
                      <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-ink-2">
                        {placement.eligibility_reasons.map((r, i) => (
                          <li key={i} className="flex gap-2">
                            <span aria-hidden className="mt-[8px] w-1.5 h-px bg-ink-3 shrink-0" />
                            <span>{r}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Evidence Grid */}
                  <div className="rounded-card border border-hair overflow-hidden grid grid-cols-2 sm:grid-cols-3 gap-px bg-hair">
                    {attrs.map((a) => (
                      <div key={a.label} className="bg-panel px-3 py-2.5">
                        <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">
                          {a.label}
                        </div>
                        <div className={`mt-1 font-mono text-[12px] truncate ${a.tone}`} title={a.value}>
                          {a.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {((placement.allowed_degrees?.length ?? 0) > 0 ||
                    (placement.allowed_branches?.length ?? 0) > 0 ||
                    placement.contact_person ||
                    placement.contact_email ||
                    placement.round_notes ||
                    placement.rejection_reason ||
                    placement.uploaded_files_path) && (
                    <Section title="Eligibility & tracking details">
                      <div className="p-3.5 space-y-2.5 text-[12px]">
                        {(placement.allowed_degrees?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-ink-3 mr-1">Degrees:</span>
                            {placement.allowed_degrees!.map((d) => (
                              <span key={d} className="px-2 py-0.5 rounded-control border border-hair bg-card text-[11px] text-ink-2">
                                {d}
                              </span>
                            ))}
                          </div>
                        )}
                        {(placement.allowed_branches?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-ink-3 mr-1">Branches:</span>
                            {placement.allowed_branches.map((b) => (
                              <span key={b} className="px-2 py-0.5 rounded-control border border-hair bg-card text-[11px] text-ink-2">
                                {b}
                              </span>
                            ))}
                          </div>
                        )}
                        {(placement.contact_person || placement.contact_email) && (
                          <div className="text-ink-2">
                            <span className="text-ink-3">Contact: </span>
                            {[placement.contact_person, placement.contact_email].filter(Boolean).join(' · ')}
                          </div>
                        )}
                        {placement.round_notes && (
                          <div className="text-ink-2 whitespace-pre-wrap">
                            <span className="text-ink-3">Round notes: </span>
                            {placement.round_notes}
                          </div>
                        )}
                        {placement.rejection_reason && (
                          <div className="text-bad">
                            <span className="text-ink-3">Rejection reason: </span>
                            {placement.rejection_reason}
                          </div>
                        )}
                        {placement.uploaded_files_path && (
                          <div className="font-mono text-[11px] text-ink-3 break-all">
                            <span className="text-ink-4">Attachment: </span>
                            {placement.uploaded_files_path}
                          </div>
                        )}
                      </div>
                    </Section>
                  )}

                  {/* Tailored Resume */}
                  <Section title="Tailored Resume">
                    <div className="p-3.5 space-y-2.5">
                      {tailoring && (
                        <div className="flex items-center gap-2 rounded-control border border-hair-strong bg-card px-3 py-2 text-[12px] text-ink-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span className="truncate">{tailorStatus || 'Generating tailored resume…'}</span>
                        </div>
                      )}

                      {tailorError && <Banner tone="error">{tailorError}</Banner>}

                      {tailoredResume ? (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-medium text-ink truncate">
                                {tailoredResume.name}
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] text-ink-3">
                                <span className={tailoredResume.page_count === 1 ? 'text-ok' : tailoredResume.page_count > 1 ? 'text-warn' : 'text-ink-3'}>
                                  {tailoredResume.page_count > 0
                                    ? `${tailoredResume.page_count} page${tailoredResume.page_count === 1 ? '' : 's'}`
                                    : tailoredResume.compile_status}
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
                                  className="inline-flex h-7 items-center gap-1.5 rounded-control border border-transparent bg-[var(--btn-primary-bg)] px-2.5 text-[11.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-hover)] transition-colors"
                                >
                                  <Download className="w-3 h-3" />
                                  Download PDF
                                </a>
                              )}
                              {onOpenResume && (
                                <Button variant="secondary" size="sm" onClick={() => onOpenResume(tailoredResume.id)}>
                                  <FileCode2 className="w-3 h-3" />
                                  Open in Studio
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={tailoring}
                                succeeded={tailorSucceeded}
                                onClick={() => void handleGenerateTailoredPDF()}
                              >
                                Regenerate
                              </Button>
                            </div>
                          </div>
                          {tailoredResume.tailor_notes && (
                            <div className="rounded-control border border-hair bg-card px-3 py-2 text-[11.5px] leading-relaxed text-ink-2 whitespace-pre-wrap">
                              {tailoredResume.tailor_notes}
                            </div>
                          )}
                        </div>
                      ) : (
                        !tailoring && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-3">
                            <span>
                              Selects matching projects from your Master Resume &amp; cv.md into a 1-page PDF.
                            </span>
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={tailoring}
                              succeeded={tailorSucceeded}
                              onClick={() => void handleGenerateTailoredPDF()}
                            >
                              <Sparkles className="w-3 h-3" />
                              Generate Tailored PDF
                            </Button>
                          </div>
                        )
                      )}
                    </div>
                  </Section>

                  {/* Skill Match */}
                  <Section>
                    <div className="p-3.5 space-y-3">
                      <div className="flex items-baseline justify-between">
                        <span className="text-[13px] font-semibold text-ink">Candidate skill match</span>
                        <span className="font-mono text-[13px] font-semibold text-ink">{fit}%</span>
                      </div>
                      <div className="w-full h-1 bg-elevated rounded-full overflow-hidden">
                        <div
                          className="h-full w-full origin-left bg-ink rounded-full transition-transform duration-200"
                          style={{ transform: `scaleX(${fit / 100})` }}
                        />
                      </div>
                      {placement.matching_skills?.length > 0 && (
                        <div>
                          <div className="flex items-center gap-1.5 mb-1.5 text-[11px] font-medium text-ok">
                            <CheckCircle2 className="w-3 h-3" />
                            Matching skills
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {placement.matching_skills.map((s) => (
                              <span key={s} className="px-2 py-0.5 rounded-control border border-ok-line bg-ok-bg text-[11px] text-ok">
                                {s}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {placement.missing_skills?.length > 0 && (
                        <div>
                          <div className="flex items-center gap-1.5 mb-1.5 text-[11px] font-medium text-warn">
                            <AlertTriangle className="w-3 h-3" />
                            Focus areas
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {placement.missing_skills.map((s) => (
                              <span key={s} className="px-2 py-0.5 rounded-control border border-warn-line bg-warn-bg text-[11px] text-warn">
                                {s}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </Section>

                  {placement.selection_rounds?.length > 0 && (
                    <Section title="Hiring process">
                      <ol>
                        {placement.selection_rounds.map((round, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-3 px-3.5 py-2.5 border-b border-hair last:border-b-0 text-[12px] text-ink-2"
                          >
                            <span className="font-mono text-[10.5px] text-ink-4 mt-0.5">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="leading-relaxed">{round}</span>
                          </li>
                        ))}
                      </ol>
                    </Section>
                  )}
                </>
              )}

              {activeTab === 'prep' && (
                <div className="space-y-4">
                  {matchedPrepCompany && onOpenCompanyPrep && (
                    <Section title={`Local Prep Pack · ${matchedPrepCompany.name}`}>
                      <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="text-[12.5px] font-medium text-ink">
                            {matchedPrepCompany.coding_count} coding problems
                            {(matchedPrepCompany.curated_coding_sets_count > 0 || matchedPrepCompany.curated_mcq_sets_count > 0) &&
                              ` · ${matchedPrepCompany.curated_coding_sets_count} curated sets · ${matchedPrepCompany.curated_mcq_sets_count} MCQ sets`}
                          </div>
                          {matchedPrepCompany.description && (
                            <div className="text-[12px] text-ink-3 line-clamp-2">{matchedPrepCompany.description}</div>
                          )}
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => onOpenCompanyPrep(matchedPrepCompany.slug)}
                        >
                          Open Prep Pack
                        </Button>
                      </div>
                    </Section>
                  )}
                  <Section title={`Preparation roadmap · ${placement.company_name}`}>
                    {placement.prep_insights?.length > 0 ? (
                      <ul>
                        {placement.prep_insights.map((insight, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-3 px-3.5 py-3 border-b border-hair last:border-b-0 text-[12.5px] text-ink-2 leading-relaxed"
                          >
                            <span className="font-mono text-[10.5px] text-ink-4 mt-0.5">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span>{insight}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="px-4 py-10 text-center text-[12px] text-ink-3">
                        No preparation insights recorded for this drive.
                      </div>
                    )}
                  </Section>
                </div>
              )}

              {activeTab === 'report' && (
                <Section>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-hair">
                    <h4 className="text-[12px] font-semibold text-ink">
                      Evaluation report · #{String(placement.report_number).padStart(3, '0')}
                    </h4>
                    <div className="flex items-center gap-1.5">
                      {reportMarkdown && (
                        <Button variant="secondary" size="xs" onClick={copyReport}>
                          {copiedReport ? <Check className="w-3 h-3 text-ok" /> : <Copy className="w-3 h-3" />}
                          {copiedReport ? 'Copied' : 'Copy'}
                        </Button>
                      )}
                      <a
                        href={`/api/reports/${placement.id}?download=1`}
                        download
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-control border border-hair text-[11px] text-ink-2 hover:text-ink hover:border-hair-strong transition-colors"
                      >
                        <Download className="w-3 h-3" />
                        .md
                      </a>
                      <a
                        href={`/api/reports/${placement.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-control border border-hair text-[11px] text-ink-3 hover:text-ink hover:border-hair-strong transition-colors"
                      >
                        Raw <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  </div>
                  {reportErr ? (
                    <div className="px-4 py-8 text-center space-y-3">
                      <div className="text-[12px] text-bad">{reportErr}</div>
                      <a
                        href={`/api/reports/${placement.id}?download=1`}
                        download
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control border border-hair text-[12px] text-ink-2 hover:text-ink hover:border-hair-strong"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download raw report (.md)
                      </a>
                    </div>
                  ) : reportMarkdown === null ? (
                    <div className="px-4 py-10 flex items-center justify-center gap-2 text-[12px] text-ink-3">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading report…
                    </div>
                  ) : (
                    <div className="px-5 py-5 sm:px-6">
                      <Markdown content={reportMarkdown} className="max-w-[72ch]" />
                    </div>
                  )}
                </Section>
              )}

              {activeTab === 'history' && (
                <Section title="Status history">
                  {history === null ? (
                    <div className="px-4 py-8 flex items-center justify-center gap-2 text-[12px] text-ink-3">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading…
                    </div>
                  ) : history.length === 0 ? (
                    <div className="px-4 py-10 text-center text-[12px] text-ink-3">
                      {historyErr ? <span className="text-bad">{historyErr}</span> : 'No status history recorded yet.'}
                    </div>
                  ) : (
                    <ul>
                      {history.map((h, i) => (
                        <li
                          key={i}
                          className="px-3.5 py-2.5 border-b border-hair last:border-b-0 flex items-start gap-3"
                        >
                          <History className="w-3.5 h-3.5 text-ink-4 mt-0.5 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-2">
                              <span className="text-[12px] font-medium text-ink">{h.status}</span>
                              <span className="font-mono text-[10.5px] text-ink-3">
                                {h.created_at?.slice(0, 16).replace('T', ' ')}
                              </span>
                            </div>
                            {h.note && <div className="mt-0.5 text-[11.5px] text-ink-2">{h.note}</div>}
                            {h.source && <div className="mt-0.5 font-mono text-[10.5px] text-ink-4">via {h.source}</div>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              )}

              {activeTab === 'raw' && (
                <Section title="Original notice">
                  <div className="p-3.5">
                    <div className="flex items-center justify-between gap-3 mb-2.5">
                      <span className="text-[11.5px] text-ink-3">Stored verbatim from the source announcement.</span>
                      <Button variant="secondary" size="xs" onClick={copyNotice}>
                        {copiedNotice ? <Check className="w-3 h-3 text-ok" /> : <Copy className="w-3 h-3" />}
                        {copiedNotice ? 'Copied' : 'Copy'}
                      </Button>
                    </div>
                    <pre className="p-3 rounded-control border border-hair bg-canvas text-[11.5px] leading-relaxed font-mono text-ink-2 whitespace-pre-wrap overflow-x-auto">
                      {placement.raw_message || 'No raw broadcast message stored.'}
                    </pre>
                  </div>
                </Section>
              )}

              {/* Personal Notes */}
              <Section>
                <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-hair gap-3">
                  <span className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                    <FileText className="w-3.5 h-3.5 text-ink-3" />
                    Personal notes
                    {dirty && <span className="text-[11px] font-normal text-warn">(unsaved)</span>}
                  </span>
                  <div className="flex items-center gap-2">
                    <InlineActionError error={notesAction.error} />
                    <Kbd className="hidden sm:inline-flex">⌘↵</Kbd>
                    <Button
                      variant="primary"
                      size="xs"
                      loading={notesAction.pending}
                      succeeded={notesAction.succeeded}
                      disabled={!dirty}
                      onClick={() => void handleSaveNotes()}
                    >
                      <Save className="w-3 h-3" />
                      <span>Save</span>
                    </Button>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveNotes();
                    }
                  }}
                  placeholder="Record test scores, interview questions, or next action items…"
                  aria-label="Personal notes"
                  className="w-full bg-transparent p-3.5 text-[12.5px] leading-relaxed text-ink placeholder:text-ink-4 outline-none resize-y min-h-[96px]"
                />
              </Section>

              <div className="flex items-center gap-2 pt-1 pb-4 text-[11px] text-ink-4">
                <Clock className="w-3.5 h-3.5" />
                <span className="font-mono">created {placement.created_at?.slice(0, 16).replace('T', ' ') || '—'}</span>
                <span>·</span>
                <span className="font-mono">updated {placement.updated_at?.slice(0, 16).replace('T', ' ') || '—'}</span>
              </div>
            </div>
          </>
        )}
    </>
  );
};
