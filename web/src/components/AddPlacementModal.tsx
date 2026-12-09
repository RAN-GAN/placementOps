import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Placement, EligibilityVerdict, UploadedFile, CandidateProfile } from '../types';
import { AlertCircle, CheckCircle2, Loader2, Plus, Sparkles, UploadCloud, X, XCircle } from 'lucide-react';
import { uploadFiles } from '../lib/api';
import { evaluateEligibility, extractSkillsFromNotice, inferTierFromCTC } from '../lib/eligibility';
import { AttachmentPills } from './AttachmentPills';

interface Props {
  onClose: () => void;
  onAdd: (placement: Partial<Placement>) => Promise<void>;
  onRunAgent: (prompt: string, attachments: UploadedFile[]) => void;
  profile?: CandidateProfile | null;
}

const FIELD = 'w-full h-9 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]';
const LABEL = 'block text-[11px] text-ink-3 mb-1';
const SECTION = 'text-[10px] uppercase tracking-[0.08em] text-ink-4';

const AI_PROMPTS = [
  { label: 'Evaluate eligibility', text: 'Evaluate my eligibility for this drive and save it to my tracker.' },
  { label: 'Extract deadlines', text: 'Extract every deadline, assessment date, and application link from this notice and update my tracker.' },
  { label: 'Draft prep plan', text: 'Evaluate this drive, save it to my tracker, and build a focused prep plan for the selection rounds.' },
];

const DRAFT_KEY = 'placement.addDraft.v1';

function loadDraft() {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
}

export const AddPlacementModal: React.FC<Props> = ({ onClose, onAdd, onRunAgent, profile = null }) => {
  const draft = loadDraft();
  const [mode, setMode] = useState<'ai' | 'manual'>(draft?.mode || 'ai');
  const [companyName, setCompanyName] = useState(draft?.companyName || '');
  const [role, setRole] = useState(draft?.role || '');
  const [ctc, setCtc] = useState(draft?.ctc || '');
  const [stipend, setStipend] = useState(draft?.stipend || '');
  const [tier, setTier] = useState(draft?.tier || 'Dream');
  const [tierManual, setTierManual] = useState(false);
  const [jobType, setJobType] = useState(draft?.jobType || 'Full-time');
  const [location, setLocation] = useState(draft?.location || '');
  const [verdict, setVerdict] = useState<EligibilityVerdict>(draft?.verdict || 'ELIGIBLE');
  const [verdictManual, setVerdictManual] = useState(false);
  const [minCgpa, setMinCgpa] = useState<number>(draft?.minCgpa ?? 0);
  const [minTenth, setMinTenth] = useState<number>(draft?.minTenth ?? 0);
  const [minTwelfth, setMinTwelfth] = useState<number>(draft?.minTwelfth ?? 0);
  const [maxBacklogs, setMaxBacklogs] = useState<string>(draft?.maxBacklogs ?? '');
  const [allowedDegrees, setAllowedDegrees] = useState<string>(draft?.allowedDegrees || '');
  const [allowedBranches, setAllowedBranches] = useState<string>(draft?.allowedBranches || '');
  const [requiredSkills, setRequiredSkills] = useState<string>(draft?.requiredSkills || '');
  const [graduationYear, setGraduationYear] = useState<number>(draft?.graduationYear ?? (profile?.education?.graduation_year || new Date().getFullYear() + 1));
  const [matchScore, setMatchScore] = useState<number>(draft?.matchScore ?? 0);
  const [fitManual, setFitManual] = useState(false);
  const [applyUrl, setApplyUrl] = useState(draft?.applyUrl || '');
  const [deadline, setDeadline] = useState(draft?.deadline || '');
  const [oaDate, setOaDate] = useState(draft?.oaDate || '');
  const [interviewDate, setInterviewDate] = useState(draft?.interviewDate || '');
  const [followUpDate, setFollowUpDate] = useState(draft?.followUpDate || '');
  const [source, setSource] = useState(draft?.source || '');
  const [rawNotice, setRawNotice] = useState(draft?.rawNotice || '');
  const [errorMsg, setErrorMsg] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [agentPrompt, setAgentPrompt] = useState(draft?.agentPrompt || '');
  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dupe, setDupe] = useState<Placement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // autosave draft
  useEffect(() => {
    const t = window.setTimeout(() => {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        mode, companyName, role, ctc, stipend, tier, jobType, location, verdict,
        minCgpa, minTenth, minTwelfth, maxBacklogs, allowedDegrees, allowedBranches, requiredSkills,
        graduationYear, matchScore, applyUrl, deadline, oaDate, interviewDate, followUpDate, source, rawNotice, agentPrompt,
      }));
    }, 300);
    return () => window.clearTimeout(t);
  }, [
    mode, companyName, role, ctc, stipend, tier, jobType, location, verdict,
    minCgpa, minTenth, minTwelfth, maxBacklogs, allowedDegrees, allowedBranches, requiredSkills,
    graduationYear, matchScore, applyUrl, deadline, oaDate, interviewDate, followUpDate, source, rawNotice, agentPrompt,
  ]);

  const parsedDegrees = useMemo(() => allowedDegrees.split(',').map((s) => s.trim()).filter(Boolean), [allowedDegrees]);
  const parsedBranches = useMemo(() => allowedBranches.split(',').map((s) => s.trim()).filter(Boolean), [allowedBranches]);
  const parsedSkills = useMemo(() => requiredSkills.split(',').map((s) => s.trim()).filter(Boolean), [requiredSkills]);
  const parsedMaxBacklogs = useMemo(() => {
    const trimmed = maxBacklogs.trim();
    if (!trimmed) return null;
    const n = parseInt(trimmed, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }, [maxBacklogs]);

  const eligibilityEval = useMemo(() => evaluateEligibility({
    min_cgpa: minCgpa,
    min_tenth_percentage: minTenth,
    min_twelfth_percentage: minTwelfth,
    max_active_backlogs: parsedMaxBacklogs,
    graduation_year: graduationYear,
    allowed_degrees: parsedDegrees,
    allowed_branches: parsedBranches,
    required_skills: parsedSkills,
    raw_notice: rawNotice,
  }, profile), [minCgpa, minTenth, minTwelfth, parsedMaxBacklogs, graduationYear, parsedDegrees, parsedBranches, parsedSkills, rawNotice, profile]);

  useEffect(() => {
    if (!verdictManual && profile) {
      setVerdict(eligibilityEval.verdict);
    }
  }, [eligibilityEval.verdict, verdictManual, profile]);

  useEffect(() => {
    if (!fitManual && profile) {
      setMatchScore(eligibilityEval.matchScore);
    }
  }, [eligibilityEval.matchScore, fitManual, profile]);

  useEffect(() => {
    if (tierManual) return;
    const numMatch = ctc.match(/([0-9.]+)/);
    if (numMatch) {
      setTier(inferTierFromCTC(parseFloat(numMatch[1])));
    }
  }, [ctc, tierManual]);

  // duplicate guard
  useEffect(() => {
    if (!companyName.trim() || !role.trim()) { setDupe(null); return; }
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/placements?company=${encodeURIComponent(companyName.trim())}&role=${encodeURIComponent(role.trim())}`, { signal: ctrl.signal });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : [];
        const found = list.find((p: Placement) => p.company_name.toLowerCase() === companyName.trim().toLowerCase() && p.role.toLowerCase() === role.trim().toLowerCase());
        setDupe(found || null);
      } catch { /* ignore */ }
    }, 350);
    return () => { ctrl.abort(); window.clearTimeout(t); };
  }, [companyName, role]);

  const handleNoticeChange = (text: string) => {
    setRawNotice(text);
    if (!companyName) {
      const m = text.match(/(?:Hiring Alert|Company Name|Company|Drive for|Campus drive for|Recruitment:?)\s*[:\-]?\s*([A-Za-z0-9\s&]+)/i);
      if (m?.[1]) setCompanyName(m[1].trim().split('\n')[0]);
    }
    if (!role) {
      const m = text.match(/(?:Role|Position|Profile|Designation)\s*[:\-]\s*([^\n]+)/i);
      if (m?.[1]) setRole(m[1].trim());
    }
    if (!ctc) {
      const m = text.match(/(?:CTC|Package|Salary|Compensation)\s*[:\-]?\s*([0-9.]+\s*(?:LPA|L|k|USD|\/month)?)/i);
      if (m?.[1]) setCtc(m[1].trim());
    }
    if (!stipend) {
      const m = text.match(/(?:Stipend|Intern)\s*[:\-]?\s*([₹0-9,k\s]+(?:\/month|pm)?)/i);
      if (m?.[1]) setStipend(m[1].trim());
    }
    if (!applyUrl) {
      const m = text.match(/https?:\/\/[^\s]+/i);
      if (m?.[0]) setApplyUrl(m[0]);
    }
    if (!deadline) {
      const m = text.match(/(?:Deadline|Last Date|Apply Before|Apply by)\s*[:\-]\s*([^\n]+)/i);
      if (m?.[1]) setDeadline(m[1].trim());
    }
    if (!minCgpa) {
      const m = text.match(/(?:CGPA|CPI)\s*(?:>=|>|at\s*least|min(?:imum)?|cutoff)?\s*[:\-]?\s*([0-9](?:\.[0-9]+)?)/i);
      if (m?.[1]) setMinCgpa(parseFloat(m[1]) || 0);
    }
    if (!minTenth) {
      const m = text.match(/(?:10th|SSC|Class\s*X)\s*(?:>=|>|min(?:imum)?)?\s*[:\-]?\s*([0-9]{2}(?:\.[0-9]+)?)\s*%/i);
      if (m?.[1]) setMinTenth(parseFloat(m[1]) || 0);
    }
    if (!minTwelfth) {
      const m = text.match(/(?:12th|HSC|Class\s*XII)\s*(?:>=|>|min(?:imum)?)?\s*[:\-]?\s*([0-9]{2}(?:\.[0-9]+)?)\s*%/i);
      if (m?.[1]) setMinTwelfth(parseFloat(m[1]) || 0);
    }
    if (!maxBacklogs) {
      if (/(?:0|no)\s*(?:active\s*)?backlogs?/i.test(text)) setMaxBacklogs('0');
    }
    if (!requiredSkills) {
      const extracted = extractSkillsFromNotice(text);
      if (extracted.length > 0) setRequiredSkills(extracted.join(', '));
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    setIsUploading(true);
    try {
      const uploaded = await uploadFiles(files);
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload document.');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAgentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!agentPrompt.trim() && attachments.length === 0) { setErrorMsg('Paste a notice or attach a document first.'); return; }
    onRunAgent(agentPrompt.trim() || 'Review the attached recruitment document, evaluate my eligibility, and save it to my tracker.', attachments);
    onClose();
  };

  const validate = () => {
    const errs: Record<string, string> = {};
    if (!companyName.trim()) errs.companyName = 'Company name is required.';
    if (!role.trim()) errs.role = 'Job role is required.';
    if (applyUrl.trim() && !/^https?:\/\//i.test(applyUrl.trim())) errs.applyUrl = 'Use a full URL starting with https://';
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!validate()) return;
    setIsSubmitting(true);
    try {
      let ctcNumeric = 0;
      const numMatch = ctc.match(/([0-9.]+)/);
      if (numMatch) ctcNumeric = parseFloat(numMatch[1]);
      await onAdd({
        company_name: companyName.trim(), role: role.trim(), ctc: ctc.trim(), ctc_numeric: ctcNumeric,
        stipend: stipend.trim(), tier, job_type: jobType, location: location.trim() || 'Not specified',
        eligibility_verdict: verdict, eligibility_reasons: eligibilityEval.reasons,
        min_cgpa: minCgpa, min_tenth_percentage: minTenth, min_twelfth_percentage: minTwelfth,
        max_active_backlogs: parsedMaxBacklogs, allowed_degrees: parsedDegrees, allowed_branches: parsedBranches,
        graduation_year: graduationYear,
        match_score: Math.min(100, Math.max(0, matchScore)),
        matching_skills: eligibilityEval.matchingSkills, missing_skills: eligibilityEval.missingSkills,
        apply_url: applyUrl.trim(), deadline: deadline.trim(), oa_date: oaDate.trim(),
        interview_date: interviewDate.trim(), follow_up_date: followUpDate.trim(),
        source: source.trim() || 'web_manual',
        raw_message: rawNotice.trim(), status: 'Discovered',
      });
      localStorage.removeItem(DRAFT_KEY);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to record placement drive.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const agentDisabled = isUploading || (!agentPrompt.trim() && attachments.length === 0);

  return (
    <div className="fixed inset-0 z-modal bg-black/75 anim-fade flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Add campus recruitment drive" className="w-full max-w-[680px] max-h-[92vh] flex flex-col rounded-sheet border border-hair-strong bg-panel overflow-hidden">
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-semibold text-ink">Add campus recruitment drive</h3>
            <p className="text-[11px] text-ink-4 mt-0.5">Let Pops ingest a notice, or enter the drive yourself.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid place-items-center h-8 w-8 rounded-control text-ink-2 hover:text-white hover:bg-[#1a1a1d]"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-none flex gap-1 border-b border-hair px-4 py-2">
          <button type="button" onClick={() => setMode('ai')} className={`inline-flex h-8 items-center gap-1.5 rounded-control border px-3 text-[12px] ${mode === 'ai' ? 'border-hair-strong bg-[#141416] text-white' : 'border-transparent text-ink-3 hover:text-ink-2'}`}><Sparkles className="h-3.5 w-3.5" />AI ingestion</button>
          <button type="button" onClick={() => setMode('manual')} className={`inline-flex h-8 items-center gap-1.5 rounded-control border px-3 text-[12px] ${mode === 'manual' ? 'border-hair-strong bg-[#141416] text-white' : 'border-transparent text-ink-3 hover:text-ink-2'}`}><Plus className="h-3.5 w-3.5" />Manual entry</button>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-control border border-[#3b1d1d] bg-[#170d0d] px-3 py-2 text-[12px] text-bad" role="alert">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" /><span className="whitespace-pre-wrap break-words">{errorMsg}</span>
          </div>
        )}

        {mode === 'ai' ? (
          <form onSubmit={handleAgentSubmit} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              <input ref={fileInputRef} type="file" multiple accept=".pdf,.doc,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp" onChange={(e) => void handleFiles(e.target.files)} className="hidden" />
              <div role="button" tabIndex={0} onClick={() => fileInputRef.current?.click()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click(); }}
                onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => { e.preventDefault(); setIsDragging(false); void handleFiles(e.dataTransfer.files); }}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-card border border-dashed px-4 py-8 text-center transition-colors ${isDragging ? 'border-ink-2 bg-[#101012]' : 'border-hair-strong bg-[#070709] hover:border-ink-4 hover:bg-[#0a0a0c]'}`}>
                {isUploading ? <Loader2 className="mb-2 h-5 w-5 animate-spin text-ink-3" /> : <UploadCloud className="mb-2 h-5 w-5 text-ink-3" />}
                <span className="text-[13px] font-medium text-ink-2">{isUploading ? 'Uploading documents…' : 'Drop recruitment documents here'}</span>
                <span className="mt-1 text-[11px] text-ink-4">PDF, DOCX, TXT, spreadsheet, or image · click to browse</span>
              </div>
              <AttachmentPills files={attachments} uploading={isUploading} onRemove={(path) => setAttachments((prev) => prev.filter((f) => f.path !== path))} />
              <div>
                <label htmlFor="agent-notice" className={LABEL}>Message to Pops</label>
                <textarea id="agent-notice" rows={6} value={agentPrompt} onChange={(e) => setAgentPrompt(e.target.value)}
                  placeholder="Paste a WhatsApp, Telegram, or email notice here. Or describe what you want Pops to do with the attached documents…"
                  className="w-full resize-none rounded-control border border-hair bg-[#08080a] p-3 font-mono text-[12px] leading-relaxed text-ink outline-none placeholder:text-ink-4 transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AI_PROMPTS.map((p) => (
                  <button key={p.label} type="button" onClick={() => setAgentPrompt(p.text)} className="rounded-full border border-hair bg-[#0b0b0d] px-2.5 py-1.5 text-[11px] text-ink-2 transition-colors hover:border-hair-strong hover:text-white">{p.label}</button>
                ))}
              </div>
              <div className="rounded-card border border-hair bg-[#070709] px-3 py-2.5 text-[11px] leading-relaxed text-ink-3">
                <span className="text-ink-2">How it works:</span> Pops reads <code className="font-mono text-ink-2">profile.json</code>, evaluates eligibility and fit, and saves or updates the drive in your tracker automatically.
              </div>
            </div>
            <div className="flex-none flex items-center justify-end gap-2 border-t border-hair bg-panel px-4 py-3">
              <button type="button" onClick={onClose} className="h-9 rounded-control border border-hair px-3 text-[12px] text-ink-2 hover:border-hair-strong hover:text-white">Cancel</button>
              <button type="submit" disabled={agentDisabled} className="inline-flex h-9 items-center gap-1.5 rounded-control border border-white/25 bg-[#ededed] px-3 text-[12px] font-semibold text-black hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">
                <Sparkles className="h-3.5 w-3.5" />{isUploading ? 'Uploading…' : 'Evaluate with Pops'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              <div className="rounded-card border border-hair bg-[#070709] p-3">
                <label htmlFor="notice" className={`${SECTION} block mb-1.5`}>Paste notice — auto-fills fields</label>
                <textarea id="notice" rows={3} value={rawNotice} onChange={(e) => handleNoticeChange(e.target.value)} placeholder="Paste WhatsApp, Telegram, or email notice text here…"
                  className="w-full bg-[#0b0b0d] border border-hair focus:border-hair-strong rounded-control p-2.5 text-[12px] text-ink-2 placeholder:text-ink-4 outline-none resize-none font-mono leading-relaxed" />
              </div>

              {dupe && (
                <div className="rounded-control border border-[#3b3015] bg-[#161208] px-3 py-2 text-[12px] text-warn">
                  Possible duplicate: <span className="font-medium">{dupe.company_name}</span> — {dupe.role} (#{String(dupe.report_number).padStart(3,'0')}). You can still add it.
                </div>
              )}

              <div className="space-y-3">
                <div className={SECTION}>Role details</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="company" className={LABEL}>Company name <span className="text-bad">*</span></label>
                    <input id="company" value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. Amazon" className={FIELD} />
                    {fieldErrors.companyName && <p className="mt-1 text-[11px] text-bad">{fieldErrors.companyName}</p>}
                  </div>
                  <div>
                    <label htmlFor="role" className={LABEL}>Job role <span className="text-bad">*</span></label>
                    <input id="role" value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Software Development Engineer" className={FIELD} />
                    {fieldErrors.role && <p className="mt-1 text-[11px] text-bad">{fieldErrors.role}</p>}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={LABEL}>Job type</label>
                    <div className="relative">
                      <select value={jobType} onChange={(e) => setJobType(e.target.value)} className={`${FIELD} appearance-none pr-7 cursor-pointer`}>
                        <option value="Full-time" className="bg-panel">Full-time (FTE)</option>
                        <option value="Internship + FTE" className="bg-panel">Internship + FTE</option>
                        <option value="6-Month Internship" className="bg-panel">6-month internship</option>
                        <option value="Summer Internship" className="bg-panel">Summer internship</option>
                      </select>
                      <span aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-ink-3">▾</span>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="location" className={LABEL}>Location</label>
                    <input id="location" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Bengaluru, Remote" className={FIELD} />
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-hair">
                <div className={SECTION}>Compensation & tier</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div><label htmlFor="ctc" className={LABEL}>Package / CTC</label><input id="ctc" value={ctc} onChange={(e) => setCtc(e.target.value)} placeholder="e.g. 14 LPA" className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="stipend" className={LABEL}>Intern stipend</label><input id="stipend" value={stipend} onChange={(e) => setStipend(e.target.value)} placeholder="e.g. ₹35,000 / mo" className={`${FIELD} font-mono`} /></div>
                  <div>
                    <label className={LABEL}>Campus tier {tierManual ? '' : <span className="text-ink-4">(auto)</span>}</label>
                    <div className="relative">
                      <select value={tier} onChange={(e) => { setTierManual(true); setTier(e.target.value); }} className={`${FIELD} appearance-none pr-7 cursor-pointer`}>
                        <option value="Super Dream" className="bg-panel">Super dream (&gt;20 LPA)</option>
                        <option value="Dream" className="bg-panel">Dream (10–20 LPA)</option>
                        <option value="Core" className="bg-panel">Core (6–10 LPA)</option>
                        <option value="Mass" className="bg-panel">Mass (&lt;6 LPA)</option>
                      </select>
                      <span aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-ink-3">▾</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-hair">
                <div className="flex items-center justify-between gap-3">
                  <div className={SECTION}>Eligibility &amp; cutoffs</div>
                  <span className="text-[10px] text-ink-4">
                    {profile ? 'Auto-evaluated from profile.json' : 'Load profile.json for auto-checks'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={LABEL}>Verdict {!verdictManual && profile ? <span className="text-ink-4">(auto)</span> : null}</label>
                    <div className="relative">
                      <select value={verdict} onChange={(e) => { setVerdictManual(true); setVerdict(e.target.value as EligibilityVerdict); }} className={`${FIELD} appearance-none pr-7 cursor-pointer`}>
                        <option value="ELIGIBLE" className="bg-panel">ELIGIBLE</option>
                        <option value="BORDERLINE" className="bg-panel">BORDERLINE</option>
                        <option value="INELIGIBLE" className="bg-panel">INELIGIBLE</option>
                      </select>
                      <span aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-ink-3">▾</span>
                    </div>
                  </div>
                  <div><label htmlFor="cgpa" className={LABEL}>Min CGPA cutoff</label><input id="cgpa" type="number" step="0.1" min="0" max="10" value={minCgpa} onChange={(e) => setMinCgpa(parseFloat(e.target.value) || 0)} className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="fit" className={LABEL}>Skill fit % {!fitManual && profile ? <span className="text-ink-4">(auto)</span> : null}</label><input id="fit" type="number" min="0" max="100" value={matchScore} onChange={(e) => { setFitManual(true); setMatchScore(parseInt(e.target.value, 10) || 0); }} className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="min10" className={LABEL}>Min 10th %</label><input id="min10" type="number" step="0.1" min="0" max="100" value={minTenth} onChange={(e) => setMinTenth(parseFloat(e.target.value) || 0)} className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="min12" className={LABEL}>Min 12th %</label><input id="min12" type="number" step="0.1" min="0" max="100" value={minTwelfth} onChange={(e) => setMinTwelfth(parseFloat(e.target.value) || 0)} className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="maxBacklogs" className={LABEL}>Max backlogs</label><input id="maxBacklogs" type="number" min="0" value={maxBacklogs} onChange={(e) => setMaxBacklogs(e.target.value)} placeholder="Blank = any" className={`${FIELD} font-mono`} /></div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><label htmlFor="degrees" className={LABEL}>Allowed degrees</label><input id="degrees" value={allowedDegrees} onChange={(e) => setAllowedDegrees(e.target.value)} placeholder="e.g. B.Tech, B.E" className={FIELD} /></div>
                  <div><label htmlFor="branches" className={LABEL}>Allowed branches</label><input id="branches" value={allowedBranches} onChange={(e) => setAllowedBranches(e.target.value)} placeholder="e.g. CSE, IT, ECE" className={FIELD} /></div>
                </div>
                <div>
                  <label htmlFor="reqSkills" className={LABEL}>Required skills (comma-separated, auto-extracted from notice)</label>
                  <input id="reqSkills" value={requiredSkills} onChange={(e) => setRequiredSkills(e.target.value)} placeholder="e.g. Go, React, PostgreSQL, Docker" className={FIELD} />
                </div>
                {profile && (
                  <div className="rounded-card border border-hair bg-[#070709] p-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className={`font-semibold ${eligibilityEval.verdict === 'ELIGIBLE' ? 'text-ok' : eligibilityEval.verdict === 'BORDERLINE' ? 'text-warn' : 'text-bad'}`}>
                        {eligibilityEval.verdict}
                      </span>
                      <span className="text-ink-4">·</span>
                      <span className="font-mono text-ink-2">Skill fit {eligibilityEval.matchScore}%</span>
                      {(verdictManual || fitManual) && (
                        <button type="button" onClick={() => { setVerdictManual(false); setFitManual(false); }} className="ml-auto text-[10px] text-ink-3 hover:text-white">
                          Reset to auto
                        </button>
                      )}
                    </div>
                    {eligibilityEval.checks.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {eligibilityEval.checks.map((c) => (
                          <span key={c.label} className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${
                            c.status === 'pass' ? 'border-[#1e3b32] bg-[#0a1512] text-[#6ee7b7]' :
                            c.status === 'fail' ? 'border-[#3b1d1d] bg-[#170d0d] text-bad' :
                            'border-[#3b3015] bg-[#161208] text-[#fcd34d]'
                          }`}>
                            {c.status === 'pass' ? <CheckCircle2 className="h-2.5 w-2.5" /> : <XCircle className="h-2.5 w-2.5" />}
                            {c.detail}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-3 pt-3 border-t border-hair">
                <div className={SECTION}>Application &amp; schedule</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><label htmlFor="deadline" className={LABEL}>Deadline</label><input id="deadline" value={deadline} onChange={(e) => setDeadline(e.target.value)} placeholder="e.g. 2026-12-10 23:59" className={`${FIELD} font-mono`} /></div>
                  <div>
                    <label htmlFor="applyUrl" className={LABEL}>Application URL</label>
                    <input id="applyUrl" value={applyUrl} onChange={(e) => setApplyUrl(e.target.value)} placeholder="https://..." className={FIELD} />
                    {fieldErrors.applyUrl && <p className="mt-1 text-[11px] text-bad">{fieldErrors.applyUrl}</p>}
                  </div>
                  <div><label htmlFor="oaDate" className={LABEL}>OA date</label><input id="oaDate" value={oaDate} onChange={(e) => setOaDate(e.target.value)} placeholder="e.g. 2026-12-14" className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="interviewDate" className={LABEL}>Interview date</label><input id="interviewDate" value={interviewDate} onChange={(e) => setInterviewDate(e.target.value)} placeholder="e.g. 2026-12-18" className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="followUpDate" className={LABEL}>Follow-up date</label><input id="followUpDate" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} placeholder="e.g. 2026-12-12" className={`${FIELD} font-mono`} /></div>
                  <div><label htmlFor="source" className={LABEL}>Source</label><input id="source" value={source} onChange={(e) => setSource(e.target.value)} placeholder="WhatsApp, TNP Portal…" className={FIELD} /></div>
                  <div><label htmlFor="gradYear" className={LABEL}>Batch / graduation year</label><input id="gradYear" type="number" value={graduationYear} onChange={(e) => setGraduationYear(parseInt(e.target.value, 10) || new Date().getFullYear())} className={`${FIELD} font-mono`} /></div>
                </div>
              </div>
            </div>

            <div className="flex-none flex items-center justify-between gap-2 border-t border-hair bg-panel px-4 py-3">
              <span className="text-[11px] text-ink-4">Draft autosaved locally.</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={onClose} className="h-9 rounded-control border border-hair px-3 text-[12px] text-ink-2 hover:border-hair-strong hover:text-white">Cancel</button>
                <button type="submit" disabled={isSubmitting} className="inline-flex h-9 items-center gap-1.5 rounded-control border border-white/25 bg-[#ededed] px-3 text-[12px] font-semibold text-black hover:bg-white disabled:opacity-40">
                  {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  {isSubmitting ? 'Saving…' : 'Record drive'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
