import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CodingProblem,
  CodingProblemSummary,
  CodingRunResponse,
  PrepCompany,
  PrepRuntime,
  PrepUserProgress,
  RuntimeInstallResult,
  SQLProblem,
} from '../../types';
import {
  fetchCodingProblem,
  fetchCodingProblems,
  fetchPrepRuntimes,
  fetchSQLProblem,
  fetchSQLProblems,
  installPrepRuntime,
  runCodingProblem,
  saveCodingProgress,
  saveSQLProgress,
} from '../../lib/api';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Modal,
  SearchInput,
  SegmentedControl,
  Select,
  SkeletonBar,
  useToast,
} from '../../ui';
import { AceCodeEditor } from './AceCodeEditor';
import { SafeHtml } from './SafeHtml';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Database,
  Download,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Terminal,
  XCircle,
} from 'lucide-react';

interface PrepCodingViewProps {
  requestedQuestionId?: number | null;
  requestedCompanySlug?: string | null;
  requestedMode?: string | null;
  userProgress?: PrepUserProgress;
  onAskAgy?: (prompt: string) => void;
  onSelectProblem?: (opts: { questionId?: number | null; mode?: 'dsa' | 'sql' }) => void;
  onClearRequest?: () => void;
}

type ArenaMode = 'dsa' | 'sql';
type MobileIdeTab = 'problem' | 'code' | 'results';

const LANG_OPTIONS = [
  { id: 'python', label: 'Python 3', runtime: 'python' },
  { id: 'cpp', label: 'C++ 17', runtime: 'cpp' },
  { id: 'java', label: 'Java', runtime: 'java' },
  { id: 'c', label: 'C', runtime: 'c' },
  { id: 'csharp', label: 'C#', runtime: 'csharp' },
];

function diffTone(diff: string): string {
  const d = diff.toLowerCase();
  if (d === 'easy') return 'text-ok';
  if (d === 'hard') return 'text-bad';
  return 'text-warn';
}

/**
 * Renders mixed SQL problem statements (prose + ASCII schema/result tables)
 * into editorial typography instead of one monolithic <pre>.
 */
const SqlStatementBlocks: React.FC<{ text: string }> = ({ text }) => {
  const blocks = useMemo(() => {
    const normalized = text.replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    const out: { kind: 'prose' | 'heading' | 'mono'; content: string }[] = [];
    let monoBuf: string[] = [];

    const flushMono = () => {
      if (monoBuf.length > 0) {
        out.push({ kind: 'mono', content: monoBuf.join('\n') });
        monoBuf = [];
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      const trimmed = line.trim();
      const isTableOrCode =
        /^[+\-|]/.test(trimmed) ||
        /^\|.*\|$/.test(trimmed) ||
        /^(Input|Output|Explanation):$/i.test(trimmed);

      if (isTableOrCode) {
        monoBuf.push(line);
        continue;
      }

      if (monoBuf.length > 0 && trimmed === '') {
        monoBuf.push('');
        continue;
      }

      flushMono();
      if (!trimmed) continue;

      if (/^(Table:|Example\s*\d*:|Constraints:|Follow up:|Note:)/i.test(trimmed)) {
        out.push({ kind: 'heading', content: trimmed });
      } else {
        out.push({ kind: 'prose', content: trimmed });
      }
    }
    flushMono();
    return out;
  }, [text]);

  return (
    <div className="space-y-3">
      {blocks.map((b, i) => {
        if (b.kind === 'heading') {
          return (
            <h4 key={i} className="pt-1 text-[12.5px] font-semibold tracking-tight text-ink">
              {b.content}
            </h4>
          );
        }
        if (b.kind === 'mono') {
          return (
            <pre
              key={i}
              className="rounded-card border border-hair bg-panel px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed text-ink-2 overflow-x-auto"
            >
              {b.content.trim()}
            </pre>
          );
        }
        return (
          <p key={i} className="text-[13.5px] leading-[1.65] text-ink-2">
            {b.content}
          </p>
        );
      })}
    </div>
  );
};

export const PrepCodingView: React.FC<PrepCodingViewProps> = ({
  requestedQuestionId,
  requestedCompanySlug,
  requestedMode,
  userProgress,
  onAskAgy,
  onSelectProblem,
  onClearRequest,
}) => {
  const { push } = useToast();

  const [mode, setMode] = useState<ArenaMode>(requestedMode === 'sql' ? 'sql' : 'dsa');
  const [runtimes, setRuntimes] = useState<PrepRuntime[]>([]);
  const [runtimesOpen, setRuntimesOpen] = useState(false);
  const [installingLang, setInstallingLang] = useState<string | null>(null);
  const [installFeedback, setInstallFeedback] = useState<RuntimeInstallResult | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  // DSA list state
  const [dsaItems, setDsaItems] = useState<CodingProblemSummary[]>([]);
  const [dsaTotal, setDsaTotal] = useState(0);
  const [dsaTags, setDsaTags] = useState<string[]>([]);
  const [dsaCompanies, setDsaCompanies] = useState<PrepCompany[]>([]);
  const [dsaQ, setDsaQ] = useState('');
  const [dsaDiff, setDsaDiff] = useState('all');
  const [dsaTag, setDsaTag] = useState('all');
  const [dsaCompany, setDsaCompany] = useState(requestedCompanySlug || 'all');
  const [dsaStatus, setDsaStatus] = useState('all');
  const [dsaPage, setDsaPage] = useState(0);
  const [dsaLoading, setDsaLoading] = useState(true);

  // Active DSA problem state
  const [activeProblem, setActiveProblem] = useState<CodingProblem | null>(null);
  const [lang, setLang] = useState('python');
  const [code, setCode] = useState('');
  const [savedBaselineCode, setSavedBaselineCode] = useState('');
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<CodingRunResponse | null>(null);
  const [activeCaseIdx, setActiveCaseIdx] = useState(0);
  const [showAllCompanies, setShowAllCompanies] = useState(false);
  const [mobileIdeTab, setMobileIdeTab] = useState<MobileIdeTab>('problem');
  const [testPaneOpen, setTestPaneOpen] = useState(true);
  const [testPaneHeight, setTestPaneHeight] = useState(210);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const dragStateRef = useRef<{ startY: number; startH: number } | null>(null);
  const loadedProblemKeyRef = useRef<string | null>(null);

  // SQL list + active state
  const [sqlItems, setSqlItems] = useState<SQLProblem[]>([]);
  const [sqlTotal, setSqlTotal] = useState(0);
  const [sqlTags, setSqlTags] = useState<string[]>([]);
  const [sqlQ, setSqlQ] = useState('');
  const [sqlDiff, setSqlDiff] = useState('all');
  const [sqlTag, setSqlTag] = useState('all');
  const [sqlPage, setSqlPage] = useState(0);
  const [sqlLoading, setSqlLoading] = useState(false);
  const [activeSQL, setActiveSQL] = useState<SQLProblem | null>(null);
  const [sqlQuery, setSqlQuery] = useState('-- Write your SQL query here\nSELECT ');
  const [savedBaselineSQL, setSavedBaselineSQL] = useState('-- Write your SQL query here\nSELECT ');
  const [mobileSqlTab, setMobileSqlTab] = useState<'problem' | 'code'>('problem');

  const pageSize = 35;

  const refreshRuntimes = useCallback(async () => {
    try {
      const list = await fetchPrepRuntimes();
      setRuntimes(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshRuntimes();
  }, [refreshRuntimes]);

  useEffect(() => {
    if (requestedMode === 'sql') setMode('sql');
    else if (requestedMode === 'dsa') setMode('dsa');
  }, [requestedMode]);

  useEffect(() => {
    if (requestedCompanySlug) {
      setDsaCompany(requestedCompanySlug);
      setDsaPage(0);
    }
  }, [requestedCompanySlug]);

  // Resizable test pane drag handlers
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const delta = ds.startY - e.clientY;
      setTestPaneHeight(Math.max(130, Math.min(440, ds.startH + delta)));
    };
    const onUp = () => {
      dragStateRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const loadDSA = useCallback(async (withMeta = false) => {
    setDsaLoading(true);
    try {
      const res = await fetchCodingProblems({
        q: dsaQ.trim(),
        difficulty: dsaDiff,
        tag: dsaTag,
        company: dsaCompany,
        status: dsaStatus,
        limit: pageSize,
        offset: dsaPage * pageSize,
        meta: withMeta,
      });
      setDsaItems(res.items || []);
      setDsaTotal(res.total || 0);
      if (res.tags) setDsaTags(res.tags);
      if (res.companies) setDsaCompanies(res.companies);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to load coding problems', 'error');
    } finally {
      setDsaLoading(false);
    }
  }, [dsaQ, dsaDiff, dsaTag, dsaCompany, dsaStatus, dsaPage, push]);

  const loadSQL = useCallback(async () => {
    setSqlLoading(true);
    try {
      const res = await fetchSQLProblems({
        q: sqlQ.trim(),
        difficulty: sqlDiff,
        tag: sqlTag,
        limit: pageSize,
        offset: sqlPage * pageSize,
      });
      setSqlItems(res.items || []);
      setSqlTotal(res.total || 0);
      setSqlTags(res.tags || []);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to load SQL problems', 'error');
    } finally {
      setSqlLoading(false);
    }
  }, [sqlQ, sqlDiff, sqlTag, sqlPage, push]);

  useEffect(() => {
    const t = setTimeout(() => void loadDSA(dsaTags.length === 0), 180);
    return () => clearTimeout(t);
  }, [loadDSA, dsaTags.length]);

  useEffect(() => {
    if (mode !== 'sql') return;
    const t = setTimeout(() => void loadSQL(), 180);
    return () => clearTimeout(t);
  }, [mode, loadSQL]);

  const openProblem = useCallback(async (id: number, syncUrl = true) => {
    try {
      const prob = await fetchCodingProblem(id);
      setActiveProblem(prob);
      setRunResult(null);
      setActiveCaseIdx(0);
      setShowAllCompanies(false);
      setMobileIdeTab('problem');
      setTestPaneOpen(true);

      const savedLang = prob.progress?.language;
      const defaultLang = savedLang && (prob.driver_code[savedLang] || prob.progress?.code)
        ? savedLang
        : prob.driver_code.python ? 'python'
          : prob.driver_code.cpp ? 'cpp'
            : prob.driver_code.java ? 'java'
              : Object.keys(prob.driver_code)[0] || 'python';
      const initialCode = prob.progress?.code && prob.progress.language === defaultLang
        ? prob.progress.code
        : prob.driver_code[defaultLang] || '# Write your solution\n';
      setLang(defaultLang);
      setCode(initialCode);
      setSavedBaselineCode(initialCode);
      loadedProblemKeyRef.current = `dsa:${id}`;
      if (syncUrl) onSelectProblem?.({ questionId: id, mode: 'dsa' });
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not load problem', 'error');
    }
  }, [push, onSelectProblem]);

  const openSQLProblem = useCallback(async (id: number, syncUrl = true) => {
    try {
      const prob = await fetchSQLProblem(id);
      setActiveSQL(prob);
      const initial = prob.progress?.query_text || '-- Write your SQL query below\nSELECT ';
      setSqlQuery(initial);
      setSavedBaselineSQL(initial);
      setMobileSqlTab('problem');
      loadedProblemKeyRef.current = `sql:${id}`;
      if (syncUrl) onSelectProblem?.({ questionId: id, mode: 'sql' });
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not load SQL problem', 'error');
    }
  }, [push, onSelectProblem]);

  useEffect(() => {
    if (requestedQuestionId && requestedQuestionId > 0) {
      const targetMode = requestedMode === 'sql' ? 'sql' : 'dsa';
      const targetKey = `${targetMode}:${requestedQuestionId}`;
      if (loadedProblemKeyRef.current === targetKey) return;
      if (targetMode === 'sql') {
        setMode('sql');
        void openSQLProblem(requestedQuestionId, false);
      } else {
        setMode('dsa');
        void openProblem(requestedQuestionId, false);
      }
      onClearRequest?.();
    } else if (!requestedQuestionId && loadedProblemKeyRef.current !== null) {
      loadedProblemKeyRef.current = null;
      setActiveProblem(null);
      setActiveSQL(null);
    }
  }, [requestedQuestionId, requestedMode, openProblem, openSQLProblem, onClearRequest]);

  const handleLanguageChange = (nextLang: string) => {
    setLang(nextLang);
    if (!activeProblem) return;
    const nextCode = activeProblem.progress?.language === nextLang && activeProblem.progress.code
      ? activeProblem.progress.code
      : activeProblem.driver_code[nextLang] || '';
    setCode(nextCode);
    setSavedBaselineCode(nextCode);
    setRunResult(null);
  };

  const activeRuntime = useMemo(() => {
    const spec = LANG_OPTIONS.find((l) => l.id === lang);
    if (!spec) return null;
    return runtimes.find((r) => r.language === spec.runtime) || null;
  }, [lang, runtimes]);

  const handleRunTests = async () => {
    if (!activeProblem || running) return;
    const testCases = activeProblem.test_cases || [];
    if (testCases.length === 0 || (activeRuntime !== null && !activeRuntime.available)) return;
    setRunning(true);
    setTestPaneOpen(true);
    setMobileIdeTab('results');
    setRunResult(null);
    try {
      const res = await runCodingProblem(activeProblem.id, {
        language: lang,
        code,
        save_progress: true,
      });
      setSavedBaselineCode(code);
      setRunResult(res);
      setActiveCaseIdx(0);
      if (res.compiled && res.all_passed) {
        push(`All ${res.total_count} test cases passed.`, 'success');
        setActiveProblem((prev) => prev ? { ...prev, user_status: 'solved' } : prev);
        void loadDSA(false);
      } else if (!res.compiled) {
        push('Compilation failed.', 'error');
      } else {
        push(`${res.passed_count} / ${res.total_count} test cases passed.`, 'info');
        void loadDSA(false);
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Execution failed', 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleToggleDSAStatus = async (nextStatus: string, nextBookmark?: boolean) => {
    if (!activeProblem) return;
    const bm = nextBookmark ?? Boolean(activeProblem.bookmarked);
    try {
      const saved = await saveCodingProgress(activeProblem.id, {
        status: nextStatus,
        language: lang,
        code,
        bookmarked: bm,
        notes: activeProblem.progress?.notes || '',
      });
      setSavedBaselineCode(code);
      setActiveProblem((prev) => prev ? { ...prev, user_status: saved.status, bookmarked: saved.bookmarked, progress: saved } : prev);
      void loadDSA(false);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not save progress', 'error');
    }
  };

  const handleSaveSQL = async (nextStatus: string, nextBookmark?: boolean) => {
    if (!activeSQL) return;
    const bm = nextBookmark ?? Boolean(activeSQL.bookmarked);
    try {
      const saved = await saveSQLProgress(activeSQL.id, {
        status: nextStatus,
        query_text: sqlQuery,
        bookmarked: bm,
        notes: activeSQL.progress?.notes || '',
      });
      setSavedBaselineSQL(sqlQuery);
      setActiveSQL((prev) => prev ? { ...prev, user_status: saved.status, bookmarked: saved.bookmarked, progress: saved } : prev);
      push(nextStatus === 'solved' ? 'Marked SQL problem solved.' : 'Saved query.', 'success');
      void loadSQL();
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not save SQL progress', 'error');
    }
  };

  const handleInstallRuntime = async (language: string) => {
    setInstallingLang(language);
    setInstallFeedback(null);
    try {
      const res = await installPrepRuntime(language);
      setRuntimes(res.runtimes || []);
      setInstallFeedback(res);
      if (res.installed) {
        push(res.message, 'success');
      } else {
        push(res.message, 'info');
      }
    } catch (err) {
      push(err instanceof Error ? err.message : 'Install failed', 'error');
    } finally {
      setInstallingLang(null);
    }
  };

  const copyCommand = (cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
    setCopiedCmd(cmd);
    push('Command copied.', 'info');
    window.setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1500);
  };

  const isDsaDirty = Boolean(activeProblem && code !== savedBaselineCode);
  const isSqlDirty = Boolean(activeSQL && sqlQuery !== savedBaselineSQL);

  const attemptExitActive = () => {
    if (isDsaDirty || isSqlDirty) {
      setExitConfirmOpen(true);
      return;
    }
    loadedProblemKeyRef.current = null;
    setActiveProblem(null);
    setActiveSQL(null);
    onSelectProblem?.({ questionId: null, mode });
  };

  const confirmExitDialog = (
    <ConfirmDialog
      open={exitConfirmOpen}
      onClose={() => setExitConfirmOpen(false)}
      title="Discard unsaved edits?"
      body="You have unrun or unsaved code changes in the editor. Leaving now will discard them."
      confirmLabel="Leave Problem"
      danger
      onConfirm={() => {
        setExitConfirmOpen(false);
        loadedProblemKeyRef.current = null;
        setActiveProblem(null);
        setActiveSQL(null);
        onSelectProblem?.({ questionId: null, mode });
      }}
    />
  );

  const runtimeModal = (
    <Modal
      open={runtimesOpen}
      onClose={() => setRuntimesOpen(false)}
      ariaLabel="Local Runtimes"
      panelClassName="w-full max-w-[580px] rounded-sheet border border-hair-strong bg-panel p-5 shadow-2xl space-y-4"
    >
      <div className="flex items-center justify-between border-b border-hair pb-3">
        <div>
          <h3 className="text-[14px] font-semibold text-ink">Local Coding Runtimes</h3>
          <p className="mt-0.5 text-[12px] text-ink-3">
            Test cases execute directly on your machine with a 5s timeout.
          </p>
        </div>
        <Button variant="secondary" size="xs" onClick={() => void refreshRuntimes()}>
          <RefreshCw className="w-3 h-3" />
          Re-check
        </Button>
      </div>

      <div className="space-y-2">
        {runtimes.map((rt) => (
          <div
            key={rt.language}
            className="rounded-card border border-hair bg-card p-3 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`w-1.5 h-1.5 rounded-full ${rt.available ? 'bg-ok' : 'bg-ink-4'}`} />
                  <span className="text-[13px] font-medium text-ink">{rt.label}</span>
                  {rt.available && rt.version && (
                    <span className="font-mono text-[11px] text-ink-3 truncate">{rt.version}</span>
                  )}
                </div>
                <p className="mt-0.5 text-[11.5px] text-ink-3">{rt.install_note}</p>
              </div>
              {rt.available ? (
                <span className="font-mono text-[11px] text-ok shrink-0">Installed</span>
              ) : (
                <Button
                  variant="secondary"
                  size="xs"
                  loading={installingLang === rt.language}
                  onClick={() => void handleInstallRuntime(rt.language)}
                >
                  <Download className="w-3 h-3" />
                  Install
                </Button>
              )}
            </div>

            {!rt.available && (
              <div className="flex items-center justify-between gap-2 rounded-control border border-hair bg-canvas px-2.5 py-1.5">
                <code className="font-mono text-[11px] text-ink-2 truncate">{rt.install_command}</code>
                <button
                  type="button"
                  onClick={() => copyCommand(rt.install_command)}
                  aria-label={`Copy install command for ${rt.label}`}
                  className="grid h-6 w-6 place-items-center rounded text-ink-3 hover:text-ink hover:bg-card-hover shrink-0 transition-colors"
                  title="Copy command"
                >
                  {copiedCmd === rt.install_command ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {installFeedback && (
        <div className={`rounded-card border p-3 text-[12px] ${
          installFeedback.installed ? 'border-ok-line bg-ok-bg text-ok' : 'border-warn-line bg-warn-bg text-warn'
        }`}>
          <div className="font-medium">{installFeedback.message}</div>
          {installFeedback.needs_terminal && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-control border border-hair bg-canvas px-2.5 py-1.5 text-ink">
              <code className="font-mono text-[11px] truncate">{installFeedback.command}</code>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => copyCommand(installFeedback.command)}
              >
                {copiedCmd === installFeedback.command ? 'Copied' : 'Copy'}
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end pt-1">
        <Button variant="secondary" size="sm" onClick={() => setRuntimesOpen(false)}>
          Done
        </Button>
      </div>
    </Modal>
  );

  // ── Active DSA Problem IDE ──────────────────────────────────────────────
  if (mode === 'dsa' && activeProblem) {
    const companies = activeProblem.companies || [];
    const tags = activeProblem.tags || [];
    const testCases = activeProblem.test_cases || [];
    const runResults = runResult?.results || [];
    const visibleCompanies = showAllCompanies ? companies : companies.slice(0, 5);
    const hiddenCompaniesCount = Math.max(0, companies.length - 5);
    const activeCase = runResults[activeCaseIdx] || null;
    const isSolved = activeProblem.user_status === 'solved';

    return (
      <div className="flex-1 min-h-0 flex flex-col bg-canvas anim-apple-enter">
        {/* Compact Apple Focus Header */}
        <div className="h-11 flex-none flex items-center justify-between gap-3 px-4 border-b border-hair bg-panel/95 backdrop-blur-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button variant="ghost" size="sm" onClick={attemptExitActive}>
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Problems</span>
            </Button>
            <span className="h-3.5 w-px bg-hair" />
            <h2 className="text-[13px] font-semibold tracking-tight text-ink truncate">{activeProblem.title}</h2>
            <span className={`font-mono text-[11px] shrink-0 ${diffTone(activeProblem.difficulty)}`}>
              {activeProblem.difficulty}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Select
              size="sm"
              aria-label="Programming language"
              value={lang}
              onChange={(e) => handleLanguageChange(e.target.value)}
            >
              {LANG_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}{activeProblem.driver_code[opt.id] ? '' : ' (no template)'}
                </option>
              ))}
            </Select>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => void handleToggleDSAStatus(activeProblem.user_status || 'unsolved', !activeProblem.bookmarked)}
              aria-label={activeProblem.bookmarked ? 'Remove bookmark' : 'Bookmark problem'}
              aria-pressed={Boolean(activeProblem.bookmarked)}
              title="Bookmark"
            >
              <Bookmark className={`w-3.5 h-3.5 ${activeProblem.bookmarked ? 'fill-warn text-warn' : ''}`} />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const template = activeProblem.driver_code[lang] || '';
                if (code !== template) {
                  setResetConfirmOpen(true);
                } else {
                  push('Already at starter template.', 'info');
                }
              }}
              aria-label="Reset starter template"
              title="Reset starter template"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Reset</span>
            </Button>

            {onAskAgy && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onAskAgy(
                  `Give me a progressive hint (do not give the full solution yet) for coding problem "${activeProblem.title}" (${activeProblem.difficulty}):\n\n${activeProblem.description_text.slice(0, 1200)}`,
                )}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Hint</span>
              </Button>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRuntimesOpen(true)}
              aria-label="Manage local runtimes"
              title="Manage local runtimes"
              className="hidden sm:inline-flex"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Runtimes</span>
            </Button>

            <Button
              variant={isSolved ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => void handleToggleDSAStatus(isSolved ? 'attempted' : 'solved')}
              aria-label={isSolved ? 'Marked as solved' : 'Mark as solved'}
            >
              <CheckCircle2 className={`w-3.5 h-3.5 ${isSolved ? 'text-ok' : ''}`} />
              <span className="hidden sm:inline">{isSolved ? 'Solved' : 'Mark Solved'}</span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              loading={running}
              disabled={testCases.length === 0 || (activeRuntime !== null && !activeRuntime.available)}
              onClick={() => void handleRunTests()}
              title="Run Tests (⌘↵)"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Tests</span>
            </Button>
          </div>
        </div>

        {/* Mobile/Tablet Segmented Pane Switcher */}
        <div className="lg:hidden flex-none border-b border-hair bg-panel px-4 py-2 flex items-center justify-between">
          <SegmentedControl<MobileIdeTab>
            value={mobileIdeTab}
            onChange={setMobileIdeTab}
            ariaLabel="IDE workspace panes"
            options={[
              { id: 'problem', label: 'Problem' },
              { id: 'code', label: 'Code' },
              {
                id: 'results',
                label: 'Results',
                badge: runResult && runResult.compiled ? (
                  <span className={`font-mono text-[10px] ${runResult.all_passed ? 'text-ok' : 'text-bad'}`}>
                    {runResult.passed_count}/{runResult.total_count}
                  </span>
                ) : undefined,
              },
            ]}
          />
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setRuntimesOpen(true)}
            className="sm:hidden"
          >
            <Terminal className="w-3 h-3" />
            Runtimes
          </Button>
        </div>

        {/* Split IDE */}
        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 overflow-hidden">
          {/* Left: Problem Statement */}
          <div
            className={`lg:col-span-5 lg:border-r border-hair overflow-y-auto p-5 space-y-5 bg-canvas ${
              mobileIdeTab === 'problem' ? 'flex-1 min-h-0' : 'hidden lg:block'
            }`}
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {tags.map((t) => (
                  <span key={t} className="rounded border border-hair bg-panel px-2 py-0.5 font-mono text-[10.5px] text-ink-3">
                    {t}
                  </span>
                ))}
              </div>
              {companies.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-ink-4 mr-1">Asked at:</span>
                  {visibleCompanies.map((c) => (
                    <span key={c} className="rounded border border-hair bg-card px-2 py-0.5 text-[11px] text-ink-2">
                      {c}
                    </span>
                  ))}
                  {hiddenCompaniesCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllCompanies((v) => !v)}
                      className="text-[11px] font-mono text-info hover:underline"
                    >
                      {showAllCompanies ? 'less' : `+${hiddenCompaniesCount} more`}
                    </button>
                  )}
                </div>
              )}
            </div>

            <SafeHtml html={activeProblem.description_html} className="text-[13.5px]" />

            {activeProblem.examples_html && (
              <div className="pt-3 border-t border-hair">
                <h4 className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3 mb-2">Examples</h4>
                <SafeHtml html={activeProblem.examples_html} />
              </div>
            )}

            {activeProblem.constraints_html && (
              <div className="pt-3 border-t border-hair">
                <h4 className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3 mb-2">Constraints</h4>
                <SafeHtml html={activeProblem.constraints_html} />
              </div>
            )}

            {testCases.length > 0 && (
              <div className="pt-3 border-t border-hair space-y-2">
                <h4 className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3">
                  Sample Test Cases ({testCases.filter((t) => !t.hidden).length} visible / {testCases.length} total)
                </h4>
                {testCases.filter((t) => !t.hidden).slice(0, 3).map((tc, i) => (
                  <div key={tc.id || i} className="rounded-card border border-hair bg-panel p-3 space-y-1.5 font-mono text-[11.5px]">
                    <div className="text-[10.5px] text-ink-4">{tc.name}</div>
                    <div><span className="text-ink-3">Input:</span> <span className="text-ink whitespace-pre-wrap">{tc.input}</span></div>
                    <div><span className="text-ink-3">Expected:</span> <span className="text-ok whitespace-pre-wrap">{tc.output}</span></div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Ace Editor + Resizable Test Output */}
          <div
            className={`lg:col-span-7 min-h-0 flex-col overflow-hidden bg-panel ${
              mobileIdeTab === 'problem' ? 'hidden lg:flex' : 'flex flex-1'
            }`}
          >
            {activeRuntime && !activeRuntime.available && (
              <div className="flex-none border-b border-warn-line bg-warn-bg px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="text-warn">
                  {activeRuntime.label} is not installed locally. Install it to run test cases.
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={installingLang === activeRuntime.language}
                    onClick={() => void handleInstallRuntime(activeRuntime.language)}
                  >
                    <Download className="w-3 h-3" />
                    Install {activeRuntime.label}
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => setRuntimesOpen(true)}>
                    Setup Guide
                  </Button>
                </div>
              </div>
            )}

            <div className={`flex-1 min-h-0 overflow-hidden ${mobileIdeTab === 'results' ? 'hidden lg:block' : 'block'}`}>
              <AceCodeEditor
                value={code}
                language={lang}
                onChange={setCode}
                onRunShortcut={() => void handleRunTests()}
                ariaLabel={`${activeProblem.title} code editor`}
              />
            </div>

            {/* Resizable Test Output Drawer */}
            <div
              style={{ height: mobileIdeTab === 'results' ? undefined : testPaneOpen ? `${testPaneHeight}px` : '36px' }}
              className={`flex-none border-t border-hair bg-canvas flex flex-col overflow-hidden transition-[height] duration-150 ${
                mobileIdeTab === 'results' ? 'flex-1 lg:flex-none' : mobileIdeTab === 'code' ? 'hidden lg:flex' : 'flex'
              }`}
            >
              {/* Drag resize handle (desktop) */}
              {testPaneOpen && (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize test results panel"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    dragStateRef.current = { startY: e.clientY, startH: testPaneHeight };
                  }}
                  className="hidden lg:block h-1 cursor-row-resize hover:bg-hair-strong transition-colors"
                />
              )}

              <div className="h-9 flex-none flex items-center justify-between px-4 border-b border-hair bg-panel">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setTestPaneOpen((v) => !v)}
                    aria-expanded={testPaneOpen}
                    className="hidden lg:inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3 hover:text-ink transition-colors"
                  >
                    {testPaneOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
                    <span>Test Results</span>
                  </button>
                  <span className="lg:hidden text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3">
                    Test Results
                  </span>
                  {runResult && runResult.compiled && (
                    <span className={`font-mono text-[11.5px] tabular-nums ${runResult.all_passed ? 'text-ok' : 'text-bad'}`}>
                      {runResult.passed_count} / {runResult.total_count} passed
                    </span>
                  )}
                </div>

                {runResult && runResults.length > 0 && (
                  <div role="tablist" aria-label="Test cases" className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {runResults.map((r, idx) => (
                      <button
                        key={r.index}
                        type="button"
                        role="tab"
                        aria-selected={activeCaseIdx === idx}
                        aria-label={`Case ${r.index}: ${r.passed ? 'Passed' : 'Failed'}`}
                        onClick={() => {
                          setActiveCaseIdx(idx);
                          if (!testPaneOpen) setTestPaneOpen(true);
                        }}
                        className={`h-6 px-2 rounded border font-mono text-[11px] inline-flex items-center gap-1 shrink-0 transition-colors ${
                          activeCaseIdx === idx
                            ? 'border-hair-strong bg-elevated text-ink'
                            : 'border-hair bg-canvas text-ink-3 hover:text-ink'
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${r.passed ? 'bg-ok' : 'bg-bad'}`} />
                        Case {r.index}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {(testPaneOpen || mobileIdeTab === 'results') && (
                <div className="flex-1 overflow-y-auto p-3.5 font-mono text-[11.5px]">
                  {!runResult && !running && (
                    <div className="text-ink-4">
                      Press <span className="text-ink-2">Run Tests</span> or <span className="text-ink-2">⌘↵</span> to execute all {testCases.length} test cases locally.
                    </div>
                  )}
                  {running && (
                    <div className="flex items-center gap-2 text-ink-3">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Compiling and running test cases…
                    </div>
                  )}
                  {runResult && !runResult.compiled && (
                    <div className="rounded-control border border-bad-line bg-bad-bg p-3 text-bad whitespace-pre-wrap">
                      {runResult.compile_error}
                    </div>
                  )}
                  {runResult && runResult.compiled && activeCase && (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        {activeCase.passed ? (
                          <span className="inline-flex items-center gap-1 text-ok"><CheckCircle2 className="w-3.5 h-3.5" /> Passed</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-bad"><XCircle className="w-3.5 h-3.5" /> Failed</span>
                        )}
                        <span className="text-ink-4">·</span>
                        <span className="text-ink-3 tabular-nums">{activeCase.runtime_ms}ms</span>
                        {activeCase.hidden && <span className="text-ink-4">(Hidden testcase)</span>}
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div className="rounded-control border border-hair bg-panel p-2.5">
                          <div className="text-[10px] text-ink-4 uppercase mb-1">Input</div>
                          <pre className="whitespace-pre-wrap text-ink-2">{activeCase.input || '(empty)'}</pre>
                        </div>
                        <div className="rounded-control border border-hair bg-panel p-2.5">
                          <div className="text-[10px] text-ink-4 uppercase mb-1">Expected</div>
                          <pre className="whitespace-pre-wrap text-ok">{activeCase.expected}</pre>
                        </div>
                        <div className="rounded-control border border-hair bg-panel p-2.5">
                          <div className="text-[10px] text-ink-4 uppercase mb-1">Actual</div>
                          <pre className={`whitespace-pre-wrap ${activeCase.passed ? 'text-ink' : 'text-bad'}`}>
                            {activeCase.actual || (activeCase.stderr ? activeCase.stderr : '(no stdout)')}
                          </pre>
                        </div>
                      </div>
                      {activeCase.stderr && activeCase.actual && (
                        <div className="rounded-control border border-bad-line bg-bad-bg p-2.5 text-bad whitespace-pre-wrap">
                          {activeCase.stderr}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
        {runtimeModal}
        {confirmExitDialog}
        <ConfirmDialog
          open={resetConfirmOpen}
          onClose={() => setResetConfirmOpen(false)}
          title="Reset to starter template?"
          body="This will replace your current code with the starter template for this language."
          confirmLabel="Reset Code"
          danger
          onConfirm={() => {
            setCode(activeProblem.driver_code[lang] || '');
            setResetConfirmOpen(false);
            push('Template reset.', 'info');
          }}
        />
      </div>
    );
  }

  // ── Active SQL Problem Workspace ────────────────────────────────────────
  if (mode === 'sql' && activeSQL) {
    const isSolved = activeSQL.user_status === 'solved';
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-canvas anim-apple-enter">
        <div className="h-11 flex-none flex items-center justify-between gap-3 px-4 border-b border-hair bg-panel/95 backdrop-blur-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button variant="ghost" size="sm" onClick={attemptExitActive}>
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">SQL List</span>
            </Button>
            <span className="h-3.5 w-px bg-hair" />
            <h2 className="text-[13px] font-semibold tracking-tight text-ink truncate">{activeSQL.title}</h2>
            <span className={`font-mono text-[11px] shrink-0 ${diffTone(activeSQL.difficulty)}`}>{activeSQL.difficulty}</span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={activeSQL.bookmarked ? 'Remove bookmark' : 'Bookmark SQL problem'}
              aria-pressed={Boolean(activeSQL.bookmarked)}
              onClick={() => void handleSaveSQL(activeSQL.user_status || 'unsolved', !activeSQL.bookmarked)}
            >
              <Bookmark className={`w-3.5 h-3.5 ${activeSQL.bookmarked ? 'fill-warn text-warn' : ''}`} />
            </Button>
            {onAskAgy && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onAskAgy(
                  `Review my SQL query for "${activeSQL.title}". Point out any edge cases or mistakes without giving away the answer immediately.\n\nSchema & Prompt:\n${activeSQL.details_text}\n\nMy SQL:\n\`\`\`sql\n${sqlQuery}\n\`\`\``,
                )}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Review with Pops</span>
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => void handleSaveSQL(activeSQL.user_status || 'attempted')}>
              Save
            </Button>
            <Button variant="primary" size="sm" onClick={() => void handleSaveSQL(isSolved ? 'attempted' : 'solved')}>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isSolved ? 'Solved' : 'Mark Solved'}</span>
            </Button>
          </div>
        </div>

        {/* Mobile segmented switcher */}
        <div className="lg:hidden flex-none border-b border-hair bg-panel px-4 py-2">
          <SegmentedControl<'problem' | 'code'>
            value={mobileSqlTab}
            onChange={setMobileSqlTab}
            ariaLabel="SQL workspace panes"
            options={[
              { id: 'problem', label: 'Schema & Prompt' },
              { id: 'code', label: 'SQL Editor' },
            ]}
          />
        </div>

        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 overflow-hidden">
          <div
            className={`lg:col-span-5 lg:border-r border-hair overflow-y-auto p-5 space-y-4 bg-canvas ${
              mobileSqlTab === 'problem' ? 'flex-1 min-h-0' : 'hidden lg:block'
            }`}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {activeSQL.database_name && (
                <span className="rounded border border-info-line bg-info-bg px-2 py-0.5 font-mono text-[10.5px] text-info">
                  {activeSQL.database_name}
                </span>
              )}
              {(activeSQL.tags || []).map((t) => (
                <span key={t} className="rounded border border-hair bg-panel px-2 py-0.5 font-mono text-[10.5px] text-ink-3">
                  {t}
                </span>
              ))}
            </div>
            <SqlStatementBlocks text={activeSQL.details_text} />
          </div>
          <div
            className={`lg:col-span-7 min-h-0 flex-col overflow-hidden bg-panel ${
              mobileSqlTab === 'code' ? 'flex flex-1' : 'hidden lg:flex'
            }`}
          >
            <AceCodeEditor
              value={sqlQuery}
              language="sql"
              onChange={setSqlQuery}
              onRunShortcut={() => void handleSaveSQL(activeSQL.user_status || 'attempted')}
              ariaLabel={`${activeSQL.title} SQL editor`}
            />
          </div>
        </div>
        {confirmExitDialog}
      </div>
    );
  }

  // ── Problem Browser (DSA & SQL) ─────────────────────────────────────────
  const totalPages = mode === 'dsa'
    ? Math.max(1, Math.ceil(dsaTotal / pageSize))
    : Math.max(1, Math.ceil(sqlTotal / pageSize));
  const currentPage = mode === 'dsa' ? dsaPage : sqlPage;
  const installedRuntimeCount = runtimes.filter((r) => r.available).length;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-canvas">
      <div className="flex-none border-b border-hair bg-panel px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl<ArenaMode>
            value={mode}
            onChange={(next) => {
              setMode(next);
              onSelectProblem?.({ questionId: null, mode: next });
            }}
            ariaLabel="Coding arena mode"
            options={[
              {
                id: 'dsa',
                label: 'DSA',
                icon: <Code2 className="w-3.5 h-3.5" />,
                badge: dsaTotal > 0 ? <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{dsaTotal}</span> : undefined,
              },
              {
                id: 'sql',
                label: 'SQL',
                icon: <Database className="w-3.5 h-3.5" />,
                badge: sqlTotal > 0 ? <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{sqlTotal}</span> : undefined,
              },
            ]}
          />

          <Button variant="ghost" size="sm" onClick={() => setRuntimesOpen(true)}>
            <Terminal className="w-3.5 h-3.5" />
            <span>Runtimes ({installedRuntimeCount}/{runtimes.length || 5})</span>
          </Button>

          {userProgress && (
            <span className="hidden xl:inline-flex items-center gap-2 font-mono text-[11px] text-ink-3 tabular-nums border-l border-hair pl-3">
              <span className="text-ok">{userProgress.coding_solved} DSA</span>
              <span>·</span>
              <span className="text-info">{userProgress.sql_solved} SQL</span>
              <span>solved</span>
            </span>
          )}
        </div>

        {mode === 'dsa' ? (
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={dsaQ}
              onChange={(v) => { setDsaQ(v); setDsaPage(0); }}
              placeholder="Search problems, tags, companies…"
              enableSlashShortcut
            />
            <Select size="md" prefixLabel="Diff" value={dsaDiff} onChange={(e) => { setDsaDiff(e.target.value); setDsaPage(0); }}>
              <option value="all">All</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </Select>
            <Select size="md" prefixLabel="Topic" value={dsaTag} onChange={(e) => { setDsaTag(e.target.value); setDsaPage(0); }}>
              <option value="all">All</option>
              {dsaTags.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
            <Select size="md" prefixLabel="Company" value={dsaCompany} onChange={(e) => { setDsaCompany(e.target.value); setDsaPage(0); }}>
              <option value="all">All</option>
              {dsaCompanies.map((c) => (
                <option key={c.slug} value={c.slug}>{c.name} ({c.coding_count})</option>
              ))}
            </Select>
            <Select size="md" prefixLabel="Status" value={dsaStatus} onChange={(e) => { setDsaStatus(e.target.value); setDsaPage(0); }}>
              <option value="all">All</option>
              <option value="unsolved">Unsolved</option>
              <option value="attempted">Attempted</option>
              <option value="solved">Solved</option>
              <option value="bookmarked">Bookmarked</option>
            </Select>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={sqlQ}
              onChange={(v) => { setSqlQ(v); setSqlPage(0); }}
              placeholder="Search SQL problems…"
              enableSlashShortcut
            />
            <Select size="md" prefixLabel="Diff" value={sqlDiff} onChange={(e) => { setSqlDiff(e.target.value); setSqlPage(0); }}>
              <option value="all">All</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </Select>
            <Select size="md" prefixLabel="Tag" value={sqlTag} onChange={(e) => { setSqlTag(e.target.value); setSqlPage(0); }}>
              <option value="all">All</option>
              {sqlTags.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-[1120px] mx-auto anim-apple-enter">
          {mode === 'dsa' ? (
            dsaLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 8 }).map((_, i) => <SkeletonBar key={i} className="h-11 w-full rounded-card" />)}
              </div>
            ) : dsaItems.length === 0 ? (
              <EmptyState icon={<Code2 className="w-5 h-5" />} title="No matching problems" description="Adjust your filters or search query." />
            ) : (
              <div className="rounded-card border border-hair bg-panel overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-hair text-[11px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      <th className="py-2.5 px-4 w-8"><span className="sr-only">Status</span></th>
                      <th className="py-2.5 px-2">Problem</th>
                      <th className="py-2.5 px-3 hidden md:table-cell">Topics</th>
                      <th className="py-2.5 px-3 hidden lg:table-cell">Companies</th>
                      <th className="py-2.5 px-3 text-right">Difficulty</th>
                      <th className="py-2.5 px-4 text-right hidden sm:table-cell">Tests</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hair">
                    {dsaItems.map((p) => (
                      <tr
                        key={p.id}
                        tabIndex={0}
                        role="button"
                        aria-label={`Open ${p.title} (${p.difficulty})`}
                        onClick={() => void openProblem(p.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void openProblem(p.id);
                          }
                        }}
                        className="hover:bg-card-hover transition-colors cursor-pointer focus-visible:bg-card-hover"
                      >
                        <td className="py-3 px-4">
                          {p.user_status === 'solved' ? (
                            <Check className="w-3.5 h-3.5 text-ok" aria-label="Solved" />
                          ) : p.user_status === 'attempted' ? (
                            <span className="inline-block w-2 h-2 rounded-full bg-warn" aria-label="Attempted" />
                          ) : (
                            <span className="inline-block w-2 h-2 rounded-full bg-hair-strong" aria-label="Unsolved" />
                          )}
                        </td>
                        <td className="py-3 px-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-ink">{p.title}</span>
                            {p.bookmarked && <Bookmark className="w-3 h-3 fill-warn text-warn shrink-0" aria-label="Bookmarked" />}
                          </div>
                        </td>
                        <td className="py-3 px-3 hidden md:table-cell text-[12px] text-ink-3">
                          {(p.tags || []).slice(0, 2).join(', ') || '—'}
                        </td>
                        <td className="py-3 px-3 hidden lg:table-cell text-[12px] text-ink-3">
                          {(p.companies || []).length > 0
                            ? `${(p.companies || []).slice(0, 2).join(', ')}${(p.companies || []).length > 2 ? ` +${(p.companies || []).length - 2}` : ''}`
                            : '—'}
                        </td>
                        <td className={`py-3 px-3 text-right font-mono text-[11.5px] ${diffTone(p.difficulty)}`}>
                          {p.difficulty}
                        </td>
                        <td className="py-3 px-4 text-right hidden sm:table-cell font-mono text-[11.5px] text-ink-3 tabular-nums">
                          {p.test_case_count}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            sqlLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 8 }).map((_, i) => <SkeletonBar key={i} className="h-11 w-full rounded-card" />)}
              </div>
            ) : sqlItems.length === 0 ? (
              <EmptyState icon={<Database className="w-5 h-5" />} title="No matching SQL problems" description="Try clearing your filters." />
            ) : (
              <div className="rounded-card border border-hair bg-panel overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-hair text-[11px] font-medium uppercase tracking-[0.06em] text-ink-4">
                      <th className="py-2.5 px-4 w-8"><span className="sr-only">Status</span></th>
                      <th className="py-2.5 px-2">SQL Problem</th>
                      <th className="py-2.5 px-3 hidden md:table-cell">Tags</th>
                      <th className="py-2.5 px-3 hidden lg:table-cell">Database</th>
                      <th className="py-2.5 px-4 text-right">Difficulty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hair">
                    {sqlItems.map((sp) => (
                      <tr
                        key={sp.id}
                        tabIndex={0}
                        role="button"
                        aria-label={`Open SQL problem ${sp.title} (${sp.difficulty})`}
                        onClick={() => void openSQLProblem(sp.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void openSQLProblem(sp.id);
                          }
                        }}
                        className="hover:bg-card-hover transition-colors cursor-pointer focus-visible:bg-card-hover"
                      >
                        <td className="py-3 px-4">
                          {sp.user_status === 'solved' ? (
                            <Check className="w-3.5 h-3.5 text-ok" aria-label="Solved" />
                          ) : (
                            <span className="inline-block w-2 h-2 rounded-full bg-hair-strong" aria-label="Unsolved" />
                          )}
                        </td>
                        <td className="py-3 px-2 text-[13px] font-medium text-ink">{sp.title}</td>
                        <td className="py-3 px-3 hidden md:table-cell text-[12px] text-ink-3">
                          {(sp.tags || []).slice(0, 3).join(', ') || '—'}
                        </td>
                        <td className="py-3 px-3 hidden lg:table-cell font-mono text-[11.5px] text-ink-3">
                          {sp.database_name || '—'}
                        </td>
                        <td className={`py-3 px-4 text-right font-mono text-[11.5px] ${diffTone(sp.difficulty)}`}>
                          {sp.difficulty}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between text-[12px] text-ink-3">
              <span className="font-mono tabular-nums">
                Page {currentPage + 1} of {totalPages} · {mode === 'dsa' ? dsaTotal : sqlTotal} problems
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={currentPage === 0}
                  onClick={() => mode === 'dsa' ? setDsaPage((p) => Math.max(0, p - 1)) : setSqlPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={currentPage + 1 >= totalPages}
                  onClick={() => mode === 'dsa' ? setDsaPage((p) => p + 1) : setSqlPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {runtimeModal}
    </div>
  );
};
