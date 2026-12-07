import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Braces, Code2, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { CandidateProfile } from '../types';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface Props {
  profile: CandidateProfile;
  onClose: () => void;
  onSave: (profile: CandidateProfile) => Promise<void>;
}

const FIELD = 'w-full h-9 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]';
const LABEL = 'block text-[11px] text-ink-3 mb-1';
const SECTION = 'text-[10px] uppercase tracking-[0.08em] text-ink-4';
const ADD_BTN = 'inline-flex h-8 items-center gap-1.5 rounded-control border border-hair px-2.5 text-[11px] text-ink-2 hover:border-hair-strong hover:text-white';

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

const KNOWN_TOP_LEVEL = new Set([
  'name', 'email', 'phone', 'location', 'linkedin', 'github',
  'education', 'preferences', 'skills', 'projects', 'experience', 'certifications',
]);

const SKILL_LABELS: Record<string, string> = {
  languages: 'Languages',
  frontend: 'Frontend',
  backend: 'Backend',
  databases: 'Databases',
  tools_and_devops: 'Tools & DevOps',
  systems_networking: 'Systems & Networking',
  security: 'Security',
  core_cs: 'Core CS',
};

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

function withPath(obj: any, path: (string | number)[], value: unknown): any {
  const next = clone(obj ?? {});
  let cur: any = next;
  for (let i = 0; i < path.length - 1; i += 1) {
    const key = path[i];
    if (cur[key] == null || typeof cur[key] !== 'object') {
      cur[key] = typeof path[i + 1] === 'number' ? [] : {};
    }
    cur = cur[key];
  }
  cur[path[path.length - 1]] = value;
  return next;
}

const asString = (value: unknown): string => (
  typeof value === 'string' ? value : value == null ? '' : String(value)
);

const asNumber = (value: unknown): number | '' => (
  typeof value === 'number' && Number.isFinite(value) ? value : value === '' || value == null ? '' : (Number.isFinite(Number(value)) ? Number(value) : '')
);

const asStringList = (value: unknown): string[] => (
  Array.isArray(value) ? value.map(asString) : []
);

const asObjectList = (value: unknown): Record<string, unknown>[] => (
  Array.isArray(value) ? value.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry)) as Record<string, unknown>[] : []
);

const prettyKey = (key: string) => key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const TextField: React.FC<{
  label: string;
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  type?: string;
  span2?: boolean;
}> = ({ label, value, onChange, placeholder, mono, type, span2 }) => (
  <div className={span2 ? 'sm:col-span-2' : ''}>
    <label className={LABEL}>{label}</label>
    <input
      type={type || 'text'}
      value={asString(value)}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${FIELD}${mono ? ' font-mono' : ''}`}
    />
  </div>
);

const NumberField: React.FC<{
  label: string;
  value: unknown;
  onChange: (value: number) => void;
  placeholder?: string;
}> = ({ label, value, onChange, placeholder }) => {
  const [text, setText] = useState(() => {
    const initial = asNumber(value);
    return initial === '' ? '' : String(initial);
  });

  return (
    <div>
      <label className={LABEL}>{label}</label>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          const parsed = parseFloat(next);
          onChange(Number.isFinite(parsed) ? parsed : 0);
        }}
        className={`${FIELD} font-mono`}
      />
    </div>
  );
};

const TextArea: React.FC<{
  label?: string;
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  mono?: boolean;
}> = ({ label, value, onChange, placeholder, rows = 3, mono }) => (
  <div>
    {label && <label className={LABEL}>{label}</label>}
    <textarea
      rows={rows}
      value={asString(value)}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`w-full resize-y rounded-control border border-hair bg-[#08080a] p-2.5 text-[12px] leading-relaxed text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]${mono ? ' font-mono' : ''}`}
    />
  </div>
);

const ChipList: React.FC<{
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
  placeholder?: string;
}> = ({ label, items, onChange, placeholder }) => {
  const [text, setText] = useState('');

  const commit = () => {
    const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
    if (parts.length === 0) return;
    const next = [...items];
    for (const part of parts) if (!next.includes(part)) next.push(part);
    onChange(next);
    setText('');
  };

  return (
    <div>
      <label className={LABEL}>{label}</label>
      <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-hair bg-[#08080a] p-2 transition-colors focus-within:border-hair-strong">
        {items.map((item, index) => (
          <span key={`${item}-${index}`} className="inline-flex max-w-full items-center gap-1 rounded-full border border-hair bg-[#121214] py-1 pl-2.5 pr-1.5 text-[11px] text-ink-2">
            <span className="truncate">{item}</span>
            <button
              type="button"
              aria-label={`Remove ${item}`}
              onClick={() => onChange(items.filter((_, i) => i !== index))}
              className="grid h-4 w-4 place-items-center rounded-full text-ink-4 hover:bg-[#242428] hover:text-white"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </span>
        ))}
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
            if (e.key === 'Backspace' && !text && items.length > 0) onChange(items.slice(0, -1));
          }}
          onBlur={() => { if (text.trim()) commit(); }}
          placeholder={items.length === 0 ? placeholder || 'Type and press Enter' : 'Add more…'}
          className="h-6 min-w-[120px] flex-1 bg-transparent px-1 text-[12px] text-ink placeholder:text-ink-4 outline-none"
        />
      </div>
    </div>
  );
};

function validateProfile(payload: any): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'Profile must be a JSON object.';
  if (!asString(payload.name).trim()) return 'Name is required.';
  const email = asString(payload.email).trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Email address looks invalid.';
  if (!payload.education || typeof payload.education !== 'object') return 'Education section is required.';
  if (!payload.skills || typeof payload.skills !== 'object') return 'Skills section is required.';
  const cgpa = asNumber(payload.education.cgpa);
  if (cgpa !== '' && (cgpa < 0 || cgpa > 10)) return 'CGPA must be between 0 and 10.';
  const year = asNumber(payload.education.graduation_year);
  if (year === '' || !Number.isInteger(year) || year < 1950 || year > 2100) return 'Graduation year must be a four-digit year.';
  return '';
}

export const ProfileEditor: React.FC<Props> = ({ profile, onClose, onSave }) => {
  const initialRaw = useMemo(() => JSON.stringify(profile, null, 2), [profile]);
  const [draft, setDraft] = useState<any>(() => clone(profile));
  const [tab, setTab] = useState<Tab>('basics');
  const [rawText, setRawText] = useState(initialRaw);
  const [rawError, setRawError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const serialized = JSON.stringify(draft);
  const dirty = serialized !== JSON.stringify(profile);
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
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
    if (saving) return;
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
    try {
      await onSave(payload as CandidateProfile);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.json.');
    } finally {
      setSaving(false);
    }
  };

  const education = draft.education || {};
  const preferences = draft.preferences || {};
  const skills = draft.skills || {};
  const projects = asObjectList(draft.projects);
  const experience = asObjectList(draft.experience);
  const certifications = asStringList(draft.certifications);
  const skillKeys = Object.keys(skills);
  const extraKeys = Object.keys(draft).filter((key) => !KNOWN_TOP_LEVEL.has(key));

  return (
    <div className="fixed inset-0 z-modal bg-black/75 anim-fade flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Edit candidate profile" className="w-full max-w-[760px] max-h-[92vh] flex flex-col rounded-sheet border border-hair-strong bg-panel overflow-hidden shadow-2xl">
        <div className="h-14 flex-none flex items-center gap-3 px-4 border-b border-hair">
          <div className="grid h-8 w-8 place-items-center rounded-control border border-hair text-ink-3">
            <Pencil className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-semibold text-ink">Edit profile</h3>
            <p className="text-[11px] text-ink-4 mt-0.5 font-mono truncate">
              {asString(draft.name) || 'Unnamed'} · {asString(education.branch_code) || 'CSE'} · {typeof education.cgpa === 'number' ? education.cgpa.toFixed(2) : asString(education.cgpa) || '—'} CGPA · {asString(education.graduation_year) || '—'} · profile.json
            </p>
          </div>
          <button onClick={requestClose} aria-label="Close" className="grid place-items-center h-8 w-8 rounded-control text-ink-2 hover:text-white hover:bg-[#1a1a1d]"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-none flex gap-1 overflow-x-auto border-b border-hair px-3 py-2">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => switchTab(id)}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control border px-2.5 text-[12px] ${tab === id ? 'border-hair-strong bg-[#141416] text-white' : 'border-transparent text-ink-3 hover:text-ink-2 hover:bg-card-hover'}`}
            >
              {id === 'json' && <Braces className="h-3.5 w-3.5" />}
              {label}
            </button>
          ))}
        </div>

        {(error || (tab === 'json' && rawError)) && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-control border border-[#3b1d1d] bg-[#170d0d] px-3 py-2 text-[12px] text-bad" role="alert">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" /><span className="whitespace-pre-wrap break-words">{error || rawError}</span>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          {tab === 'basics' && (
            <div className="space-y-3">
              <div className={SECTION}>Personal details</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <TextField label="Full name" value={draft.name} onChange={(v) => update(['name'], v)} placeholder="Your full name" />
                <TextField label="Email" type="email" value={draft.email} onChange={(v) => update(['email'], v)} placeholder="you@example.com" />
                <TextField label="Phone" value={draft.phone} onChange={(v) => update(['phone'], v)} placeholder="+91 …" mono />
                <TextField label="Location" value={draft.location} onChange={(v) => update(['location'], v)} placeholder="City, State, Country" />
                <TextField label="LinkedIn" value={draft.linkedin} onChange={(v) => update(['linkedin'], v)} placeholder="https://linkedin.com/in/…" />
                <TextField label="GitHub" value={draft.github} onChange={(v) => update(['github'], v)} placeholder="https://github.com/…" />
              </div>
            </div>
          )}

          {tab === 'education' && (
            <div className="space-y-3">
              <div className={SECTION}>Academic standing</div>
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
              <p className="text-[11px] text-ink-4">Eligibility checks compare these values against each drive's cutoff. Keep CGPA and backlogs current.</p>
            </div>
          )}

          {tab === 'preferences' && (
            <div className="space-y-4">
              <div className={SECTION}>Job preferences</div>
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
              <div className={SECTION}>Skill inventory</div>
              {skillKeys.map((key) => (
                <ChipList
                  key={key}
                  label={SKILL_LABELS[key] || prettyKey(key)}
                  items={asStringList(skills[key])}
                  onChange={(v) => update(['skills', key], v)}
                  placeholder={`Add ${(SKILL_LABELS[key] || prettyKey(key)).toLowerCase()}`}
                />
              ))}
              <p className="text-[11px] text-ink-4">Match scores and missing-skill lists are computed from these groups.</p>
            </div>
          )}

          {tab === 'projects' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className={SECTION}>Projects</div>
                <button type="button" className={ADD_BTN} onClick={() => update(['projects'], [...projects, { title: '', tech_stack: [], description: '' }])}>
                  <Plus className="h-3 w-3" />Add project
                </button>
              </div>
              {projects.length === 0 && <div className="rounded-card border border-dashed border-hair px-3 py-8 text-center text-[12px] text-ink-4">No projects yet.</div>}
              {projects.map((project, index) => (
                <div key={index} className="rounded-card border border-hair bg-[#070709] p-3 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="flex-1">
                      <TextField label={`Project ${index + 1} title`} value={project.title} onChange={(v) => update(['projects', index, 'title'], v)} placeholder="Project name" />
                    </div>
                    <button type="button" aria-label="Remove project" onClick={() => update(['projects'], projects.filter((_, i) => i !== index))}
                      className="mt-5 grid h-8 w-8 shrink-0 place-items-center rounded-control border border-hair text-ink-4 hover:border-[#5a2a2a] hover:text-bad">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <ChipList label="Tech stack" items={asStringList(project.tech_stack)} onChange={(v) => update(['projects', index, 'tech_stack'], v)} placeholder="Go, PostgreSQL…" />
                  <TextArea label="Description" value={project.description} onChange={(v) => update(['projects', index, 'description'], v)} placeholder="What you built and the measurable impact." rows={3} />
                </div>
              ))}
            </div>
          )}

          {tab === 'experience' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className={SECTION}>Experience</div>
                <button type="button" className={ADD_BTN} onClick={() => update(['experience'], [...experience, { role: '', company: '', duration: '', description: '' }])}>
                  <Plus className="h-3 w-3" />Add experience
                </button>
              </div>
              {experience.length === 0 && <div className="rounded-card border border-dashed border-hair px-3 py-8 text-center text-[12px] text-ink-4">No experience entries yet.</div>}
              {experience.map((entry, index) => (
                <div key={index} className="rounded-card border border-hair bg-[#070709] p-3 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <TextField label="Role" value={entry.role} onChange={(v) => update(['experience', index, 'role'], v)} placeholder="Software Engineer Intern" />
                      <TextField label="Company" value={entry.company} onChange={(v) => update(['experience', index, 'company'], v)} placeholder="Company name" />
                      <TextField label="Duration" value={entry.duration} onChange={(v) => update(['experience', index, 'duration'], v)} placeholder="May 2026 – Jun 2026" mono span2 />
                    </div>
                    <button type="button" aria-label="Remove experience" onClick={() => update(['experience'], experience.filter((_, i) => i !== index))}
                      className="mt-5 grid h-8 w-8 shrink-0 place-items-center rounded-control border border-hair text-ink-4 hover:border-[#5a2a2a] hover:text-bad">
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
              <div className={SECTION}>Certifications</div>
              <ChipList label="Certifications" items={certifications} onChange={(v) => update(['certifications'], v)} placeholder="Add a certification" />
              <div className="rounded-card border border-hair bg-[#070709] px-3 py-2.5 text-[11px] leading-relaxed text-ink-3">
                <span className="text-ink-2 inline-flex items-center gap-1"><Code2 className="h-3 w-3" />Additional fields</span>
                {extraKeys.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {extraKeys.map((key) => (
                      <span key={key} className="rounded-full border border-hair bg-[#121214] px-2 py-0.5 font-mono text-[10px] text-ink-2">{key}</span>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1">No extra top-level keys.</div>
                )}
                <div className="mt-2">Every field in <code className="font-mono text-ink-2">profile.json</code> is preserved on save. Use the JSON tab to edit anything not shown in these forms.</div>
              </div>
            </div>
          )}

          {tab === 'json' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className={SECTION}>Raw profile.json</div>
                <button
                  type="button"
                  className={ADD_BTN}
                  onClick={() => {
                    try {
                      setRawText(JSON.stringify(JSON.parse(rawText), null, 2));
                      setRawError('');
                    } catch (err) {
                      setRawError(err instanceof Error ? err.message : 'Invalid JSON.');
                    }
                  }}
                >
                  <Braces className="h-3 w-3" />Format
                </button>
              </div>
              <textarea
                value={rawText}
                onChange={(e) => { setRawText(e.target.value); setRawError(''); }}
                spellCheck={false}
                className="h-[46vh] w-full resize-none rounded-control border border-hair bg-[#08080a] p-3 font-mono text-[11px] leading-relaxed text-ink outline-none transition-colors focus:border-hair-strong"
              />
              <p className="text-[11px] text-ink-4">Edits apply when you switch tabs or save. Invalid JSON is rejected.</p>
            </div>
          )}
        </div>

        <div className="flex-none flex items-center justify-between gap-2 border-t border-hair bg-panel px-4 py-3">
          <span className="flex items-center gap-1.5 text-[11px] text-ink-4">
            <span className={`h-1.5 w-1.5 rounded-full ${hasChanges ? 'bg-warn' : 'bg-ok'}`} />
            {hasChanges ? 'Unsaved changes' : 'No changes'}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={requestClose} className="h-9 rounded-control border border-hair px-3 text-[12px] text-ink-2 hover:border-hair-strong hover:text-white">Cancel</button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || !hasChanges}
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-white/25 bg-[#ededed] px-3 text-[12px] font-semibold text-black hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pencil className="h-3.5 w-3.5" />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClose}
        title="Discard unsaved changes?"
        body="Your edits to profile.json have not been saved yet."
        confirmLabel="Discard"
        danger
        onClose={() => setConfirmClose(false)}
        onConfirm={() => { setConfirmClose(false); onClose(); }}
      />
    </div>
  );
};
