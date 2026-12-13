import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  History,
  Info,
  ListChecks,
  Loader2,
  MessageSquare,
  Mic,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  User,
} from 'lucide-react';
import {
  CandidateProfile,
  InterviewState,
  InterviewStatus,
  InterviewTurn,
  InterviewWSEvent,
  MockInterviewRecord,
  Placement,
  UploadedFile,
} from '../types';
import {
  createInterviewSession,
  deleteInterviewRecord,
  fetchInterviewHistory,
  fetchInterviewRecord,
  fetchInterviewStatus,
  getInterviewWSURL,
  regenerateInterviewFeedback,
  sendInterviewNote,
  stopInterviewSession,
  uploadFiles,
} from '../lib/api';
import { AttachmentPills } from './AttachmentPills';
import { Markdown } from '../lib/markdown';
import { relativeTime } from '../lib/format';

interface MockInterviewViewProps {
  placements: Placement[];
  profile: CandidateProfile | null;
  requestedDriveId?: number | null;
}

const FOCUS_OPTIONS = [
  'Technical & Behavioral',
  'DSA / Problem Solving',
  'System Design & Architecture',
  'Projects & Resume Deep-Dive',
  'HR / Behavioral',
];

const ACTIVE_STATE_META: Partial<Record<InterviewState, { label: string; sub: string; tone: 'neutral' | 'warn' | 'ok' }>> = {
  starting: {
    label: 'Preparing Session',
    sub: 'Loading setup context into isolated environment…',
    tone: 'warn',
  },
  connecting_voice: {
    label: 'Connecting Voice',
    sub: 'Initializing microphone and Gemini Live audio…',
    tone: 'warn',
  },
  voice_live: {
    label: 'Microphone Active · Listening',
    sub: 'Speak naturally once the interviewer finishes a question, or send a written note below.',
    tone: 'ok',
  },
  auth_required: {
    label: 'Sign-In Required',
    sub: 'Run `agy login` in a terminal, then restart this interview.',
    tone: 'warn',
  },
  stopping: {
    label: 'Wrapping Up',
    sub: 'Saving transcript and preparing evaluation…',
    tone: 'neutral',
  },
};

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function endReasonLabel(reason?: string): string {
  switch (reason) {
    case 'agent_ended':
      return 'Ended by Interviewer';
    case 'user_stopped':
      return 'Stopped by Candidate';
    case 'disconnected':
      return 'Browser Disconnected';
    case 'auth_required':
      return 'Google Sign-In Required';
    case 'error':
      return 'Session Error';
    default:
      return 'Completed';
  }
}

function isScoreNotEvaluated(rec: MockInterviewRecord): boolean {
  const verdict = (rec.verdict || '').toLowerCase();
  if (
    verdict.includes('incomplete') ||
    verdict.includes('insufficient') ||
    verdict.includes('not evaluated') ||
    verdict.includes('pending')
  ) {
    return true;
  }
  if (rec.overall_score <= 0) {
    return true;
  }
  return false;
}

function verdictPillClass(verdict?: string, notEvaluated?: boolean): string {
  const v = (verdict || '').toLowerCase();
  if (notEvaluated || v.includes('incomplete') || v.includes('insufficient')) {
    return 'border-hair-strong bg-[#131317] text-ink-2';
  }
  if (v.includes('hire') && !v.includes('no')) {
    return 'border-[#1f4d3a] bg-[#0a1c15] text-ok';
  }
  if (v.includes('borderline')) {
    return 'border-[#4a3512] bg-[#1a1306] text-warn';
  }
  return 'border-[#4d2020] bg-[#1a0b0b] text-bad';
}

interface ParsedFeedback {
  assessment: string;
  strengths: string;
  weaknesses: string;
  improvements: string;
  questions: string;
  extras: { title: string; body: string }[];
}

function parseFeedbackSections(markdown: string): ParsedFeedback {
  const result: ParsedFeedback = {
    assessment: '',
    strengths: '',
    weaknesses: '',
    improvements: '',
    questions: '',
    extras: [],
  };

  const trimmed = markdown.trim();
  if (!trimmed) return result;

  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  let currentTitle = '';
  let currentBody: string[] = [];
  let sawHeading = false;

  const flush = () => {
    const body = currentBody.join('\n').trim();
    if (!body) {
      currentBody = [];
      return;
    }
    const low = currentTitle.toLowerCase();
    if (!currentTitle || low.includes('assessment') || low.includes('summary') || low.includes('unavailable')) {
      result.assessment = result.assessment ? `${result.assessment}\n\n${body}` : body;
    } else if (low.includes('strength')) {
      result.strengths = result.strengths ? `${result.strengths}\n\n${body}` : body;
    } else if (low.includes('gap') || low.includes('weakness') || low.includes('missed') || low.includes('concern')) {
      result.weaknesses = result.weaknesses ? `${result.weaknesses}\n\n${body}` : body;
    } else if (low.includes('next step') || low.includes('improve') || low.includes('suggestion') || low.includes('recommend')) {
      result.improvements = result.improvements ? `${result.improvements}\n\n${body}` : body;
    } else if (low.includes('question')) {
      result.questions = result.questions ? `${result.questions}\n\n${body}` : body;
    } else {
      result.extras.push({ title: currentTitle, body });
    }
    currentBody = [];
  };

  for (const line of lines) {
    const match = line.match(/^#{2,3}\s+(.+?)\s*$/);
    if (match) {
      flush();
      currentTitle = match[1];
      sawHeading = true;
    } else {
      currentBody.push(line);
    }
  }
  flush();

  if (!sawHeading && !result.assessment) {
    result.assessment = trimmed;
  }

  return result;
}

function mergeTranscriptTurn(prev: InterviewTurn[], next: InterviewTurn): InterviewTurn[] {
  if (next.seq !== undefined) {
    const idx = prev.findIndex((t) => t.seq === next.seq);
    if (idx >= 0) {
      const copy = prev.slice();
      copy[idx] = next;
      return copy;
    }
  }
  if (prev.length === 0) return [next];
  const last = prev[prev.length - 1];
  if (last.speaker === next.speaker && last.text === next.text) {
    return prev;
  }
  return [...prev, next];
}

function isRedundantEndingSystemTurn(turn: InterviewTurn): boolean {
  if (turn.speaker !== 'system') return false;
  const low = turn.text.toLowerCase();
  return low.includes('interview ended cleanly') || low.includes('interview ended by the interviewer');
}

interface ConversationTranscriptProps {
  turns: InterviewTurn[];
  rawLog?: string;
  hideEndingSystemMarkers?: boolean;
  endRef?: React.RefObject<HTMLDivElement | null>;
}

const ConversationTranscript: React.FC<ConversationTranscriptProps> = ({
  turns,
  rawLog,
  hideEndingSystemMarkers = false,
  endRef,
}) => {
  const visibleTurns = useMemo(
    () => (hideEndingSystemMarkers ? turns.filter((t) => !isRedundantEndingSystemTurn(t)) : turns),
    [turns, hideEndingSystemMarkers],
  );

  if (visibleTurns.length === 0) {
    if (rawLog && rawLog.trim()) {
      return (
        <pre className="whitespace-pre-wrap rounded-control border border-hair bg-[#09090b] p-3.5 font-mono text-[11px] leading-relaxed text-ink-3">
          {rawLog}
        </pre>
      );
    }
    return (
      <div className="py-6 text-center text-[12px] text-ink-4">
        No conversation turns were recorded in this session.
      </div>
    );
  }

  let exchangeCounter = 0;

  return (
    <div className="space-y-4">
      {visibleTurns.map((t, idx) => {
        if (t.speaker === 'system') {
          return (
            <div key={`${t.timestamp}-${idx}`} className="flex items-center gap-3 py-1">
              <div className="h-px flex-1 bg-hair" />
              <span className="text-[11px] text-ink-3 text-center">{t.text}</span>
              <div className="h-px flex-1 bg-hair" />
            </div>
          );
        }

        const isCandidate = t.speaker === 'candidate';
        const isNote = isCandidate && t.text.startsWith('[Note] ');
        const displayBody = isNote ? t.text.slice(7) : t.text;
        exchangeCounter += 1;

        return (
          <div
            key={`${t.timestamp}-${idx}`}
            className={`flex flex-col ${isCandidate ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`w-full max-w-[78ch] rounded-card border px-4 py-3 ${
                isCandidate
                  ? 'border-hair-strong bg-[#131318] text-ink'
                  : 'border-hair border-l-2 border-l-[#4a4a55] bg-[#0b0b0e] text-ink'
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-control border ${
                      isCandidate
                        ? 'border-hair-strong bg-[#1c1c24] text-ink'
                        : 'border-hair bg-[#141418] text-ink-2'
                    }`}
                  >
                    {isCandidate ? <User className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                  </span>
                  <span className="text-[11px] font-semibold tracking-wide text-ink">
                    {isCandidate ? 'You' : 'Interviewer'}
                  </span>
                  {isNote && (
                    <span className="rounded border border-hair-strong bg-[#1a1a20] px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wider text-ink-3">
                      Typed Note
                    </span>
                  )}
                </div>
                <span className="font-mono text-[10px] text-ink-4">#{exchangeCounter}</span>
              </div>
              <div className="whitespace-pre-wrap text-[13px] leading-[1.65] text-ink-2">
                {displayBody}
              </div>
            </div>
          </div>
        );
      })}
      {endRef && <div ref={endRef} />}
    </div>
  );
};

export const MockInterviewView: React.FC<MockInterviewViewProps> = ({
  placements,
  profile,
  requestedDriveId,
}) => {
  const [tab, setTab] = useState<'session' | 'history'>('session');

  const [status, setStatus] = useState<InterviewStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusCheckedMsg, setStatusCheckedMsg] = useState('');
  const [statusError, setStatusError] = useState('');

  // Setup state (profile & default resume attached by default)
  const [selectedDriveId, setSelectedDriveId] = useState<number>(requestedDriveId || 0);
  const [interviewFocus, setInterviewFocus] = useState<string>(FOCUS_OPTIONS[0]);
  const [customCompany, setCustomCompany] = useState('');
  const [customRole, setCustomRole] = useState('');
  const [includeProfile, setIncludeProfile] = useState<boolean>(Boolean(profile));
  const [includeResume, setIncludeResume] = useState<boolean>(true);
  const [includeReport, setIncludeReport] = useState(true);
  const [pastedContext, setPastedContext] = useState('');
  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [authorizeFiles, setAuthorizeFiles] = useState(false);
  const [authorizedPathsText, setAuthorizedPathsText] = useState('');

  // Live session state
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionState, setSessionState] = useState<InterviewState>('stopped');
  const [turns, setTurns] = useState<InterviewTurn[]>([]);
  const [banner, setBanner] = useState<{ kind: 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const [liveStartedAt, setLiveStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Completed & history state
  const [savedRecord, setSavedRecord] = useState<MockInterviewRecord | null>(null);
  const [history, setHistory] = useState<MockInterviewRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<MockInterviewRecord | null>(null);
  const [transcriptOpen, setTranscriptOpen] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    if (profile) {
      setIncludeProfile(true);
    }
  }, [profile]);

  useEffect(() => {
    if (requestedDriveId && placements.some((p) => p.id === requestedDriveId)) {
      setSelectedDriveId(requestedDriveId);
      setTab('session');
    }
  }, [requestedDriveId, placements]);

  const selectedDrive = useMemo(
    () => placements.find((p) => p.id === selectedDriveId) || null,
    [placements, selectedDriveId],
  );

  const loadStatus = useCallback(async (refresh = false) => {
    setStatusLoading(true);
    setStatusError('');
    if (refresh) setStatusCheckedMsg('');
    try {
      const next = await fetchInterviewStatus(refresh);
      setStatus(next);
      if (refresh) {
        if (!next.available) {
          setStatusCheckedMsg('agy CLI not found.');
        } else if (!next.authenticated) {
          setStatusCheckedMsg(`agy ${next.version || ''} found, but Google sign-in is required.`);
        } else {
          setStatusCheckedMsg(`Checked: agy ${next.version || ''} ready (${next.auth_detail || 'Signed in'}).`);
        }
      }
    } catch (err: any) {
      setStatusError(err?.message || 'Could not reach mock interview backend.');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const items = await fetchInterviewHistory();
      setHistory(items || []);
    } catch {
      // Ignore transient load failures.
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
    void loadHistory();
  }, [loadStatus, loadHistory]);

  const isActiveSession = Boolean(
    sessionId &&
      (sessionState === 'starting' ||
        sessionState === 'connecting_voice' ||
        sessionState === 'voice_live' ||
        sessionState === 'auth_required' ||
        sessionState === 'stopping'),
  );

  const isCompletedSession = Boolean(sessionId && !isActiveSession);

  // Elapsed timer while voice_live is active.
  useEffect(() => {
    if (sessionState !== 'voice_live' || !liveStartedAt) return;
    setElapsedSec(Math.floor((Date.now() - liveStartedAt) / 1000));
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - liveStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionState, liveStartedAt]);

  // Auto-scroll live transcript during active interview.
  useEffect(() => {
    if (!isActiveSession) return;
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, isActiveSession]);

  // Poll saved interview record & feedback once session stops.
  useEffect(() => {
    if (!sessionId || isActiveSession) return;
    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const rec = await fetchInterviewRecord(sessionId);
        if (cancelled) return;
        setSavedRecord(rec);
        if (rec.transcript?.length && turns.length === 0) {
          setTurns(rec.transcript);
        }
        void loadHistory();
        if (rec.feedback_status === 'pending' || rec.feedback_status === 'generating') {
          timer = window.setTimeout(poll, 1500);
        }
      } catch {
        if (!cancelled) {
          timer = window.setTimeout(poll, 2000);
        }
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [sessionId, isActiveSession, loadHistory, turns.length]);

  // Poll selectedHistory if user opens a record whose feedback is still generating.
  useEffect(() => {
    if (!selectedHistory) return;
    if (selectedHistory.feedback_status !== 'pending' && selectedHistory.feedback_status !== 'generating') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const fresh = await fetchInterviewRecord(selectedHistory.id);
        if (!cancelled) {
          setSelectedHistory(fresh);
          setHistory((prev) => prev.map((h) => (h.id === fresh.id ? fresh : h)));
        }
      } catch {
        // Ignore poll error.
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedHistory]);

  // Connect WebSocket for the current session.
  useEffect(() => {
    if (!sessionId) return;

    const ws = new WebSocket(getInterviewWSURL(sessionId));
    wsRef.current = ws;

    ws.onmessage = (event) => {
      let msg: InterviewWSEvent | null = null;
      try {
        msg = JSON.parse(String(event.data)) as InterviewWSEvent;
      } catch {
        return;
      }
      if (!msg) return;

      if (msg.type === 'output') {
        return;
      }

      if (msg.type === 'transcript' && msg.turn) {
        setTurns((prev) => mergeTranscriptTurn(prev, msg!.turn!));
        return;
      }

      if (msg.state) {
        setSessionState(msg.state);
        if (msg.state === 'voice_live') {
          setLiveStartedAt((prev) => prev || Date.now());
          setBanner((prev) => (prev?.kind === 'info' ? null : prev));
        }
        if (msg.state === 'stopped' || msg.state === 'error') {
          setStopping(false);
        }
      }

      if (msg.type === 'error' || msg.state === 'error') {
        setBanner({ kind: 'error', text: msg.message || 'Mock interview session error.' });
      } else if (msg.state === 'auth_required' || msg.code === 'auth_required') {
        setBanner({
          kind: 'warn',
          text: msg.message || 'Google account sign-in is required for /voice live (`agy login`).',
        });
      } else if (msg.type === 'warning' || msg.code === 'quota_warning' || msg.code === 'voice_unavailable') {
        setBanner({
          kind: 'warn',
          text: msg.message || 'Watch /usage on promotional or trial Pro quotas.',
        });
      } else if (msg.type === 'status' && msg.state === 'stopped') {
        setBanner(null);
      } else if (msg.type === 'status' && msg.message && msg.state !== 'voice_live' && msg.state !== 'stopping') {
        setBanner({ kind: 'info', text: msg.message });
      }
    };

    ws.onerror = () => {
      setBanner({ kind: 'error', text: 'WebSocket connection to mock interview PTY failed.' });
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      setStopping(false);
      setSessionState((prev) => (prev === 'error' || prev === 'auth_required' ? prev : 'stopped'));
    };

    return () => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'stop' }));
          }
          ws.close();
        } catch {
          // Ignore close errors.
        }
      }
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [sessionId]);

  useEffect(() => {
    const onBeforeUnload = () => {
      const id = sessionIdRef.current;
      if (id) {
        navigator.sendBeacon?.(`/api/interview/sessions/${encodeURIComponent(id)}/stop`);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setBanner(null);
    try {
      const uploaded = await uploadFiles(files);
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err: any) {
      setBanner({ kind: 'error', text: err?.message || 'File upload failed.' });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleStart = async () => {
    if (starting || isActiveSession) return;
    setStarting(true);
    setBanner(null);
    setTurns([]);
    setSavedRecord(null);
    setLiveStartedAt(null);
    setElapsedSec(0);
    setTranscriptOpen(true);

    const authorizedPaths = authorizeFiles
      ? authorizedPathsText
          .split(/\r?\n|,/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    try {
      const res = await createInterviewSession({
        placement_id: selectedDriveId > 0 ? selectedDriveId : undefined,
        include_profile: includeProfile,
        include_resume: includeResume,
        include_report: includeReport,
        interview_focus: interviewFocus,
        custom_company: customCompany.trim() || undefined,
        custom_role: customRole.trim() || undefined,
        pasted_context: pastedContext.trim() || undefined,
        attachments,
        authorize_files: authorizeFiles,
        authorized_paths: authorizedPaths,
      });
      setSessionState(res.state);
      setSessionId(res.session_id);
      void loadStatus(false);
    } catch (err: any) {
      setBanner({ kind: 'error', text: err?.message || 'Failed to start mock interview session.' });
      void loadStatus(false);
    } finally {
      setStarting(false);
    }
  };

  const handleStop = async () => {
    if (!sessionId || stopping) return;
    setStopping(true);
    setSessionState('stopping');
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'stop' }));
      } else {
        await stopInterviewSession(sessionId);
      }
    } catch (err: any) {
      setBanner({ kind: 'error', text: err?.message || 'Failed to stop mock interview.' });
      setStopping(false);
    } finally {
      void loadStatus(false);
    }
  };

  const handleSendNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = noteInput.trim();
    if (!text || !sessionId || sendingNote) return;
    setSendingNote(true);
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'note', text }));
      } else {
        await sendInterviewNote(sessionId, text);
      }
      setNoteInput('');
    } catch (err: any) {
      setBanner({ kind: 'error', text: err?.message || 'Could not send note to session.' });
    } finally {
      setSendingNote(false);
    }
  };

  const handleTriggerVoice = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'trigger_voice' }));
    }
  };

  const handleResetToSetup = () => {
    setSessionId(null);
    setSessionState('stopped');
    setTurns([]);
    setSavedRecord(null);
    setBanner(null);
    setLiveStartedAt(null);
    setElapsedSec(0);
    setTranscriptOpen(true);
    void loadStatus(false);
  };

  const handleRegenerateFeedback = async (id: string) => {
    try {
      await regenerateInterviewFeedback(id);
      const fresh = await fetchInterviewRecord(id);
      if (savedRecord?.id === id) setSavedRecord(fresh);
      if (selectedHistory?.id === id) setSelectedHistory(fresh);
    } catch (err: any) {
      setBanner({ kind: 'error', text: err?.message || 'Failed to regenerate feedback.' });
    }
  };

  const handleDeleteHistory = async (id: string) => {
    try {
      await deleteInterviewRecord(id);
      setHistory((prev) => prev.filter((h) => h.id !== id));
      if (selectedHistory?.id === id) setSelectedHistory(null);
    } catch {
      // Ignore delete error.
    }
  };

  const canStart = Boolean(status?.available && status?.pty_supported && !starting && !isActiveSession);
  const defaultResume = status?.default_resume;

  const activeTargetTitle = selectedDrive
    ? `${selectedDrive.company_name} — ${selectedDrive.role}`
    : customCompany || customRole
      ? `${customCompany || 'Custom'} — ${customRole || 'Practice'}`
      : 'General Mock Interview';

  const renderCompletedView = (
    rec: MockInterviewRecord | null,
    fallbackTurns: InterviewTurn[],
    showNewInterviewBtn: boolean,
  ) => {
    const title = rec
      ? rec.company_name || rec.role
        ? `${rec.company_name || 'General'} — ${rec.role || 'Practice'}`
        : 'General Mock Interview'
      : activeTargetTitle;
    const focus = rec?.interview_focus || interviewFocus;
    const duration = rec?.duration_seconds ?? elapsedSec;
    const recordTurns = rec?.transcript?.length ? rec.transcript : fallbackTurns;
    const candidateTurnCount = recordTurns.filter((t) => t.speaker === 'candidate').length;
    const interviewerTurnCount = recordTurns.filter((t) => t.speaker === 'interviewer').length;

    const isEvaluating = !rec || rec.feedback_status === 'pending' || rec.feedback_status === 'generating';
    const notEvaluated = rec ? isScoreNotEvaluated(rec) : false;
    const parsedFeedback = rec?.feedback_markdown ? parseFeedbackSections(rec.feedback_markdown) : null;

    return (
      <div className="space-y-5">
        {/* 1. Completed Interview Summary Bar */}
        <section className="rounded-card border border-hair-strong bg-panel p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">
                <span>Interview Evaluation</span>
                {rec?.started_at && (
                  <>
                    <span>·</span>
                    <span className="normal-case tracking-normal text-ink-4">{relativeTime(rec.started_at)}</span>
                  </>
                )}
              </div>
              <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink truncate">
                {title}
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
                <span>{focus}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 font-mono text-ink-2">
                  <Clock className="h-3 w-3 text-ink-3" />
                  {formatDuration(duration)}
                </span>
                <span>·</span>
                <span>{endReasonLabel(rec?.end_reason)}</span>
                <span>·</span>
                <span>
                  {interviewerTurnCount} {interviewerTurnCount === 1 ? 'prompt' : 'prompts'} · {candidateTurnCount}{' '}
                  {candidateTurnCount === 1 ? 'response' : 'responses'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {isEvaluating ? (
                <div className="inline-flex items-center gap-2 rounded-control border border-hair-strong bg-[#121216] px-3 py-1.5 text-[12px] text-ink-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" />
                  <span>Evaluating…</span>
                </div>
              ) : rec ? (
                <>
                  <div className="flex items-center gap-2 rounded-control border border-hair-strong bg-[#0d0d10] px-3 py-1.5">
                    <span className="text-[11px] text-ink-3">Score</span>
                    <span className="font-mono text-[12.5px] font-semibold text-ink">
                      {notEvaluated ? 'Not Evaluated' : `${rec.overall_score}/100`}
                    </span>
                  </div>
                  <span
                    className={`rounded-control border px-2.5 py-1.5 text-[11.5px] font-medium ${verdictPillClass(
                      rec.verdict,
                      notEvaluated,
                    )}`}
                  >
                    {rec.verdict || (notEvaluated ? 'Incomplete' : 'Evaluated')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRegenerateFeedback(rec.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair px-2.5 text-[11.5px] text-ink-2 hover:border-hair-strong hover:text-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Re-evaluate
                  </button>
                </>
              ) : null}

              {showNewInterviewBtn && (
                <button
                  type="button"
                  onClick={handleResetToSetup}
                  className="inline-flex h-8 items-center gap-1.5 rounded-control border border-white/20 bg-[#ededed] px-3 text-[12px] font-semibold text-black hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Mock Interview
                </button>
              )}
            </div>
          </div>
        </section>

        {/* 2. Post-Interview Feedback & Evaluation (Prioritized Above Transcript) */}
        <section className="space-y-4">
          {isEvaluating ? (
            <div className="rounded-card border border-hair bg-panel p-5 flex items-center gap-3 text-[12.5px] text-ink-2">
              <Loader2 className="h-4 w-4 animate-spin text-ink-3 shrink-0" />
              <span>Analyzing interview responses and generating structured feedback…</span>
            </div>
          ) : parsedFeedback ? (
            <>
              {/* Overall Assessment */}
              {parsedFeedback.assessment && (
                <div className="rounded-card border border-hair-strong bg-panel p-4 sm:p-5 space-y-2.5">
                  <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                    <Sparkles className="h-4 w-4 text-ink-2" />
                    <h3>Overall Assessment</h3>
                  </div>
                  <div className="text-[13px] leading-[1.65] text-ink-2">
                    <Markdown content={parsedFeedback.assessment} />
                  </div>
                </div>
              )}

              {/* Strengths & Weaknesses Grid */}
              {(parsedFeedback.strengths || parsedFeedback.weaknesses) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                    <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                      <CheckCircle2 className="h-4 w-4 text-ok" />
                      <h3>Strengths</h3>
                    </div>
                    {parsedFeedback.strengths ? (
                      <div className="text-[12.5px] leading-[1.65] text-ink-2">
                        <Markdown content={parsedFeedback.strengths} />
                      </div>
                    ) : (
                      <p className="text-[12px] text-ink-4">No strengths noted in this session.</p>
                    )}
                  </div>

                  <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                    <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                      <AlertTriangle className="h-4 w-4 text-warn" />
                      <h3>Weaknesses &amp; Gaps</h3>
                    </div>
                    {parsedFeedback.weaknesses ? (
                      <div className="text-[12.5px] leading-[1.65] text-ink-2">
                        <Markdown content={parsedFeedback.weaknesses} />
                      </div>
                    ) : (
                      <p className="text-[12px] text-ink-4">No specific gaps recorded.</p>
                    )}
                  </div>
                </div>
              )}

              {/* Improvement Suggestions & Question Breakdown */}
              {(parsedFeedback.improvements || parsedFeedback.questions) && (
                <div
                  className={`grid grid-cols-1 gap-4 ${
                    parsedFeedback.improvements && parsedFeedback.questions ? 'md:grid-cols-2' : ''
                  }`}
                >
                  {parsedFeedback.improvements && (
                    <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                        <TrendingUp className="h-4 w-4 text-ink-2" />
                        <h3>Improvement Suggestions</h3>
                      </div>
                      <div className="text-[12.5px] leading-[1.65] text-ink-2">
                        <Markdown content={parsedFeedback.improvements} />
                      </div>
                    </div>
                  )}

                  {parsedFeedback.questions && (
                    <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                        <ListChecks className="h-4 w-4 text-ink-2" />
                        <h3>Question-by-Question Notes</h3>
                      </div>
                      <div className="text-[12.5px] leading-[1.65] text-ink-2">
                        <Markdown content={parsedFeedback.questions} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {parsedFeedback.extras.map((ex, i) => (
                <div key={`${ex.title}-${i}`} className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                  <h3 className="text-[12.5px] font-semibold text-ink">{ex.title}</h3>
                  <div className="text-[12.5px] leading-[1.65] text-ink-2">
                    <Markdown content={ex.body} />
                  </div>
                </div>
              ))}
            </>
          ) : (
            <div className="rounded-card border border-hair bg-panel p-4 flex items-center justify-between gap-3 text-[12.5px] text-ink-3">
              <span>No feedback generated for this session yet.</span>
              {rec && (
                <button
                  type="button"
                  onClick={() => void handleRegenerateFeedback(rec.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair-strong px-3 text-[11.5px] text-ink hover:bg-[#16161b]"
                >
                  Generate Feedback
                </button>
              )}
            </div>
          )}
        </section>

        {/* 3. Conversation Transcript (Secondary, Below Feedback) */}
        <section className="rounded-card border border-hair bg-panel overflow-hidden">
          <button
            type="button"
            onClick={() => setTranscriptOpen((prev) => !prev)}
            className="w-full border-b border-hair px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-card-hover transition-colors"
          >
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
              <MessageSquare className="h-4 w-4 text-ink-2" />
              <span>Conversation Transcript</span>
              <span className="font-mono text-[11px] font-normal text-ink-3">
                ({interviewerTurnCount + candidateTurnCount} exchanges)
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-3">
              {transcriptOpen ? 'Collapse' : 'Expand'}
              {transcriptOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>

          {transcriptOpen && (
            <div className="p-4 sm:p-5 bg-[#070709]">
              <ConversationTranscript
                turns={recordTurns}
                rawLog={rec?.raw_log}
                hideEndingSystemMarkers
              />
            </div>
          )}
        </section>
      </div>
    );
  };

  const activeMeta = ACTIVE_STATE_META[sessionState] || ACTIVE_STATE_META.starting!;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-canvas">
      {/* Top Sub-header */}
      <div className="flex-none border-b border-hair bg-panel px-4 sm:px-6 py-2.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-control border border-hair-strong bg-[#121216] text-ink">
            <Mic className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">
              Mock Interview
            </h1>
            <p className="text-[11px] text-ink-3 truncate">
              Strict <code className="font-mono text-ink-2">agy /voice live</code> · Live transcript, evaluation &amp; history
            </p>
          </div>
        </div>

        {/* Navigation pills */}
        <div className="flex items-center rounded-control border border-hair bg-[#09090b] p-0.5">
          <button
            type="button"
            onClick={() => setTab('session')}
            className={`h-7 px-3 rounded-[5px] text-[11.5px] font-medium transition-colors ${
              tab === 'session' ? 'bg-[#1a1a1f] text-white' : 'text-ink-3 hover:text-ink'
            }`}
          >
            Interview
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('history');
              void loadHistory();
            }}
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-[5px] text-[11.5px] font-medium transition-colors ${
              tab === 'history' ? 'bg-[#1a1a1f] text-white' : 'text-ink-3 hover:text-ink'
            }`}
          >
            <History className="h-3 w-3" />
            History ({history.length})
          </button>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {statusLoading ? (
            <span className="inline-flex items-center gap-1.5 rounded-control border border-hair bg-[#0c0c0f] px-2.5 py-1 text-[11px] text-ink-3">
              <Loader2 className="h-3 w-3 animate-spin" />
              Checking agy…
            </span>
          ) : status ? (
            <span
              title={status.path ? `Binary: ${status.path}` : status.error}
              className={`inline-flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-[11px] ${
                !status.pty_supported || !status.available
                  ? 'border-[#4d2020] bg-[#1a0b0b] text-bad'
                  : !status.authenticated
                    ? 'border-[#4a3512] bg-[#1a1306] text-warn'
                    : 'border-[#1f4d3a] bg-[#0a1c15] text-ok'
              }`}
            >
              {!status.pty_supported || !status.available ? (
                <AlertCircle className="h-3 w-3 shrink-0" />
              ) : !status.authenticated ? (
                <AlertTriangle className="h-3 w-3 shrink-0" />
              ) : (
                <CheckCircle2 className="h-3 w-3 shrink-0" />
              )}
              <span className="truncate max-w-[260px]">
                {!status.pty_supported
                  ? 'PTY Unsupported'
                  : !status.available
                    ? 'agy missing'
                    : !status.authenticated
                      ? `agy ${status.version || ''} · Not signed in`
                      : `agy ${status.version || ''} · ${status.auth_detail || 'Signed in'}`}
              </span>
            </span>
          ) : null}

          {!isActiveSession && (
            <button
              type="button"
              onClick={() => void loadStatus(true)}
              disabled={statusLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair px-2.5 text-[11px] text-ink-2 hover:border-hair-strong hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${statusLoading ? 'animate-spin' : ''}`} />
              Check agy
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area: Active Interview uses non-nested flex layout; all other states use page-level scroll */}
      {tab === 'session' && isActiveSession ? (
        <div className="flex-1 min-h-0 flex flex-col mx-auto w-full max-w-[1280px] px-4 sm:px-6 py-4 gap-3 overflow-hidden">
          {banner && banner.kind !== 'info' && (
            <div
              className={`flex-none flex items-start gap-2.5 rounded-card border px-3.5 py-2 text-[12px] ${
                banner.kind === 'error'
                  ? 'border-[#4d2020] bg-[#1a0b0b] text-bad'
                  : 'border-[#4a3512] bg-[#1a1306] text-warn'
              }`}
            >
              {banner.kind === 'error' ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1">{banner.text}</span>
            </div>
          )}

          {/* Active Interview Control & Mic Bar */}
          <section
            className={`flex-none rounded-card border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
              activeMeta.tone === 'ok'
                ? 'border-[#1f4d3a] bg-[#081510]'
                : activeMeta.tone === 'warn'
                  ? 'border-[#4a3512] bg-[#141007]'
                  : 'border-hair-strong bg-panel'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2.5">
                {sessionState === 'voice_live' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-[#1f4d3a] bg-[#0a1c15] px-2 py-0.5 text-[11px] font-medium text-ok">
                    <span className="h-2 w-2 rounded-full bg-ok" />
                    {activeMeta.label}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-hair-strong bg-[#121216] px-2 py-0.5 text-[11px] font-medium text-ink-2">
                    {sessionState === 'auth_required' ? (
                      <AlertTriangle className="h-3 w-3 text-warn" />
                    ) : (
                      <Loader2 className="h-3 w-3 animate-spin text-ink-3" />
                    )}
                    {activeMeta.label}
                  </span>
                )}
                <span className="text-[13px] font-semibold text-ink truncate">{activeTargetTitle}</span>
                <span className="text-[11.5px] text-ink-3 hidden sm:inline">· {interviewFocus}</span>
              </div>
              <p className="text-[11.5px] text-ink-3 truncate">{activeMeta.sub}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair bg-[#09090b] px-2.5 font-mono text-[12px] text-ink">
                <Clock className="h-3.5 w-3.5 text-ink-3" />
                <span>{formatDuration(elapsedSec)}</span>
              </div>

              {sessionState !== 'voice_live' && sessionState !== 'stopping' && (
                <button
                  type="button"
                  onClick={handleTriggerVoice}
                  className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair-strong bg-[#151519] px-2.5 text-[11.5px] text-ink hover:bg-[#1e1e24]"
                >
                  <Mic className="h-3.5 w-3.5" />
                  Send /voice live
                </button>
              )}

              <button
                type="button"
                disabled={stopping}
                onClick={() => void handleStop()}
                className="inline-flex h-8 items-center gap-1.5 rounded-control border border-[#6b2626] bg-[#240e0e] px-3 text-[12px] font-semibold text-[#ff8e8e] hover:bg-[#331313] disabled:opacity-50"
              >
                {stopping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}
                {stopping ? 'Stopping…' : 'Stop Interview'}
              </button>
            </div>
          </section>

          {/* Primary Conversation Workspace (Single Scroll Container) */}
          <section className="flex-1 min-h-0 flex flex-col rounded-card border border-hair-strong bg-[#070709] overflow-hidden">
            <div className="flex-none border-b border-hair bg-panel px-4 py-2 flex items-center justify-between text-[11px] text-ink-3">
              <span className="inline-flex items-center gap-1.5 font-medium text-ink-2">
                <MessageSquare className="h-3.5 w-3.5" />
                Live Conversation
              </span>
              <span className="font-mono text-[10.5px]">
                {turns.filter((t) => t.speaker !== 'system').length} turns captured
              </span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
              {turns.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-[12.5px] text-ink-3 space-y-2">
                  {sessionState === 'voice_live' ? (
                    <>
                      <Mic className="h-5 w-5 text-ok" />
                      <span className="text-ink-2">Microphone listening — waiting for the interviewer&apos;s opening question…</span>
                    </>
                  ) : (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin text-ink-3" />
                      <span>Establishing voice session…</span>
                    </>
                  )}
                </div>
              ) : (
                <ConversationTranscript turns={turns} endRef={transcriptEndRef} />
              )}
            </div>

            {/* Pinned Mid-session Text Note Input */}
            <form onSubmit={handleSendNote} className="flex-none border-t border-hair bg-panel px-4 py-3 flex items-center gap-2.5">
              <input
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                disabled={sendingNote || sessionState === 'stopping'}
                placeholder="Send a written answer, code snippet, or instruction to the interviewer…"
                className="flex-1 h-9 px-3 rounded-control border border-hair bg-[#08080a] text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!noteInput.trim() || sendingNote || sessionState === 'stopping'}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-hair-strong bg-[#151519] px-3.5 text-[12px] font-medium text-ink hover:bg-[#1e1e24] disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Send className="h-3.5 w-3.5" />
                Send Note
              </button>
            </form>
          </section>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1400px] px-4 sm:px-6 py-5 space-y-4">
            {statusCheckedMsg && (
              <div className="flex items-center justify-between gap-2 rounded-card border border-hair-strong bg-panel px-3.5 py-2 text-[11.5px] text-ink-2">
                <span>{statusCheckedMsg}</span>
                {status?.path && <code className="font-mono text-[10.5px] text-ink-3">{status.path}</code>}
              </div>
            )}

            {statusError && (
              <div className="flex items-start gap-2.5 rounded-card border border-[#4d2020] bg-[#1a0b0b] px-3.5 py-2.5 text-[12px] text-bad">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{statusError}</span>
              </div>
            )}

            {status && (!status.pty_supported || !status.available) && (
              <div className="flex items-start gap-2.5 rounded-card border border-[#4d2020] bg-[#1a0b0b] px-3.5 py-3 text-[12px] text-bad">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <div className="font-semibold">
                    {!status.pty_supported ? 'PTY not supported on this OS' : 'agy CLI not available'}
                  </div>
                  <div className="text-ink-2">{status.error}</div>
                </div>
              </div>
            )}

            {status && status.available && !status.authenticated && (
              <div className="flex items-start gap-2.5 rounded-card border border-[#4a3512] bg-[#1a1306] px-3.5 py-2.5 text-[12px] text-warn">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <strong>Google account sign-in needed:</strong> {status.auth_detail || 'Run `agy login` in a terminal, then click Check agy.'}
                </div>
              </div>
            )}

            {banner && (banner.kind !== 'info' || !isCompletedSession) && (
              <div
                className={`flex items-start gap-2.5 rounded-card border px-3.5 py-2.5 text-[12px] ${
                  banner.kind === 'error'
                    ? 'border-[#4d2020] bg-[#1a0b0b] text-bad'
                    : banner.kind === 'warn'
                      ? 'border-[#4a3512] bg-[#1a1306] text-warn'
                      : 'border-hair-strong bg-panel text-ink-2'
                }`}
              >
                {banner.kind === 'error' ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                ) : banner.kind === 'warn' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
                )}
                <span className="min-w-0 flex-1">{banner.text}</span>
              </div>
            )}

            {tab === 'history' ? (
              <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-5 items-start">
                <section className="rounded-card border border-hair bg-panel overflow-hidden lg:sticky lg:top-0">
                  <div className="border-b border-hair px-3.5 py-2.5 flex items-center justify-between">
                    <h2 className="text-[12.5px] font-semibold text-ink">Saved Sessions</h2>
                    {historyLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" />}
                  </div>
                  <div className="divide-y divide-hair max-h-[calc(100vh-210px)] overflow-y-auto">
                    {history.length === 0 ? (
                      <div className="p-6 text-center text-[12px] text-ink-4">
                        No mock interviews recorded yet. Start one from the Interview tab.
                      </div>
                    ) : (
                      history.map((item) => {
                        const active = selectedHistory?.id === item.id;
                        const notEvaluated = isScoreNotEvaluated(item);
                        return (
                          <div
                            key={item.id}
                            className={`p-3 flex items-start gap-2 transition-colors ${
                              active ? 'bg-[#15151a]' : 'hover:bg-card-hover'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedHistory(item);
                                setTranscriptOpen(true);
                              }}
                              className="flex-1 min-w-0 text-left space-y-1"
                            >
                              <div className="text-[12px] font-medium text-ink truncate">
                                {item.company_name || item.role
                                  ? `${item.company_name || 'General'} — ${item.role || 'Practice'}`
                                  : 'General Mock Interview'}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-3">
                                <span>{item.interview_focus || 'Technical'}</span>
                                <span>·</span>
                                <span className="font-mono">{formatDuration(item.duration_seconds)}</span>
                                {item.verdict && (
                                  <>
                                    <span>·</span>
                                    <span className="text-ink-2">
                                      {item.verdict} · {notEvaluated ? 'Not Evaluated' : `${item.overall_score}/100`}
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="text-[10px] text-ink-4">
                                {relativeTime(item.started_at)} · {endReasonLabel(item.end_reason)}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteHistory(item.id)}
                              title="Delete session"
                              className="grid h-7 w-7 shrink-0 place-items-center rounded-control text-ink-4 hover:bg-[#241010] hover:text-bad"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>

                <div className="min-w-0">
                  {selectedHistory ? (
                    renderCompletedView(selectedHistory, selectedHistory.transcript || [], false)
                  ) : (
                    <div className="rounded-card border border-hair bg-panel p-12 text-center text-[12.5px] text-ink-4">
                      Select a saved mock interview on the left to review its evaluation and conversation transcript.
                    </div>
                  )}
                </div>
              </div>
            ) : isCompletedSession ? (
              renderCompletedView(savedRecord, turns, true)
            ) : (
              /* Setup Panel */
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
                <section className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13px] font-semibold text-ink">1. Interview Target &amp; Setup Context</h2>
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-ink-3">
                      <ShieldCheck className="h-3.5 w-3.5 text-ok" />
                      Isolated PTY directory
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-ink-3">Placement Drive (optional)</span>
                      <select
                        value={selectedDriveId}
                        onChange={(e) => setSelectedDriveId(Number(e.target.value) || 0)}
                        className="w-full h-9 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink outline-none focus:border-hair-strong"
                      >
                        <option value={0}>Custom / General Practice</option>
                        {placements.map((p) => (
                          <option key={p.id} value={p.id}>
                            #{String(p.report_number).padStart(3, '0')} {p.company_name} — {p.role}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[11px] text-ink-3">Interview Focus</span>
                      <select
                        value={interviewFocus}
                        onChange={(e) => setInterviewFocus(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink outline-none focus:border-hair-strong"
                      >
                        {FOCUS_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {selectedDriveId === 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-ink-3">Company (optional)</span>
                        <input
                          value={customCompany}
                          onChange={(e) => setCustomCompany(e.target.value)}
                          placeholder="e.g., Razorpay"
                          className="w-full h-9 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-ink-3">Target Role (optional)</span>
                        <input
                          value={customRole}
                          onChange={(e) => setCustomRole(e.target.value)}
                          placeholder="e.g., Backend Engineer Intern"
                          className="w-full h-9 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
                        />
                      </label>
                    </div>
                  )}

                  {selectedDrive && (
                    <div className="rounded-control border border-hair bg-[#09090b] p-3 text-[11.5px] space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {selectedDrive.company_name} — {selectedDrive.role}
                        </span>
                        <span className="font-mono text-ink-3">
                          {selectedDrive.tier || 'Core'} · {selectedDrive.ctc || selectedDrive.stipend || 'CTC N/A'}
                        </span>
                      </div>
                      {selectedDrive.selection_rounds?.length > 0 && (
                        <div className="text-ink-3">
                          Rounds: <span className="text-ink-2">{selectedDrive.selection_rounds.join(' → ')}</span>
                        </div>
                      )}
                      {selectedDrive.missing_skills?.length > 0 && (
                        <div className="text-ink-3">
                          Gaps to probe: <span className="text-ink-2">{selectedDrive.missing_skills.join(', ')}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Default Resume Card */}
                  <div className="rounded-control border border-hair-strong bg-[#0a0a0d] p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-[12px] font-medium text-ink cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeResume}
                          onChange={(e) => setIncludeResume(e.target.checked)}
                          disabled={!defaultResume?.exists}
                          className="rounded border-hair bg-[#08080a]"
                        />
                        <FileText className="h-3.5 w-3.5 text-ink-2" />
                        Attach candidate resume by default
                      </label>
                      {defaultResume?.exists ? (
                        <span className="rounded border border-[#1f4d3a] bg-[#0a1c15] px-2 py-0.5 text-[10px] font-mono text-ok">
                          {defaultResume.source_label}: {defaultResume.name}
                        </span>
                      ) : (
                        <span className="text-[10.5px] text-ink-4">No default resume detected</span>
                      )}
                    </div>
                    {defaultResume?.exists && defaultResume.path && (
                      <div className="text-[10.5px] font-mono text-ink-3 truncate">
                        Source: {defaultResume.path}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-4 pt-0.5">
                    {selectedDrive && (
                      <label className="inline-flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeReport}
                          onChange={(e) => setIncludeReport(e.target.checked)}
                          className="rounded border-hair bg-[#08080a]"
                        />
                        Include drive prep report &amp; notes
                      </label>
                    )}
                    <label className="inline-flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeProfile}
                        onChange={(e) => setIncludeProfile(e.target.checked)}
                        disabled={!profile}
                        className="rounded border-hair bg-[#08080a]"
                      />
                      Include <code className="font-mono text-[11px]">profile.json</code> summary
                      {!profile && <span className="text-ink-4">(none configured)</span>}
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-ink-3">
                      Additional Pasted Context, Job Description, or Round Notes
                    </span>
                    <textarea
                      rows={4}
                      value={pastedContext}
                      onChange={(e) => setPastedContext(e.target.value)}
                      placeholder="Paste JD requirements, project architecture notes, or specific topics you want the interviewer to focus on..."
                      className="w-full rounded-control border border-hair bg-[#08080a] p-2.5 text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong resize-y"
                    />
                  </label>

                  <div className="space-y-2 border-t border-hair pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-ink-3">
                        Attach extra files (<code className="font-mono">.txt, .md, .csv, .pdf, .docx</code>)
                      </span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".txt,.md,.csv,.json,.pdf,.doc,.docx"
                        onChange={(e) => void handleUpload(e.target.files)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploading}
                        className="inline-flex h-7 items-center gap-1.5 rounded-control border border-hair px-2.5 text-[11px] text-ink-2 hover:border-hair-strong hover:text-white"
                      >
                        <Paperclip className="h-3 w-3" />
                        Attach file
                      </button>
                    </div>

                    <AttachmentPills
                      files={attachments}
                      uploading={uploading}
                      onRemove={(path) => setAttachments((prev) => prev.filter((f) => f.path !== path))}
                      compact
                    />

                    <label className="inline-flex items-center gap-2 text-[11px] text-ink-3 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={authorizeFiles}
                        onChange={(e) => setAuthorizeFiles(e.target.checked)}
                        className="rounded border-hair bg-[#08080a]"
                      />
                      Explicitly authorize exact file paths for tool reading during this session
                    </label>

                    {authorizeFiles && (
                      <textarea
                        rows={2}
                        value={authorizedPathsText}
                        onChange={(e) => setAuthorizedPathsText(e.target.value)}
                        placeholder="Optional extra exact file paths (one per line or comma-separated)..."
                        className="w-full rounded-control border border-hair bg-[#08080a] p-2 font-mono text-[11px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
                      />
                    )}
                  </div>
                </section>

                {/* Right Column */}
                <div className="space-y-4">
                  <section className="rounded-card border border-hair bg-panel p-4 space-y-3">
                    <h2 className="text-[13px] font-semibold text-ink">2. Interviewer Behavior</h2>
                    <ul className="space-y-2 text-[11.5px] text-ink-2 leading-relaxed">
                      <li>• Structured 5–7 question arc anchored strictly to your role &amp; resume.</li>
                      <li>• Auto-ends cleanly if you refuse or answer &ldquo;no&rdquo; across 3 consecutive questions.</li>
                      <li>• Concise 2–4 sentence spoken turns, one question at a time.</li>
                      <li>• Saves full transcript &amp; generates structured post-interview evaluation automatically.</li>
                    </ul>
                  </section>

                  <section className="rounded-card border border-[#4a3512] bg-[#161107] p-4 space-y-2 text-[11.5px] text-ink-2">
                    <div className="flex items-center gap-1.5 font-semibold text-warn">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Before You Start
                    </div>
                    <p>
                      Wait for the green <strong>Microphone Active · Listening</strong> indicator and Question 1 before answering.
                    </p>
                    <p>
                      Watch <code className="font-mono text-ink">/usage</code> (or <code className="font-mono text-ink">agy usage</code>) on promotional/trial Pro quotas.
                    </p>
                  </section>

                  <button
                    type="button"
                    disabled={!canStart}
                    onClick={() => void handleStart()}
                    className="w-full h-10 rounded-control border border-white/20 bg-[#ededed] text-[13px] font-semibold text-black hover:bg-white disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
                  >
                    {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    {starting ? 'Starting Session…' : 'Start Mock Interview'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
