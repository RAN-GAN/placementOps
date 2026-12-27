import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Code2,
  Play,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  FlaskConical,
  Globe,
  FileText,
  ArrowLeft,
  Copy,
  Check,
  ExternalLink,
  TerminalSquare,
  ScrollText,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import { Button, Modal, useToast } from '../../ui';
import {
  ChallengeManifest,
  CodingLabStatus,
  CodingSession,
  FileNode,
  TestAttempt,
  buildWSURL,
  createDir,
  createSession,
  deleteFile,
  fetchChallenges,
  fetchStatus,
  fetchTests,
  fetchTree,
  readFile,
  renameFile,
  runTests,
  setupDocker,
  startSession,
  stopSession,
  submitSession,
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

  const [attempts, setAttempts] = useState<TestAttempt[]>([]);
  const [runningTests, setRunningTests] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>('tests');
  const [bottomTab, setBottomTab] = useState<BottomTab>('logs');
  const [explorerOpen, setExplorerOpen] = useState(true);

  const [reportMD, setReportMD] = useState<string | null>(null);
  const [finalPatch, setFinalPatch] = useState<string>('');
  const [briefChallenge, setBriefChallenge] = useState<ChallengeManifest | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [settingUpDocker, setSettingUpDocker] = useState(false);

  const isLabActive =
    reportMD === null && (spawningChallenge !== null || (session !== null && session.state === 'RUNNING'));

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

  const eventsWSRef = useRef<WebSocket | null>(null);

  const loadLobby = useCallback(async () => {
    setLoading(true);
    try {
      const [st, ch] = await Promise.all([fetchStatus(), fetchChallenges()]);
      setStatus(st);
      setChallenges(ch);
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
    setReportMD(null);
    setFinalPatch('');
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
    if (!window.confirm('Submit your solution, run final tests, and stop the containers?')) return;
    setSubmitting(true);
    try {
      const res = await submitSession(session.id, token);
      setSession(res.session);
      setReportMD(res.report);
      setFinalPatch(res.patch);
      push('Solution submitted! Report generated.', 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to submit session', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Post-submit report view
  if (reportMD !== null && session) {
    return (
      <div className="flex flex-col h-full bg-canvas overflow-hidden">
        <header className="h-[52px] px-4 border-b border-hair bg-panel flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <FileText className="w-4 h-4 text-accent" />
            <span className="text-[13.5px] font-semibold text-ink">
              Report — {session.challenge_title}
            </span>
          </div>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => {
              setReportMD(null);
              setSession(null);
              setToken('');
              void loadLobby();
            }}
          >
            <ArrowLeft className="w-3 h-3" />
            Back to Challenges
          </Button>
        </header>
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-4xl mx-auto space-y-5">
            <div className="rounded-card border border-hair bg-card p-5">
              <pre className="whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-ink-2">
                {reportMD}
              </pre>
            </div>
            {finalPatch.trim() && (
              <div className="rounded-card border border-hair bg-card overflow-hidden">
                <div className="px-4 py-2 border-b border-hair text-[11.5px] font-medium text-ink-2">
                  final.patch
                </div>
                <pre className="p-4 whitespace-pre-wrap font-mono text-[11.5px] text-ink-3 overflow-x-auto max-h-96">
                  {finalPatch}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>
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
    return (
      <div className="flex flex-col h-full bg-canvas overflow-hidden">
        <SessionBar
          session={session}
          submitting={submitting}
          stopping={stopping}
          explorerOpen={explorerOpen}
          onToggleExplorer={() => setExplorerOpen((prev) => !prev)}
          onSubmit={() => void handleSubmit()}
          onStop={() => void handleStop()}
        />

        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left: File Explorer */}
          {explorerOpen && (
            <div className="w-[220px] shrink-0 min-h-0">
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
          )}

          {/* Center: CodeMirror 6 Tabs + xterm.js Terminal */}
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden border-r border-hair">
            <div className="flex-[65] min-h-0">
              <CodeTabs
                tabs={tabs}
                activePath={activePath}
                saving={savingFile}
                onSelectTab={setActivePath}
                onCloseTab={handleCloseTab}
                onChangeContent={handleChangeContent}
                onSaveTab={(p) => void handleSaveTab(p)}
              />
            </div>
            <div className="flex-[35] min-h-[170px] flex flex-col border-t border-hair bg-editor">
              <div className="h-8 px-1.5 border-b border-hair bg-panel flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setBottomTab('logs')}
                  className={`h-6 px-2.5 rounded text-[11px] font-medium flex items-center gap-1.5 transition-colors ${
                    bottomTab === 'logs'
                      ? 'bg-elevated text-ink border border-hair-strong'
                      : 'text-ink-3 hover:text-ink border border-transparent'
                  }`}
                >
                  <ScrollText className="w-3 h-3" />
                  Server Logs
                </button>
                <button
                  type="button"
                  onClick={() => setBottomTab('terminal')}
                  className={`h-6 px-2.5 rounded text-[11px] font-medium flex items-center gap-1.5 transition-colors ${
                    bottomTab === 'terminal'
                      ? 'bg-elevated text-ink border border-hair-strong'
                      : 'text-ink-3 hover:text-ink border border-transparent'
                  }`}
                >
                  <TerminalSquare className="w-3 h-3" />
                  Terminal
                </button>
              </div>
              <div className={`flex-1 min-h-0 ${bottomTab === 'logs' ? 'block' : 'hidden'}`}>
                <LogsPane
                  sessionId={session.id}
                  token={token}
                  services={Object.keys(session.endpoints || { app: true })}
                  running={session.state === 'RUNNING'}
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
            </div>
          </div>

          {/* Right: Brief / Tests / Preview / Pops */}
          <div className="w-[360px] shrink-0 flex flex-col min-h-0 bg-panel">
            <div className="h-9 flex border-b border-hair shrink-0">
              <button
                type="button"
                onClick={() => setRightTab('brief')}
                className={`flex-1 flex items-center justify-center gap-1 text-[11px] font-medium border-b-2 transition-colors ${
                  rightTab === 'brief'
                    ? 'border-accent text-ink bg-card'
                    : 'border-transparent text-ink-3 hover:text-ink'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                Brief
              </button>
              <button
                type="button"
                onClick={() => setRightTab('tests')}
                className={`flex-1 flex items-center justify-center gap-1 text-[11px] font-medium border-b-2 transition-colors ${
                  rightTab === 'tests'
                    ? 'border-accent text-ink bg-card'
                    : 'border-transparent text-ink-3 hover:text-ink'
                }`}
              >
                <FlaskConical className="w-3.5 h-3.5" />
                Tests
              </button>
              <button
                type="button"
                onClick={() => setRightTab('preview')}
                className={`flex-1 flex items-center justify-center gap-1 text-[11px] font-medium border-b-2 transition-colors ${
                  rightTab === 'preview'
                    ? 'border-accent text-ink bg-card'
                    : 'border-transparent text-ink-3 hover:text-ink'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => setRightTab('pops')}
                className={`flex-1 flex items-center justify-center gap-1 text-[11px] font-medium border-b-2 transition-colors ${
                  rightTab === 'pops'
                    ? 'border-accent text-ink bg-card'
                    : 'border-transparent text-ink-3 hover:text-ink'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Pops
              </button>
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
      </div>
    );
  }

  // Lobby: Docker preflight + Challenge Picker
  const dockerOK = !!status?.docker?.available;

  return (
    <div className="flex-1 overflow-y-auto bg-canvas p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-ink flex items-center gap-2">
              <Code2 className="w-5 h-5 text-accent" />
              Coding Lab
            </h1>
            <p className="mt-1 text-[12.5px] text-ink-3">
              Debug real-world repositories inside isolated Docker stacks with a built-in browser IDE, locked tests, and zero port conflicts.
            </p>
          </div>
          <Button variant="secondary" size="xs" loading={loading} onClick={() => void loadLobby()}>
            <RefreshCw className="w-3 h-3" />
            Refresh
          </Button>
        </div>

        {/* Docker preflight card */}
        <div
          className={`rounded-card border p-4 space-y-3 ${
            dockerOK ? 'border-ok-line bg-ok-bg' : 'border-warn-line bg-warn-bg'
          }`}
        >
          <div className="flex items-start gap-3">
            {dockerOK ? (
              <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-ink">
                {dockerOK
                  ? `Ready to practice (${status?.docker?.binary} ${status?.docker?.version || ''})`
                  : status?.docker?.headline || 'Docker needs a quick setup'}
              </div>
              <div className="mt-0.5 text-[12px] text-ink-2 break-words">
                {dockerOK
                  ? `Isolated containers ready · Active sessions: ${status?.active_sessions ?? 0}`
                  : status?.docker?.hint || 'Start Docker so Coding Lab can launch the practice project.'}
              </div>
            </div>
            {!dockerOK && (
              <div className="flex items-center gap-2 shrink-0">
                {status?.docker?.download_url && (
                  <a
                    href={status.docker.download_url}
                    target="_blank"
                    rel="noreferrer"
                    className="h-7 px-2.5 rounded-control border border-hair-strong bg-card hover:bg-card-hover text-[11.5px] font-medium text-ink inline-flex items-center gap-1"
                  >
                    Download
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {status?.docker?.can_auto_fix && (
                  <Button
                    variant="primary"
                    size="xs"
                    loading={settingUpDocker}
                    disabled={settingUpDocker}
                    onClick={() => void handleDockerSetup()}
                  >
                    {status.docker.auto_fix_label || 'Start Docker'}
                  </Button>
                )}
                <Button variant="secondary" size="xs" loading={loading} onClick={() => void loadLobby()}>
                  Check again
                </Button>
              </div>
            )}
          </div>

          {!dockerOK && status?.docker?.steps && status.docker.steps.length > 0 && (
            <ol className="space-y-2 pl-7 list-decimal text-[12px] text-ink-2">
              {status.docker.steps.map((step, idx) => (
                <li key={idx} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>{step.label}</span>
                    {step.requires_reboot && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-warn-line bg-canvas text-warn">
                        Restart required
                      </span>
                    )}
                  </div>
                  {step.command && (
                    <div className="flex items-center gap-2 rounded border border-hair bg-canvas px-2.5 py-1.5 font-mono text-[11.5px] text-ink">
                      <code className="flex-1 overflow-x-auto whitespace-nowrap">{step.command}</code>
                      <button
                        type="button"
                        onClick={() => handleCopyCommand(step.command!)}
                        className="shrink-0 flex items-center gap-1 text-[10.5px] text-ink-3 hover:text-ink"
                        title="Copy command"
                      >
                        {copiedCmd === step.command ? (
                          <>
                            <Check className="w-3 h-3 text-ok" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}

          {!dockerOK && status?.docker?.error && (
            <details className="pl-7 text-[11px] text-ink-4">
              <summary className="cursor-pointer hover:text-ink-3 select-none">
                Show technical details
              </summary>
              <pre className="mt-1.5 rounded border border-hair bg-canvas p-2 font-mono text-[10.5px] text-ink-3 whitespace-pre-wrap break-words">
                {status.docker.error}
              </pre>
            </details>
          )}
        </div>

        {/* Challenge Grid */}
        <div className="space-y-3">
          <div className="text-[11px] font-medium uppercase tracking-[0.07em] text-ink-4">
            Available Challenges ({challenges.length})
          </div>
          {loading ? (
            <div className="rounded-card border border-hair bg-card p-6 text-[12.5px] text-ink-4">
              Scanning challenges directory…
            </div>
          ) : challenges.length === 0 ? (
            <div className="rounded-card border border-hair bg-card p-6 text-[12.5px] text-ink-4">
              No challenges found under <span className="font-mono text-ink-2">challenges/</span>.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {challenges.map((ch) => {
                const key = `${ch.id}@${ch.version}`;
                const busy = startingId === key;
                return (
                  <div
                    key={key}
                    className="rounded-card border border-hair bg-card p-4 flex flex-col gap-3 hover:border-hair-strong transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-semibold text-ink">{ch.title}</div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-ink-4">
                          {ch.id} · v{ch.version}
                        </div>
                      </div>
                      <span className="font-mono text-[10.5px] px-2 py-0.5 rounded border border-hair bg-panel text-ink-2 uppercase">
                        {ch.language}
                      </span>
                    </div>

                    {ch.description && (
                      <p className="text-[12px] text-ink-3 leading-relaxed">{ch.description}</p>
                    )}

                    <div className="flex items-center gap-3 text-[11px] font-mono text-ink-3">
                      <span className="capitalize">{ch.difficulty}</span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {ch.duration_minutes}m
                      </span>
                      <span>{Object.keys(ch.services || {}).length} services</span>
                    </div>

                    <div className="mt-auto pt-2 flex items-center justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setBriefChallenge(ch)}
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        Brief
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busy}
                        disabled={!dockerOK || !!startingId}
                        onClick={() => void handleLaunch(ch)}
                      >
                        <Play className="w-3.5 h-3.5" />
                        {busy ? 'Starting…' : 'Start Session'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={briefChallenge !== null}
        onClose={() => setBriefChallenge(null)}
        ariaLabel={briefChallenge ? `Problem brief: ${briefChallenge.title}` : 'Problem brief'}
        panelClassName="w-full max-w-2xl max-h-[85vh] rounded-card border border-hair bg-panel shadow-2xl flex flex-col overflow-hidden"
      >
        {briefChallenge && (
          <>
            <BriefPane
              title={briefChallenge.title}
              version={briefChallenge.version}
              difficulty={briefChallenge.difficulty}
              durationMinutes={briefChallenge.duration_minutes}
              language={briefChallenge.language}
              brief={briefChallenge.brief}
              description={briefChallenge.description}
              className="flex-1 min-h-0 p-6"
            />
            <div className="px-6 py-3.5 border-t border-hair bg-card flex items-center justify-end gap-2 shrink-0">
              <Button variant="secondary" size="sm" onClick={() => setBriefChallenge(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={startingId === `${briefChallenge.id}@${briefChallenge.version}`}
                disabled={!dockerOK || !!startingId}
                onClick={() => void handleLaunch(briefChallenge)}
              >
                <Play className="w-3.5 h-3.5" />
                Start Session
              </Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
};
