import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Globe,
  GraduationCap,
  Layers,
  Lock,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  AgentStatus,
  CandidateProfile,
  OnboardingStatus,
  ResumeMeta,
} from '../types';
import {
  deleteResume,
  fetchAgentStatus,
  streamResumeParse,
  updateTelemetryPreferences,
  uploadResume,
} from '../lib/api';
import {
  SKILL_LABELS,
  asObjectList,
  asString,
  asStringList,
  clone,
  detectMissingProfileFields,
  mergeParsedProfile,
  normalizeDraftProfile,
  prettyKey,
  validateOnboardingProfile,
  withPath,
} from '../lib/profile';
import {
  ChipList,
  FieldBadge,
  NumberField,
  PROFILE_ADD_BTN_CLASS,
  TextArea,
  TextField,
} from './profile/ProfileFormFields';
import { formatBytes } from '../lib/format';

interface OnboardingViewProps {
  existingProfile: CandidateProfile | null;
  onboardingStatus: OnboardingStatus | null;
  onSaveProfile: (profile: CandidateProfile) => Promise<void>;
  onComplete: () => void;
  onBack?: () => void;
}

type Stage = 'welcome' | 'analyzing' | 'verify';
type CheckState = 'pending' | 'active' | 'done' | 'blocked' | 'error';
type SectionKey = 'identity' | 'education' | 'preferences' | 'skills' | 'portfolio';

const DEGREE_PRESETS = [
  'B.Tech in Computer Science and Engineering',
  'B.E. in Computer Science and Engineering',
  'Integrated M.Tech in Computer Science and Engineering',
  'M.Tech',
  'MCA',
];

const JOB_TYPE_PRESETS = ['Internship', 'Full-time', 'Internship + FTE', '6-Month Internship'];

const hasValue = (val: unknown): boolean => {
  if (typeof val === 'number') return val > 0;
  if (Array.isArray(val)) return val.length > 0;
  return asString(val).trim().length > 0;
};

const collectNonEmptyPaths = (obj: any, prefix = ''): Set<string> => {
  const out = new Set<string>();
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const nested of collectNonEmptyPaths(v, path)) out.add(nested);
    } else if (hasValue(v)) {
      out.add(path);
    }
  }
  return out;
};

const StepIcon: React.FC<{ state: CheckState }> = ({ state }) => {
  if (state === 'done') {
    return (
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ok/15 text-ok">
        <Check className="h-4 w-4" />
      </span>
    );
  }
  if (state === 'active') {
    return (
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/10 text-white">
        <Loader2 className="h-4 w-4 animate-spin" />
      </span>
    );
  }
  if (state === 'blocked') {
    return (
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-warn/15 text-warn">
        <AlertCircle className="h-4 w-4" />
      </span>
    );
  }
  if (state === 'error') {
    return (
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-bad/15 text-bad">
        <AlertCircle className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span className="h-7 w-7 shrink-0 rounded-full border border-hair-strong bg-[#0c0c0e]" />
  );
};

interface CollapsibleSectionProps {
  id?: string;
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  missingCount: number;
  statusLabel?: string;
  optionalEmpty?: boolean;
  icon?: React.ReactNode;
  children: React.ReactNode;
}

const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  id,
  title,
  summary,
  open,
  onToggle,
  missingCount,
  statusLabel,
  optionalEmpty,
  icon,
  children,
}) => {
  return (
    <section
      id={id}
      className="rounded-2xl border border-hair bg-panel overflow-hidden transition-colors"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full px-5 py-4 flex items-center gap-3.5 text-left hover:bg-card-hover transition-colors"
      >
        {icon && <div className="text-ink-3 shrink-0">{icon}</div>}
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
            {title}
          </div>
          <div className="text-[13px] text-ink-3 truncate mt-0.5">{summary}</div>
        </div>

        {missingCount > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#5a2a2a] bg-[#1a0b0b] px-2.5 py-1 text-[12px] font-medium text-bad shrink-0">
            <AlertCircle className="h-3.5 w-3.5" />
            {missingCount} required
          </span>
        ) : optionalEmpty ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-hair-strong bg-[#121214] px-2.5 py-1 text-[12px] text-ink-3 shrink-0">
            {statusLabel || 'Optional · skippable'}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#163a2a] bg-[#071912] px-2.5 py-1 text-[12px] font-medium text-ok shrink-0">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {statusLabel || 'Looks good'}
          </span>
        )}

        <ChevronDown
          className={`h-4 w-4 shrink-0 text-ink-3 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="px-5 pb-5 pt-4 border-t border-hair space-y-4 anim-fade">
          {children}
        </div>
      )}
    </section>
  );
};

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  existingProfile,
  onboardingStatus,
  onSaveProfile,
  onComplete,
  onBack,
}) => {
  const [stage, setStage] = useState<Stage>('welcome');
  const [agyStatus, setAgyStatus] = useState<AgentStatus | null>(onboardingStatus?.agy ?? null);

  const [draft, setDraft] = useState<CandidateProfile>(() =>
    normalizeDraftProfile(existingProfile),
  );
  const [resumeMeta, setResumeMeta] = useState<ResumeMeta | null>(() => {
    if (existingProfile?.resume?.path) return existingProfile.resume;
    if (onboardingStatus?.resume?.exists && onboardingStatus.resume.path) {
      return {
        name: onboardingStatus.resume.name || 'resume',
        path: onboardingStatus.resume.path,
        size: onboardingStatus.resume.size || 0,
        type: onboardingStatus.resume.type || '',
        uploaded_at: onboardingStatus.resume.uploaded_at || '',
      };
    }
    return null;
  });

  const [mergeMode, setMergeMode] = useState<'merge' | 'overwrite'>(() =>
    onboardingStatus?.profile_complete ? 'merge' : 'overwrite',
  );
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);

  // Stage 2 (analyzing) states
  const [saveStep, setSaveStep] = useState<CheckState>('pending');
  const [agyStep, setAgyStep] = useState<CheckState>('pending');
  const [parseStep, setParseStep] = useState<CheckState>('pending');
  const [liveHint, setLiveHint] = useState('');
  const [analyzeError, setAnalyzeError] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);

  // Stage 3 (verify) states
  const [parsedPaths, setParsedPaths] = useState<Set<string>>(() => new Set());
  const [parseNotes, setParseNotes] = useState<string[]>([]);
  const [showCodingProfiles, setShowCodingProfiles] = useState(() => {
    const cp = existingProfile?.coding_profiles;
    return Boolean(cp && (cp.leetcode || cp.codeforces || cp.hackerrank));
  });
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    identity: true,
    education: true,
    preferences: true,
    skills: false,
    portfolio: false,
  });
  const [resumeTextPreview, setResumeTextPreview] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedSiteUrl, setCopiedSiteUrl] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const parseAbortRef = useRef<AbortController | null>(null);
  const transitionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (onboardingStatus?.agy) {
      setAgyStatus(onboardingStatus.agy);
    }
  }, [onboardingStatus]);

  useEffect(() => {
    return () => {
      parseAbortRef.current?.abort();
      if (transitionTimerRef.current) window.clearTimeout(transitionTimerRef.current);
    };
  }, []);

  // Load text preview for .txt/.md resumes
  useEffect(() => {
    if (!resumeMeta?.path) {
      setResumeTextPreview(null);
      return;
    }
    const lower = resumeMeta.name.toLowerCase();
    if (!lower.endsWith('.md') && !lower.endsWith('.txt')) {
      setResumeTextPreview(null);
      return;
    }
    const ctrl = new AbortController();
    fetch(`/api/profile/resume?path=${encodeURIComponent(resumeMeta.path)}`, { signal: ctrl.signal })
      .then((res) => (res.ok ? res.text() : null))
      .then((txt) => {
        if (txt !== null) setResumeTextPreview(txt);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [resumeMeta]);

  const update = (path: (string | number)[], value: unknown) => {
    setDraft((prev: any) => withPath(prev, path, value));
    setVerifyError('');
  };

  const missingFields = useMemo(() => detectMissingProfileFields(draft), [draft]);
  const requiredMissing = useMemo(() => missingFields.filter((m) => m.required), [missingFields]);
  const optionalMissing = useMemo(() => missingFields.filter((m) => !m.required), [missingFields]);
  const requiredSet = useMemo(() => new Set(requiredMissing.map((m) => m.path)), [requiredMissing]);
  const optionalSet = useMemo(() => new Set(optionalMissing.map((m) => m.path)), [optionalMissing]);

  const badgeFor = (path: string): FieldBadge | undefined => {
    if (requiredSet.has(path)) return 'required';
    if (optionalSet.has(path)) return 'optional';
    if (parsedPaths.has(path)) return 'parsed';
    return undefined;
  };

  const requiredByGroup = useMemo(() => {
    const counts = { identity: 0, education: 0, preferences: 0, skills: 0 };
    for (const m of requiredMissing) counts[m.group] += 1;
    return counts;
  }, [requiredMissing]);

  const openVerifyStage = (profileForInit: CandidateProfile) => {
    const missingReq = detectMissingProfileFields(profileForInit).filter((m) => m.required);
    const hasGroup = (g: 'identity' | 'education' | 'preferences' | 'skills') =>
      missingReq.some((m) => m.group === g);
    setOpenSections({
      identity: hasGroup('identity'),
      education: hasGroup('education'),
      preferences: hasGroup('preferences'),
      skills: hasGroup('skills'),
      portfolio: false,
    });
    setStage('verify');
  };

  const runAnalysisPipeline = async (targetResume: ResumeMeta) => {
    setStage('analyzing');
    setSaveStep('done');
    setAgyStep('active');
    setParseStep('pending');
    setLiveHint('Checking if Pops (agy CLI) is ready…');
    setAnalyzeError('');

    let agentCheck: AgentStatus;
    try {
      agentCheck = await fetchAgentStatus();
      setAgyStatus(agentCheck);
    } catch {
      agentCheck = { available: false, error: 'Could not verify Pops on this device.' };
      setAgyStatus(agentCheck);
    }

    if (!agentCheck.available) {
      setAgyStep('blocked');
      setParseStep('pending');
      setLiveHint('');
      return;
    }

    setAgyStep('done');
    setParseStep('active');
    setLiveHint('Reading your resume…');

    parseAbortRef.current?.abort();
    const ctrl = new AbortController();
    parseAbortRef.current = ctrl;

    let gotParsed = false;
    let streamErr = '';
    let latestDraft = draft;

    try {
      await streamResumeParse(
        {
          name: targetResume.name,
          path: targetResume.path,
          size: targetResume.size,
          type: targetResume.type,
        },
        {
          signal: ctrl.signal,
          onEvent: (event, data) => {
            if (event === 'tool') {
              setLiveHint('Scanning academics, skills, and projects…');
            } else if (event === 'text') {
              setLiveHint('Organizing your details…');
            } else if (event === 'parsed_profile' && data?.profile) {
              gotParsed = true;
              const extracted = data.profile;
              setParsedPaths(collectNonEmptyPaths(extracted));
              setParseNotes(Array.isArray(data.extraction_notes) ? data.extraction_notes : []);
              setDraft((prev) => {
                const merged = mergeParsedProfile(
                  mergeMode === 'merge' ? prev : null,
                  extracted,
                  mergeMode,
                );
                merged.resume = targetResume;
                latestDraft = merged;
                return merged;
              });
            } else if (event === 'error' && data?.message) {
              streamErr = String(data.message);
            } else if (event === 'done' && data?.status === 'error' && data?.error && !gotParsed) {
              streamErr = String(data.error);
            }
          },
        },
      );

      if (gotParsed) {
        setParseStep('done');
        setLiveHint('All set — opening review…');
        transitionTimerRef.current = window.setTimeout(() => {
          openVerifyStage(latestDraft);
        }, 650);
      } else {
        setParseStep('error');
        setAnalyzeError(streamErr || 'Could not extract structured details from this file.');
        setLiveHint('');
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setParseStep('error');
      setAnalyzeError(err instanceof Error ? err.message : 'Something went wrong while reading your resume.');
      setLiveHint('');
    } finally {
      parseAbortRef.current = null;
    }
  };

  const handleFileSelected = async (file: File | null, stayInVerify = false) => {
    if (!file || uploading) return;
    setAnalyzeError('');
    setVerifyError('');
    setUploading(true);

    if (!stayInVerify) {
      setStage('analyzing');
      setSaveStep('active');
      setAgyStep('pending');
      setParseStep('pending');
      setLiveHint('Saving your resume…');
    }

    try {
      const saved = await uploadResume(file);
      setResumeMeta(saved);
      setDraft((prev) => ({ ...prev, resume: saved }));
      setUploading(false);
      if (!stayInVerify) {
        await runAnalysisPipeline(saved);
      }
    } catch (err) {
      setUploading(false);
      const msg = err instanceof Error ? err.message : 'Failed to save resume.';
      if (stayInVerify) {
        setVerifyError(msg);
      } else {
        setSaveStep('error');
        setAnalyzeError(msg);
        setLiveHint('');
      }
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveResume = async () => {
    try {
      await deleteResume();
      setResumeMeta(null);
      setDraft((prev) => {
        const next = clone(prev);
        delete next.resume;
        return next;
      });
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Could not remove saved resume.');
    }
  };

  const handleSaveAndFinish = async () => {
    setVerifyError('');
    const err = validateOnboardingProfile(draft);
    if (err) {
      setVerifyError(err);
      const firstReq = requiredMissing[0];
      if (firstReq) jumpToSection(firstReq.group);
      return;
    }
    setSaving(true);
    try {
      const edu = draft.education || ({} as any);
      const prefs = draft.preferences || ({} as any);
      const payload: CandidateProfile = {
        ...draft,
        education: {
          ...edu,
          current_semester: typeof edu.current_semester === 'number' ? edu.current_semester : 0,
          history_of_backlogs: typeof edu.history_of_backlogs === 'number' ? edu.history_of_backlogs : 0,
        },
        preferences: {
          ...prefs,
          min_ctc_lpa: typeof prefs.min_ctc_lpa === 'number' ? prefs.min_ctc_lpa : 0,
        },
        ...(resumeMeta ? { resume: resumeMeta } : {}),
        onboarding_completed: true,
      };
      await onSaveProfile(payload);
      onComplete();
    } catch (e) {
      setVerifyError(e instanceof Error ? e.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  const toggleSection = (key: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const jumpToSection = (key: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: true }));
    window.setTimeout(() => {
      document.getElementById(`verify-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const education = draft.education || ({} as any);
  const preferences = draft.preferences || ({} as any);
  const codingProfiles = draft.coding_profiles || {};
  const skills = draft.skills || ({} as any);
  const projects = asObjectList(draft.projects);
  const experience = asObjectList(draft.experience);
  const certifications = asStringList(draft.certifications);
  const skillKeys = Object.keys(skills);
  const totalSkillsCount = skillKeys.reduce((sum, k) => sum + asStringList((skills as any)[k]).length, 0);

  const isPdfResume = Boolean(resumeMeta?.name?.toLowerCase().endsWith('.pdf'));
  const allExpanded = Object.values(openSections).every(Boolean);

  const [telemetryEnabled, setTelemetryEnabled] = useState<boolean>(
    onboardingStatus?.telemetry?.config_enabled ?? true,
  );
  const [telemetrySaving, setTelemetrySaving] = useState(false);

  useEffect(() => {
    if (onboardingStatus?.telemetry) {
      setTelemetryEnabled(onboardingStatus.telemetry.config_enabled);
    }
  }, [onboardingStatus?.telemetry]);

  const handleToggleTelemetry = async () => {
    const next = !telemetryEnabled;
    setTelemetrySaving(true);
    try {
      const updated = await updateTelemetryPreferences({ enabled: next, notice_seen: true });
      setTelemetryEnabled(updated.config_enabled);
    } finally {
      setTelemetrySaving(false);
    }
  };

  const activePort = typeof window !== 'undefined' ? window.location.port : '';
  const portSuffix = activePort && activePort !== '80' && activePort !== '443' ? `:${activePort}` : '';
  const primarySiteUrl = `http://placement.localhost${portSuffix}`;
  const fallbackSiteUrl = `http://127.0.0.1${portSuffix}`;

  return (
    <div className="h-[100dvh] w-screen bg-canvas text-ink flex flex-col overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.txt,.md"
        className="hidden"
        onChange={(e) => void handleFileSelected(e.target.files?.[0] || null, stage === 'verify')}
      />

      {/* Minimal Apple-like top bar */}
      <header className="h-14 flex-none flex items-center justify-between px-5 sm:px-8 border-b border-hair/60">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-[7px] border border-hair-strong bg-panel grid place-items-center text-ink">
            <Target className="w-4 h-4" />
          </div>
          <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink">
            PlacementOps
          </span>
        </div>

        {onBack && (
          <button
            type="button"
            onClick={() => {
              parseAbortRef.current?.abort();
              onBack();
            }}
            className="text-[13px] text-ink-3 hover:text-ink transition-colors"
          >
            Back to dashboard
          </button>
        )}
      </header>

      {/* STAGE 1: TWO-PANE WELCOME */}
      {stage === 'welcome' && (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="min-h-full max-w-[1160px] mx-auto px-6 sm:px-10 py-10 lg:py-0 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16 items-center">
            {/* Left Pane */}
            <div className="space-y-8 anim-apple-enter">
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2 rounded-full border border-hair bg-panel px-3.5 py-1.5 text-[13px] text-ink-2">
                  <Sparkles className="h-3.5 w-3.5 text-ink-2" />
                  Campus placement workspace
                </div>
                <h1 className="text-[36px] sm:text-[46px] font-semibold tracking-[-0.035em] leading-[1.08] text-ink">
                  Your placement season, organized in one place.
                </h1>
                <p className="text-[16px] leading-relaxed text-ink-2 max-w-[480px]">
                  Spend less time sorting group messages and more time preparing for the roles you want.
                </p>
              </div>

              <div className="space-y-5 max-w-[480px]">
                <div className="flex items-start gap-4">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-hair bg-panel text-ok mt-0.5">
                    <ShieldCheck className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="text-[15px] font-medium text-ink">Know where you qualify</div>
                    <p className="text-[14px] leading-relaxed text-ink-3 mt-0.5">
                      Instantly check company eligibility against your degree, CGPA, 10th/12th marks, and backlogs.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-4">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-hair bg-panel text-ink-2 mt-0.5">
                    <Layers className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="text-[15px] font-medium text-ink">Track every drive effortlessly</div>
                    <p className="text-[14px] leading-relaxed text-ink-3 mt-0.5">
                      Follow deadlines, assessments, interviews, and offers with tailored preparation checklists.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-4">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-hair bg-panel text-ink-2 mt-0.5">
                    <Lock className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="text-[15px] font-medium text-ink">Private on your computer</div>
                    <p className="text-[14px] leading-relaxed text-ink-3 mt-0.5">
                      No sign-ups or cloud uploads. Your resume and profile stay right here on your machine.
                    </p>
                    <div className="mt-2.5 flex items-center justify-between gap-3 rounded-lg border border-hair bg-panel px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-ink">Anonymous usage telemetry</div>
                        <div className="text-[11.5px] text-ink-4">
                          Feature counts, OS &amp; version only — zero profile, resume, or company data.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={telemetryEnabled}
                        disabled={telemetrySaving}
                        onClick={() => void handleToggleTelemetry()}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                          telemetryEnabled ? 'border-white/30 bg-[#e4e4e7]' : 'border-hair-strong bg-[#18181b]'
                        }`}
                        title="Toggle anonymous usage telemetry"
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                            telemetryEnabled ? 'translate-x-4 bg-black' : 'translate-x-0.5 bg-ink-3'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-4">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-hair bg-panel text-ink-2 mt-0.5">
                    <Globe className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="text-[15px] font-medium text-ink">Access anytime in your browser</div>
                    <p className="text-[14px] leading-relaxed text-ink-3">
                      Runs locally in the background. Open or bookmark this URL whenever you want to return:
                    </p>
                    <div className="flex items-center gap-2 rounded-lg border border-hair bg-panel px-3 py-2">
                      <code className="flex-1 truncate font-mono text-[12.5px] text-ink">
                        {primarySiteUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(primarySiteUrl);
                          setCopiedSiteUrl(true);
                          window.setTimeout(() => setCopiedSiteUrl(false), 1500);
                        }}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[12px] text-ink-3 hover:text-white transition-colors"
                      >
                        {copiedSiteUrl ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedSiteUrl ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <p className="text-[12px] text-ink-4">
                      Fallback address: <code className="font-mono text-ink-3">{fallbackSiteUrl}</code>
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Pane */}
            <div className="anim-apple-enter-delay-1">
              <div className="rounded-2xl border border-hair-strong bg-panel p-6 sm:p-8 shadow-2xl space-y-6">
                <div className="space-y-1.5">
                  <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">
                    Set up your profile
                  </h2>
                  <p className="text-[14px] text-ink-3 leading-relaxed">
                    Drop your resume to pre-fill your academics, skills, and projects — or start manually.
                  </p>
                </div>

                {onboardingStatus?.profile_complete && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-hair bg-[#08080a] px-3.5 py-2.5 text-[13px]">
                    <span className="text-ink-3">Existing profile found</span>
                    <div className="inline-flex rounded border border-hair bg-panel p-0.5 text-[12px]">
                      <button
                        type="button"
                        onClick={() => setMergeMode('merge')}
                        className={`rounded px-2.5 py-1 transition-colors ${mergeMode === 'merge' ? 'bg-[#1b1b1f] text-white' : 'text-ink-3 hover:text-ink'}`}
                      >
                        Fill missing
                      </button>
                      <button
                        type="button"
                        onClick={() => setMergeMode('overwrite')}
                        className={`rounded px-2.5 py-1 transition-colors ${mergeMode === 'overwrite' ? 'bg-[#1b1b1f] text-white' : 'text-ink-3 hover:text-ink'}`}
                      >
                        Replace
                      </button>
                    </div>
                  </div>
                )}

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    void handleFileSelected(e.dataTransfer.files?.[0] || null);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`group cursor-pointer rounded-xl border border-dashed px-6 py-11 text-center transition-all duration-200 ${
                    dragging
                      ? 'border-white/60 bg-[#151518] scale-[0.995]'
                      : 'border-hair-strong bg-[#08080a] hover:border-white/35 hover:bg-[#0e0e11]'
                  }`}
                >
                  <div className="mx-auto mb-3.5 grid h-12 w-12 place-items-center rounded-full border border-hair bg-panel text-ink-2 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:text-white">
                    <UploadCloud className="h-5 w-5" />
                  </div>
                  <div className="text-[16px] font-medium text-ink">
                    Upload your resume
                  </div>
                  <p className="mt-1.5 text-[13px] text-ink-3">
                    Drag and drop here, or click to choose a file
                  </p>
                  <div className="mt-3 text-[12px] text-ink-4">
                    PDF, Word (DOCX), Markdown, or TXT
                  </div>
                </div>

                {resumeMeta && (
                  <div className="flex items-center gap-3 rounded-lg border border-hair bg-[#08080a] px-4 py-3">
                    <FileText className="h-4 w-4 text-ok shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-ink">{resumeMeta.name}</div>
                      <div className="text-[12px] text-ink-4">{formatBytes(resumeMeta.size)} · Saved</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void runAnalysisPipeline(resumeMeta)}
                      className="h-8 rounded-control border border-hair-strong bg-[#151518] px-3 text-[12px] font-medium text-ink hover:text-white"
                    >
                      Analyze
                    </button>
                  </div>
                )}

                <div className="relative flex items-center py-1">
                  <div className="flex-1 border-t border-hair" />
                  <span className="px-3 text-[12px] text-ink-4">or</span>
                  <div className="flex-1 border-t border-hair" />
                </div>

                <button
                  type="button"
                  onClick={() => openVerifyStage(draft)}
                  className="w-full h-12 rounded-lg border border-hair-strong bg-[#0e0e11] px-4 text-[14px] font-medium text-ink hover:bg-[#17171b] hover:border-white/30 transition-colors flex items-center justify-center gap-2"
                >
                  Fill details manually
                  <ArrowRight className="h-4 w-4 text-ink-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 2: FULL-SCREEN ANALYSIS & AGY CHECK */}
      {stage === 'analyzing' && (
        <div className="flex-1 min-h-0 flex items-center justify-center px-6 py-10 overflow-y-auto">
          <div className="w-full max-w-[500px] space-y-8 anim-apple-scale">
            <div className="text-center space-y-3">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-hair-strong bg-panel">
                {agyStep === 'blocked' ? (
                  <AlertCircle className="h-6 w-6 text-warn" />
                ) : parseStep === 'error' || saveStep === 'error' ? (
                  <AlertCircle className="h-6 w-6 text-bad" />
                ) : parseStep === 'done' ? (
                  <CheckCircle2 className="h-6 w-6 text-ok" />
                ) : (
                  <Sparkles className="h-6 w-6 text-ink animate-pulse" />
                )}
              </div>

              <h1 className="text-[26px] font-semibold tracking-[-0.025em] text-ink">
                {agyStep === 'blocked'
                  ? 'Set up Pops (agy CLI) to auto-fill from your resume'
                  : parseStep === 'error' || saveStep === 'error'
                    ? 'Could not finish automatic setup'
                    : parseStep === 'done'
                      ? 'Resume analyzed'
                      : 'Analyzing your resume'}
              </h1>

              <p className="text-[14px] leading-relaxed text-ink-3">
                {agyStep === 'blocked'
                  ? 'Your resume is safely saved. To extract your details automatically, install the agy CLI so Pops can run and check again — or continue manually.'
                  : liveHint || 'Preparing your details for review…'}
              </p>
            </div>

            <div className="rounded-2xl border border-hair bg-panel divide-y divide-hair overflow-hidden">
              <div className="flex items-center gap-3.5 px-5 py-4">
                <StepIcon state={saveStep} />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium text-ink">Save resume for future use</div>
                  <div className="text-[12px] text-ink-4 truncate mt-0.5">
                    {resumeMeta ? `${resumeMeta.name} · ${formatBytes(resumeMeta.size)}` : 'Uploading…'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3.5 px-5 py-4">
                <StepIcon state={agyStep} />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium text-ink">Check Pops (agy CLI)</div>
                  <div className="text-[12px] text-ink-4 truncate mt-0.5">
                    {agyStep === 'done' && agyStatus?.path
                      ? `Ready (${agyStatus.path})`
                      : agyStep === 'blocked'
                        ? 'Not found on this computer'
                        : 'Looking for agy CLI…'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3.5 px-5 py-4">
                <StepIcon state={parseStep} />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium text-ink">Extract profile &amp; check missing info</div>
                  <div className="text-[12px] text-ink-4 truncate mt-0.5">
                    {parseStep === 'done'
                      ? 'Education, skills, and projects extracted'
                      : parseStep === 'active'
                        ? liveHint || 'Reading resume…'
                        : parseStep === 'error'
                          ? 'Extraction stopped'
                          : 'Waiting for Pops'}
                  </div>
                </div>
              </div>
            </div>

            {agyStep === 'blocked' && (
              <div className="rounded-2xl border border-[#4a3512] bg-[#140e05] p-5 space-y-4 anim-apple-enter">
                <div className="space-y-1.5">
                  <div className="text-[14px] font-medium text-ink">How to set up Pops</div>
                  <p className="text-[13px] leading-relaxed text-ink-3">
                    Install the Antigravity CLI (<code className="font-mono text-ink-2">agy</code>) so it is available in your terminal <code className="font-mono text-ink-2">PATH</code> or <code className="font-mono text-ink-2">~/.local/bin/agy</code>, then verify it:
                  </p>
                </div>

                <div className="flex items-center gap-2 rounded-lg border border-hair bg-[#08080a] px-3.5 py-2.5">
                  <code className="flex-1 font-mono text-[12px] text-ink-2 truncate">
                    which agy &amp;&amp; agy --version
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText('which agy && agy --version');
                      setCopiedCmd(true);
                      window.setTimeout(() => setCopiedCmd(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] text-ink-3 hover:text-white"
                  >
                    {copiedCmd ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedCmd ? 'Copied' : 'Copy'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => resumeMeta && void runAnalysisPipeline(resumeMeta)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/25 bg-[#ededed] px-4 text-[13px] font-semibold text-black hover:bg-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Check again
                  </button>
                  <button
                    type="button"
                    onClick={() => openVerifyStage(draft)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-hair-strong bg-panel px-4 text-[13px] font-medium text-ink hover:text-white"
                  >
                    Continue manually
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {(parseStep === 'error' || saveStep === 'error') && (
              <div className="rounded-2xl border border-[#3b1d1d] bg-[#170d0d] p-5 space-y-3">
                <div className="text-[13px] text-bad">{analyzeError}</div>
                <div className="flex flex-wrap items-center gap-2">
                  {resumeMeta && (
                    <button
                      type="button"
                      onClick={() => void runAnalysisPipeline(resumeMeta)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/25 bg-[#ededed] px-4 text-[13px] font-semibold text-black hover:bg-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Try again
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openVerifyStage(draft)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-hair-strong bg-panel px-4 text-[13px] font-medium text-ink hover:text-white"
                  >
                    Fill manually instead
                  </button>
                  <button
                    type="button"
                    onClick={() => setStage('welcome')}
                    className="h-10 px-3 text-[13px] text-ink-3 hover:text-ink"
                  >
                    Back
                  </button>
                </div>
              </div>
            )}

            {parseStep === 'active' && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    parseAbortRef.current?.abort();
                    openVerifyStage(draft);
                  }}
                  className="text-[13px] text-ink-3 hover:text-ink transition-colors"
                >
                  Skip analysis and fill manually
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STAGE 3: FULL-SCREEN SPLIT VERIFICATION (LEFT SECTIONS + RIGHT RESUME VIEWER) */}
      {stage === 'verify' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden anim-apple-enter">
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(380px,44%)] overflow-hidden">
            {/* LEFT PANE: Collapsible sections */}
            <div className="min-h-0 overflow-y-auto px-5 sm:px-8 py-7">
              <div className="max-w-[760px] mx-auto space-y-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h1 className="text-[28px] font-semibold tracking-[-0.025em] text-ink">
                      Verify your details
                    </h1>
                    <p className="text-[14px] text-ink-3 mt-1">
                      Sections marked <span className="text-ok">Looks good</span> are ready — open any section below to review or edit.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !allExpanded;
                      setOpenSections({
                        identity: next,
                        education: next,
                        preferences: next,
                        skills: next,
                        portfolio: next,
                      });
                    }}
                    className="text-[13px] text-ink-3 hover:text-ink transition-colors"
                  >
                    {allExpanded ? 'Collapse all' : 'Expand all'}
                  </button>
                </div>

                {verifyError && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#3b1d1d] bg-[#170d0d] px-4 py-3 text-[13px] text-bad" role="alert">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{verifyError}</span>
                  </div>
                )}

                {/* Required & optional missing fields banner */}
                {requiredMissing.length > 0 && (
                  <div className="rounded-2xl border border-[#5a2a2a] bg-[#160b0b] p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-[14px] font-medium text-ink">
                      <AlertCircle className="h-4 w-4 text-bad shrink-0" />
                      <span>{requiredMissing.length} required {requiredMissing.length === 1 ? 'detail' : 'details'} needed before continuing</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {requiredMissing.map((m) => (
                        <button
                          key={m.path}
                          type="button"
                          onClick={() => jumpToSection(m.group)}
                          className="rounded-md border border-[#5a2a2a] bg-[#0e0606] px-2.5 py-1 text-[12px] text-bad hover:border-bad"
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                    {optionalMissing.length > 0 && (
                      <div className="pt-1 text-[12px] text-ink-4">
                        Optional (can skip): {optionalMissing.map((m) => m.label).join(', ')}
                      </div>
                    )}
                    {parseNotes.length > 0 && (
                      <ul className="pt-1 text-[12px] text-ink-4 list-disc pl-4 space-y-0.5">
                        {parseNotes.map((n, i) => <li key={i}>{n}</li>)}
                      </ul>
                    )}
                  </div>
                )}

                {/* 1. Basics & Links */}
                <CollapsibleSection
                  id="verify-identity"
                  title="Basics & links"
                  summary={
                    [asString(draft.name), asString(draft.email), asString(draft.linkedin) ? 'LinkedIn' : '', asString(draft.github) ? 'GitHub' : '']
                      .filter(Boolean)
                      .join(' · ') || 'Name, email, LinkedIn, GitHub, portfolio'
                  }
                  open={openSections.identity}
                  onToggle={() => toggleSection('identity')}
                  missingCount={requiredByGroup.identity}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <TextField comfortable label="Full name *" value={draft.name} onChange={(v) => update(['name'], v)} placeholder="Your full name" badge={badgeFor('name')} />
                    <TextField comfortable label="Email *" type="email" value={draft.email} onChange={(v) => update(['email'], v)} placeholder="you@example.com" badge={badgeFor('email')} />
                    <TextField comfortable label="Phone" value={draft.phone} onChange={(v) => update(['phone'], v)} placeholder="+91 9876543210" mono badge={badgeFor('phone')} />
                    <TextField comfortable label="Location" value={draft.location} onChange={(v) => update(['location'], v)} placeholder="Bengaluru, India" badge={badgeFor('location')} />
                    <TextField comfortable label="LinkedIn" value={draft.linkedin} onChange={(v) => update(['linkedin'], v)} placeholder="https://linkedin.com/in/your-handle" badge={badgeFor('linkedin')} />
                    <TextField comfortable label="GitHub" value={draft.github} onChange={(v) => update(['github'], v)} placeholder="https://github.com/your-handle" badge={badgeFor('github')} />
                    <TextField comfortable label="Portfolio / website" value={draft.portfolio} onChange={(v) => update(['portfolio'], v)} placeholder="https://yourname.dev" span2 badge={badgeFor('portfolio')} />
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowCodingProfiles((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-[13px] text-ink-3 hover:text-ink"
                    >
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showCodingProfiles ? 'rotate-180' : ''}`} />
                      Coding profiles (LeetCode, Codeforces, HackerRank)
                    </button>
                    {showCodingProfiles && (
                      <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                        <TextField comfortable label="LeetCode" value={codingProfiles.leetcode} onChange={(v) => update(['coding_profiles', 'leetcode'], v)} placeholder="https://leetcode.com/u/…" />
                        <TextField comfortable label="Codeforces" value={codingProfiles.codeforces} onChange={(v) => update(['coding_profiles', 'codeforces'], v)} placeholder="https://codeforces.com/profile/…" />
                        <TextField comfortable label="HackerRank" value={codingProfiles.hackerrank} onChange={(v) => update(['coding_profiles', 'hackerrank'], v)} placeholder="https://hackerrank.com/…" />
                      </div>
                    )}
                  </div>
                </CollapsibleSection>

                {/* 2. Academic Standing */}
                <CollapsibleSection
                  id="verify-education"
                  title="Academic standing"
                  icon={<GraduationCap className="h-4.5 w-4.5" />}
                  summary={
                    [
                      asString(education.branch_code) || asString(education.branch),
                      typeof education.cgpa === 'number' && education.cgpa > 0 ? `${education.cgpa.toFixed(2)} CGPA` : '',
                      education.graduation_year ? `Batch ${education.graduation_year}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'College, degree, CGPA, 10th/12th marks, backlogs'
                  }
                  open={openSections.education}
                  onToggle={() => toggleSection('education')}
                  missingCount={requiredByGroup.education}
                >
                  <p className="text-[13px] text-ink-3">
                    Used to check company cutoffs for degree, CGPA, 10th/12th marks, and backlogs.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <TextField comfortable label="College / University *" value={education.college} onChange={(v) => update(['education', 'college'], v)} placeholder="Your college name" span2 badge={badgeFor('education.college')} />
                    <div className="sm:col-span-2 space-y-2">
                      <TextField comfortable label="Degree *" value={education.degree} onChange={(v) => update(['education', 'degree'], v)} placeholder="e.g. B.Tech in Computer Science and Engineering" badge={badgeFor('education.degree')} />
                      <div className="flex flex-wrap gap-1.5">
                        {DEGREE_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => update(['education', 'degree'], preset)}
                            className="rounded-md border border-hair bg-[#08080a] px-2.5 py-1 text-[11px] text-ink-3 hover:border-hair-strong hover:text-white"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                    <TextField comfortable label="Branch *" value={education.branch} onChange={(v) => update(['education', 'branch'], v)} placeholder="Computer Science and Engineering" badge={badgeFor('education.branch')} />
                    <TextField comfortable label="Branch code *" value={education.branch_code} onChange={(v) => update(['education', 'branch_code'], v)} placeholder="CSE" mono badge={badgeFor('education.branch_code')} />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    <NumberField comfortable allowEmpty label="CGPA (0–10) *" value={education.cgpa} onChange={(v) => update(['education', 'cgpa'], v)} placeholder="8.2" badge={badgeFor('education.cgpa')} />
                    <NumberField comfortable allowEmpty label="Graduation year *" value={education.graduation_year} onChange={(v) => update(['education', 'graduation_year'], v)} placeholder="2027" badge={badgeFor('education.graduation_year')} />
                    <NumberField comfortable allowEmpty label="10th % *" value={education.tenth_percentage} onChange={(v) => update(['education', 'tenth_percentage'], v)} placeholder="92" badge={badgeFor('education.tenth_percentage')} />
                    <NumberField comfortable allowEmpty label="12th % *" value={education.twelfth_percentage} onChange={(v) => update(['education', 'twelfth_percentage'], v)} placeholder="90" badge={badgeFor('education.twelfth_percentage')} />
                    <NumberField comfortable allowEmpty label="Active backlogs *" value={education.active_backlogs} onChange={(v) => update(['education', 'active_backlogs'], v)} placeholder="0" badge={badgeFor('education.active_backlogs')} />
                    <NumberField comfortable allowEmpty label="Backlog history" value={education.history_of_backlogs} onChange={(v) => update(['education', 'history_of_backlogs'], v)} placeholder="0" badge="optional" />
                    <NumberField comfortable allowEmpty label="Current semester" value={education.current_semester} onChange={(v) => update(['education', 'current_semester'], v)} placeholder="7" badge="optional" />
                  </div>
                </CollapsibleSection>

                {/* 3. Role Preferences */}
                <CollapsibleSection
                  id="verify-preferences"
                  title="Role preferences"
                  summary={
                    asStringList(preferences.target_roles).slice(0, 3).join(', ') ||
                    'Target roles, locations, job types, minimum CTC'
                  }
                  open={openSections.preferences}
                  onToggle={() => toggleSection('preferences')}
                  missingCount={requiredByGroup.preferences}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <NumberField comfortable allowEmpty label="Minimum CTC (LPA)" value={preferences.min_ctc_lpa} onChange={(v) => update(['preferences', 'min_ctc_lpa'], v)} placeholder="6" badge="optional" />
                  </div>
                  <ChipList comfortable label="Target roles *" items={asStringList(preferences.target_roles)} onChange={(v) => update(['preferences', 'target_roles'], v)} placeholder="SDE Intern, Backend Engineer…" badge={badgeFor('preferences.target_roles')} />
                  <ChipList comfortable label="Preferred locations" items={asStringList(preferences.preferred_locations)} onChange={(v) => update(['preferences', 'preferred_locations'], v)} placeholder="Bengaluru, Hyderabad, Remote…" badge={badgeFor('preferences.preferred_locations')} />
                  <div className="space-y-2">
                    <ChipList comfortable label="Job types *" items={asStringList(preferences.job_types)} onChange={(v) => update(['preferences', 'job_types'], v)} placeholder="Internship, Full-time…" badge={badgeFor('preferences.job_types')} />
                    <div className="flex flex-wrap gap-1.5">
                      {JOB_TYPE_PRESETS.map((jt) => {
                        const cur = asStringList(preferences.job_types);
                        if (cur.includes(jt)) return null;
                        return (
                          <button
                            key={jt}
                            type="button"
                            onClick={() => update(['preferences', 'job_types'], [...cur, jt])}
                            className="rounded-md border border-hair bg-[#08080a] px-2.5 py-1 text-[11px] text-ink-3 hover:border-hair-strong hover:text-white"
                          >
                            + {jt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </CollapsibleSection>

                {/* 4. Skills & Certifications */}
                <CollapsibleSection
                  id="verify-skills"
                  title="Skills & certifications"
                  summary={`${totalSkillsCount} skills · ${certifications.length} certifications`}
                  open={openSections.skills}
                  onToggle={() => toggleSection('skills')}
                  missingCount={totalSkillsCount === 0 ? 1 : 0}
                  statusLabel={totalSkillsCount > 0 ? `${totalSkillsCount} skills` : undefined}
                >
                  <div className="space-y-4">
                    {skillKeys.map((key) => (
                      <ChipList
                        comfortable
                        key={key}
                        label={SKILL_LABELS[key] || prettyKey(key)}
                        items={asStringList((skills as any)[key])}
                        onChange={(v) => update(['skills', key], v)}
                        placeholder={`Add ${(SKILL_LABELS[key] || prettyKey(key)).toLowerCase()}`}
                      />
                    ))}
                    <ChipList comfortable label="Certifications" items={certifications} onChange={(v) => update(['certifications'], v)} placeholder="Add certification…" />
                  </div>
                </CollapsibleSection>

                {/* 5. Projects & Experience */}
                <CollapsibleSection
                  id="verify-portfolio"
                  title="Projects & experience"
                  summary={`${projects.length} ${projects.length === 1 ? 'project' : 'projects'} · ${experience.length} experience`}
                  open={openSections.portfolio}
                  onToggle={() => toggleSection('portfolio')}
                  missingCount={0}
                  optionalEmpty={projects.length === 0 && experience.length === 0}
                  statusLabel={
                    projects.length === 0 && experience.length === 0
                      ? 'Optional · 0 added'
                      : 'Looks good'
                  }
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-[14px] font-medium text-ink">Projects</div>
                      <button
                        type="button"
                        className={PROFILE_ADD_BTN_CLASS}
                        onClick={() => update(['projects'], [...projects, { title: '', tech_stack: [], description: '' }])}
                      >
                        <Plus className="h-3.5 w-3.5" />Add project
                      </button>
                    </div>
                    {projects.length === 0 && (
                      <div className="rounded-lg border border-dashed border-hair px-3 py-4 text-center text-[13px] text-ink-4">
                        No projects added yet.
                      </div>
                    )}
                    {projects.map((project, index) => (
                      <div key={index} className="rounded-xl border border-hair bg-[#070709] p-4 space-y-3">
                        <div className="flex items-start gap-3">
                          <div className="flex-1">
                            <TextField comfortable label={`Project ${index + 1}`} value={project.title} onChange={(v) => update(['projects', index, 'title'], v)} placeholder="Project name" />
                          </div>
                          <button
                            type="button"
                            aria-label="Remove project"
                            onClick={() => update(['projects'], projects.filter((_, i) => i !== index))}
                            className="mt-6 grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-hair text-ink-4 hover:border-[#5a2a2a] hover:text-bad"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <ChipList comfortable label="Tech stack" items={asStringList(project.tech_stack)} onChange={(v) => update(['projects', index, 'tech_stack'], v)} placeholder="Go, React…" />
                        <TextArea comfortable label="Summary" value={project.description} onChange={(v) => update(['projects', index, 'description'], v)} rows={2} />
                      </div>
                    ))}
                  </div>

                  <div className="pt-4 border-t border-hair space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-[14px] font-medium text-ink">Experience</div>
                      <button
                        type="button"
                        className={PROFILE_ADD_BTN_CLASS}
                        onClick={() => update(['experience'], [...experience, { role: '', company: '', duration: '', description: '' }])}
                      >
                        <Plus className="h-3.5 w-3.5" />Add experience
                      </button>
                    </div>
                    {experience.length === 0 && (
                      <div className="rounded-lg border border-dashed border-hair px-3 py-4 text-center text-[13px] text-ink-4">
                        No experience entries yet.
                      </div>
                    )}
                    {experience.map((entry, index) => (
                      <div key={index} className="rounded-xl border border-hair bg-[#070709] p-4 space-y-3">
                        <div className="flex items-start gap-3">
                          <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <TextField comfortable label="Role" value={entry.role} onChange={(v) => update(['experience', index, 'role'], v)} placeholder="Software Engineer Intern" />
                            <TextField comfortable label="Company" value={entry.company} onChange={(v) => update(['experience', index, 'company'], v)} placeholder="Company name" />
                            <TextField comfortable label="Duration" value={entry.duration} onChange={(v) => update(['experience', index, 'duration'], v)} placeholder="May 2026 – Jun 2026" mono span2 />
                          </div>
                          <button
                            type="button"
                            aria-label="Remove experience"
                            onClick={() => update(['experience'], experience.filter((_, i) => i !== index))}
                            className="mt-6 grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-hair text-ink-4 hover:border-[#5a2a2a] hover:text-bad"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <TextArea comfortable label="Summary" value={entry.description} onChange={(v) => update(['experience', index, 'description'], v)} rows={2} />
                      </div>
                    ))}
                  </div>
                </CollapsibleSection>
              </div>
            </div>

            {/* RIGHT PANE: Side-by-side Resume Preview */}
            <aside className="border-t lg:border-t-0 lg:border-l border-hair bg-[#070709] flex flex-col min-h-[340px] lg:min-h-0 overflow-hidden">
              <div className="h-12 flex-none flex items-center gap-2.5 px-4 border-b border-hair bg-panel">
                <FileText className="h-4 w-4 text-ink-3 shrink-0" />
                <span className="text-[13px] font-medium text-ink truncate flex-1">
                  {resumeMeta ? resumeMeta.name : 'Resume preview'}
                </span>
                {resumeMeta && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="h-7 rounded-control border border-hair px-2.5 text-[12px] text-ink-2 hover:border-hair-strong hover:text-white disabled:opacity-40"
                    >
                      {uploading ? 'Uploading…' : 'Replace'}
                    </button>
                    <a
                      href={`/api/profile/resume?download=1&path=${encodeURIComponent(resumeMeta.path)}`}
                      className="inline-flex h-7 items-center gap-1 rounded-control border border-hair px-2.5 text-[12px] text-ink-2 hover:border-hair-strong hover:text-white"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleRemoveResume()}
                      aria-label="Remove resume"
                      className="grid h-7 w-7 place-items-center rounded-control border border-hair text-ink-4 hover:border-[#5a2a2a] hover:text-bad"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {resumeMeta ? (
                  isPdfResume ? (
                    <iframe
                      title="Saved resume preview"
                      src={`/api/profile/resume?path=${encodeURIComponent(resumeMeta.path)}`}
                      className="w-full h-full border-0 bg-[#141416]"
                    />
                  ) : resumeTextPreview !== null ? (
                    <pre className="flex-1 overflow-auto p-5 font-mono text-[13px] leading-relaxed text-ink-2 whitespace-pre-wrap">
                      {resumeTextPreview}
                    </pre>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                      <FileText className="h-10 w-10 text-ink-3" />
                      <div className="text-[15px] font-medium text-ink">{resumeMeta.name}</div>
                      <p className="text-[13px] text-ink-3 max-w-[300px]">
                        Saved ({formatBytes(resumeMeta.size)}). Inline preview is available for PDF, Markdown, and text files.
                      </p>
                      <a
                        href={`/api/profile/resume?download=1&path=${encodeURIComponent(resumeMeta.path)}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-hair-strong bg-panel px-4 text-[13px] font-medium text-ink hover:text-white"
                      >
                        <Download className="h-4 w-4" />
                        Download file
                      </a>
                    </div>
                  )
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      className="w-full max-w-[340px] cursor-pointer rounded-2xl border border-dashed border-hair-strong bg-panel px-6 py-10 hover:border-white/35 transition-colors space-y-2.5"
                    >
                      <UploadCloud className="h-7 w-7 text-ink-3 mx-auto" />
                      <div className="text-[15px] font-medium text-ink">Attach your resume</div>
                      <p className="text-[13px] text-ink-3">
                        Save your PDF, Word, or Markdown resume here so you can compare while filling details.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </div>

          {/* Sticky bottom confirmation bar */}
          <div className="flex-none border-t border-hair bg-panel px-5 sm:px-8 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setStage('welcome')}
                disabled={saving}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-hair px-4 text-[13px] text-ink-2 hover:border-hair-strong hover:text-white disabled:opacity-40"
              >
                <ArrowLeft className="h-4 w-4" />
                Start over
              </button>

              <div className="flex items-center gap-3 ml-auto">
                {requiredMissing.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => jumpToSection(requiredMissing[0].group)}
                    className="text-[13px] text-bad hover:underline"
                  >
                    {requiredMissing.length} required {requiredMissing.length === 1 ? 'field' : 'fields'} missing
                  </button>
                ) : (
                  <span className="hidden sm:inline text-[13px] text-ok">
                    All required details filled
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleSaveAndFinish()}
                  disabled={saving || requiredMissing.length > 0}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/25 bg-[#ededed] px-5 text-[14px] font-semibold text-black hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {saving ? 'Saving…' : 'Confirm & continue'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
