import React, { useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import { X, Plus, Sparkles, Building2 } from 'lucide-react';

interface AddPlacementModalProps {
  onClose: () => void;
  onAdd: (placement: Partial<Placement>) => Promise<void>;
}

export const AddPlacementModal: React.FC<AddPlacementModalProps> = ({ onClose, onAdd }) => {
  const [companyName, setCompanyName] = useState('');
  const [role, setRole] = useState('');
  const [ctc, setCtc] = useState('');
  const [tier, setTier] = useState('Dream');
  const [jobType, setJobType] = useState('Full-time');
  const [location, setLocation] = useState('');
  const [verdict, setVerdict] = useState<EligibilityVerdict>('ELIGIBLE');
  const [matchScore, setMatchScore] = useState(85);
  const [applyUrl, setApplyUrl] = useState('');
  const [deadline, setDeadline] = useState('');
  const [rawNotice, setRawNotice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Quick parser helper: if user pastes notice, auto-fill company and CTC if recognized
  const handleNoticeChange = (text: string) => {
    setRawNotice(text);
    if (!companyName) {
      const compMatch = text.match(/(?:Hiring Alert|Company|Drive for|Campus drive for|Recruitment:?)\s*[:\-]?\s*([A-Za-z0-9\s&]+)/i);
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
    if (!applyUrl) {
      const urlMatch = text.match(/https?:\/\/[^\s]+/i);
      if (urlMatch && urlMatch[0]) {
        setApplyUrl(urlMatch[0]);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName || !role) {
      alert('Please provide at least the Company Name and Role.');
      return;
    }

    setIsSubmitting(true);
    let ctcNumeric = 0;
    const numMatch = ctc.match(/([0-9.]+)/);
    if (numMatch) {
      ctcNumeric = parseFloat(numMatch[1]);
    }

    await onAdd({
      company_name: companyName,
      role: role,
      ctc: ctc,
      ctc_numeric: ctcNumeric,
      tier: tier,
      job_type: jobType,
      location: location,
      eligibility_verdict: verdict,
      match_score: matchScore,
      apply_url: applyUrl,
      deadline: deadline,
      raw_message: rawNotice,
      status: 'Discovered',
    });

    setIsSubmitting(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-catppuccin-surface0 bg-catppuccin-base/50">
          <div className="flex items-center gap-2">
            <Plus className="w-5 h-5 text-catppuccin-mauve" />
            <h3 className="font-bold text-base text-catppuccin-text">Add Placement Drive</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-catppuccin-subtext hover:text-catppuccin-text rounded-lg hover:bg-catppuccin-surface0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Paste Raw Notice */}
          <div>
            <label className="block text-xs font-semibold text-catppuccin-subtext mb-1 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-catppuccin-yellow" />
              Paste WhatsApp / Telegram Notice (Auto-fills fields)
            </label>
            <textarea
              rows={4}
              value={rawNotice}
              onChange={(e) => handleNoticeChange(e.target.value)}
              placeholder="Paste college broadcast message here..."
              className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg p-2.5 text-xs text-catppuccin-text font-mono focus:border-catppuccin-mauve outline-none resize-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Company Name *</label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Google, Amazon"
                className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-3 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Job Role *</label>
              <input
                type="text"
                required
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="e.g. SDE-1, Cloud Engineer"
                className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-3 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-catppuccin-subtext mb-1">CTC Package</label>
              <input
                type="text"
                value={ctc}
                onChange={(e) => setCtc(e.target.value)}
                placeholder="e.g. 18 LPA"
                className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-3 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Placement Tier</label>
              <select
                value={tier}
                onChange={(e) => setTier(e.target.value)}
                className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-2.5 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
              >
                <option value="Super Dream">Super Dream (&gt;20 LPA)</option>
                <option value="Dream">Dream (10-20 LPA)</option>
                <option value="Core">Core / Mid (6-10 LPA)</option>
                <option value="Mass">Mass IT (&lt;6 LPA)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Job Type</label>
              <select
                value={jobType}
                onChange={(e) => setJobType(e.target.value)}
                className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-2.5 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
              >
                <option value="Full-time">Full-time</option>
                <option value="Internship + FTE">Internship + FTE</option>
                <option value="6-Month Intern">6-Month Intern</option>
                <option value="Summer Intern">Summer Intern</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Eligibility Verdict</label>
              <select
                value={verdict}
                onChange={(e) => setVerdict(e.target.value as EligibilityVerdict)}
                className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-2.5 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
              >
                <option value="ELIGIBLE">Eligible</option>
                <option value="BORDERLINE">Borderline / Check</option>
                <option value="INELIGIBLE">Ineligible</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Fit Match % ({matchScore}%)</label>
              <input
                type="range"
                min="0"
                max="100"
                value={matchScore}
                onChange={(e) => setMatchScore(parseInt(e.target.value))}
                className="w-full accent-catppuccin-mauve"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Application URL</label>
            <input
              type="url"
              value={applyUrl}
              onChange={(e) => setApplyUrl(e.target.value)}
              placeholder="https://..."
              className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-3 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-catppuccin-subtext mb-1">Deadline Date & Time</label>
            <input
              type="text"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              placeholder="e.g. 2026-11-15 17:00"
              className="w-full bg-catppuccin-base border border-catppuccin-surface1 rounded-lg px-3 py-1.5 text-xs text-catppuccin-text focus:border-catppuccin-mauve outline-none"
            />
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-catppuccin-surface0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg text-xs text-catppuccin-subtext hover:text-catppuccin-text hover:bg-catppuccin-surface0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-1.5 rounded-lg bg-catppuccin-mauve hover:bg-catppuccin-lavender text-catppuccin-base font-semibold text-xs transition-colors"
            >
              {isSubmitting ? 'Saving...' : 'Add Placement'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
