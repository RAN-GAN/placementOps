import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Placement, PlacementMetrics, CandidateProfile, PlacementStatus, UploadedFile, OnboardingStatus, AppVersionStatus,
} from './types';
import { KanbanBoard } from './components/KanbanBoard';
import { TableView } from './components/TableView';
import { AnalyticsView } from './components/AnalyticsView';
import { PlacementDetail } from './components/PlacementDetail';
import { AddPlacementModal } from './components/AddPlacementModal';
import { ProfileEditor } from './components/ProfileEditor';
import { OnboardingView } from './components/OnboardingView';
import { ResumeEditorView } from './components/ResumeEditorView';
import { MockInterviewView } from './components/MockInterviewView';
import { AgentDrawer, AgentRequest } from './components/AgentDrawer';
import { ToastProvider, useToast } from './ui/Toast';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { useHashRoute, applyFilters, ViewId } from './lib/useFilters';
import { fetchOnboardingStatus, fetchVersionStatus, sendTelemetryPing, updateTelemetryPreferences } from './lib/api';
import {
  Kanban, Table2, BarChart3, Plus, RefreshCw, Sparkles,
  Target, Search, X, Command, Pencil, Compass, FileCode2, Mic,
} from 'lucide-react';

const NAV: { id: ViewId; label: string; Icon: typeof Kanban }[] = [
  { id: 'pipeline', label: 'Pipeline', Icon: Kanban },
  { id: 'table', label: 'Table', Icon: Table2 },
  { id: 'insights', label: 'Insights', Icon: BarChart3 },
  { id: 'resumes', label: 'Resume Editor', Icon: FileCode2 },
  { id: 'mock-interview', label: 'Mock Interview', Icon: Mic },
  { id: 'onboarding', label: 'Setup', Icon: Compass },
];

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
  const [isLoading, setIsLoading] = useState(true);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);
  const [health, setHealth] = useState<{ ok: boolean; message: string }>({ ok: true, message: 'checking…' });
  const [versionInfo, setVersionInfo] = useState<AppVersionStatus | null>(null);
  const [versionChecking, setVersionChecking] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; body: string; onConfirm: () => void } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQ, setPaletteQ] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const didAutoRouteRef = useRef(false);

  const filtered = useMemo(() => applyFilters(placements, route.filters), [placements, route.filters]);
  const selectedPlacement = useMemo(() => {
    if (!route.driveId) return null;
    return placements.find((p) => p.id === route.driveId) || null;
  }, [placements, route.driveId]);

  const fetchData = useCallback(async (quiet = false) => {
    if (!quiet) setIsLoading(true);
    try {
      const [placementsRes, metricsRes, profileRes, healthRes, onboardingRes] = await Promise.all([
        fetch('/api/placements'),
        fetch('/api/metrics'),
        fetch('/api/profile'),
        fetch('/api/health').catch(() => null),
        fetchOnboardingStatus().catch(() => null),
      ]);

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
        setHealth({ ok: true, message: h.db_ok ? `db ok · ${h.placements_count ?? 0} records` : 'db issue' });
        if (typeof h.version === 'string' && h.version) {
          setVersionInfo((prev) => prev || { current_version: h.version, update_available: false, is_dev: h.version === 'dev' });
        }
      } else {
        // fallback: if metrics loaded, we are connected
        setHealth(metricsRes.ok ? { ok: true, message: 'connected' } : { ok: false, message: 'offline' });
      }
    } catch (err) {
      console.error('Failed to fetch data:', err);
      setHealth({ ok: false, message: 'server unreachable' });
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
    try {
      const updated = await updateTelemetryPreferences({ enabled, notice_seen: true });
      setOnboardingStatus((prev) => (prev ? { ...prev, telemetry: updated } : prev));
      push(enabled ? 'Anonymous telemetry enabled.' : 'Anonymous telemetry disabled.', 'info');
    } catch {
      push('Could not save telemetry preference.', 'error');
    }
  };

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement)?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); setPaletteOpen((v) => !v); return;
      }
      if (typing) return;
      if (e.key === '/' && !paletteOpen) { e.preventDefault(); const el = document.getElementById('global-search') as HTMLInputElement | null; el?.focus(); return; }
      if (e.key === 'n') { e.preventDefault(); route.openAdd(); return; }
      if (e.key === 'Escape') { setPaletteOpen(false); }
      if (e.key === 'g') {
        // wait for next key
        const handler = (ev: KeyboardEvent) => {
          const k = ev.key.toLowerCase();
          if (k === 'p') route.navigate('pipeline');
          if (k === 'b') route.navigate('table');
          if (k === 'i') route.navigate('insights');
          if (k === 'r') route.navigate('resumes');
          if (k === 'm') route.navigate('mock-interview');
          window.removeEventListener('keydown', handler, true);
        };
        window.addEventListener('keydown', handler, true);
        window.setTimeout(() => window.removeEventListener('keydown', handler, true), 800);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route, paletteOpen]);

  const handleStatusChange = async (id: number, newStatus: PlacementStatus) => {
    const prev = placements.find((p) => p.id === id)?.status;
    setPlacements((ps) => ps.map((p) => (p.id === id ? { ...p, status: newStatus } : p)));
    try {
      const res = await fetch(`/api/placements/${id}/status`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, note: 'Status updated from dashboard' }),
      });
      if (!res.ok) throw new Error(await res.text());
      push(`Moved to ${newStatus}.`, 'success', prev ? { label: 'Undo', onClick: () => { void handleStatusChange(id, prev); } } : undefined);
      fetchData(true);
    } catch (err) {
      console.error(err);
      setPlacements((ps) => ps.map((p) => (p.id === id && prev ? { ...p, status: prev } : p)));
      push('Could not update status.', 'error');
    }
  };

  const handleNotesUpdate = async (id: number, notes: string) => {
    try {
      const res = await fetch(`/api/placements/${id}/notes`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes }),
      });
      if (!res.ok) throw new Error(await res.text());
      setPlacements((prev) => prev.map((p) => (p.id === id ? { ...p, notes } : p)));
      push('Notes saved.', 'success');
      fetchData(true);
    } catch (err) {
      console.error(err);
      push('Could not save notes.', 'error');
      throw err;
    }
  };

  const handleDelete = async (id: number) => {
    const target = placements.find((p) => p.id === id);
    if (!target) return;
    setConfirm({
      title: `Delete ${target.company_name}?`,
      body: `This removes the drive record (#${String(target.report_number).padStart(3, '0')}) from the tracker. This cannot be undone.`,
      onConfirm: async () => {
        setConfirm(null);
        try {
          const res = await fetch(`/api/placements/${id}`, { method: 'DELETE' });
          if (!res.ok) throw new Error(await res.text());
          setPlacements((prev) => prev.filter((p) => p.id !== id));
          if (route.driveId === id) route.closeDrive();
          push('Drive deleted.', 'success');
          fetchData(true);
        } catch (err) {
          console.error(err);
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
    push('Profile saved to profile.json.', 'success');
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
    push('Drive updated.', 'success');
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
    try {
      const res = await fetch('/api/placements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(placementData),
      });
      if (!res.ok) throw new Error((await res.text()).trim() || 'Failed to record placement drive.');
      push('Drive recorded.', 'success');
      fetchData();
    } catch (err) {
      console.error(err);
      push(err instanceof Error ? err.message : 'Could not record drive.', 'error');
      throw err;
    }
  };

  const handleRunAgent = (prompt: string, attachments: UploadedFile[]) => {
    setAgentRequest({ id: Date.now(), prompt, attachments, freshConversation: true });
    setAssistantOpen(true);
  };

  const paletteItems = useMemo(() => {
    const q = paletteQ.toLowerCase().trim();
    const actions = [
      { id: 'a-pipeline', label: 'Go to Pipeline', run: () => route.navigate('pipeline') },
      { id: 'a-table', label: 'Go to Table', run: () => route.navigate('table') },
      { id: 'a-insights', label: 'Go to Insights', run: () => route.navigate('insights') },
      { id: 'a-resumes', label: 'Go to Resume Editor', run: () => route.navigate('resumes') },
      { id: 'a-mock', label: 'Go to Mock Interview', run: () => route.navigate('mock-interview') },
      { id: 'a-add', label: 'Add a drive', run: () => route.openAdd() },
      { id: 'a-onboarding', label: 'Run onboarding / Import resume', run: () => route.navigate('onboarding') },
      { id: 'a-profile', label: 'Edit profile', run: () => (profile ? setProfileOpen(true) : route.navigate('onboarding')) },
      { id: 'a-agy', label: 'Ask Pops', run: () => setAssistantOpen(true) },
    ];
    const drives = placements.map((p) => ({ id: `d-${p.id}`, label: `${p.company_name} — ${p.role}`, run: () => route.openDrive(p.id) }));
    const all = [...actions, ...drives];
    return q ? all.filter((i) => i.label.toLowerCase().includes(q)).slice(0, 12) : all.slice(0, 10);
  }, [paletteQ, placements, route]);

  const activeLabel = NAV.find((n) => n.id === route.view)?.label || 'Pipeline';

  const needsSetup = Boolean(onboardingStatus && (!onboardingStatus.profile_exists || !onboardingStatus.profile_complete));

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

  return (
    <div className="h-[100dvh] w-screen bg-canvas text-ink flex overflow-hidden">
      {/* Sidebar (desktop) */}
      <aside className="hidden lg:flex w-[208px] shrink-0 flex-col border-r border-hair bg-panel">
        <div className="h-[56px] flex items-center gap-2.5 px-4 border-b border-hair">
          <div className="w-[22px] h-[22px] rounded-[5px] border border-hair-strong grid place-items-center text-ink-2">
            <Target className="w-3 h-3" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-[-0.02em] text-ink truncate">PlacementOps</div>
          </div>
        </div>

        <nav className="p-2 space-y-0.5" aria-label="Primary">
          {NAV.map(({ id, label, Icon }) => {
            const active = route.view === id;
            const count = id === 'pipeline' ? placements.filter((p) => !['Offer','Rejected'].includes(p.status)).length : null;
            return (
              <button key={id} onClick={() => route.navigate(id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full h-8 px-2.5 rounded-control flex items-center gap-2 text-[12px] transition-colors ${active ? 'bg-[#141416] text-white border border-hair-strong' : 'text-ink-2 hover:bg-card-hover hover:text-ink border border-transparent'}`}>
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="flex-1 text-left">{label}</span>
                {count !== null && <span className="font-mono text-[10px] text-ink-4">{count}</span>}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto p-3 border-t border-hair space-y-2">
          {profile ? (
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title="Edit profile.json"
              aria-label="Edit profile"
              className="group w-full rounded-card border border-hair bg-card px-2.5 py-2 text-left transition-colors hover:border-hair-strong hover:bg-card-hover focus:outline-none focus-visible:border-hair-strong"
            >
              <div className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1 text-[12px] text-ink truncate">{profile.name}</div>
                <Pencil className="h-3 w-3 shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-ink-3 truncate">
                {profile.education.branch_code || 'CSE'} · {profile.education.cgpa.toFixed(2)} CGPA · {profile.education.graduation_year}
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => route.navigate('onboarding')}
              className="w-full rounded-card border border-[#4a3512] bg-[#1a1306] px-2.5 py-2 text-left transition-colors hover:border-warn"
            >
              <div className="text-[12px] font-medium text-ink">Complete setup</div>
              <div className="mt-0.5 font-mono text-[10px] text-warn truncate">
                Create profile.json →
              </div>
            </button>
          )}
          <div className="flex items-center gap-1.5 text-[10px] text-ink-3" title={health.message}>
            <span className={`w-1.5 h-1.5 rounded-full ${health.ok ? 'bg-ok' : 'bg-bad'}`} />
            <span className="truncate">{health.message}</span>
          </div>
          {versionInfo && (
            <div className="flex items-center justify-between gap-1.5 text-[10px] text-ink-3">
              <div className="min-w-0 flex items-center gap-1.5 truncate">
                <span className="font-mono text-ink-2 shrink-0">
                  {versionInfo.current_version || 'dev'}
                </span>
                {versionInfo.update_available && versionInfo.latest_version ? (
                  <a
                    href={versionInfo.release_url || 'https://github.com/RAN-GAN/placementOps/releases'}
                    target="_blank"
                    rel="noreferrer"
                    title={`New release ${versionInfo.latest_version} available — run "placement update" or download`}
                    className="truncate rounded border border-[#4a3512] bg-[#1a1306] px-1.5 py-px font-mono text-[9.5px] text-warn hover:border-warn"
                  >
                    Update {versionInfo.latest_version}
                  </a>
                ) : versionInfo.latest_version && !versionInfo.is_dev ? (
                  <span className="text-ok truncate" title={`Running latest release ${versionInfo.latest_version}`}>
                    · Latest
                  </span>
                ) : versionInfo.latest_version && versionInfo.is_dev ? (
                  <span className="text-ink-4 truncate" title={`Latest release is ${versionInfo.latest_version}`}>
                    · rel {versionInfo.latest_version}
                  </span>
                ) : versionInfo.error ? (
                  <span className="text-ink-4 truncate" title={versionInfo.error}>
                    · offline
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void checkVersion(true)}
                disabled={versionChecking}
                title="Check for updates"
                aria-label="Check for updates"
                className="grid h-5 w-5 shrink-0 place-items-center rounded text-ink-4 hover:text-ink disabled:opacity-50"
              >
                <RefreshCw className={`h-2.5 w-2.5 ${versionChecking ? 'animate-spin' : ''}`} />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Header */}
        <header className="h-[56px] flex-none flex items-center gap-2 px-3 sm:px-4 border-b border-hair bg-canvas">
          <div className="lg:hidden flex items-center gap-2 shrink-0 mr-1">
            <div className="w-[22px] h-[22px] rounded-[5px] border border-hair-strong grid place-items-center text-ink-2">
              <Target className="w-3 h-3" />
            </div>
            <span className="text-[13px] font-semibold tracking-[-0.02em] text-ink">{activeLabel}</span>
          </div>

          <div className="hidden lg:block text-[15px] font-semibold tracking-[-0.015em] text-ink">{activeLabel}</div>

          {versionInfo?.update_available && versionInfo.latest_version && (
            <a
              href={versionInfo.release_url || 'https://github.com/RAN-GAN/placementOps/releases'}
              target="_blank"
              rel="noreferrer"
              title={`Update available (${versionInfo.current_version} → ${versionInfo.latest_version}). Run "placement update" in terminal.`}
              className="lg:hidden inline-flex items-center rounded-control border border-[#4a3512] bg-[#1a1306] px-2 py-1 font-mono text-[10.5px] text-warn shrink-0"
            >
              Update {versionInfo.latest_version}
            </a>
          )}

          <div className="flex-1 min-w-0 max-w-[420px] ml-auto lg:ml-4">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-ink-4 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input id="global-search" value={route.filters.q}
                onChange={(e) => route.setFilters({ q: e.target.value })}
                placeholder="Search drives…  (/)" aria-label="Search drives"
                className="w-full h-8 pl-8 pr-8 bg-card border border-hair rounded-control text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong" />
              {route.filters.q && (
                <button onClick={() => route.setFilters({ q: '' })} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <button onClick={() => { fetchData(true); push('Refreshing…', 'info'); }} title="Refresh" aria-label="Refresh"
            className="grid place-items-center h-8 w-8 rounded-control border border-hair text-ink-3 hover:text-ink hover:border-hair-strong hover:bg-card-hover shrink-0">
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>

          <button onClick={() => setPaletteOpen(true)} title="Command palette (Ctrl+K)" aria-label="Command palette"
            className="hidden sm:grid place-items-center h-8 w-8 rounded-control border border-hair text-ink-3 hover:text-ink hover:border-hair-strong hover:bg-card-hover shrink-0">
            <Command className="w-3.5 h-3.5" />
          </button>

          <button onClick={() => setAssistantOpen(true)} title="Ask Pops" aria-label="Ask Pops"
            className="flex h-8 items-center gap-1.5 rounded-control border border-hair px-2.5 text-[12px] text-ink-2 hover:border-hair-strong hover:bg-card-hover hover:text-white shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Ask Pops</span>
          </button>

          <button onClick={route.openAdd} aria-label="Add drive"
            className="flex h-8 items-center gap-1.5 rounded-control border border-white/20 bg-[#ededed] px-2.5 text-[12px] font-semibold text-black hover:bg-white shrink-0">
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Add drive</span>
          </button>
        </header>

        {/* One-time telemetry transparency notice */}
        {onboardingStatus?.telemetry?.configured && onboardingStatus.telemetry.enabled && !onboardingStatus.telemetry.notice_seen && (
          <div className="flex-none border-b border-hair bg-panel/90 px-4 py-2 text-[12px] flex flex-wrap items-center justify-between gap-2">
            <span className="text-ink-2">
              PlacementOps sends anonymous feature &amp; OS/version counts to improve the tool — never your profile, resumes, or company data. Change anytime in Profile.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleTelemetryChoice(false)}
                className="h-7 rounded-control border border-hair px-2.5 text-[11px] text-ink-3 hover:border-hair-strong hover:text-white"
              >
                Disable
              </button>
              <button
                type="button"
                onClick={() => void handleTelemetryChoice(true)}
                className="h-7 rounded-control border border-hair-strong bg-[#1b1b1f] px-2.5 text-[11px] font-medium text-white hover:bg-[#25252b]"
              >
                Got it
              </button>
            </div>
          </div>
        )}

        {/* Content */}
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {route.view === 'pipeline' && (
            <KanbanBoard placements={filtered} allPlacements={placements}
              filters={route.filters} onFiltersChange={route.setFilters}
              onSelect={(p) => route.openDrive(p.id)} onStatusChange={handleStatusChange} />
          )}
          {route.view === 'table' && (
            <TableView placements={filtered} allCount={placements.length}
              filters={route.filters} onFiltersChange={route.setFilters}
              onSelect={(p) => route.openDrive(p.id)} onStatusChange={handleStatusChange} onDelete={handleDelete} />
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
        </main>

        {/* Mobile bottom nav */}
        <nav className="lg:hidden flex-none border-t border-hair bg-panel grid grid-cols-6" aria-label="Primary">
          {NAV.map(({ id, label, Icon }) => {
            const active = route.view === id;
            return (
              <button key={id} onClick={() => route.navigate(id)} aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 py-2.5 min-h-[52px] text-[10px] ${active ? 'text-white' : 'text-ink-4'}`}>
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Command palette */}
      {paletteOpen && (
        <div className="fixed inset-0 z-palette bg-black/70 anim-fade flex items-start justify-center p-4 pt-[12vh]" onClick={(e) => { if (e.target === e.currentTarget) setPaletteOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label="Command palette" className="w-full max-w-[560px] rounded-sheet border border-hair-strong bg-panel overflow-hidden shadow-2xl">
            <div className="flex items-center gap-2 px-3 border-b border-hair">
              <Search className="w-4 h-4 text-ink-4 shrink-0" />
              <input autoFocus value={paletteQ} onChange={(e) => setPaletteQ(e.target.value)}
                placeholder="Jump to a drive or action…"
                className="w-full h-11 bg-transparent text-[13px] text-ink placeholder:text-ink-4 outline-none"
                onKeyDown={(e) => { if (e.key === 'Escape') setPaletteOpen(false); if (e.key === 'Enter' && paletteItems[0]) { paletteItems[0].run(); setPaletteOpen(false); setPaletteQ(''); } }} />
              <span className="text-[10px] font-mono text-ink-4 border border-hair rounded px-1.5 py-0.5">ESC</span>
            </div>
            <div className="max-h-[320px] overflow-y-auto p-1">
              {paletteItems.map((item) => (
                <button key={item.id} onClick={() => { item.run(); setPaletteOpen(false); setPaletteQ(''); }}
                  className="w-full text-left px-3 py-2 rounded-control text-[12px] text-ink-2 hover:bg-card-hover hover:text-white">
                  {item.label}
                </button>
              ))}
              {paletteItems.length === 0 && <div className="px-3 py-6 text-center text-[12px] text-ink-4">No matches.</div>}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog open={!!confirm} title={confirm?.title || ''} body={confirm?.body || ''} danger confirmLabel="Delete"
        onClose={() => setConfirm(null)} onConfirm={() => confirm?.onConfirm()} />

      {selectedPlacement && route.view !== 'mock-interview' && (
        <PlacementDetail
          placement={selectedPlacement}
          onClose={route.closeDrive}
          onStatusChange={handleStatusChange}
          onNotesUpdate={handleNotesUpdate}
          onUpdateDetails={handleUpdatePlacement}
          onAskAgy={handleAskAgyForDrive}
          onMockInterview={(p) => route.openMockInterview(p.id)}
          onOpenResume={(resumeId) => route.openResume(resumeId)}
          onDelete={handleDelete}
        />
      )}

      <AgentDrawer open={assistantOpen} request={agentRequest}
        onClose={() => setAssistantOpen(false)}
        onPipelineRefresh={() => { fetchData(true); push('Tracker updated by Pops.', 'success'); }} />

      {profileOpen && profile && (
        <ProfileEditor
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
      )}

      {route.modal === 'add' && (
        <AddPlacementModal onClose={route.closeAdd} onAdd={handleAddPlacement} onRunAgent={handleRunAgent} profile={profile} />
      )}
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
