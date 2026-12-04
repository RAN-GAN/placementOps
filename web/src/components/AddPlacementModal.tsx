import React, { useEffect, useRef, useState } from 'react';
import { Placement, EligibilityVerdict, UploadedFile } from '../types';
import {
  AlertCircle,
  Loader2,
  Plus,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { uploadFiles } from '../lib/api';
import { AttachmentPills } from './AttachmentPills';

interface AddPlacementModalProps {
  onClose: () => void;
  onAdd: (placement: Partial<Placement>) => Promise<void>;
  onRunAgent: (prompt: string, attachments: UploadedFile[]) => void;
}

const FIELD =
  'w-full h-[30px] px-2.5 rounded-control border border-hair bg-[#08080a] text-[11.5px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]';

const LABEL = 'block text-[10.5px] text-ink-3 mb-1';

const SECTION = 'text-[9.5px] uppercase tracking-[0.09em] text-ink-4';

const AI_PROMPTS = [
  { label: 'Evaluate eligibility', text: 'Evaluate my eligibility for this drive and record it.' },
  { label: 'Extract deadlines', text: 'Extract every deadline, assessment date, and application link from this notice.' },
  { label: 'Draft prep plan', text: 'Evaluate this drive, then build a focused prep plan for the selection rounds.' },
];

const SelectField: React.FC<{ value: string; onChange: (v: string) => void; children: React.ReactNode }> = ({
  value, onChange, children,
}) => (
  <div className="relative">
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${FIELD} appearance-none pr-6 cursor-pointer`}
    >
      {children}
    </select>
    <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[9px] text-ink-3">▾</span>
  </div>
);

export const AddPlacementModal: React.FC<AddPlacementModalProps> = ({ onClose, onAdd, onRunAgent }) => {
  const [mode, setMode] = useState<'ai' | 'manual'>('ai');
  const [companyName, setCompanyName] = useState('');
  const [role, setRole] = useState('');
  const [ctc, setCtc] = useState('');
  const [stipend, setStipend] = useState('');
  const [tier, setTier] = useState('Core');
  const [jobType, setJobType] = useState('Full-time');
  const [location, setLocation] = useState('');
  const [verdict, setVerdict] = useState<EligibilityVerdict>('ELIGIBLE');
  const [minCgpa, setMinCgpa] = useState<number>(7.0);
  const [graduationYear, setGraduationYear] = useState<number>(2028);
  const [matchScore, setMatchScore] = useState(85);
  const [applyUrl, setApplyUrl] = useState('');
  const [deadline, setDeadline] = useState('');
  const [rawNotice, setRawNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [agentPrompt, setAgentPrompt] = useState('');
  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleNoticeChange = (text: string) => {
    setRawNotice(text);
    if (!companyName) {
      const compMatch = text.match(/(?:Hiring Alert|Company Name|Company|Drive for|Campus drive for|Recruitment:?)\s*[:\-]?\s*([A-Za-z0-9\s&]+)/i);
      if (compMatch && compMatch[1]) {
        setCompanyName(compMatch[1].trim().split('\n')[0]);
      }
    }
    if (!ctc) {
      const ctcMatch = text.match(/(?:CTC|Package|Salary|Compensation)\s*[:\-]?\s*([0-9.]+\s*(?:LPA|L|k|USD|\/month)?)/i);
      if (ctcMatch && ctcMatch[1]) {
        setCtc(ctcMatch[1].trim());
      }
    }
    if (!stipend) {
      const stipendMatch = text.match(/(?:Stipend|Intern)\s*[:\-]?\s*([₹0-9,k\s]+(?:\/month|pm)?)/i);
      if (stipendMatch && stipendMatch[1]) {
        setStipend(stipendMatch[1].trim());
      }
    }
    if (!applyUrl) {
      const urlMatch = text.match(/https?:\/\/[^\s]+/i);
      if (urlMatch && urlMatch[0]) {
        setApplyUrl(urlMatch[0]);
      }
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    setIsUploading(true);
    try {
      const uploaded = await uploadFiles(files);
      setAttachments((previous) => [...previous, ...uploaded]);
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
    if (!agentPrompt.trim() && attachments.length === 0) {
      setErrorMsg('Paste a notice or attach a document first.');
      return;
    }
    onRunAgent(
      agentPrompt.trim() || 'Review the attached recruitment document, evaluate my eligibility, and record it.',
      attachments,
    );
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!companyName.trim()) {
      setErrorMsg('Company name is required.');
      return;
    }
    if (!role.trim()) {
      setErrorMsg('Job role is required.');
      return;
    }

    setIsSubmitting(true);
    try {
      let ctcNumeric = 0;
      const numMatch = ctc.match(/([0-9.]+)/);
      if (numMatch) {
        ctcNumeric = parseFloat(numMatch[1]);
      }

      await onAdd({
        company_name: companyName.trim(),
        role: role.trim(),
        ctc: ctc.trim(),
        ctc_numeric: ctcNumeric,
        stipend: stipend.trim(),
        tier: tier,
        job_type: jobType,
        location: location.trim() || 'Coimbatore / Hybrid',
        eligibility_verdict: verdict,
        min_cgpa: minCgpa,
        graduation_year: graduationYear,
        match_score: matchScore,
        apply_url: applyUrl.trim(),
        deadline: deadline.trim(),
        raw_message: rawNotice.trim(),
        status: 'Discovered',
      });

      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to record placement drive.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const agentDisabled = isUploading || (!agentPrompt.trim() && attachments.length === 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 anim-fade flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add campus recruitment drive"
        className="w-full max-w-[640px] max-h-[92vh] flex flex-col rounded-lg border border-hair-strong bg-panel overflow-hidden"
      >
        {/* Header */}
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-ink">Add campus recruitment drive</h3>
            <p className="text-[10.5px] text-ink-4 mt-0.5">
              Let agy ingest a notice, or enter the drive yourself.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="ml-auto shrink-0 grid place-items-center h-7 w-7 rounded-md text-ink-2 hover:text-white hover:bg-[#1a1a1d] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="flex-none flex gap-1 border-b border-hair px-4 py-2">
          <button
            type="button"
            onClick={() => setMode('ai')}
            className={`inline-flex h-7 items-center gap-1.5 rounded-control border px-2.5 text-[11px] transition-colors ${
              mode === 'ai'
                ? 'border-hair-strong bg-[#141416] text-white'
                : 'border-transparent text-ink-3 hover:text-ink-2'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            AI ingestion
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`inline-flex h-7 items-center gap-1.5 rounded-control border px-2.5 text-[11px] transition-colors ${
              mode === 'manual'
                ? 'border-hair-strong bg-[#141416] text-white'
                : 'border-transparent text-ink-3 hover:text-ink-2'
            }`}
          >
            <Plus className="h-3 w-3" />
            Manual entry
          </button>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-control border border-[#3b1d1d] bg-[#170d0d] px-3 py-2 text-[11px] text-[#f87171]">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-pre-wrap break-words">{errorMsg}</span>
          </div>
        )}

        {mode === 'ai' ? (
          <form onSubmit={handleAgentSubmit} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp"
                onChange={(event) => void handleFiles(event.target.files)}
                className="hidden"
              />

              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') fileInputRef.current?.click();
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                  void handleFiles(event.dataTransfer.files);
                }}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-4 py-7 text-center transition-colors ${
                  isDragging
                    ? 'border-ink-2 bg-[#101012]'
                    : 'border-hair-strong bg-[#070709] hover:border-ink-4 hover:bg-[#0a0a0c]'
                }`}
              >
                {isUploading ? (
                  <Loader2 className="mb-2 h-5 w-5 animate-spin text-ink-3" />
                ) : (
                  <UploadCloud className="mb-2 h-5 w-5 text-ink-3" />
                )}
                <span className="text-[12px] font-medium text-ink-2">
                  {isUploading ? 'Uploading documents…' : 'Drop recruitment documents here'}
                </span>
                <span className="mt-1 text-[10px] text-ink-4">
                  PDF, DOCX, TXT, spreadsheet, or image · click to browse · up to 25 MB
                </span>
              </div>

              <AttachmentPills
                files={attachments}
                uploading={isUploading}
                onRemove={(path) =>
                  setAttachments((previous) => previous.filter((file) => file.path !== path))
                }
              />

              <div>
                <label htmlFor="agent-notice" className={LABEL}>
                  Message to agy
                </label>
                <textarea
                  id="agent-notice"
                  rows={5}
                  value={agentPrompt}
                  onChange={(event) => setAgentPrompt(event.target.value)}
                  placeholder="Paste a WhatsApp, Telegram, or email notice here. Or describe what you want agy to do with the attached documents…"
                  className="w-full resize-none rounded-control border border-hair bg-[#08080a] p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none placeholder:text-ink-4 transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {AI_PROMPTS.map((prompt) => (
                  <button
                    key={prompt.label}
                    type="button"
                    onClick={() => setAgentPrompt(prompt.text)}
                    className="rounded-full border border-hair bg-[#0b0b0d] px-2.5 py-1 text-[10px] text-ink-2 transition-colors hover:border-hair-strong hover:text-white"
                  >
                    {prompt.label}
                  </button>
                ))}
              </div>

              <div className="rounded-md border border-hair bg-[#070709] px-3 py-2.5 text-[10px] leading-relaxed text-ink-3">
                <span className="text-ink-2">How it works:</span> agy reads <code className="font-mono text-ink-2">profile.json</code>,
                evaluates eligibility and fit, then records the drive through{' '}
                <code className="font-mono text-ink-2">./placement record</code>. Files are saved to{' '}
                <code className="font-mono text-ink-2">data/uploads/</code>.
              </div>
            </div>

            <div className="flex-none flex items-center justify-end gap-2 border-t border-hair bg-panel px-4 py-3">
              <button
                type="button"
                onClick={onClose}
                className="h-[30px] rounded-control border border-hair px-3 text-[11.5px] text-ink-2 transition-colors hover:border-hair-strong hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={agentDisabled}
                className="inline-flex h-[30px] items-center gap-1.5 rounded-control border border-white/25 bg-[#ededed] px-3 text-[11.5px] font-semibold text-black transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Sparkles className="h-3 w-3" />
                {isUploading ? 'Uploading…' : 'Evaluate with agy'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {/* Smart parser */}
              <div className="rounded-md border border-hair bg-[#070709] p-2.5">
                <label htmlFor="notice" className={`${SECTION} block mb-1.5`}>
                  Paste notice — auto-fills company, package, stipend, link
                </label>
                <textarea
                  id="notice"
                  rows={2}
                  value={rawNotice}
                  onChange={(e) => handleNoticeChange(e.target.value)}
                  placeholder="Paste WhatsApp, Telegram, or email notice text here…"
                  className="w-full bg-[#0b0b0d] border border-hair focus:border-hair-strong rounded-control p-2 text-[11px] text-ink-2 placeholder:text-ink-4 outline-none resize-none font-mono leading-relaxed"
                />
              </div>

              {/* Role */}
              <div className="space-y-2">
                <div className={SECTION}>Role details</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="company" className={LABEL}>Company name *</label>
                    <input
                      id="company"
                      type="text"
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="e.g. Amazon, Google, Visteon"
                      className={FIELD}
                    />
                  </div>
                  <div>
                    <label htmlFor="role" className={LABEL}>Job role *</label>
                    <input
                      id="role"
                      type="text"
                      required
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      placeholder="e.g. Software Development Engineer"
                      className={FIELD}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className={LABEL}>Job type</label>
                    <SelectField value={jobType} onChange={setJobType}>
                      <option value="Full-time" className="bg-panel text-ink">Full-time (FTE)</option>
                      <option value="Internship + FTE" className="bg-panel text-ink">Internship + FTE</option>
                      <option value="6-Month Internship" className="bg-panel text-ink">6-month internship</option>
                      <option value="Summer Internship" className="bg-panel text-ink">Summer internship</option>
                    </SelectField>
                  </div>
                  <div>
                    <label htmlFor="location" className={LABEL}>Location</label>
                    <input
                      id="location"
                      type="text"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="e.g. Bengaluru, Chennai, Remote"
                      className={FIELD}
                    />
                  </div>
                </div>
              </div>

              {/* Compensation */}
              <div className="space-y-2 pt-3 border-t border-hair">
                <div className={SECTION}>Compensation &amp; tier</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label htmlFor="ctc" className={LABEL}>Package / CTC</label>
                    <input
                      id="ctc"
                      type="text"
                      value={ctc}
                      onChange={(e) => setCtc(e.target.value)}
                      placeholder="e.g. 14 LPA"
                      className={`${FIELD} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="stipend" className={LABEL}>Intern stipend</label>
                    <input
                      id="stipend"
                      type="text"
                      value={stipend}
                      onChange={(e) => setStipend(e.target.value)}
                      placeholder="e.g. ₹35,000 / mo"
                      className={`${FIELD} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={LABEL}>Campus tier</label>
                    <SelectField value={tier} onChange={setTier}>
                      <option value="Super Dream" className="bg-panel text-ink">Super dream (&gt;20 LPA)</option>
                      <option value="Dream" className="bg-panel text-ink">Dream (10–20 LPA)</option>
                      <option value="Core" className="bg-panel text-ink">Core (6–10 LPA)</option>
                      <option value="Mass" className="bg-panel text-ink">Mass (&lt;6 LPA)</option>
                    </SelectField>
                  </div>
                </div>
              </div>

              {/* Eligibility */}
              <div className="space-y-2 pt-3 border-t border-hair">
                <div className={SECTION}>Eligibility &amp; profile match</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className={LABEL}>Verdict</label>
                    <SelectField value={verdict} onChange={(v) => setVerdict(v as EligibilityVerdict)}>
                      <option value="ELIGIBLE" className="bg-panel text-ink">ELIGIBLE</option>
                      <option value="BORDERLINE" className="bg-panel text-ink">BORDERLINE</option>
                      <option value="INELIGIBLE" className="bg-panel text-ink">INELIGIBLE</option>
                    </SelectField>
                  </div>
                  <div>
                    <label htmlFor="cgpa" className={LABEL}>Min CGPA cutoff</label>
                    <input
                      id="cgpa"
                      type="number"
                      step="0.1"
                      min="0"
                      max="10"
                      value={minCgpa}
                      onChange={(e) => setMinCgpa(parseFloat(e.target.value) || 0)}
                      className={`${FIELD} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="fit" className={LABEL}>Skill fit score %</label>
                    <input
                      id="fit"
                      type="number"
                      min="0"
                      max="100"
                      value={matchScore}
                      onChange={(e) => setMatchScore(parseInt(e.target.value) || 0)}
                      className={`${FIELD} font-mono`}
                    />
                  </div>
                </div>
              </div>

              {/* Portal */}
              <div className="space-y-2 pt-3 border-t border-hair">
                <div className={SECTION}>Application portal &amp; schedule</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="deadline" className={LABEL}>Deadline</label>
                    <input
                      id="deadline"
                      type="text"
                      value={deadline}
                      onChange={(e) => setDeadline(e.target.value)}
                      placeholder="e.g. 2026-11-14 23:55"
                      className={`${FIELD} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="url" className={LABEL}>Apply URL</label>
                    <input
                      id="url"
                      type="url"
                      value={applyUrl}
                      onChange={(e) => setApplyUrl(e.target.value)}
                      placeholder="https://…"
                      className={FIELD}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex-none flex items-center justify-end gap-2 px-4 py-3 border-t border-hair bg-panel">
              <button
                type="button"
                onClick={onClose}
                className="h-[30px] px-3 rounded-control border border-hair text-[11.5px] text-ink-2 hover:text-white hover:border-hair-strong transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="h-[30px] px-3 inline-flex items-center gap-1.5 rounded-control bg-[#ededed] text-[11.5px] font-semibold text-black hover:bg-white disabled:opacity-50 transition-colors border border-white/25"
              >
                <Plus className="w-3 h-3 stroke-[2.6]" />
                {isSubmitting ? 'Recording…' : 'Record opportunity'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
