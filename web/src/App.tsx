import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Placement, PlacementMetrics, CandidateProfile, PlacementStatus, UploadedFile, OnboardingStatus, AppVersionStatus, PrepStatus,
} from './types';
import { TodayView } from './components/TodayView';
import { KanbanBoard } from './components/KanbanBoard';
import { TableView } from './components/TableView';
import { AnalyticsView } from './components/AnalyticsView';
import { PlacementDetail } from './components/PlacementDetail';
import { AddPlacementModal } from './components/AddPlacementModal';
import { ProfileEditor } from './components/ProfileEditor';
import { OnboardingView } from './components/OnboardingView';
import { ResumeEditorView } from './components/ResumeEditorView';
import { MockInterviewView } from './components/MockInterviewView';
import { SoftSkillsView } from './components/practice/SoftSkillsView';
import { CodingLabView } from './components/codinglab/CodingLabView';
import { PrepMCQView } from './components/prep/PrepMCQView';
import { PrepCodingView } from './components/prep/PrepCodingView';
import { PrepCoursesView } from './components/prep/PrepCoursesView';
import { PrepCompanyView } from './components/prep/PrepCompanyView';
import { AgentDrawer, AgentRequest } from './components/AgentDrawer';
import {
  Banner, BottomSheet, Button, ConfirmDialog, EmptyState, InlineActionError, Kbd, Modal, ShortcutsModal, STAGE_LABELS, ToastProvider, useToast, VERDICT_META,
} from './ui';
import { useHashRoute, applyFilters, ViewId } from './lib/useFilters';
import { applyVersionUpdate, fetchOnboardingStatus, fetchPrepStatus, fetchVersionStatus, quitServer, sendTelemetryPing, setPlacementArchived, updateTelemetryPreferences } from './lib/api';
import {
  Kanban, Table2, BarChart3, Plus, RefreshCw, Sparkles,
  Target, Search, X, Pencil, Compass, FileCode2, Mic, GraduationCap,
  Inbox, MoreHorizontal, Keyboard, ArrowRight, Power, Download, Loader2, PanelLeftClose, PanelLeftOpen,
  CheckSquare, Code2, BookOpen, Building2,
} from 'lucide-react';

interface NavItem {
  id: ViewId;
  label: string;
  shortLabel?: string;
  Icon: typeof Kanban;
  group: 'tracker' | 'studio' | 'prep';
}

const NAV: NavItem[] = [
  { id: 'today', label: 'Today', Icon: Inbox, group: 'tracker' },
  { id: 'pipeline', label: 'Pipeline', Icon: Kanban, group: 'tracker' },
  { id: 'table', label: 'Table', Icon: Table2, group: 'tracker' },
  { id: 'insights', label: 'Insights', Icon: BarChart3, group: 'tracker' },
  { id: 'resumes', label: 'Resume Studio', shortLabel: 'Resumes', Icon: FileCode2, group: 'studio' },
  { id: 'mock-interview', label: 'Mock Interview', shortLabel: 'Interview', Icon: Mic, group: 'studio' },
  { id: 'soft-skills', label: 'Soft Skills', shortLabel: 'Skills', Icon: GraduationCap, group: 'studio' },
  { id: 'coding-lab', label: 'Coding Lab', shortLabel: 'Lab', Icon: Code2, group: 'studio' },
  { id: 'prep-mcq', label: 'OA & MCQs', shortLabel: 'MCQs', Icon: CheckSquare, group: 'prep' },
  { id: 'prep-coding', label: 'Coding & SQL', shortLabel: 'Code', Icon: Code2, group: 'prep' },
  { id: 'prep-courses', label: 'Courses', shortLabel: 'Courses', Icon: BookOpen, group: 'prep' },
  { id: 'prep-companies', label: 'Company Prep', shortLabel: 'Companies', Icon: Building2, group: 'prep' },
];

type PaletteItem = {
  id: string;
  group: 'Actions' | 'Navigation' | 'Drives';
  label: string;
  meta?: string;
  dot?: string;
  keys?: string[];
  run: () => void;
};

function AppInner() {
  const route = useHashRoute();
  const { push } = useToast();

  const [placements, setPlacements] = useState<Placement[]>([]);
  const [metrics, setMetrics] = useState<PlacementMetrics>({
    total_drives: 0, eligible_count: 0, applied_count: 0, oa_count: 0,
    interview_count: 0, offer_count: 0, rejected_count: 0, avg_ctc: 0, max_ctc: 0, top_skills: [],
  });
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatus | null>(null);
  const [prepStatus, setPrepStatus] = useState<PrepStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);
  const [health, setHealth] = useState<{ ok: boolean; message: string }>({ ok: true, message: 'checking…' });
  const [versionInfo, setVersionInfo] = useState<AppVersionStatus | null>(null);
  const [versionChecking, setVersionChecking] = useState(false);
  const [versionUpdating, setVersionUpdating] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; body: string; onConfirm: () => void } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQ, setPaletteQ] = useState('');
  const [paletteIdx, setPaletteIdx] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [telemetrySavingChoice, setTelemetrySavingChoice] = useState<boolean | null>(null);
  const [telemetryError, setTelemetryError] = useState('');
  const [quitOpen, setQuitOpen] = useState(false);
  const [quitPaused, setQuitPaused] = useState(true);
  const [quitting, setQuitting] = useState(false);
  const [quitError, setQuitError] = useState('');
  const [quitDone, setQuitDone] = useState(false);
  const [quitStoppedPaused, setQuitStoppedPaused] = useState(true);
  const [codingLabActive, setCodingLabActive] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('placementops.sidebarCollapsed') === '1';
    } catch {
      return false;
    }
  });
  const didAutoRouteRef = useRef(false);
  const paletteListRef = useRef<HTMLDivElement | null>(null);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => applyFilters(placements, route.filters), [placements, route.filters]);
  const activePlacements = useMemo(() => placements.filter((p) => !p.archived), [placements]);
  const activeFiltered = useMemo(() => filtered.filter((p) => !p.archived), [filtered]);
  const selectedPlacement = useMemo(() => {
    if (!route.driveId) return null;
    return placements.find((p) => p.id === route.driveId) || null;
  }, [placements, route.driveId]);

  const urgentCount = useMemo(() => {
    const now = Date.now();
    const twoDays = 2 * 86_400_000;
    return placements.filter((p) => {
      if (p.archived) return false;
      if (p.status === 'Offer' || p.status === 'Rejected') return false;
      if (!p.deadline?.trim()) return false;
      const t = Date.parse(p.deadline.trim().replace(' ', 'T'));
      if (Number.isNaN(t)) return false;
      if (p.status === 'Discovered' && t < now) return true;
      return t >= now && t <= now + twoDays;
    }).length;
  }, [placements]);

  const fetchData = useCallback(async (quiet = false) => {
    if (!quiet) setIsLoading(true);
    try {
      const [placementsRes, metricsRes, profileRes, healthRes, onboardingRes, prepRes] = await Promise.all([
        fetch('/api/placements'),
        fetch('/api/metrics'),
        fetch('/api/profile'),
        fetch('/api/health').catch(() => null),
        fetchOnboardingStatus().catch(() => null),
        fetchPrepStatus().catch(() => null),
      ]);
      if (prepRes) setPrepStatus(prepRes);

      if (placementsRes.ok) setPlacements((await placementsRes.json()) || []);
      if (metricsRes.ok) setMetrics(await metricsRes.json());
      if (profileRes.ok) {
        const data = await profileRes.json();
        if (data && data.education) setProfile(data);
        else setProfile(null);
      }
      if (onboardingRes) {
        setOnboardingStatus(onboardingRes);
        if (!didAutoRouteRef.current) {
          didAutoRouteRef.current = true;
          const needsSetup = !onboardingRes.profile_exists || !onboardingRes.profile_complete;
          if (needsSetup) {
            route.navigate('onboarding', undefined, { replace: true });
          }
        }
      }
      if (healthRes && healthRes.ok) {
        const h = await healthRes.json();
        setHealth({ ok: true, message: h.db_ok ? `db ok · ${h.placements_count ?? 0}` : 'db issue' });
        if (typeof h.version === 'string' && h.version) {
          setVersionInfo((prev) => prev || { current_version: h.version, update_available: false, is_dev: h.version === 'dev' });
        }
      } else {
        setHealth(metricsRes.ok ? { ok: true, message: 'connected' } : { ok: false, message: 'offline' });
      }
    } catch (err) {
      console.error('Failed to fetch data:', err);
      setHealth({ ok: false, message: 'unreachable' });
      if (!quiet) push('Could not reach the local server.', 'error');
    } finally {
      if (!quiet) setIsLoading(false);
    }
  }, [push]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const checkVersion = useCallback(async (refresh = false) => {
    setVersionChecking(true);
    try {
      const next = await fetchVersionStatus(refresh);
      setVersionInfo(next);
      if (refresh) {
        if (next.update_available && next.latest_version) {
          push(`Update available: ${next.current_version} → ${next.latest_version}`, 'info');
        } else if (next.error) {
          push(`Version ${next.current_version} (release check unavailable)`, 'info');
        } else if (next.is_dev) {
          push(next.latest_version ? `Dev build (latest release ${next.latest_version})` : 'Running dev build', 'info');
        } else {
          push(`Up to date (${next.current_version})`, 'success');
        }
      }
    } catch {
      // Non-fatal: keep baseline version from /api/health if available.
    } finally {
      setVersionChecking(false);
    }
  }, [push]);

  useEffect(() => {
    void checkVersion(false);
  }, [checkVersion]);

  const waitForRestartAndReload = useCallback(async (targetVersion?: string) => {
    const deadline = Date.now() + 25_000;
    await new Promise((r) => setTimeout(r, 500));
    while (Date.now() < deadline) {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok) {
          push(
            targetVersion ? `Updated to ${targetVersion}. Reloading…` : 'Update installed. Reloading…',
            'success',
          );
          window.location.reload();
          return;
        }
      } catch {
        // Server is still restarting.
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    setVersionUpdating(false);
    push('Update installed. Reload the page once PlacementOps finishes restarting.', 'info');
  }, [push]);

  const handleSelfUpdate = useCallback(async () => {
    if (versionUpdating) return;
    setVersionUpdating(true);
    const target = versionInfo?.latest_version;
    push(target ? `Updating PlacementOps to ${target}…` : 'Updating PlacementOps…', 'info');
    try {
      const res = await applyVersionUpdate();
      if (res.installed) {
        if (res.restarting) {
          await waitForRestartAndReload(res.latest_version || target);
          return;
        }
        push(`Updated to ${res.latest_version || target || 'latest version'}.`, 'success');
        await checkVersion(true);
        setVersionUpdating(false);
        return;
      }
      if (res.skipped) {
        push(`Update skipped: ${res.skipped}`, 'info');
      } else {
        push(`Already up to date (${res.current_version}).`, 'success');
      }
      await checkVersion(true);
      setVersionUpdating(false);
    } catch (err) {
      setVersionUpdating(false);
      push(err instanceof Error ? err.message : 'Could not update PlacementOps.', 'error');
    }
  }, [versionUpdating, versionInfo?.latest_version, push, waitForRestartAndReload, checkVersion]);

  // Coarse active-time tracker (sent only to local Go server; respects opt-out)
  const telemetryEnabled = onboardingStatus?.telemetry?.enabled !== false;
  const activeViewKey = assistantOpen ? 'agent_drawer' : route.view;
  const activeViewRef = useRef(activeViewKey);
  const activeSecRef = useRef(0);
  const lastActivityRef = useRef(Date.now());

  useEffect(() => {
    const prevView = activeViewRef.current;
    if (prevView !== activeViewKey && activeSecRef.current > 0 && telemetryEnabled) {
      sendTelemetryPing(prevView, activeSecRef.current);
      activeSecRef.current = 0;
    }
    activeViewRef.current = activeViewKey;
  }, [activeViewKey, telemetryEnabled]);

  useEffect(() => {
    if (!telemetryEnabled) {
      activeSecRef.current = 0;
      return;
    }
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const flushActive = () => {
      if (activeSecRef.current > 0) {
        sendTelemetryPing(activeViewRef.current, activeSecRef.current);
        activeSecRef.current = 0;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushActive();
      else markActive();
    };

    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });
    window.addEventListener('scroll', markActive, { passive: true });
    window.addEventListener('pagehide', flushActive);
    document.addEventListener('visibilitychange', onVisibility);

    const tick = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastActivityRef.current < 60_000) {
        activeSecRef.current += 1;
        if (activeSecRef.current >= 60) {
          flushActive();
        }
      }
    }, 1000);

    return () => {
      window.clearInterval(tick);
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('keydown', markActive);
      window.removeEventListener('scroll', markActive);
      window.removeEventListener('pagehide', flushActive);
      document.removeEventListener('visibilitychange', onVisibility);
      flushActive();
    };
  }, [telemetryEnabled]);

  const handleTelemetryChoice = async (enabled: boolean) => {
    if (telemetrySavingChoice !== null) return;
    setTelemetrySavingChoice(enabled);
    setTelemetryError('');
    try {
      const updated = await updateTelemetryPreferences({ enabled, notice_seen: true });
      setOnboardingStatus((prev) => (prev ? { ...prev, telemetry: updated } : prev));
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : 'Could not save preference.');
    } finally {
      setTelemetrySavingChoice(null);
    }
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement)?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        setPaletteQ('');
        setPaletteIdx(0);
        return;
      }
      if (typing) return;
      if (e.key === '/' && !paletteOpen) {
        e.preventDefault();
        const el = document.getElementById('global-search') as HTMLInputElement | null;
        if (el) el.focus();
        else {
          setPaletteOpen(true);
          setPaletteQ('');
          setPaletteIdx(0);
        }
        return;
      }
      if (e.key === '?' && !paletteOpen) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === 'n') { e.preventDefault(); route.openAdd(); return; }
      if (e.key === 'g') {
        const handler = (ev: KeyboardEvent) => {
          const k = ev.key.toLowerCase();
          if (k === 't') route.navigate('today');
          if (k === 'p') route.navigate('pipeline');
          if (k === 'b') route.navigate('table');
          if (k === 'i') route.navigate('insights');
          if (k === 'r') route.navigate('resumes');
          if (k === 'm') route.navigate('mock-interview');
          if (k === 's') route.navigate('soft-skills');
          if (prepStatus?.available) {
            if (k === 'q') route.navigate('prep-mcq');
            if (k === 'c') route.navigate('prep-coding');
            if (k === 'l') route.navigate('prep-courses');
            if (k === 'o') route.navigate('prep-companies');
          }
          window.removeEventListener('keydown', handler, true);
        };
        window.addEventListener('keydown', handler, true);
        window.setTimeout(() => window.removeEventListener('keydown', handler, true), 800);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route, paletteOpen, prepStatus?.available]);

  const handleStatusChange = async (id: number, newStatus: PlacementStatus) => {
    const existing = placements.find((p) => p.id === id);
    const prev = existing?.status;
    const prevArchived = existing?.archived;
    setPlacements((ps) =>
      ps.map((p) =>
        p.id === id
          ? { ...p, status: newStatus, archived: newStatus !== 'Rejected' ? false : p.archived }
          : p,
      ),
    );
    try {
      const res = await fetch(`/api/placements/${id}/status`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, note: 'Status updated from dashboard' }),
      });
      if (!res.ok) throw new Error(await res.text());
      push(
        `Moved to ${STAGE_LABELS[newStatus] || newStatus}.`,
        'success',
        prev ? { label: 'Undo', onClick: () => { void handleStatusChange(id, prev); } } : undefined,
      );
      fetchData(true);
    } catch (err) {
      console.error(err);
      setPlacements((ps) =>
        ps.map((p) => (p.id === id && prev ? { ...p, status: prev, archived: prevArchived } : p)),
      );
      push('Could not update status.', 'error');
    }
  };

  const handleArchive = async (id: number, archived: boolean) => {
    const target = placements.find((p) => p.id === id);
    if (!target) return;
    const prevArchived = Boolean(target.archived);
    setPlacements((ps) => ps.map((p) => (p.id === id ? { ...p, archived } : p)));
    try {
      const updated = await setPlacementArchived(id, archived);
      setPlacements((ps) => ps.map((p) => (p.id === id ? updated : p)));
      push(
        archived ? `Archived ${target.company_name}.` : `Restored ${target.company_name} from archive.`,
        'success',
        { label: 'Undo', onClick: () => { void handleArchive(id, prevArchived); } },
      );
      void fetchData(true);
    } catch (err) {
      console.error(err);
      setPlacements((ps) => ps.map((p) => (p.id === id ? { ...p, archived: prevArchived } : p)));
      push(archived ? 'Could not archive drive.' : 'Could not restore drive.', 'error');
    }
  };

  const handleNotesUpdate = async (id: number, notes: string) => {
    const res = await fetch(`/api/placements/${id}/notes`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes }),
    });
    if (!res.ok) throw new Error((await res.text()).trim() || 'Could not save notes.');
    setPlacements((prev) => prev.map((p) => (p.id === id ? { ...p, notes } : p)));
    void fetchData(true);
  };

  const handleQuitPlacementOps = async () => {
    setQuitting(true);
    setQuitError('');
    try {
      await quitServer(quitPaused);
      setQuitOpen(false);
      setQuitStoppedPaused(quitPaused);
      setQuitDone(true);
    } catch (err) {
      setQuitError(err instanceof Error ? err.message : 'Could not quit PlacementOps.');
    } finally {
      setQuitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    const target = placements.find((p) => p.id === id);
    if (!target) return;
    setConfirm({
      title: `Delete ${target.company_name}?`,
      body: `This removes the drive record (#${String(target.report_number).padStart(3, '0')}) from the tracker. This cannot be undone.`,
      onConfirm: async () => {
        const snapshot = placements;
        const wasOpen = route.driveId === id;
        setConfirm(null);
        setPlacements((prev) => prev.filter((p) => p.id !== id));
        if (wasOpen) route.closeDrive();
        try {
          const res = await fetch(`/api/placements/${id}`, { method: 'DELETE' });
          if (!res.ok) throw new Error(await res.text());
          push('Drive deleted.', 'success');
          void fetchData(true);
        } catch (err) {
          console.error(err);
          setPlacements(snapshot);
          if (wasOpen) route.openDrive(id);
          push('Could not delete drive.', 'error');
        }
      },
    });
  };

  const handleSaveProfile = async (next: CandidateProfile) => {
    const res = await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (!res.ok) {
      const text = (await res.text()).trim();
      throw new Error(text || 'Could not save profile.json.');
    }
    const saved = (await res.json()) as CandidateProfile;
    setProfile(saved);
    setOnboardingStatus((prev) => (prev ? { ...prev, profile_exists: true, profile_complete: true } : prev));
    void fetchData(true);
  };

  const handleUpdatePlacement = async (id: number, patch: Partial<Placement>) => {
    const res = await fetch(`/api/placements/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      throw new Error((await res.text()).trim() || 'Could not update drive.');
    }
    const updated = (await res.json()) as Placement;
    setPlacements((prev) => prev.map((p) => (p.id === id ? updated : p)));
    void fetchData(true);
  };

  const handleAskAgyForDrive = (p: Placement, mode: 'assist' | 'reverify' = 'assist') => {
    const num = `#${String(p.report_number).padStart(3, '0')}`;
    const details = [
      `Drive: ${num} ${p.company_name} — ${p.role} (id=${p.id})`,
      `Status: ${p.status} | Verdict: ${p.eligibility_verdict} | Fit: ${p.match_score}%`,
      p.ctc ? `CTC: ${p.ctc}` : '',
      p.min_cgpa > 0 ? `Min CGPA: ${p.min_cgpa}` : '',
      p.deadline ? `Deadline: ${p.deadline}` : '',
      p.oa_date ? `OA: ${p.oa_date}` : '',
      p.interview_date ? `Interview: ${p.interview_date}` : '',
      p.selection_rounds?.length ? `Rounds: ${p.selection_rounds.join(' → ')}` : '',
    ].filter(Boolean).join('\n');

    const prompt = mode === 'reverify'
      ? `My profile.json was updated. Re-verify my eligibility, match score, and missing skills for this existing drive (id=${p.id}) and update it via ./placement update ${p.id} --json '...'.\n\n${details}`
      : `Help me with this drive (id=${p.id}). Read ./placement get ${p.id} and profile.json first, then answer my questions or help me prepare/update it.\n\n${details}`;

    setAgentRequest({ id: Date.now(), prompt, attachments: [], freshConversation: true });
    setAssistantOpen(true);
  };

  const handleAddPlacement = async (placementData: Partial<Placement>) => {
    const tempId = -Date.now();
    const uiKey = `opt-${tempId}`;
    const nextReportNum = placements.reduce((max, p) => Math.max(max, p.report_number || 0), 0) + 1;
    const nowIso = new Date().toISOString();
    const optimistic: Placement = {
      id: tempId,
      report_number: nextReportNum,
      company_name: placementData.company_name || '',
      role: placementData.role || '',
      job_type: placementData.job_type || 'Full-time',
      tier: placementData.tier || 'Dream',
      location: placementData.location || 'Not specified',
      ctc: placementData.ctc || '',
      ctc_numeric: placementData.ctc_numeric || 0,
      stipend: placementData.stipend || '',
      eligibility_verdict: placementData.eligibility_verdict || 'ELIGIBLE',
      eligibility_reasons: placementData.eligibility_reasons || [],
      min_cgpa: placementData.min_cgpa || 0,
      min_tenth_percentage: placementData.min_tenth_percentage,
      min_twelfth_percentage: placementData.min_twelfth_percentage,
      max_active_backlogs: placementData.max_active_backlogs,
      allowed_degrees: placementData.allowed_degrees,
      allowed_branches: placementData.allowed_branches || [],
      graduation_year: placementData.graduation_year || new Date().getFullYear(),
      match_score: placementData.match_score || 0,
      matching_skills: placementData.matching_skills || [],
      missing_skills: placementData.missing_skills || [],
      prep_insights: [],
      selection_rounds: [],
      deadline: placementData.deadline || '',
      oa_date: placementData.oa_date || '',
      interview_date: placementData.interview_date || '',
      apply_url: placementData.apply_url || '',
      raw_message: placementData.raw_message || '',
      status: placementData.status || 'Discovered',
      notes: '',
      source: placementData.source || 'web_manual',
      report_path: '',
      created_at: nowIso,
      updated_at: nowIso,
      _uiKey: uiKey,
    };

    setPlacements((prev) => [optimistic, ...prev]);
    try {
      const res = await fetch('/api/placements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(placementData),
      });
      if (!res.ok) throw new Error((await res.text()).trim() || 'Failed to record placement drive.');
      const saved = (await res.json()) as Placement;
      setPlacements((prev) => prev.map((p) => (p.id === tempId ? { ...saved, _uiKey: uiKey } : p)));
      void fetchData(true);
    } catch (err) {
      console.error(err);
      setPlacements((prev) => prev.filter((p) => p.id !== tempId));
      throw err;
    }
  };

  const handleRunAgent = (prompt: string, attachments: UploadedFile[]) => {
    setAgentRequest({ id: Date.now(), prompt, attachments, freshConversation: true });
    setAssistantOpen(true);
  };

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const q = paletteQ.toLowerCase().trim();
    const actions: PaletteItem[] = [
      { id: 'a-add', group: 'Actions', label: 'Add drive', keys: ['N'], run: () => route.openAdd() },
      { id: 'a-agy', group: 'Actions', label: 'Ask Pops', run: () => setAssistantOpen(true) },
      { id: 'a-profile', group: 'Actions', label: 'Edit profile', run: () => (profile ? setProfileOpen(true) : route.navigate('onboarding')) },
      { id: 'a-onboarding', group: 'Actions', label: 'Setup & import resume', run: () => route.navigate('onboarding') },
      { id: 'a-shortcuts', group: 'Actions', label: 'Keyboard shortcuts', keys: ['?'], run: () => setShortcutsOpen(true) },
    ];
    const navItems: PaletteItem[] = [
      { id: 'n-today', group: 'Navigation', label: 'Go to Today', keys: ['G', 'T'], run: () => route.navigate('today') },
      { id: 'n-pipeline', group: 'Navigation', label: 'Go to Pipeline', keys: ['G', 'P'], run: () => route.navigate('pipeline') },
      { id: 'n-table', group: 'Navigation', label: 'Go to Table', keys: ['G', 'B'], run: () => route.navigate('table') },
      { id: 'n-insights', group: 'Navigation', label: 'Go to Insights', keys: ['G', 'I'], run: () => route.navigate('insights') },
      { id: 'n-resumes', group: 'Navigation', label: 'Go to Resume Studio', keys: ['G', 'R'], run: () => route.navigate('resumes') },
      { id: 'n-mock', group: 'Navigation', label: 'Go to Mock Interview', keys: ['G', 'M'], run: () => route.navigate('mock-interview') },
      { id: 'n-soft-skills', group: 'Navigation', label: 'Go to Soft Skills', keys: ['G', 'S'], run: () => route.navigate('soft-skills') },
      ...(prepStatus?.available ? [
        { id: 'n-prep-mcq', group: 'Navigation' as const, label: 'Go to OA & MCQs', keys: ['G', 'Q'], run: () => route.navigate('prep-mcq') },
        { id: 'n-prep-coding', group: 'Navigation' as const, label: 'Go to Coding & SQL', keys: ['G', 'C'], run: () => route.navigate('prep-coding') },
        { id: 'n-prep-courses', group: 'Navigation' as const, label: 'Go to Courses', keys: ['G', 'L'], run: () => route.navigate('prep-courses') },
        { id: 'n-prep-companies', group: 'Navigation' as const, label: 'Go to Company Prep', keys: ['G', 'O'], run: () => route.navigate('prep-companies') },
      ] : []),
    ];
    const drives: PaletteItem[] = placements.map((p) => ({
      id: `d-${p.id}`,
      group: 'Drives',
      label: `${p.company_name} — ${p.role}`,
      meta: `#${String(p.report_number).padStart(3, '0')} · ${STAGE_LABELS[p.status] || p.status}${p.archived ? ' · Archived' : ''}`,
      dot: VERDICT_META[p.eligibility_verdict]?.dot,
      run: () => route.openDrive(p.id),
    }));
    const all = [...actions, ...navItems, ...drives];
    if (!q) return [...actions.slice(0, 3), ...navItems.slice(0, 4), ...drives.slice(0, 6)];
    return all.filter((i) => `${i.label} ${i.meta || ''}`.toLowerCase().includes(q)).slice(0, 14);
  }, [paletteQ, placements, profile, route]);

  useEffect(() => {
    setPaletteIdx(0);
  }, [paletteQ, paletteOpen]);

  useEffect(() => {
    if (!paletteOpen) return;
    const activeEl = paletteListRef.current?.querySelector(`[data-idx="${paletteIdx}"]`) as HTMLElement | null;
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [paletteIdx, paletteOpen]);

  const activeLabel = NAV.find((n) => n.id === route.view)?.label || 'Pipeline';
  const needsSetup = Boolean(onboardingStatus && (!onboardingStatus.profile_exists || !onboardingStatus.profile_complete));
  const activePipelineCount = useMemo(
    () => placements.filter((p) => !p.archived && !['Offer', 'Rejected'].includes(p.status)).length,
    [placements],
  );

  if (route.view === 'onboarding' || needsSetup) {
    return (
      <OnboardingView
        existingProfile={profile}
        onboardingStatus={onboardingStatus}
        onSaveProfile={handleSaveProfile}
        onComplete={() => {
          void fetchData(true);
          route.navigate('pipeline');
        }}
        onBack={!needsSetup && profile ? () => route.navigate('pipeline') : undefined}
      />
    );
  }

  const inFocusLab = route.view === 'coding-lab' && codingLabActive;
  const effectiveSidebarCollapsed = inFocusLab ? true : sidebarCollapsed;

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('placementops.sidebarCollapsed', next ? '1' : '0');
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  };

  useEffect(() => {
    if (route.view !== 'coding-lab' && codingLabActive) {
      setCodingLabActive(false);
    }
  }, [route.view, codingLabActive]);

  const renderNavItem = (item: NavItem) => {
    const active = route.view === item.id;
    const count =
      item.id === 'today'
        ? urgentCount > 0 ? urgentCount : null
        : item.id === 'pipeline'
          ? activePipelineCount
          : item.id === 'table'
            ? placements.length
            : null;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => route.navigate(item.id)}
        title={effectiveSidebarCollapsed ? item.label : undefined}
        aria-label={effectiveSidebarCollapsed ? item.label : undefined}
        aria-current={active ? 'page' : undefined}
        className={`w-full h-8 rounded-control flex items-center text-[12.5px] transition-colors ${
          effectiveSidebarCollapsed ? 'justify-center px-0' : 'px-2.5 gap-2.5'
        } ${
          active
            ? 'bg-elevated text-ink font-medium border border-hair-strong'
            : 'text-ink-2 hover:bg-card-hover hover:text-ink border border-transparent'
        }`}
      >
        <item.Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-ink' : 'text-ink-3'}`} />
        {!effectiveSidebarCollapsed && (
          <>
            <span className="flex-1 text-left truncate">{item.label}</span>
            {count !== null && (
              <span
                className={`font-mono text-[10.5px] ${
                  item.id === 'today' && urgentCount > 0 ? 'text-warn font-medium' : active ? 'text-ink-2' : 'text-ink-4'
                }`}
              >
                {count}
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  return (
    <div className="h-[100dvh] w-screen bg-canvas text-ink flex overflow-hidden">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex shrink-0 flex-col border-r border-hair bg-panel transition-[width] duration-150 ${
          effectiveSidebarCollapsed ? 'w-[56px]' : 'w-[216px]'
        }`}
      >
        <div
          className={`h-[52px] flex items-center border-b border-hair ${
            effectiveSidebarCollapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3'
          }`}
        >
          {!effectiveSidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-[22px] h-[22px] rounded-control border border-hair-strong bg-card grid place-items-center text-ink shrink-0">
                <Target className="w-3 h-3" />
              </div>
              <span className="text-[13px] font-semibold tracking-[-0.02em] text-ink truncate">
                PlacementOps
              </span>
            </div>
          )}
          {!inFocusLab && (
            <button
              type="button"
              onClick={toggleSidebar}
              title={effectiveSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={effectiveSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="h-7 w-7 rounded-control grid place-items-center text-ink-3 hover:text-ink hover:bg-card-hover transition-colors shrink-0"
            >
              {effectiveSidebarCollapsed ? (
                <PanelLeftOpen className="w-3.5 h-3.5" />
              ) : (
                <PanelLeftClose className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          {inFocusLab && (
            <div
              className="w-[22px] h-[22px] rounded-control border border-hair-strong bg-card grid place-items-center text-ink shrink-0"
              title="PlacementOps"
            >
              <Target className="w-3 h-3" />
            </div>
          )}
        </div>

        <nav className={`flex-1 overflow-y-auto space-y-5 ${effectiveSidebarCollapsed ? 'p-2' : 'p-2.5'}`} aria-label="Primary">
          <div className="space-y-0.5">
            {!effectiveSidebarCollapsed && (
              <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">
                Workspace
              </div>
            )}
            {NAV.filter((n) => n.group === 'tracker').map(renderNavItem)}
          </div>

          <div className="space-y-0.5">
            {!effectiveSidebarCollapsed && (
              <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">
                Studio
              </div>
            )}
            {NAV.filter((n) => n.group === 'studio').map(renderNavItem)}
          </div>

          {prepStatus?.available && (
            <div className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">
                Prep
              </div>
              {NAV.filter((n) => n.group === 'prep').map(renderNavItem)}
            </div>
          )}
        </nav>

        <div className={`mt-auto border-t border-hair space-y-2 ${effectiveSidebarCollapsed ? 'p-2' : 'p-2.5'}`}>
          <button
            type="button"
            onClick={() => route.navigate('onboarding')}
            title={effectiveSidebarCollapsed ? 'Setup & import' : undefined}
            aria-label="Setup & import"
            className={`w-full h-8 rounded-control flex items-center text-[12px] text-ink-3 hover:bg-card-hover hover:text-ink transition-colors ${
              effectiveSidebarCollapsed ? 'justify-center px-0' : 'px-2.5 gap-2.5'
            }`}
          >
            <Compass className="w-3.5 h-3.5 shrink-0" />
            {!effectiveSidebarCollapsed && <span className="flex-1 text-left">Setup &amp; import</span>}
          </button>

          {!effectiveSidebarCollapsed && (
            <>
              {profile ? (
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  title="Edit profile.json"
                  aria-label="Edit profile"
                  className="group w-full rounded-card border border-hair bg-card px-2.5 py-2 text-left transition-colors hover:border-hair-strong hover:bg-card-hover"
                >
                  <div className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1 text-[12px] font-medium text-ink truncate">{profile.name}</div>
                    <Pencil className="h-3 w-3 shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-ink-3 truncate">
                    {profile.education.branch_code || 'CSE'} · {profile.education.cgpa.toFixed(2)} · {profile.education.graduation_year}
                  </div>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => route.navigate('onboarding')}
                  className="w-full rounded-card border border-warn-line bg-warn-bg px-2.5 py-2 text-left transition-colors hover:border-warn"
                >
                  <div className="text-[12px] font-medium text-ink">Complete setup</div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-warn truncate">
                    Create profile.json →
                  </div>
                </button>
              )}

              <div className="flex items-center justify-between gap-2 px-1 pt-0.5 text-[10.5px] text-ink-3">
                <div className="min-w-0 flex items-center gap-1.5 truncate" title={health.message}>
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${health.ok ? 'bg-ok' : 'bg-bad'}`} />
                  <span className="truncate font-mono">{health.message}</span>
                </div>
                {versionInfo && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {versionInfo.update_available && versionInfo.latest_version ? (
                      <>
                        <a
                          href={versionInfo.release_url || 'https://github.com/RAN-GAN/placementOps/releases'}
                          target="_blank"
                          rel="noreferrer"
                          title={`View release ${versionInfo.latest_version} notes`}
                          className="font-mono text-[10px] text-ink-3 hover:text-ink hover:underline underline-offset-2"
                        >
                          {versionInfo.latest_version}
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleSelfUpdate()}
                          disabled={versionUpdating}
                          title={`Update ${versionInfo.current_version} → ${versionInfo.latest_version}`}
                          aria-label={`Update to ${versionInfo.latest_version}`}
                          className="inline-flex h-5 items-center gap-1 rounded border border-warn-line bg-warn-bg px-1.5 font-mono text-[10px] font-medium text-warn hover:border-warn disabled:opacity-50"
                        >
                          {versionUpdating ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <Download className="h-2.5 w-2.5" />
                          )}
                          <span>{versionUpdating ? 'Updating…' : 'Update'}</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="font-mono text-ink-4">{versionInfo.current_version || 'dev'}</span>
                        <button
                          type="button"
                          onClick={() => void checkVersion(true)}
                          disabled={versionChecking}
                          title="Check for updates"
                          aria-label="Check for updates"
                          className="grid h-5 w-5 place-items-center rounded text-ink-4 hover:text-ink disabled:opacity-50"
                        >
                          <RefreshCw className={`h-2.5 w-2.5 ${versionChecking ? 'animate-spin' : ''}`} />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
          {effectiveSidebarCollapsed && (
            <div className="flex justify-center pt-0.5" title={health.message}>
              <span className={`w-2 h-2 rounded-full ${health.ok ? 'bg-ok' : 'bg-bad'}`} />
            </div>
          )}
        </div>
      </aside>

      {/* Main workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Global Header (hidden while a Coding Lab session is active) */}
        {!inFocusLab && (
        <header className="h-[52px] flex-none flex items-center gap-2.5 px-3 sm:px-5 border-b border-hair bg-canvas">
          <div className="lg:hidden flex items-center gap-2 shrink-0">
            <div className="w-[22px] h-[22px] rounded-control border border-hair-strong bg-card grid place-items-center text-ink">
              <Target className="w-3 h-3" />
            </div>
            <span className="text-[14px] font-semibold tracking-[-0.02em] text-ink">{activeLabel}</span>
          </div>

          <h1 className="hidden lg:block text-[14px] font-semibold tracking-[-0.015em] text-ink">
            {activeLabel}
          </h1>

          {versionInfo?.update_available && versionInfo.latest_version && (
            <button
              type="button"
              onClick={() => void handleSelfUpdate()}
              disabled={versionUpdating}
              title={`Update available (${versionInfo.current_version} → ${versionInfo.latest_version})`}
              aria-label={`Update to ${versionInfo.latest_version}`}
              className="lg:hidden inline-flex items-center gap-1 rounded-control border border-warn-line bg-warn-bg px-2 py-0.5 font-mono text-[10.5px] text-warn hover:border-warn disabled:opacity-50 shrink-0"
            >
              {versionUpdating ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Download className="h-3 w-3" />
              )}
              <span>{versionUpdating ? 'Updating…' : `Update ${versionInfo.latest_version}`}</span>
            </button>
          )}

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(true);
                setPaletteQ('');
                setPaletteIdx(0);
              }}
              aria-label="Open command palette"
              className="h-8 flex items-center gap-2 rounded-control border border-hair bg-panel px-2.5 text-[12px] text-ink-3 hover:border-hair-strong hover:text-ink-2 transition-colors sm:w-[220px]"
            >
              <Search className="w-3.5 h-3.5 shrink-0 text-ink-4" />
              <span className="hidden sm:inline flex-1 text-left truncate">Jump to…</span>
              <Kbd className="hidden sm:inline-flex">⌘K</Kbd>
            </button>

            <Button
              variant="ghost"
              size="md"
              onClick={() => { setQuitError(''); setQuitOpen(true); }}
              title="Quit PlacementOps for exams"
              aria-label="Quit PlacementOps"
            >
              <Power className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Quit</span>
            </Button>

            <Button
              variant="ghost"
              size="md"
              iconOnly
              onClick={() => { fetchData(true); push('Refreshing…', 'info'); }}
              title="Refresh data"
              aria-label="Refresh data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </Button>

            <Button
              variant="ghost"
              size="md"
              iconOnly
              onClick={() => setShortcutsOpen(true)}
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              className="hidden sm:inline-flex"
            >
              <Keyboard className="w-3.5 h-3.5" />
            </Button>

            <Button
              variant="secondary"
              size="md"
              onClick={() => setAssistantOpen(true)}
              title="Ask Pops"
              aria-label="Ask Pops"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Ask Pops</span>
            </Button>

            <Button
              variant="primary"
              size="md"
              onClick={route.openAdd}
              aria-label="Add drive"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Add drive</span>
            </Button>
          </div>
        </header>
        )}

        {/* Server offline banner */}
        {!health.ok && !isLoading && (
          <div className="flex-none border-b border-bad-line bg-bad-bg px-4 py-2">
            <Banner
              tone="error"
              className="border-0 bg-transparent p-0"
              action={
                <Button variant="secondary" size="xs" onClick={() => void fetchData()}>
                  Retry
                </Button>
              }
            >
              Local server unreachable. Check that <code className="font-mono">placement web</code> is running.
            </Banner>
          </div>
        )}

        {/* One-time telemetry transparency notice */}
        {!inFocusLab && onboardingStatus?.telemetry?.configured && onboardingStatus.telemetry.enabled && !onboardingStatus.telemetry.notice_seen && (
          <div className="flex-none border-b border-hair bg-panel px-4 py-2 text-[12px] flex flex-wrap items-center justify-between gap-2">
            <span className="text-ink-2">
              PlacementOps sends anonymous feature &amp; OS/version counts to improve the tool — never your profile, resumes, or company data.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <InlineActionError error={telemetryError} />
              <Button
                variant="ghost"
                size="xs"
                loading={telemetrySavingChoice === false}
                disabled={telemetrySavingChoice !== null}
                onClick={() => void handleTelemetryChoice(false)}
              >
                Disable
              </Button>
              <Button
                variant="secondary"
                size="xs"
                loading={telemetrySavingChoice === true}
                disabled={telemetrySavingChoice !== null}
                onClick={() => void handleTelemetryChoice(true)}
              >
                Got it
              </Button>
            </div>
          </div>
        )}

        {/* View Content */}
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {route.view === 'today' && (
            <TodayView
              placements={activePlacements}
              profile={profile}
              isLoading={isLoading}
              onOpen={(id) => route.openDrive(id)}
              onAdd={route.openAdd}
              onAskAgy={() => setAssistantOpen(true)}
              onGoPipeline={() => route.navigate('pipeline')}
              onGoTable={(f) => route.navigate('table', f)}
              onEditProfile={() => (profile ? setProfileOpen(true) : route.navigate('onboarding'))}
            />
          )}
          {route.view === 'pipeline' && (
            <KanbanBoard
              placements={activeFiltered}
              allPlacements={activePlacements}
              isLoading={isLoading}
              filters={route.filters}
              onFiltersChange={route.setFilters}
              onSelect={(p) => route.openDrive(p.id)}
              onStatusChange={handleStatusChange}
              onArchive={handleArchive}
            />
          )}
          {route.view === 'table' && (
            <TableView
              placements={filtered}
              allCount={placements.length}
              isLoading={isLoading}
              filters={route.filters}
              onFiltersChange={route.setFilters}
              onSelect={(p) => route.openDrive(p.id)}
              onStatusChange={handleStatusChange}
              onArchive={handleArchive}
              onDelete={handleDelete}
            />
          )}
          {route.view === 'insights' && (
            <AnalyticsView
              metrics={metrics}
              profile={profile}
              placements={placements}
              onEditProfile={() => (profile ? setProfileOpen(true) : route.navigate('onboarding'))}
            />
          )}
          {route.view === 'resumes' && (
            <ResumeEditorView
              requestedResumeId={route.resumeId}
              placements={placements}
              onboardingStatus={onboardingStatus}
            />
          )}
          {route.view === 'mock-interview' && (
            <MockInterviewView
              placements={placements}
              profile={profile}
              requestedDriveId={route.driveId}
            />
          )}
          {route.view === 'soft-skills' && (
            <SoftSkillsView
              placements={placements}
              requestedModuleId={route.moduleId}
              requestedDriveId={route.driveId}
              onSelectModule={(m) => route.openSoftSkills(m)}
            />
          )}
          {route.view === 'coding-lab' && (
            <CodingLabView onSessionActiveChange={setCodingLabActive} />
          )}
          {(route.view === 'prep-mcq' || route.view === 'prep-coding' || route.view === 'prep-courses' || route.view === 'prep-companies') && !prepStatus?.available && (
            <div className="flex-1 flex items-center justify-center p-6">
              <EmptyState
                icon={<BookOpen className="w-5 h-5" />}
                title="Prep Pack not installed"
                description="Place prep.db in your PlacementOps data directory (or run `placement prep install <path/to/prep.db>`) and refresh."
              />
            </div>
          )}
          {route.view === 'prep-mcq' && prepStatus?.available && (
            <PrepMCQView
              requestedAssessmentId={route.prepId}
              requestedCompanySlug={route.prepSlug}
              userProgress={prepStatus.user_progress}
              onSelectAssessment={(aid) =>
                route.navigate('prep-mcq', undefined, {
                  prepId: aid,
                  prepSlug: route.prepSlug,
                })
              }
            />
          )}
          {route.view === 'prep-coding' && prepStatus?.available && (
            <PrepCodingView
              requestedQuestionId={route.prepId}
              requestedCompanySlug={route.prepSlug}
              requestedMode={route.prepMode}
              userProgress={prepStatus.user_progress}
              onAskAgy={(prompt) => handleRunAgent(prompt, [])}
              onSelectProblem={(opts) =>
                route.navigate('prep-coding', undefined, {
                  prepId: opts.questionId ?? null,
                  prepSlug: route.prepSlug,
                  prepMode: opts.mode ?? null,
                })
              }
            />
          )}
          {route.view === 'prep-courses' && prepStatus?.available && (
            <PrepCoursesView
              requestedSlug={route.prepSlug}
              requestedLessonId={route.prepLesson}
              requestedMode={route.prepMode}
              userProgress={prepStatus.user_progress}
              onSelectCourse={(opts) =>
                route.navigate('prep-courses', undefined, {
                  prepSlug: opts.slug ?? null,
                  prepLesson: opts.lessonId ?? null,
                  prepMode: opts.mode ?? null,
                })
              }
            />
          )}
          {route.view === 'prep-companies' && prepStatus?.available && (
            <PrepCompanyView
              placements={activePlacements}
              requestedSlug={route.prepSlug}
              onSelectCompany={(slug) =>
                route.navigate('prep-companies', undefined, {
                  prepSlug: slug,
                })
              }
              onOpenCodingProblem={(qid, cslug) => route.openPrepCoding({ questionId: qid, companySlug: cslug ?? null })}
              onOpenMCQAssessment={(aid, cslug) => route.openPrepMCQ({ assessmentId: aid, slug: cslug ?? null })}
            />
          )}
        </main>

        {/* Mobile Bottom Navigation */}
        {!inFocusLab && (
        <nav
          className="lg:hidden flex-none border-t border-hair bg-panel grid grid-cols-5 pb-[env(safe-area-inset-bottom)]"
          aria-label="Primary"
        >
          {NAV.filter((n) => n.group === 'tracker').map(({ id, label, Icon }) => {
            const active = route.view === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  route.navigate(id);
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 py-2 min-h-[52px] text-[10.5px] transition-colors ${
                  active ? 'text-ink font-medium' : 'text-ink-3'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            aria-expanded={mobileMoreOpen}
            className={`flex flex-col items-center justify-center gap-1 py-2 min-h-[52px] text-[10.5px] transition-colors ${
              mobileMoreOpen || route.view === 'resumes' || route.view === 'mock-interview' || route.view === 'soft-skills' || route.view.startsWith('prep-')
                ? 'text-ink font-medium'
                : 'text-ink-3'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
            <span>More</span>
          </button>
        </nav>
        )}
      </div>

      {/* Mobile More Sheet */}
      <BottomSheet
        open={mobileMoreOpen}
        onClose={() => setMobileMoreOpen(false)}
        ariaLabel="More navigation options"
        zClass="z-sheet"
        wrapperClassName="lg:hidden"
        panelClassName="rounded-t-sheet border-t border-hair-strong bg-panel p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-2"
      >
        <div className="flex items-center justify-between pb-2 border-b border-hair">
          <span className="text-[13px] font-semibold text-ink">More</span>
          <Button variant="ghost" size="sm" iconOnly aria-label="Close menu" onClick={() => setMobileMoreOpen(false)}>
            <X className="w-4 h-4" />
          </Button>
        </div>
        <div className="space-y-1">
          {NAV.filter((n) => n.group === 'studio' || (prepStatus?.available && n.group === 'prep')).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                route.navigate(id);
              }}
              className="w-full h-11 px-3 rounded-control flex items-center gap-3 text-[13px] text-ink hover:bg-card-hover transition-colors duration-[120ms]"
            >
              <Icon className="w-4 h-4 text-ink-3" />
              <span className="flex-1 text-left">{label}</span>
              <ArrowRight className="w-3.5 h-3.5 text-ink-4" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              if (profile) setProfileOpen(true);
              else route.navigate('onboarding');
            }}
            className="w-full h-11 px-3 rounded-control flex items-center gap-3 text-[13px] text-ink hover:bg-card-hover transition-colors duration-[120ms]"
          >
            <Pencil className="w-4 h-4 text-ink-3" />
            <span className="flex-1 text-left">Edit profile</span>
            <ArrowRight className="w-3.5 h-3.5 text-ink-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              route.navigate('onboarding');
            }}
            className="w-full h-11 px-3 rounded-control flex items-center gap-3 text-[13px] text-ink hover:bg-card-hover transition-colors duration-[120ms]"
          >
            <Compass className="w-4 h-4 text-ink-3" />
            <span className="flex-1 text-left">Setup &amp; import resume</span>
            <ArrowRight className="w-3.5 h-3.5 text-ink-4" />
          </button>
        </div>
      </BottomSheet>

      {/* Command Palette */}
      <Modal
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        ariaLabel="Command palette"
        zClass="z-palette"
        align="top"
        initialFocusRef={paletteInputRef}
        panelClassName="w-full max-w-[560px] rounded-sheet border border-hair-strong bg-panel overflow-hidden shadow-2xl"
      >
        <div className="flex items-center gap-2.5 px-3.5 border-b border-hair">
          <Search className="w-4 h-4 text-ink-3 shrink-0" />
          <input
            ref={paletteInputRef}
            value={paletteQ}
            onChange={(e) => setPaletteQ(e.target.value)}
            placeholder="Jump to a drive, view, or action…"
            className="w-full h-12 bg-transparent text-[13px] text-ink placeholder:text-ink-4 outline-none"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setPaletteIdx((i) => (paletteItems.length ? (i + 1) % paletteItems.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setPaletteIdx((i) => (paletteItems.length ? (i - 1 + paletteItems.length) % paletteItems.length : 0));
              } else if (e.key === 'Enter' && paletteItems[paletteIdx]) {
                e.preventDefault();
                paletteItems[paletteIdx].run();
                setPaletteOpen(false);
                setPaletteQ('');
              }
            }}
          />
          <Kbd>ESC</Kbd>
        </div>

        <div ref={paletteListRef} className="max-h-[360px] overflow-y-auto p-1.5">
          {paletteItems.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12px] text-ink-3">No matching drives or actions.</div>
          ) : (
            paletteItems.map((item, idx) => {
              const prevGroup = idx > 0 ? paletteItems[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              const active = idx === paletteIdx;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-idx={idx}
                    onMouseEnter={() => setPaletteIdx(idx)}
                    onClick={() => {
                      item.run();
                      setPaletteOpen(false);
                      setPaletteQ('');
                    }}
                    className={`w-full flex items-center gap-2.5 text-left px-2.5 py-2 rounded-control text-[12.5px] transition-colors duration-[120ms] ${
                      active ? 'bg-elevated text-ink' : 'text-ink-2 hover:bg-card-hover'
                    }`}
                  >
                    {item.dot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${item.dot}`} />}
                    <span className="flex-1 truncate">{item.label}</span>
                    {item.meta && (
                      <span className="font-mono text-[11px] text-ink-3 shrink-0">{item.meta}</span>
                    )}
                    {item.keys && (
                      <span className="flex items-center gap-1 shrink-0">
                        {item.keys.map((k, kIdx) => (
                          <Kbd key={`${item.id}-${kIdx}`}>{k}</Kbd>
                        ))}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </Modal>

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} prepAvailable={Boolean(prepStatus?.available)} />

      <Modal
        open={quitOpen}
        onClose={() => { if (!quitting) setQuitOpen(false); }}
        ariaLabel="Quit PlacementOps"
        zClass="z-modal"
        panelClassName="w-full max-w-[440px] rounded-sheet border border-hair-strong bg-panel p-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-control border border-hair bg-card text-ink">
            <Power className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-[15px] font-semibold text-ink tracking-[-0.015em]">Quit PlacementOps for exams?</h3>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">
              This stops the local server and any background AI workers so you can open your exam browser. Your data stays saved on this computer.
            </p>
          </div>
        </div>
        <label className="mt-4 flex items-start gap-2.5 rounded-control border border-hair bg-card px-3 py-2.5 text-[12px] text-ink-2 cursor-pointer">
          <input
            type="checkbox"
            checked={quitPaused}
            onChange={(e) => setQuitPaused(e.target.checked)}
            className="mt-0.5 accent-ink"
          />
          <span>
            <span className="font-medium text-ink">Keep it off after reboot</span>
            <br />
            <span className="text-ink-3">Disable auto-start until you resume PlacementOps.</span>
          </span>
        </label>
        {quitError && (
          <div className="mt-3">
            <InlineActionError error={quitError} />
          </div>
        )}
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" size="md" disabled={quitting} onClick={() => setQuitOpen(false)}>
            Cancel
          </Button>
          <Button type="button" variant="danger" size="md" loading={quitting} onClick={() => void handleQuitPlacementOps()}>
            Quit PlacementOps
          </Button>
        </div>
      </Modal>

      {quitDone && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-canvas/95 backdrop-blur-sm p-6">
          <div className="w-full max-w-[460px] rounded-sheet border border-hair-strong bg-panel p-6 text-center shadow-2xl">
            <div className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-hair bg-card text-ink">
              <Power className="w-5 h-5" />
            </div>
            <h2 className="mt-4 text-[17px] font-semibold text-ink tracking-[-0.015em]">PlacementOps is stopped</h2>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">
              You can close this tab and open your exam browser now.
            </p>
            <div className="mt-4 rounded-control border border-hair bg-card px-3 py-2.5 text-left font-mono text-[11.5px] text-ink-2">
              {quitStoppedPaused ? 'placement resume' : 'placement start'}
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">
              {quitStoppedPaused
                ? 'Auto-start is paused. Run that command (or use the Resume PlacementOps desktop shortcut) to start it again.'
                : 'Run that command to start PlacementOps again.'}
            </p>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title || ''}
        body={confirm?.body || ''}
        danger
        confirmLabel="Delete"
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.onConfirm()}
      />

      <PlacementDetail
        placement={route.view !== 'mock-interview' ? selectedPlacement : null}
        open={Boolean(selectedPlacement && route.view !== 'mock-interview')}
        onClose={route.closeDrive}
        onStatusChange={handleStatusChange}
        onArchive={handleArchive}
        onNotesUpdate={handleNotesUpdate}
        onUpdateDetails={handleUpdatePlacement}
        onAskAgy={handleAskAgyForDrive}
        onMockInterview={(p) => route.openMockInterview(p.id)}
        onOpenResume={(resumeId) => route.openResume(resumeId)}
        prepAvailable={Boolean(prepStatus?.available)}
        onOpenCompanyPrep={(slug) => route.openPrepCompanies(slug)}
        onDelete={handleDelete}
      />

      <AgentDrawer
        open={assistantOpen}
        request={agentRequest}
        onClose={() => setAssistantOpen(false)}
        onPipelineRefresh={() => { fetchData(true); push('Tracker updated by Pops.', 'success'); }}
      />

      <ProfileEditor
        open={profileOpen && Boolean(profile)}
        profile={profile}
        telemetry={onboardingStatus?.telemetry}
        onTelemetryChange={(next) => {
          setOnboardingStatus((prev) => (prev ? { ...prev, telemetry: next } : prev));
          push(next.config_enabled ? 'Anonymous telemetry enabled.' : 'Anonymous telemetry disabled.', 'info');
        }}
        onClose={() => setProfileOpen(false)}
        onSave={handleSaveProfile}
        onOpenOnboarding={() => route.navigate('onboarding')}
      />

      <AddPlacementModal
        open={route.modal === 'add'}
        onClose={route.closeAdd}
        onAdd={handleAddPlacement}
        onRunAgent={handleRunAgent}
        profile={profile}
      />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppInner />
    </ToastProvider>
  );
}
