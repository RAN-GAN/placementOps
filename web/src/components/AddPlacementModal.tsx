import React, { useState, useEffect } from 'react';
import { Placement, EligibilityVerdict } from '../types';
import { X, Plus } from 'lucide-react';

interface AddPlacementModalProps {
  onClose: () => void;
  onAdd: (placement: Partial<Placement>) => Promise<void>;
}

const FIELD =
  'w-full h-[30px] px-2.5 rounded-control border border-hair bg-[#08080a] text-[11.5px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]';

const LABEL = 'block text-[10.5px] text-ink-3 mb-1';

const SECTION = 'text-[9.5px] uppercase tracking-[0.09em] text-ink-4';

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

export const AddPlacementModal: React.FC<AddPlacementModalProps> = ({ onClose, onAdd }) => {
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
        className="w-full max-w-[620px] max-h-[90vh] flex flex-col rounded-lg border border-hair-strong bg-panel overflow-hidden"
      >
        {/* Header */}
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-ink">Add campus recruitment drive</h3>
            <p className="text-[10.5px] text-ink-4 mt-0.5">
              Record an evaluated opportunity into the pipeline index.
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

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
            {errorMsg && (
              <div className="px-3 py-2 rounded-control border border-[#3b1d1d] bg-[#170d0d] text-[11px] text-[#f87171]">
                {errorMsg}
              </div>
            )}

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

          {/* Footer */}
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
      </div>
    </div>
  );
};
