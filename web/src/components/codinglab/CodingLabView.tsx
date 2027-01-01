import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  FlaskConical,
  Globe,
  TerminalSquare,
  ScrollText,
  Sparkles,
  BookOpen,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { Button, ConfirmDialog, Modal, useToast } from '../../ui';
import {
  ChallengeManifest,
  CodingLabStatus,
  CodingSession,
  CodingSessionDetails,
  FileNode,
  TestAttempt,
  buildWSURL,
  createDir,
  createSession,
  deleteFile,
  extendSession,
  fetchChallenges,
  fetchHistory,
  fetchHistoryDetail,
  fetchStatus,
  fetchTests,
  fetchTree,
  readFile,
  renameFile,
  resetFile,
  runTests,
  setupDocker,
  startSession,
  stopSession,
  submitSession,
  syncChallenges,
  writeFile,
} from './api';
import { FileExplorer } from './FileExplorer';
import { CodeTabs, OpenTab } from './CodeTabs';
import { TerminalPane } from './TerminalPane';
import { LogsPane } from './LogsPane';
import { TestPanel } from './TestPanel';
import { PreviewPane } from './PreviewPane';
import { AssistantPane } from './AssistantPane';
import { BriefPane } from './BriefPane';
import { SessionBar } from './SessionBar';
import { CodingLabSpawnLoader, SpawnPhase } from './CodingLabSpawnLoader';
import { CodingLabSubmitLoader, SubmitPhase } from './CodingLabSubmitLoader';
import { CodingLabReportView } from './CodingLabReportView';
import { CodingLabLobby } from './CodingLabLobby';
import { QuickOpenModal } from './QuickOpenModal';
import { flattenFilePaths } from './labUtils';

type RightTab = 'brief' | 'tests' | 'preview' | 'pops';
type BottomTab = 'terminal' | 'logs';

interface CodingLabViewProps {
  onSessionActiveChange?: (active: boolean) => void;
}

export const CodingLabView: React.FC<CodingLabViewProps> = ({ onSessionActiveChange }) => {
  const { push } = useToast();

  const [status, setStatus] = useState<CodingLabStatus | null>(null);
  const [challenges, setChallenges] = useState<ChallengeManifest[]>([]);
  const [loading, setLoading] = useState(true);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [spawningChallenge, setSpawningChallenge] = useState<ChallengeManifest | null>(null);
  const [spawnPhase, setSpawnPhase] = useState<SpawnPhase>('creating');

  const [session, setSession] = useState<CodingSession | null>(null);
  const [token, setToken] = useState<string>('');

  const [tree, setTree] = useState<FileNode[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const [resettingFile, setResettingFile] = useState(false);

  const [attempts, setAttempts] = useState<TestAttempt[]>([]);
  const [runningTests, setRunningTests] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitPhase, setSubmitPhase] = useState<SubmitPhase>('saving');
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [timeUpOpen, setTimeUpOpen] = useState(false);
  const [extending, setExtending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>('tests');
  const [bottomTab, setBottomTab] = useState<BottomTab>('logs');
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [bottomOpen, setBottomOpen] = useState(true);
  const [quickOpen, setQuickOpen] = useState(false);
  const [previewReloadSignal, setPreviewReloadSignal] = useState(0);

  // Resizable split panes (persisted in localStorage)
  const [explorerWidth, setExplorerWidth] = useState<number>(() => {
    const raw = Number(window.localStorage.getItem('codinglab.explorerW'));
    return Number.isFinite(raw) && raw >= 170 && raw <= 380 ? raw : 236;
  });
  const [rightWidth, setRightWidth] = useState<number>(() => {
    const raw = Number(window.localStorage.getItem('codinglab.rightW'));
    return Number.isFinite(raw) && raw >= 280 && raw <= 620 ? raw : 390;
  });
  const [bottomHeight, setBottomHeight] = useState<number>(() => {
    const raw = Number(window.localStorage.getItem('codinglab.bottomH'));
    return Number.isFinite(raw) && raw >= 120 && raw <= 460 ? raw : 210;
  });
  const [draggingPane, setDraggingPane] = useState<'explorer' | 'right' | 'bottom' | null>(null);

  const flatFiles = useMemo(() => flattenFilePaths(tree), [tree]);
  const latestAttempt = attempts.length > 0 ? attempts[attempts.length - 1] : null;
  const latestAllPass =
    !!latestAttempt &&
    !latestAttempt.error &&
    latestAttempt.total > 0 &&
    latestAttempt.failed === 0 &&
    (latestAttempt.result?.failed_suites ?? 0) === 0;

  const [history, setHistory] = useState<CodingSession[]>([]);
  const [reportDetails, setReportDetails] = useState<CodingSessionDetails | null>(null);
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);
  const [briefChallenge, setBriefChallenge] = useState<ChallengeManifest | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [settingUpDocker, setSettingUpDocker] = useState(false);
  const [syncingChallenges, setSyncingChallenges] = useState(false);

  const isLabActive =
    reportDetails === null && (spawningChallenge !== null || (session !== null && session.state === 'RUNNING'));

  useEffect(() => {
    onSessionActiveChange?.(isLabActive);
  }, [isLabActive, onSessionActiveChange]);

  useEffect(() => {
    return () => {
      onSessionActiveChange?.(false);
    };
  }, [onSessionActiveChange]);

  const handleCopyCommand = (cmd: string) => {
    void navigator.clipboard?.writeText(cmd).then(() => {
      setCopiedCmd(cmd);
      push('Command copied to clipboard', 'success');
      window.setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1800);
    });
  };

  const handleDockerSetup = async () => {
    setSettingUpDocker(true);
    try {
      const res = await setupDocker();
      setStatus((prev) => ({
        docker: res.docker,
        active_sessions: prev?.active_sessions ?? 0,
      }));
      if (res.started) {
        push(res.message || 'Docker is ready!', 'success');
      } else if (res.needs_relogin) {
        push(res.message || 'Log out and back in once to finish Docker setup.', 'info');
      } else if (res.action_error) {
        push(res.action_error, 'error');
      } else if (res.message) {
        push(res.message, 'info');
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to configure Docker', 'error');
    } finally {
      setSettingUpDocker(false);
    }
  };

  const handleSyncChallenges = async () => {
    setSyncingChallenges(true);
    try {
      const res = await syncChallenges();
      setChallenges(res.challenges || []);
      if (res.updated) {
        push(`Synced ${res.count} challenge${res.count === 1 ? '' : 's'} from GitHub.`, 'success');
      } else {
        push(`Challenges are already up to date (${res.count}).`, 'info');
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to sync challenges', 'error');
    } finally {
      setSyncingChallenges(false);
    }
  };

  const eventsWSRef = useRef<WebSocket | null>(null);

  const loadLobby = useCallback(async () => {
    setLoading(true);
    try {
      const [st, ch, hist] = await Promise.all([
        fetchStatus(),
        fetchChallenges(),
        fetchHistory().catch(() => [] as CodingSession[]),
      ]);
      setStatus(st);
      setChallenges(ch);
      setHistory(hist);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to load Coding Lab', 'error');
    } finally {
      setLoading(false);
    }
  }, [push]);

  useEffect(() => {
    void loadLobby();
  }, [loadLobby]);

  const refreshTree = useCallback(async (sid: string, tok: string) => {
    try {
      const next = await fetchTree(sid, tok);
      setTree(next);
    } catch {
      // Ignore transient refresh errors.
    }
  }, []);

  // Subscribe to session fsnotify & state WS when running.
  useEffect(() => {
    if (!session || !token || session.state !== 'RUNNING') {
      eventsWSRef.current?.close();
      eventsWSRef.current = null;
      return;
    }
    const ws = new WebSocket(buildWSURL(session.id, token, 'events'));
    eventsWSRef.current = ws;
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === 'files_changed') {
          void refreshTree(session.id, token);
        } else if (msg.type === 'state' && msg.session) {
          setSession(msg.session);
        }
      } catch {
        // Ignore malformed event frames.
      }
    };
    return () => {
      ws.close();
      eventsWSRef.current = null;
    };
  }, [session?.id, session?.state, token, refreshTree]);

  const handleLaunch = async (ch: ChallengeManifest) => {
    setStartingId(`${ch.id}@${ch.version}`);
    setSpawningChallenge(ch);
    setSpawnPhase('creating');
    setReportDetails(null);
    setTimeUpOpen(false);
    setSubmitConfirmOpen(false);
    setTabs([]);
    setActivePath(null);
    setAttempts([]);
    setRightTab('brief');
    setBriefChallenge(null);
    try {
      const created = await createSession(ch.id, ch.version);
      setSession(created.session);
      setToken(created.token);
      setSpawnPhase('booting');
      const started = await startSession(created.session.id, created.token);
      setSpawnPhase('indexing');
      await refreshTree(started.id, created.token);
      const hist = await fetchTests(started.id, created.token).catch(() => []);
      setAttempts(hist);
      setSession(started);
      push(`${ch.title} is ready!`, 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to start Coding Lab session', 'error');
    } finally {
      setStartingId(null);
      setSpawningChallenge(null);
    }
  };

  const handleSelectFile = async (filePath: string) => {
    if (!session || !token) return;
    if (tabs.some((t) => t.path === filePath)) {
      setActivePath(filePath);
      return;
    }
    try {
      const content = await readFile(session.id, token, filePath);
      setTabs((prev) => [...prev, { path: filePath, content, savedContent: content }]);
      setActivePath(filePath);
    } catch (err) {
      push(err instanceof Error ? err.message : `Could not open ${filePath}`, 'error');
    }
  };

  const handleChangeContent = (filePath: string, content: string) => {
    setTabs((prev) => prev.map((t) => (t.path === filePath ? { ...t, content } : t)));
  };

  const handleSaveTab = async (filePath: string) => {
    if (!session || !token) return;
    const tab = tabs.find((t) => t.path === filePath);
    if (!tab) return;
    setSavingFile(true);
    try {
      await writeFile(session.id, token, filePath, tab.content);
      setTabs((prev) =>
        prev.map((t) => (t.path === filePath ? { ...t, savedContent: tab.content } : t)),
      );
      push(`Saved ${filePath}`, 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : `Failed to save ${filePath}`, 'error');
    } finally {
      setSavingFile(false);
    }
  };

  const handleResetTab = async (filePath: string) => {
    if (!session || !token) return;
    if (!window.confirm(`Reset "${filePath}" back to the original challenge version? This will discard your changes to this file.`)) {
      return;
    }
    setResettingFile(true);
    try {
      const original = await resetFile(session.id, token, filePath);
      setTabs((prev) =>
        prev.map((t) =>
          t.path === filePath ? { ...t, content: original, savedContent: original } : t,
        ),
      );
      push(`Reset ${filePath} to original`, 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : `Failed to reset ${filePath}`, 'error');
    } finally {
      setResettingFile(false);
    }
  };

  const handleCloseTab = (filePath: string) => {
    const tab = tabs.find((t) => t.path === filePath);
    if (tab && tab.content !== tab.savedContent) {
      if (!window.confirm(`Close "${filePath}" with unsaved changes?`)) return;
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== filePath);
      if (activePath === filePath) {
        setActivePath(next.length > 0 ? next[next.length - 1].path : null);
      }
      return next;
    });
  };

  const handleCreateFile = async (filePath: string) => {
    if (!session || !token) return;
    try {
      await writeFile(session.id, token, filePath, '');
      await refreshTree(session.id, token);
      await handleSelectFile(filePath);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to create file', 'error');
    }
  };

  const handleCreateFolder = async (dirPath: string) => {
    if (!session || !token) return;
    try {
      await createDir(session.id, token, dirPath);
      await refreshTree(session.id, token);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to create folder', 'error');
    }
  };

  const handleRename = async (oldPath: string, newPath: string) => {
    if (!session || !token) return;
    try {
      await renameFile(session.id, token, oldPath, newPath);
      setTabs((prev) => prev.map((t) => (t.path === oldPath ? { ...t, path: newPath } : t)));
      if (activePath === oldPath) setActivePath(newPath);
      await refreshTree(session.id, token);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to rename path', 'error');
    }
  };

  const handleDelete = async (targetPath: string) => {
    if (!session || !token) return;
    try {
      await deleteFile(session.id, token, targetPath);
      setTabs((prev) => prev.filter((t) => t.path !== targetPath && !t.path.startsWith(`${targetPath}/`)));
      if (activePath === targetPath || activePath?.startsWith(`${targetPath}/`)) {
        setActivePath(null);
      }
      await refreshTree(session.id, token);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to delete path', 'error');
    }
  };

  const handleRunTests = async () => {
    if (!session || !token) return;
    setRunningTests(true);
    setRightTab('tests');
    try {
      const attempt = await runTests(session.id, token);
      setAttempts((prev) => [...prev, attempt]);
      if (attempt.error) {
        push(`Test run #${attempt.attempt} encountered an error`, 'error');
      } else if (attempt.failed === 0 && attempt.total > 0) {
        push(`All ${attempt.passed} tests passed!`, 'success');
      } else {
        push(`${attempt.passed} passed, ${attempt.failed} failed`, 'info');
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to run tests', 'error');
    } finally {
      setRunningTests(false);
    }
  };

  const handleStop = async () => {
    if (!session || !token) return;
    setStopping(true);
    try {
      await stopSession(session.id, token);
      setSession(null);
      setToken('');
      setTabs([]);
      setActivePath(null);
      await loadLobby();
      push('Coding Lab session stopped.', 'info');
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to stop session', 'error');
    } finally {
      setStopping(false);
    }
  };

  const handleSubmit = async () => {
    if (!session || !token) return;
    setSubmitConfirmOpen(false);
    setTimeUpOpen(false);
    setSubmitting(true);
    setSubmitPhase('saving');
    try {
      const dirtyTabs = tabs.filter((t) => t.content !== t.savedContent);
      if (dirtyTabs.length > 0) {
        await Promise.all(
          dirtyTabs.map((t) => writeFile(session.id, token, t.path, t.content)),
        );
        setTabs((prev) => prev.map((t) => ({ ...t, savedContent: t.content })));
      }
      setSubmitPhase('testing');
      const timer1 = window.setTimeout(() => setSubmitPhase('packaging'), 3500);
      const timer2 = window.setTimeout(() => setSubmitPhase('stopping'), 7500);
      try {
        const res = await submitSession(session.id, token);
        window.clearTimeout(timer1);
        window.clearTimeout(timer2);
        setSession(res.session);
        const details = await fetchHistoryDetail(res.session.id).catch(() => ({
          session: res.session,
          report: res.report,
          patch: res.patch,
          attempts,
          assistant_messages: [],
        }));
        setReportDetails(details);
        push('Solution submitted! Generating AI evaluation…', 'success');
      } catch (err) {
        window.clearTimeout(timer1);
        window.clearTimeout(timer2);
        throw err;
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to submit session', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExtend = async (minutes: number) => {
    if (!session || !token) return;
    setExtending(true);
    try {
      const updated = await extendSession(session.id, token, minutes);
      setSession(updated);
      setTimeUpOpen(false);
      push(`Added ${minutes} more minutes.`, 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not extend session time', 'error');
    } finally {
      setExtending(false);
    }
  };

  const handleOpenHistory = async (sessionId: string) => {
    setLoadingHistoryId(sessionId);
    try {
      const details = await fetchHistoryDetail(sessionId);
      setReportDetails(details);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to load past session', 'error');
    } finally {
      setLoadingHistoryId(null);
    }
  };

  // Close tab helper...
  const handleSelectFileRef = useRef(handleSelectFile);
  handleSelectFileRef.current = handleSelectFile;
  const handleRunTestsRef = useRef(handleRunTests);
  handleRunTestsRef.current = handleRunTests;

  // Global IDE keyboard shortcuts when a lab session is active
  useEffect(() => {
    if (!session || session.state !== 'RUNNING' || reportDetails !== null) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setQuickOpen(true);
      } else if (mod && e.shiftKey && e.key === 'Enter') {
        e.preventDefault();
        void handleRunTestsRef.current();
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setExplorerOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session?.id, session?.state, reportDetails]);

  // Smooth drag resizing for Explorer, Right Pane, and Bottom Panel
  const startResize = (pane: 'explorer' | 'right' | 'bottom', e: React.MouseEvent) => {
    e.preventDefault();
    setDraggingPane(pane);
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = pane === 'explorer' ? explorerWidth : rightWidth;
    const startH = bottomHeight;

    const onMove = (ev: MouseEvent) => {
      if (pane === 'explorer') {
        const next = Math.max(170, Math.min(380, startW + (ev.clientX - startX)));
        setExplorerWidth(next);
        window.localStorage.setItem('codinglab.explorerW', String(next));
      } else if (pane === 'right') {
        const next = Math.max(280, Math.min(620, startW - (ev.clientX - startX)));
        setRightWidth(next);
        window.localStorage.setItem('codinglab.rightW', String(next));
      } else {
        const next = Math.max(120, Math.min(460, startH - (ev.clientY - startY)));
        setBottomHeight(next);
        window.localStorage.setItem('codinglab.bottomH', String(next));
      }
    };
    const onUp = () => {
      setDraggingPane(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Post-submit or past-run report + AI evaluation + Pops transcript view
  if (reportDetails !== null) {
    return (
      <CodingLabReportView
        details={reportDetails}
        onDetailsChange={setReportDetails}
        onBack={() => {
          setReportDetails(null);
          setSession(null);
          setToken('');
          void loadLobby();
        }}
      />
    );
  }

  // Creative pixel diorama loader while a lab is spawning
  if (spawningChallenge) {
    return (
      <CodingLabSpawnLoader
        challenge={spawningChallenge}
        phase={spawnPhase}
      />
    );
  }

  // Active IDE workspace
  if (session && session.state === 'RUNNING') {
    const rightTabs: { id: RightTab; label: string; Icon: typeof BookOpen; badge?: React.ReactNode }[] = [
      { id: 'brief', label: 'Brief', Icon: BookOpen },
      {
        id: 'tests',
        label: 'Tests',
        Icon: FlaskConical,
        badge: latestAttempt ? (
          <span
            className={`ml-0.5 w-1.5 h-1.5 rounded-full shrink-0 ${
              latestAllPass ? 'bg-ok' : 'bg-bad'
            }`}
          />
        ) : undefined,
      },
      { id: 'preview', label: 'Preview', Icon: Globe },
      { id: 'pops', label: 'Pops', Icon: Sparkles },
    ];

    return (
      <div
        className={`flex flex-col h-full bg-canvas overflow-hidden ${
          draggingPane === 'explorer' || draggingPane === 'right'
            ? 'select-none cursor-col-resize'
            : draggingPane === 'bottom'
              ? 'select-none cursor-row-resize'
              : ''
        }`}
      >
        <SessionBar
          session={session}
          submitting={submitting}
          stopping={stopping}
          explorerOpen={explorerOpen}
          onToggleExplorer={() => setExplorerOpen((prev) => !prev)}
          onQuickOpen={() => setQuickOpen(true)}
          onExpire={() => setTimeUpOpen(true)}
          onSubmit={() => setSubmitConfirmOpen(true)}
          onStop={() => void handleStop()}
        />

        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left: Resizable File Explorer */}
          {explorerOpen && (
            <>
              <div style={{ width: explorerWidth }} className="shrink-0 min-h-0">
                <FileExplorer
                  files={tree}
                  activePath={activePath}
                  onSelectFile={(p) => void handleSelectFile(p)}
                  onCreateFile={handleCreateFile}
                  onCreateFolder={handleCreateFolder}
                  onRename={handleRename}
                  onDelete={handleDelete}
                  onRefresh={() => void refreshTree(session.id, token)}
                />
              </div>
              <div
                role="separator"
                aria-orientation="vertical"
                title="Drag to resize · Double-click to reset"
                onMouseDown={(e) => startResize('explorer', e)}
                onDoubleClick={() => {
                  setExplorerWidth(236);
                  window.localStorage.setItem('codinglab.explorerW', '236');
                }}
                className={`w-[3px] shrink-0 cursor-col-resize transition-colors ${
                  draggingPane === 'explorer' ? 'bg-accent' : 'bg-hair hover:bg-accent/60'
                }`}
              />
            </>
          )}

          {/* Center: CodeMirror 6 Tabs + Collapsible Resizable Bottom Drawer */}
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0">
              <CodeTabs
                tabs={tabs}
                activePath={activePath}
                saving={savingFile}
                resetting={resettingFile}
                onSelectTab={setActivePath}
                onCloseTab={handleCloseTab}
                onChangeContent={handleChangeContent}
                onSaveTab={(p) => void handleSaveTab(p)}
                onResetTab={(p) => void handleResetTab(p)}
                onQuickOpen={() => setQuickOpen(true)}
              />
            </div>

            {bottomOpen && (
              <div
                role="separator"
                aria-orientation="horizontal"
                title="Drag to resize · Double-click to reset"
                onMouseDown={(e) => startResize('bottom', e)}
                onDoubleClick={() => {
                  setBottomHeight(210);
                  window.localStorage.setItem('codinglab.bottomH', '210');
                }}
                className={`h-[3px] shrink-0 cursor-row-resize transition-colors ${
                  draggingPane === 'bottom' ? 'bg-accent' : 'bg-hair hover:bg-accent/60'
                }`}
              />
            )}

            <div
              style={bottomOpen ? { height: bottomHeight } : undefined}
              className="flex flex-col bg-editor shrink-0"
            >
              <div className="h-8 px-2 border-b border-hair bg-panel flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setBottomTab('logs');
                      setBottomOpen(true);
                    }}
                    className={`h-6 px-2.5 rounded-control text-[11px] font-medium flex items-center gap-1.5 transition-colors border ${
                      bottomTab === 'logs' && bottomOpen
                        ? 'bg-elevated text-ink border-hair-strong'
                        : 'text-ink-3 hover:text-ink border-transparent'
                    }`}
                  >
                    <ScrollText className="w-3 h-3" />
                    Logs
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBottomTab('terminal');
                      setBottomOpen(true);
                    }}
                    className={`h-6 px-2.5 rounded-control text-[11px] font-medium flex items-center gap-1.5 transition-colors border ${
                      bottomTab === 'terminal' && bottomOpen
                        ? 'bg-elevated text-ink border-hair-strong'
                        : 'text-ink-3 hover:text-ink border-transparent'
                    }`}
                  >
                    <TerminalSquare className="w-3 h-3" />
                    Terminal
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setBottomOpen((v) => !v)}
                  title={bottomOpen ? 'Collapse panel' : 'Expand panel'}
                  aria-label={bottomOpen ? 'Collapse bottom panel' : 'Expand bottom panel'}
                  className="h-6 w-6 rounded-control grid place-items-center text-ink-4 hover:text-ink hover:bg-card transition-colors"
                >
                  {bottomOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
                </button>
              </div>
              {bottomOpen && (
                <>
                  <div className={`flex-1 min-h-0 ${bottomTab === 'logs' ? 'block' : 'hidden'}`}>
                    <LogsPane
                      sessionId={session.id}
                      token={token}
                      services={Object.keys(session.endpoints || { app: true })}
                      running={session.state === 'RUNNING'}
                      onServiceRestarted={(updated) => {
                        if (updated) setSession(updated);
                        setPreviewReloadSignal((n) => n + 1);
                      }}
                    />
                  </div>
                  <div className={`flex-1 min-h-0 ${bottomTab === 'terminal' ? 'block' : 'hidden'}`}>
                    <TerminalPane
                      sessionId={session.id}
                      token={token}
                      services={Object.keys(session.endpoints || { app: true })}
                      running={session.state === 'RUNNING'}
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize · Double-click to reset"
            onMouseDown={(e) => startResize('right', e)}
            onDoubleClick={() => {
              setRightWidth(390);
              window.localStorage.setItem('codinglab.rightW', '390');
            }}
            className={`w-[3px] shrink-0 cursor-col-resize transition-colors ${
              draggingPane === 'right' ? 'bg-accent' : 'bg-hair hover:bg-accent/60'
            }`}
          />

          {/* Right: Crisp Underline Brief / Tests / Preview / Pops */}
          <div style={{ width: rightWidth }} className="shrink-0 flex flex-col min-h-0 bg-panel">
            <div role="tablist" aria-label="Workspace inspector" className="h-9 flex border-b border-hair shrink-0">
              {rightTabs.map(({ id, label, Icon, badge }) => {
                const active = rightTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setRightTab(id)}
                    className={`flex-1 flex items-center justify-center gap-1 text-[11px] font-medium border-b-2 transition-colors ${
                      active
                        ? 'border-accent text-ink bg-card'
                        : 'border-transparent text-ink-3 hover:text-ink'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                    {badge}
                  </button>
                );
              })}
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              {rightTab === 'brief' ? (
                <BriefPane
                  title={session.challenge_title}
                  version={session.challenge_version}
                  difficulty={session.difficulty}
                  durationMinutes={session.duration_minutes}
                  language={session.language}
                  brief={session.brief}
                />
              ) : rightTab === 'tests' ? (
                <TestPanel
                  attempts={attempts}
                  runningTests={runningTests}
                  canRun={session.state === 'RUNNING'}
                  onRunTests={() => void handleRunTests()}
                />
              ) : rightTab === 'preview' ? (
                <PreviewPane
                  previewUrls={session.preview_urls || {}}
                  running={session.state === 'RUNNING'}
                  reloadSignal={previewReloadSignal}
                />
              ) : (
                <AssistantPane
                  sessionId={session.id}
                  token={token}
                  activeFile={activePath}
                />
              )}
            </div>
          </div>
        </div>

        <QuickOpenModal
          open={quickOpen}
          files={flatFiles}
          onClose={() => setQuickOpen(false)}
          onSelect={(p) => void handleSelectFile(p)}
        />

        <ConfirmDialog
          open={submitConfirmOpen}
          title="Submit your solution?"
          body="This will save any open files, run the final locked test suite, collect your diff, stop the containers, and generate your AI evaluation."
          confirmLabel="Submit"
          onConfirm={() => void handleSubmit()}
          onClose={() => setSubmitConfirmOpen(false)}
        />

        <Modal
          open={timeUpOpen}
          onClose={() => {}}
          ariaLabel="Time's up"
          zClass="z-modal"
          panelClassName="w-full max-w-[440px] rounded-sheet border border-warn-line bg-panel p-5 shadow-2xl space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-control border border-warn-line bg-warn-bg grid place-items-center shrink-0">
              <Clock className="w-4 h-4 text-warn" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Time&apos;s up</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">
                Your timer hit <span className="font-mono text-ink">00:00</span>. Extend your time or submit as is.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {[5, 10, 15].map((mins) => (
              <Button
                key={mins}
                variant="secondary"
                size="sm"
                loading={extending}
                disabled={extending || submitting}
                onClick={() => void handleExtend(mins)}
              >
                +{mins} min
              </Button>
            ))}
            <div className="ml-auto">
              <Button
                variant="primary"
                size="sm"
                loading={submitting}
                disabled={extending || submitting}
                onClick={() => void handleSubmit()}
              >
                Submit as is
              </Button>
            </div>
          </div>
        </Modal>

        {submitting && (
          <CodingLabSubmitLoader
            challengeTitle={session.challenge_title}
            phase={submitPhase}
          />
        )}
      </div>
    );
  }

  // Lobby: Apple-inspired Coding Lab catalog & past runs ledger
  return (
    <CodingLabLobby
      status={status}
      challenges={challenges}
      history={history}
      loading={loading}
      startingId={startingId}
      loadingHistoryId={loadingHistoryId}
      settingUpDocker={settingUpDocker}
      syncingChallenges={syncingChallenges}
      copiedCmd={copiedCmd}
      briefChallenge={briefChallenge}
      onSetBriefChallenge={setBriefChallenge}
      onRefresh={() => void loadLobby()}
      onSyncChallenges={() => void handleSyncChallenges()}
      onLaunch={(ch) => void handleLaunch(ch)}
      onOpenHistory={(id) => void handleOpenHistory(id)}
      onCopyCommand={handleCopyCommand}
      onDockerSetup={() => void handleDockerSetup()}
    />
  );
};
