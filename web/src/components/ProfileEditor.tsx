import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, Braces, Code2, Download, FileText, Pencil, Plus, Sparkles, Trash2, X,
} from 'lucide-react';
import { CandidateProfile, TelemetryStatus } from '../types';
import { updateTelemetryPreferences } from '../lib/api';
import { Banner, Button, ConfirmDialog, InlineActionError, Kbd, Modal } from '../ui';
import {
  KNOWN_TOP_LEVEL,
  SKILL_LABELS,
  asObjectList,
  asString,
  asStringList,
  clone,
  prettyKey,
  validateProfile,
  withPath,
} from '../lib/profile';
import {
  ChipList,
  NumberField,
  PROFILE_ADD_BTN_CLASS,
  PROFILE_SECTION_CLASS,
  TextArea,
  TextField,
} from './profile/ProfileFormFields';
import { formatBytes } from '../lib/format';

interface Props {
  open: boolean;
  profile: CandidateProfile | null;
  telemetry?: TelemetryStatus;
  onTelemetryChange?: (next: TelemetryStatus) => void;
  onClose: () => void;
  onSave: (profile: CandidateProfile) => Promise<void>;
  onOpenOnboarding?: () => void;
}

type Tab = 'basics' | 'education' | 'preferences' | 'skills' | 'projects' | 'experience' | 'extras' | 'json';

const TABS: { id: Tab; label: string }[] = [
  { id: 'basics', label: 'Basics' },
  { id: 'education', label: 'Education' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'skills', label: 'Skills' },
  { id: 'projects', label: 'Projects' },
  { id: 'experience', label: 'Experience' },
  { id: 'extras', label: 'Extras' },
  { id: 'json', label: 'JSON' },
];

export const ProfileEditor: React.FC<Props> = ({
  open, profile, telemetry, onTelemetryChange, onClose, onSave, onOpenOnboarding,
}) => {
  const activeProfile = profile ?? ({} as CandidateProfile);
  const initialRaw = useMemo(() => JSON.stringify(activeProfile, null, 2), [activeProfile]);
  const [draft, setDraft] = useState<any>(() => clone(activeProfile));
  const [tab, setTab] = useState<Tab>('basics');
  const [rawText, setRawText] = useState(initialRaw);
  const [rawError, setRawError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveSucceeded, setSaveSucceeded] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [telemetryEnabled, setTelemetryEnabled] = useState<boolean>(telemetry?.config_enabled ?? true);
  const [telemetrySaving, setTelemetrySaving] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open && profile) {
      setDraft(clone(profile));
      setRawText(JSON.stringify(profile, null, 2));
      setRawError('');
      setError('');
      setSaveSucceeded(false);
      setConfirmClose(false);
    } else if (!open && closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, [open, profile]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (telemetry) {
      setTelemetryEnabled(telemetry.config_enabled);
    }
  }, [telemetry]);

  const handleToggleTelemetry = async () => {
    const next = !telemetryEnabled;
    setTelemetrySaving(true);
    try {
      const updated = await updateTelemetryPreferences({ enabled: next, notice_seen: true });
      setTelemetryEnabled(updated.config_enabled);
      onTelemetryChange?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update telemetry preference.');
    } finally {
      setTelemetrySaving(false);
    }
  };

  const serialized = JSON.stringify(draft);
  const dirty = serialized !== JSON.stringify(activeProfile);
  const rawDirty = tab === 'json' && rawText.trim() !== JSON.stringify(draft, null, 2);
  const hasChanges = dirty || rawDirty;

  const update = (path: (string | number)[], value: unknown) => {
    setDraft((prev: any) => withPath(prev, path, value));
    setError('');
  };

  const requestClose = () => {
    if (hasChanges) setConfirmClose(true);
    else onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void handleSave(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    if (tab === 'json') {
      try {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Profile must be a JSON object.');
        setDraft(parsed);
        setRawError('');
      } catch (err) {
        setRawError(err instanceof Error ? err.message : 'Invalid JSON.');
        return;
      }
    }
    if (next === 'json') {
      setRawText(JSON.stringify(draft, null, 2));
      setRawError('');
    }
    setTab(next);
  };

  const handleSave = async () => {
    if (saving || saveSucceeded) return;
    setError('');
    let payload: any = draft;
    if (tab === 'json') {
      try {
        payload = JSON.parse(rawText);
      } catch (err) {
        setRawError(err instanceof Error ? err.message : 'Invalid JSON.');
        return;
      }
      setRawError('');
    }
    const problem = validateProfile(payload);
    if (problem) {
      setError(problem);
      if (tab === 'json') setRawError(problem);
      return;
    }
    setSaving(true);
    setSaveSucceeded(false);
    try {
      await onSave(payload as CandidateProfile);
      setSaveSucceeded(true);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setSaveSucceeded(false);
        onClose();
      }, 600);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.json.');
    } finally {
      setSaving(false);
    }
  };

  const education = draft.education || {};
  const preferences = draft.preferences || {};
  const codingProfiles = draft.coding_profiles || {};
  const skills = draft.skills || {};
  const projects = asObjectList(draft.projects);
  const experience = asObjectList(draft.experience);
  const certifications = asStringList(draft.certifications);
  const skillKeys = Object.keys(skills);
  const extraKeys = Object.keys(draft).filter((key) => !KNOWN_TOP_LEVEL.has(key));
  const savedResume = draft.resume && typeof draft.resume === 'object' ? draft.resume : null;

  return (
    <>
      <Modal
        open={open}
        onClose={requestClose}
        ariaLabel="Edit candidate profile"
        zClass="z-modal"
        panelClassName="w-full max-w-[760px] h-[min(700px,90vh)] flex flex-col rounded-sheet border border-hair-strong bg-panel overflow-hidden shadow-2xl"
      >
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <div className="grid h-8 w-8 place-items-center rounded-control border border-hair bg-card text-ink-2">
            <Pencil className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">Edit profile</h3>
            <p className="text-[11px] text-ink-3 mt-0.5 font-mono truncate">
              {asString(draft.name) || 'Unnamed'} · {asString(education.branch_code) || 'CSE'} ·{' '}
              {typeof education.cgpa === 'number' ? education.cgpa.toFixed(2) : asString(education.cgpa) || '—'} CGPA ·{' '}
              {asString(education.graduation_year) || '—'}
            </p>
          </div>
          {onOpenOnboarding && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                onClose();
                onOpenOnboarding();
              }}
              className="hidden sm:inline-flex"
            >
              <Sparkles className="h-3 w-3" />
              Import resume
            </Button>
          )}
          <Button variant="ghost" size="sm" iconOnly onClick={requestClose} aria-label="Close">
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="flex-none flex gap-1 overflow-x-auto border-b border-hair bg-canvas px-3 py-2 no-scrollbar">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => switchTab(id)}
              className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control border px-2.5 text-[12px] transition-colors ${
                tab === id
                  ? 'border-hair-strong bg-elevated text-ink font-medium'
                  : 'border-transparent text-ink-3 hover:text-ink-2 hover:bg-card-hover'
              }`}
            >
              {id === 'json' && <Braces className="h-3.5 w-3.5" />}
              {label}
            </button>
          ))}
        </div>

        {(error || (tab === 'json' && rawError)) && (
          <div className="mx-4 mt-3">
            <Banner tone="error" icon={<AlertCircle className="h-3.5 w-3.5" />}>
              <span className="whitespace-pre-wrap break-words">{error || rawError}</span>
            </Banner>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto [scrollbar-gutter:stable] p-4 sm:p-5">
          {tab === 'basics' && (
            <div className="space-y-5">
              <div className="space-y-3">
                <div className={PROFILE_SECTION_CLASS}>Personal details</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <TextField label="Full name" value={draft.name} onChange={(v) => update(['name'], v)} placeholder="Your full name" />
                  <TextField label="Email" type="email" value={draft.email} onChange={(v) => update(['email'], v)} placeholder="you@example.com" />
                  <TextField label="Phone" value={draft.phone} onChange={(v) => update(['phone'], v)} placeholder="+91 …" mono />
                  <TextField label="Location" value={draft.location} onChange={(v) => update(['location'], v)} placeholder="City, State, Country" />
                  <TextField label="LinkedIn" value={draft.linkedin} onChange={(v) => update(['linkedin'], v)} placeholder="https://linkedin.com/in/…" />
                  <TextField label="GitHub" value={draft.github} onChange={(v) => update(['github'], v)} placeholder="https://github.com/…" />
                  <TextField label="Portfolio / Website" value={draft.portfolio} onChange={(v) => update(['portfolio'], v)} placeholder="https://your-site.dev" span2 />
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-hair">
                <div className={PROFILE_SECTION_CLASS}>Coding profiles</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <TextField label="LeetCode" value={codingProfiles.leetcode} onChange={(v) => update(['coding_profiles', 'leetcode'], v)} placeholder="https://leetcode.com/u/…" />
                  <TextField label="Codeforces" value={codingProfiles.codeforces} onChange={(v) => update(['coding_profiles', 'codeforces'], v)} placeholder="https://codeforces.com/profile/…" />
                  <TextField label="HackerRank" value={codingProfiles.hackerrank} onChange={(v) => update(['coding_profiles', 'hackerrank'], v)} placeholder="https://hackerrank.com/…" />
                </div>
              </div>

              <div className="space-y-2.5 pt-4 border-t border-hair">
                <div className="flex items-center justify-between gap-2">
                  <div className={PROFILE_SECTION_CLASS}>Saved resume</div>
                  {onOpenOnboarding && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenOnboarding();
                      }}
                      className="font-mono text-[11px] text-ink-3 hover:text-ink transition-colors"
                    >
                      Upload / parse new resume →
                    </button>
                  )}
                </div>
                {savedResume && savedResume.path ? (
                  <div className="flex items-center gap-3 rounded-card border border-hair bg-canvas px-3 py-2.5">
                    <FileText className="h-4 w-4 shrink-0 text-ink-3" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-medium text-ink">
                        {asString(savedResume.name) || 'resume'}
                      </div>
                      <div className="font-mono text-[10.5px] text-ink-3 truncate">
                        {asString(savedResume.path)}
                        {typeof savedResume.size === 'number' && savedResume.size > 0
                          ? ` · ${formatBytes(savedResume.size)}`
                          : ''}
                      </div>
                    </div>
                    <a
                      href="/api/profile/resume?download=1"
                      className="inline-flex h-7 items-center gap-1 rounded-control border border-hair px-2.5 text-[11px] text-ink-2 hover:border-hair-strong hover:text-ink transition-colors"
                    >
                      <Download className="h-3 w-3" />
                      Download
                    </a>
                  </div>
                ) : (
                  <div className="rounded-card border border-dashed border-hair px-3 py-3 text-[12px] text-ink-3">
                    No resume saved yet. Use <span className="text-ink-2">Import resume</span> to save your PDF/DOCX/MD resume.
                  </div>
                )}
              </div>

              <div className="space-y-2.5 pt-4 border-t border-hair">
                <div className={PROFILE_SECTION_CLASS}>Privacy &amp; Telemetry</div>
                <div className="flex items-center justify-between gap-3 rounded-card border border-hair bg-canvas px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-ink">Anonymous usage telemetry</div>
                    <div className="text-[11.5px] text-ink-3 mt-0.5">
                      Sends feature counts, OS &amp; version only — never profile.json, resumes, or company data.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={telemetryEnabled}
                    disabled={telemetrySaving}
                    onClick={() => void handleToggleTelemetry()}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      telemetryEnabled ? 'border-transparent bg-[var(--btn-primary-bg)]' : 'border-hair-strong bg-card'
                    }`}
                    title="Toggle anonymous usage telemetry"
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                        telemetryEnabled ? 'translate-x-4 bg-canvas' : 'translate-x-0.5 bg-ink-3'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'education' && (
            <div className="space-y-4">
              <div className={PROFILE_SECTION_CLASS}>Academic standing</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <TextField label="College" value={education.college} onChange={(v) => update(['education', 'college'], v)} placeholder="College name" span2 />
                <TextField label="Degree" value={education.degree} onChange={(v) => update(['education', 'degree'], v)} placeholder="e.g. Integrated M.Tech in CSE" span2 />
                <TextField label="Branch" value={education.branch} onChange={(v) => update(['education', 'branch'], v)} placeholder="Computer Science and Engineering" />
                <TextField label="Branch code" value={education.branch_code} onChange={(v) => update(['education', 'branch_code'], v)} placeholder="CSE" mono />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <NumberField label="CGPA" value={education.cgpa} onChange={(v) => update(['education', 'cgpa'], v)} placeholder="8.0" />
                <NumberField label="Graduation year" value={education.graduation_year} onChange={(v) => update(['education', 'graduation_year'], v)} placeholder="2028" />
                <NumberField label="Current semester" value={education.current_semester} onChange={(v) => update(['education', 'current_semester'], v)} placeholder="8" />
                <NumberField label="Active backlogs" value={education.active_backlogs} onChange={(v) => update(['education', 'active_backlogs'], v)} placeholder="0" />
                <NumberField label="History of backlogs" value={education.history_of_backlogs} onChange={(v) => update(['education', 'history_of_backlogs'], v)} placeholder="0" />
                <NumberField label="10th %" value={education.tenth_percentage} onChange={(v) => update(['education', 'tenth_percentage'], v)} placeholder="90" />
                <NumberField label="12th %" value={education.twelfth_percentage} onChange={(v) => update(['education', 'twelfth_percentage'], v)} placeholder="90" />
              </div>
              <p className="text-[11.5px] text-ink-3">
                Eligibility checks compare these values against each drive&apos;s cutoff.
              </p>
            </div>
          )}

          {tab === 'preferences' && (
            <div className="space-y-4">
              <div className={PROFILE_SECTION_CLASS}>Job preferences</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <NumberField label="Minimum CTC (LPA)" value={preferences.min_ctc_lpa} onChange={(v) => update(['preferences', 'min_ctc_lpa'], v)} placeholder="6" />
              </div>
              <ChipList label="Target roles" items={asStringList(preferences.target_roles)} onChange={(v) => update(['preferences', 'target_roles'], v)} placeholder="Add a target role" />
              <ChipList label="Preferred locations" items={asStringList(preferences.preferred_locations)} onChange={(v) => update(['preferences', 'preferred_locations'], v)} placeholder="Add a location" />
              <ChipList label="Job types" items={asStringList(preferences.job_types)} onChange={(v) => update(['preferences', 'job_types'], v)} placeholder="Internship, Full-time…" />
            </div>
          )}

          {tab === 'skills' && (
            <div className="space-y-4">
              <div className={PROFILE_SECTION_CLASS}>Skill inventory</div>
              {skillKeys.map((key) => (
                <ChipList
                  key={key}
                  label={SKILL_LABELS[key] || prettyKey(key)}
                  items={asStringList(skills[key])}
                  onChange={(v) => update(['skills', key], v)}
                  placeholder={`Add ${(SKILL_LABELS[key] || prettyKey(key)).toLowerCase()}`}
                />
              ))}
              <p className="text-[11.5px] text-ink-3">Match scores and missing-skill lists are computed from these groups.</p>
            </div>
          )}

          {tab === 'projects' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className={PROFILE_SECTION_CLASS}>Projects</div>
                <button
                  type="button"
                  className={PROFILE_ADD_BTN_CLASS}
                  onClick={() => update(['projects'], [...projects, { title: '', tech_stack: [], description: '' }])}
                >
                  <Plus className="h-3 w-3" />
                  Add project
                </button>
              </div>
              {projects.length === 0 && (
                <div className="rounded-card border border-dashed border-hair px-3 py-8 text-center text-[12px] text-ink-3">
                  No projects yet.
                </div>
              )}
              {projects.map((project, index) => (
                <div key={index} className="rounded-card border border-hair bg-canvas p-3.5 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="flex-1">
                      <TextField
                        label={`Project ${index + 1} title`}
                        value={project.title}
                        onChange={(v) => update(['projects', index, 'title'], v)}
                        placeholder="Project name"
                      />
                    </div>
                    <button
                      type="button"
                      aria-label="Remove project"
                      onClick={() => update(['projects'], projects.filter((_, i) => i !== index))}
                      className="mt-6 grid h-8 w-8 shrink-0 place-items-center rounded-control border border-hair text-ink-4 hover:border-bad-line hover:text-bad transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <ChipList
                    label="Tech stack"
                    items={asStringList(project.tech_stack)}
                    onChange={(v) => update(['projects', index, 'tech_stack'], v)}
                    placeholder="Go, PostgreSQL…"
                  />
                  <TextArea
                    label="Description"
                    value={project.description}
                    onChange={(v) => update(['projects', index, 'description'], v)}
                    placeholder="What you built and the measurable impact."
                    rows={3}
                  />
                </div>
              ))}
            </div>
          )}

          {tab === 'experience' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className={PROFILE_SECTION_CLASS}>Experience</div>
                <button
                  type="button"
                  className={PROFILE_ADD_BTN_CLASS}
                  onClick={() => update(['experience'], [...experience, { role: '', company: '', duration: '', description: '' }])}
                >
                  <Plus className="h-3 w-3" />
                  Add experience
                </button>
              </div>
              {experience.length === 0 && (
                <div className="rounded-card border border-dashed border-hair px-3 py-8 text-center text-[12px] text-ink-3">
                  No experience entries yet.
                </div>
              )}
              {experience.map((entry, index) => (
                <div key={index} className="rounded-card border border-hair bg-canvas p-3.5 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <TextField label="Role" value={entry.role} onChange={(v) => update(['experience', index, 'role'], v)} placeholder="Software Engineer Intern" />
                      <TextField label="Company" value={entry.company} onChange={(v) => update(['experience', index, 'company'], v)} placeholder="Company name" />
                      <TextField label="Duration" value={entry.duration} onChange={(v) => update(['experience', index, 'duration'], v)} placeholder="May 2026 – Jun 2026" mono span2 />
                    </div>
                    <button
                      type="button"
                      aria-label="Remove experience"
                      onClick={() => update(['experience'], experience.filter((_, i) => i !== index))}
                      className="mt-6 grid h-8 w-8 shrink-0 place-items-center rounded-control border border-hair text-ink-4 hover:border-bad-line hover:text-bad transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <TextArea label="Description" value={entry.description} onChange={(v) => update(['experience', index, 'description'], v)} rows={3} />
                </div>
              ))}
            </div>
          )}

          {tab === 'extras' && (
            <div className="space-y-4">
              <div className={PROFILE_SECTION_CLASS}>Certifications</div>
              <ChipList label="Certifications" items={certifications} onChange={(v) => update(['certifications'], v)} placeholder="Add a certification" />
              <div className="rounded-card border border-hair bg-canvas px-3.5 py-3 text-[12px] leading-relaxed text-ink-3">
                <span className="text-ink-2 inline-flex items-center gap-1.5 font-medium">
                  <Code2 className="h-3.5 w-3.5" />
                  Additional fields
                </span>
                {extraKeys.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {extraKeys.map((key) => (
                      <span key={key} className="rounded-control border border-hair bg-card px-2 py-0.5 font-mono text-[10.5px] text-ink-2">
                        {key}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1">No extra top-level keys.</div>
                )}
                <div className="mt-2">
                  Every field in <code className="font-mono text-ink-2">profile.json</code> is preserved on save. Use the JSON tab to edit anything not shown in these forms.
                </div>
              </div>
            </div>
          )}

          {tab === 'json' && (
            <div className="h-full flex flex-col gap-2.5">
              <div className="flex flex-none items-center justify-between gap-3">
                <div className={PROFILE_SECTION_CLASS}>Raw profile.json</div>
                <button
                  type="button"
                  className={PROFILE_ADD_BTN_CLASS}
                  onClick={() => {
                    try {
                      setRawText(JSON.stringify(JSON.parse(rawText), null, 2));
                      setRawError('');
                    } catch (err) {
                      setRawError(err instanceof Error ? err.message : 'Invalid JSON.');
                    }
                  }}
                >
                  <Braces className="h-3 w-3" />
                  Format
                </button>
              </div>
              <textarea
                value={rawText}
                onChange={(e) => { setRawText(e.target.value); setRawError(''); }}
                spellCheck={false}
                className="flex-1 min-h-[240px] w-full resize-none rounded-control border border-hair bg-canvas p-3 font-mono text-[11.5px] leading-relaxed text-ink outline-none transition-colors focus:border-hair-strong focus:bg-card"
              />
              <p className="flex-none text-[11.5px] text-ink-3">
                Edits apply when you switch tabs or save. Invalid JSON is rejected.
              </p>
            </div>
          )}
        </div>

        <div className="flex-none flex flex-wrap items-center justify-between gap-2 border-t border-hair bg-panel px-4 py-3">
          <span className="flex items-center gap-1.5 text-[11.5px] text-ink-3">
            <span className={`h-1.5 w-1.5 rounded-full ${hasChanges ? 'bg-warn' : 'bg-ok'}`} />
            {hasChanges ? 'Unsaved changes' : 'All changes saved'}
          </span>
          <div className="flex items-center gap-2">
            <InlineActionError error={error} />
            <Kbd className="hidden sm:inline-flex">⌘S</Kbd>
            <Button type="button" variant="secondary" size="lg" onClick={requestClose}>Cancel</Button>
            <Button
              type="button"
              variant="primary"
              size="lg"
              loading={saving}
              succeeded={saveSucceeded}
              disabled={!hasChanges || saveSucceeded}
              onClick={() => void handleSave()}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Save changes</span>
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmClose}
        title="Discard unsaved changes?"
        body="Your edits to profile.json have not been saved yet."
        confirmLabel="Discard"
        danger
        onClose={() => setConfirmClose(false)}
        onConfirm={() => { setConfirmClose(false); onClose(); }}
      />
    </>
  );
};
