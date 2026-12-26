import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookmarkPlus,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  FileText,
  History,
  Info,
  ListChecks,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Paperclip,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  CandidateProfile,
  InterviewState,
  InterviewStatus,
  InterviewTurn,
  InterviewTurnState,
  InterviewWSEvent,
  MemoryStats,
  MockInterviewRecord,
  Placement,
  UploadedFile,
} from '../types';
import {
  createInterviewSession,
  createMemory,
  deleteInterviewRecord,
  extractMemoriesFromSession,
  fetchInterviewHistory,
  fetchInterviewRecord,
  fetchInterviewStatus,
  getInterviewWSURL,
  pinInterviewSessionMemory,
  regenerateInterviewFeedback,
  sendInterviewNote,
  sendInterviewWorkspace,
  setInterviewMuted,
  stopInterviewSession,
  streamInterviewTurn,
  submitInterviewAudioTurn,
  uploadFiles,
} from '../lib/api';
import {
  AudioCaptureSession,
  isSpeechSynthesisSupported,
  speakTextAloud,
  startAudioCapture,
  stopSpeechAloud,
} from '../lib/audioRecorder';
import { isEditableTarget, useVoiceControls } from '../lib/useVoiceControls';
import { HoldToTalkButton, MicMuteButton, VoiceInputModeToggle } from './VoiceMicControls';
import { AttachmentPills } from './AttachmentPills';
import { defaultWorkspaceTemplate, InterviewCodePad } from './InterviewCodePad';
import { MemoryPanel } from './memory/MemoryPanel';
import { SessionMemoryDrawer } from './memory/SessionMemoryDrawer';
import { Markdown } from '../lib/markdown';
import { relativeTime } from '../lib/format';
import { Banner, Button, ConfirmDialog, EmptyState, rowMotionClass, Select, useAnimatedRows } from '../ui';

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
    label: 'Preparing Room',
    sub: 'Loading role context and resume brief…',
    tone: 'warn',
  },
  connecting_voice: {
    label: 'Connecting Audio',
    sub: 'Establishing live voice channel…',
    tone: 'warn',
  },
  voice_live: {
    label: 'Live Voice Active',
    sub: 'Speak naturally when the interviewer finishes a question, or send a note/code snapshot.',
    tone: 'ok',
  },
  active: {
    label: 'Interactive Session Active',
    sub: 'Respond in the thread below and share code or architecture snapshots anytime.',
    tone: 'ok',
  },
  auth_required: {
    label: 'Sign-In Required',
    sub: 'Sign in with `agy login` in a terminal, then restart this interview.',
    tone: 'warn',
  },
  stopping: {
    label: 'Wrapping Up',
    sub: 'Saving transcript and generating evaluation…',
    tone: 'neutral',
  },
};

function focusNeedsWorkspace(focus: string): boolean {
  const low = focus.toLowerCase();
  return low.includes('dsa') || low.includes('problem solving') || low.includes('system design') || low.includes('architecture');
}

function defaultLangForFocus(focus: string): string {
  const low = focus.toLowerCase();
  if (low.includes('system design') || low.includes('architecture')) return 'design';
  return 'python';
}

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
      return 'Disconnected';
    case 'auth_required':
      return 'Sign-In Required';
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
  return rec.overall_score <= 0 && rec.feedback_status !== 'ready';
}

function verdictPillClass(verdict?: string, notEvaluated?: boolean): string {
  const v = (verdict || '').toLowerCase();
  if (notEvaluated || v.includes('incomplete') || v.includes('insufficient')) {
    return 'border-hair-strong bg-card text-ink-2';
  }
  if (v.includes('hire') && !v.includes('no')) {
    return 'border-ok-line bg-ok-bg text-ok';
  }
  if (v.includes('borderline')) {
    return 'border-warn-line bg-warn-bg text-warn';
  }
  return 'border-bad-line bg-bad-bg text-bad';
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

const MicLevelBars: React.FC<{ active: boolean; muted?: boolean }> = ({ active, muted = false }) => {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!active || muted || !navigator.mediaDevices?.getUserMedia) {
      setLevel(0);
      return;
    }
    let cancelled = false;
    let rafId = 0;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;

    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(s);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i];
          const avg = sum / Math.max(1, buf.length);
          setLevel(Math.min(1, avg / 90));
          rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);
      })
      .catch(() => {
        // Browser mic metering is best-effort; host voice session works independently.
      });

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close();
    };
  }, [active, muted]);

  if (muted) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-control border border-bad-line bg-bad-bg px-1.5 py-0.5 text-[10.5px] font-medium text-bad"
        title="Microphone is muted"
      >
        <MicOff className="h-3 w-3" />
        <span>Muted</span>
      </span>
    );
  }

  const bars = [0.18, 0.34, 0.52, 0.72, 0.88];
  return (
    <span className="inline-flex items-end gap-0.5 h-3.5" aria-hidden="true" title="Microphone input level">
      {bars.map((thresh, idx) => {
        const lit = level >= thresh;
        return (
          <span
            key={idx}
            className={`w-1 rounded-full transition-colors duration-75 ${lit ? 'bg-ok' : 'bg-hair-strong'}`}
            style={{ height: `${5 + idx * 2}px` }}
          />
        );
      })}
    </span>
  );
};

interface ConversationTranscriptProps {
  turns: InterviewTurn[];
  rawLog?: string;
  hideEndingSystemMarkers?: boolean;
  onSaveTurnToMemory?: (turn: InterviewTurn) => Promise<void>;
  endRef?: React.RefObject<HTMLDivElement | null>;
}

const ConversationTranscript: React.FC<ConversationTranscriptProps> = ({
  turns,
  rawLog,
  hideEndingSystemMarkers = false,
  onSaveTurnToMemory,
  endRef,
}) => {
  const [savedKeys, setSavedKeys] = useState<Record<string, boolean>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const visibleTurns = useMemo(
    () => (hideEndingSystemMarkers ? turns.filter((t) => !isRedundantEndingSystemTurn(t)) : turns),
    [turns, hideEndingSystemMarkers],
  );

  if (visibleTurns.length === 0) {
    if (rawLog && rawLog.trim()) {
      return (
        <pre className="whitespace-pre-wrap rounded-control border border-hair bg-canvas p-3.5 font-mono text-[11px] leading-relaxed text-ink-2">
          {rawLog}
        </pre>
      );
    }
    return (
      <div className="py-6 text-center text-[12px] text-ink-3">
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
              className={`w-full max-w-[76ch] rounded-card border px-4 py-3 ${
                isCandidate
                  ? 'border-hair-strong bg-elevated text-ink'
                  : 'border-hair border-l-2 border-l-ink-3 bg-panel text-ink'
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-control border ${
                      isCandidate
                        ? 'border-hair-strong bg-card text-ink'
                        : 'border-hair bg-card text-ink-2'
                    }`}
                  >
                    {isCandidate ? <User className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                  </span>
                  <span className="text-[11.5px] font-semibold text-ink">
                    {isCandidate ? 'You' : 'Interviewer'}
                  </span>
                  {isNote && (
                    <span className="rounded border border-hair-strong bg-card px-1.5 py-px font-mono text-[10px] uppercase tracking-wider text-ink-3">
                      Written
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {isCandidate && onSaveTurnToMemory && !t.text.startsWith('[Memory Anchor]') && (
                    <button
                      type="button"
                      onClick={() => {
                        const k = `${t.seq ?? idx}-${t.timestamp}`;
                        if (savingKey === k || savedKeys[k]) return;
                        setSavingKey(k);
                        void onSaveTurnToMemory(t)
                          .then(() => setSavedKeys((prev) => ({ ...prev, [k]: true })))
                          .finally(() => setSavingKey(null));
                      }}
                      title="Save this explanation to persistent Memory"
                      className={`inline-flex items-center gap-1 rounded-control border px-1.5 py-0.5 text-[10.5px] transition-colors ${
                        savedKeys[`${t.seq ?? idx}-${t.timestamp}`]
                          ? 'border-ok-line bg-ok-bg text-ok'
                          : 'border-hair bg-card text-ink-3 hover:border-hair-strong hover:text-ink'
                      }`}
                    >
                      {savedKeys[`${t.seq ?? idx}-${t.timestamp}`] ? (
                        <>
                          <Check className="h-2.5 w-2.5" />
                          <span>Saved</span>
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="h-2.5 w-2.5" />
                          <span>Save to memory</span>
                        </>
                      )}
                    </button>
                  )}
                  <span className="font-mono text-[10.5px] text-ink-4">#{exchangeCounter}</span>
                </div>
              </div>
              <div className="whitespace-pre-wrap text-[13px] leading-[1.6] text-ink-2">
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
  const [tab, setTab] = useState<'session' | 'history' | 'memory'>('session');

  const [status, setStatus] = useState<InterviewStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusCheckedMsg, setStatusCheckedMsg] = useState('');
  const [statusError, setStatusError] = useState('');
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const [selectedDriveId, setSelectedDriveId] = useState<number>(requestedDriveId || 0);
  const [interviewFocus, setInterviewFocus] = useState<string>(FOCUS_OPTIONS[0]);
  const [sessionMode, setSessionMode] = useState<'voice' | 'recorded' | 'text'>('voice');
  const [customCompany, setCustomCompany] = useState('');
  const [customRole, setCustomRole] = useState('');
  const [includeProfile, setIncludeProfile] = useState<boolean>(Boolean(profile));
  const [includeResume, setIncludeResume] = useState<boolean>(true);
  const [includeReport, setIncludeReport] = useState(true);
  const [includeMemory, setIncludeMemory] = useState(true);
  const [memoryStats, setMemoryStats] = useState<MemoryStats | null>(null);
  const [extractingMemoryId, setExtractingMemoryId] = useState<string | null>(null);
  const [pastedContext, setPastedContext] = useState('');
  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [authorizeFiles, setAuthorizeFiles] = useState(false);
  const [authorizedPathsText, setAuthorizedPathsText] = useState('');

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<'voice' | 'recorded' | 'text'>('voice');
  const [sessionState, setSessionState] = useState<InterviewState>('stopped');
  const [turnState, setTurnState] = useState<InterviewTurnState>('');
  const [micMuted, setMicMuted] = useState(false);
  const [isRecordingAnswer, setIsRecordingAnswer] = useState(false);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [recElapsed, setRecElapsed] = useState(0);
  const [recLevel, setRecLevel] = useState(0);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [voiceUnavailableWarn, setVoiceUnavailableWarn] = useState(false);
  const [turns, setTurns] = useState<InterviewTurn[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [streamingTurn, setStreamingTurn] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const [sendingWorkspace, setSendingWorkspace] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceLang, setWorkspaceLang] = useState('python');
  const [workspaceText, setWorkspaceText] = useState('');
  const [liveStartedAt, setLiveStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const [savedRecord, setSavedRecord] = useState<MockInterviewRecord | null>(null);
  const [history, setHistory] = useState<MockInterviewRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<MockInterviewRecord | null>(null);
  const [transcriptOpen, setTranscriptOpen] = useState(true);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const abortTextRef = useRef<AbortController | null>(null);
  const captureRef = useRef<AudioCaptureSession | null>(null);
  const speakRepliesRef = useRef(true);
  const sessionIdRef = useRef<string | null>(null);
  const micMutedRef = useRef(false);
  const appliedInitialPttRef = useRef(false);
  const inputModeRef = useRef<'open_mic' | 'push_to_talk'>('push_to_talk');

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    speakRepliesRef.current = speakReplies;
    if (!speakReplies) {
      stopSpeechAloud();
    }
  }, [speakReplies]);

  const sendMuteState = useCallback((nextMuted: boolean) => {
    const id = sessionIdRef.current;
    if (!id) return;
    setMicMuted(nextMuted);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'set_mute', muted: nextMuted }));
    } else {
      void setInterviewMuted(id, nextMuted).catch(() => {});
    }
  }, []);

  const isLiveVoiceActive = activeMode === 'voice' && sessionState === 'voice_live';

  const voiceControls = useVoiceControls({
    enabled: isLiveVoiceActive,
    defaultInputMode: 'push_to_talk',
    spacePttPolicy: 'ptt_or_muted',
    isMuted: micMuted,
    onPttStart: () => {
      sendMuteState(false);
    },
    onPttEnd: () => {
      sendMuteState(true);
    },
    onToggleMute: () => {
      sendMuteState(!micMutedRef.current);
    },
  });

  useEffect(() => {
    inputModeRef.current = voiceControls.inputMode;
  }, [voiceControls.inputMode]);

  const handleInputModeChange = useCallback(
    (nextMode: 'open_mic' | 'push_to_talk') => {
      voiceControls.cancelPtt();
      voiceControls.setInputMode(nextMode);
      if (isLiveVoiceActive) {
        sendMuteState(nextMode === 'push_to_talk');
      }
    },
    [voiceControls, isLiveVoiceActive, sendMuteState],
  );

  useEffect(() => {
    if (profile) setIncludeProfile(true);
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
      if (next.memory_stats) setMemoryStats(next.memory_stats);
      // Auto-reattach if a live voice session is already active in the backend.
      if (!sessionIdRef.current && next.active_session_id && next.active_state && next.active_state !== 'stopped') {
        setActiveMode('voice');
        setSessionState(next.active_state as InterviewState);
        setSessionId(next.active_session_id);
      }
      if (!next.pty_supported || !next.available) {
        setSessionMode((prev) => (prev === 'voice' ? 'recorded' : prev));
      }
      if (refresh) {
        if (!next.available) {
          setStatusCheckedMsg('Voice runtime unavailable — Text + Code mode remains available.');
        } else if (!next.authenticated) {
          setStatusCheckedMsg('Voice runtime found, but Google sign-in is required (`agy login`).');
        } else {
          setStatusCheckedMsg(`Audio environment ready (${next.auth_detail || 'Signed in'}).`);
        }
      }
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Could not reach mock interview backend.');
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
        sessionState === 'active' ||
        sessionState === 'auth_required' ||
        sessionState === 'stopping'),
  );

  const isCompletedSession = Boolean(sessionId && !isActiveSession);

  useEffect(() => {
    if ((sessionState !== 'voice_live' && sessionState !== 'active') || !liveStartedAt) return;
    setElapsedSec(Math.floor((Date.now() - liveStartedAt) / 1000));
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - liveStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionState, liveStartedAt]);

  useEffect(() => {
    if (!isActiveSession) return;
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, streamingText, isActiveSession]);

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

  // WebSocket stream for Live Voice sessions (never kills session on navigation unmount).
  useEffect(() => {
    if (!sessionId || activeMode !== 'voice') return;

    const ws = new WebSocket(getInterviewWSURL(sessionId));
    wsRef.current = ws;

    ws.onmessage = (event) => {
      let msg: InterviewWSEvent | null = null;
      try {
        msg = JSON.parse(String(event.data)) as InterviewWSEvent;
      } catch {
        return;
      }
      if (!msg || msg.type === 'output') return;

      if (msg.type === 'transcript' && msg.turn) {
        setTurns((prev) => mergeTranscriptTurn(prev, msg!.turn!));
        return;
      }

      if (msg.turn_state !== undefined) {
        setTurnState(msg.turn_state);
      }

      if (msg.muted !== undefined) {
        setMicMuted(Boolean(msg.muted));
      }

      if (msg.state) {
        setSessionState(msg.state);
        if (msg.state === 'voice_live') {
          setLiveStartedAt((prev) => prev || Date.now());
          setVoiceUnavailableWarn(false);
          setBanner((prev) => (prev?.kind === 'info' ? null : prev));
          if (!appliedInitialPttRef.current && inputModeRef.current === 'push_to_talk') {
            appliedInitialPttRef.current = true;
            setMicMuted(true);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'set_mute', muted: true }));
            }
          }
        }
        if (msg.state === 'stopped' || msg.state === 'error') {
          setStopping(false);
          setTurnState('');
          setMicMuted(false);
          appliedInitialPttRef.current = false;
        }
      }

      if (msg.type === 'error' || msg.state === 'error') {
        setBanner({ kind: 'error', text: msg.message || 'Mock interview session error.' });
      } else if (msg.state === 'auth_required' || msg.code === 'auth_required') {
        setBanner({
          kind: 'warn',
          text: msg.message || 'Google account sign-in is required for live voice (`agy login`).',
        });
      } else if (msg.code === 'voice_unavailable') {
        setVoiceUnavailableWarn(true);
        setBanner({
          kind: 'warn',
          text: 'Live voice channel did not activate cleanly. Click Reconnect Voice or switch to Text + Code mode.',
        });
      } else if (msg.type === 'warning' || msg.code === 'quota_warning') {
        setBanner({
          kind: 'warn',
          text: msg.message || 'Voice quota or rate-limit warning detected.',
        });
      } else if (msg.type === 'status' && msg.state === 'stopped') {
        setBanner(null);
      } else if (msg.type === 'status' && msg.message && msg.state !== 'voice_live' && msg.state !== 'stopping' && msg.code !== 'usage_reminder') {
        setBanner({ kind: 'info', text: msg.message });
      }
    };

    ws.onerror = () => {
      setBanner({ kind: 'error', text: 'Connection to live interview channel interrupted.' });
    };

    ws.onclose = () => {
      if (wsRef.current === ws) wsRef.current = null;
      setStopping(false);
      setSessionState((prev) => (prev === 'error' || prev === 'auth_required' ? prev : 'stopped'));
    };

    return () => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          // Ignore close errors; backend reconnect grace keeps session alive briefly.
        }
      }
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [sessionId, activeMode]);

  useEffect(() => {
    const onBeforeUnload = () => {
      const id = sessionIdRef.current;
      if (id) {
        navigator.sendBeacon?.(`/api/interview/sessions/${encodeURIComponent(id)}/stop`);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      abortTextRef.current?.abort();
      captureRef.current?.cancel();
      stopSpeechAloud();
    };
  }, []);

  useEffect(() => {
    if (!isRecordingAnswer) {
      setRecElapsed(0);
      setRecLevel(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecElapsed((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecordingAnswer]);

  const runTextTurn = async (
    targetSessionId: string,
    opts: { message?: string; start?: boolean; includeWorkspace?: boolean; speakReply?: boolean },
  ) => {
    setStreamingTurn(true);
    setStreamingText('');
    setTurnState('thinking');
    const ac = new AbortController();
    abortTextRef.current = ac;

    try {
      await streamInterviewTurn(
        targetSessionId,
        {
          message: opts.message,
          start: opts.start,
          workspace_text: opts.includeWorkspace || workspaceOpen ? workspaceText : undefined,
          language: workspaceLang,
        },
        {
          signal: ac.signal,
          onEvent: (event, data) => {
            if (event === 'text' && data?.text) {
              setStreamingText((prev) => prev + String(data.text));
            } else if (event === 'turn' && data?.turn) {
              const turn = data.turn as InterviewTurn;
              setTurns((prev) => mergeTranscriptTurn(prev, turn));
              setStreamingText('');
              if (opts.speakReply && speakRepliesRef.current && turn.speaker === 'interviewer' && turn.text) {
                speakTextAloud(turn.text);
              }
            } else if (event === 'error' && data?.message) {
              setBanner({ kind: 'error', text: String(data.message) });
            } else if (event === 'done' && data?.ended) {
              setSessionState('stopped');
              setTurnState('');
            }
          },
        },
      );
    } catch (err: unknown) {
      if ((err as Error)?.name !== 'AbortError') {
        setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Interview turn failed.' });
      }
    } finally {
      abortTextRef.current = null;
      setStreamingTurn(false);
      setStreamingText('');
      setTurnState((prev) => (prev === 'thinking' ? 'listening' : prev));
    }
  };

  const startRecordedAnswer = useCallback(async () => {
    if (isRecordingAnswer || uploadingAudio || streamingTurn || sessionState === 'stopping') return;
    setBanner(null);
    stopSpeechAloud();
    try {
      const capture = await startAudioCapture({ onLevel: setRecLevel });
      captureRef.current = capture;
      setRecElapsed(0);
      setIsRecordingAnswer(true);
    } catch (err: unknown) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not access microphone.',
      });
    }
  }, [isRecordingAnswer, uploadingAudio, streamingTurn, sessionState]);

  const cancelRecordedAnswer = useCallback(() => {
    captureRef.current?.cancel();
    captureRef.current = null;
    setIsRecordingAnswer(false);
    setRecElapsed(0);
    setRecLevel(0);
  }, []);

  const stopAndSendRecordedAnswer = useCallback(async () => {
    const capture = captureRef.current;
    const id = sessionIdRef.current;
    if (!capture || !id) return;
    captureRef.current = null;
    setIsRecordingAnswer(false);
    setRecLevel(0);
    setUploadingAudio(true);
    setTurnState('thinking');
    try {
      const captured = await capture.stop();
      URL.revokeObjectURL(captured.previewUrl);
      const res = await submitInterviewAudioTurn(
        id,
        captured.blob,
        captured.filename,
        captured.durationSec,
        workspaceOpen ? workspaceText : undefined,
        workspaceLang,
      );
      setTurns((prev) => {
        let next = mergeTranscriptTurn(prev, res.candidate_turn);
        if (res.interviewer_turn) {
          next = mergeTranscriptTurn(next, res.interviewer_turn);
        }
        return next;
      });
      if (speakRepliesRef.current && res.interviewer_turn?.text) {
        speakTextAloud(res.interviewer_turn.text);
      }
      if (res.ended) {
        setSessionState('stopped');
        setTurnState('');
      } else {
        setTurnState('listening');
      }
    } catch (err: unknown) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not transcribe recorded answer.',
      });
      setTurnState('listening');
    } finally {
      setUploadingAudio(false);
    }
  }, [workspaceOpen, workspaceText, workspaceLang]);

  useEffect(() => {
    if (!isActiveSession || activeMode !== 'recorded') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (isEditableTarget(e.target)) return;
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (isRecordingAnswer) {
          void stopAndSendRecordedAnswer();
        } else {
          void startRecordedAnswer();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActiveSession, activeMode, isRecordingAnswer, startRecordedAnswer, stopAndSendRecordedAnswer]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setBanner(null);
    try {
      const uploaded = await uploadFiles(files);
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'File upload failed.' });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleStart = async () => {
    if (starting || isActiveSession) return;
    setStarting(true);
    setBanner(null);
    setVoiceUnavailableWarn(false);
    setTurns([]);
    setSavedRecord(null);
    setLiveStartedAt(null);
    setElapsedSec(0);
    setTurnState('');
    setMicMuted(false);
    appliedInitialPttRef.current = false;
    setTranscriptOpen(true);

    const needsPad = focusNeedsWorkspace(interviewFocus);
    const lang = defaultLangForFocus(interviewFocus);
    setWorkspaceOpen(needsPad);
    setWorkspaceLang(lang);
    setWorkspaceText(needsPad ? defaultWorkspaceTemplate(interviewFocus, lang) : '');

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
        include_memory: includeMemory,
        interview_focus: interviewFocus,
        mode: sessionMode,
        custom_company: customCompany.trim() || undefined,
        custom_role: customRole.trim() || undefined,
        pasted_context: pastedContext.trim() || undefined,
        attachments,
        authorize_files: authorizeFiles,
        authorized_paths: authorizedPaths,
      });
      const chosenMode = res.mode || sessionMode;
      setActiveMode(chosenMode);
      setSessionState(res.state);
      setSessionId(res.session_id);
      if (chosenMode === 'text' || chosenMode === 'recorded') {
        const shouldSpeak = chosenMode === 'recorded';
        setSpeakReplies(shouldSpeak);
        speakRepliesRef.current = shouldSpeak;
        setLiveStartedAt(Date.now());
        void runTextTurn(res.session_id, { start: true, speakReply: shouldSpeak });
      }
      void loadStatus(false);
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to start mock interview session.' });
      void loadStatus(false);
    } finally {
      setStarting(false);
    }
  };

  const handleStop = async () => {
    if (!sessionId || stopping) return;
    setStopping(true);
    setSessionState('stopping');
    cancelRecordedAnswer();
    stopSpeechAloud();
    try {
      if (activeMode === 'voice' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'stop' }));
      } else {
        abortTextRef.current?.abort();
        await stopInterviewSession(sessionId);
        if (activeMode === 'text' || activeMode === 'recorded') {
          setSessionState('stopped');
          setStopping(false);
        }
      }
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to stop mock interview.' });
      setStopping(false);
    } finally {
      void loadStatus(false);
    }
  };

  const handleSendNote = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = noteInput.trim();
    if (!text || !sessionId || sendingNote || streamingTurn || uploadingAudio) return;
    setNoteInput('');
    if (activeMode === 'text' || activeMode === 'recorded') {
      const optimistic: InterviewTurn = {
        speaker: 'candidate',
        text,
        timestamp: Date.now(),
      };
      setTurns((prev) => [...prev, optimistic]);
      await runTextTurn(sessionId, {
        message: text,
        includeWorkspace: workspaceOpen,
        speakReply: activeMode === 'recorded',
      });
      return;
    }

    setSendingNote(true);
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'note', text }));
      } else {
        await sendInterviewNote(sessionId, text);
      }
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send message.' });
    } finally {
      setSendingNote(false);
    }
  };

  const handleSendWorkspace = async () => {
    if (!sessionId || !workspaceText.trim() || sendingWorkspace || streamingTurn || uploadingAudio) return;
    if (activeMode === 'text' || activeMode === 'recorded') {
      const msg = `Shared updated ${workspaceLang} scratchpad for review.`;
      setTurns((prev) => [
        ...prev,
        { speaker: 'candidate', text: `[Note] [${workspaceLang} scratchpad]\n${workspaceText.trim()}`, timestamp: Date.now() },
      ]);
      await runTextTurn(sessionId, {
        message: msg,
        includeWorkspace: true,
        speakReply: activeMode === 'recorded',
      });
      return;
    }

    setSendingWorkspace(true);
    try {
      await sendInterviewWorkspace(sessionId, { language: workspaceLang, content: workspaceText });
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not share scratchpad.' });
    } finally {
      setSendingWorkspace(false);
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
    setTurnState('');
    setMicMuted(false);
    appliedInitialPttRef.current = false;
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
      if (savedRecord?.id === id) {
        setSavedRecord((prev) => (prev ? { ...prev, feedback_status: 'generating' } : prev));
      }
      if (selectedHistory?.id === id) {
        setSelectedHistory((prev) => (prev ? { ...prev, feedback_status: 'generating' } : prev));
      }
      await regenerateInterviewFeedback(id);
      const fresh = await fetchInterviewRecord(id);
      if (savedRecord?.id === id) setSavedRecord(fresh);
      if (selectedHistory?.id === id) setSelectedHistory(fresh);
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to regenerate feedback.' });
    }
  };

  const handleSaveTurnToMemory = useCallback(
    async (turn: InterviewTurn, targetSessionId?: string) => {
      const cleaned = turn.text.replace(/^\[Note\]\s*/, '').trim();
      if (!cleaned) return;
      const subj = `${interviewFocus}: ${cleaned.slice(0, 48)}${cleaned.length > 48 ? '…' : ''}`;
      if (targetSessionId && isActiveSession) {
        await pinInterviewSessionMemory(targetSessionId, {
          category: interviewFocus.toLowerCase().includes('hr') ? 'story' : 'project',
          subject: subj,
          text: cleaned,
          pinned: true,
        });
      } else {
        const res = await createMemory({
          category: interviewFocus.toLowerCase().includes('hr') ? 'story' : 'project',
          subject: subj,
          summary: cleaned,
          source_type: 'mock_interview',
          source_id: targetSessionId || undefined,
          pinned: true,
        });
        setMemoryStats(res.stats);
      }
      setBanner({ kind: 'info', text: 'Saved response to persistent Memory.' });
    },
    [interviewFocus, isActiveSession],
  );

  const handleExtractMemories = async (id: string) => {
    setExtractingMemoryId(id);
    try {
      const res = await extractMemoriesFromSession('mock_interview', id);
      setMemoryStats(res.stats);
      setBanner({
        kind: 'info',
        text:
          res.count > 0
            ? `Extracted ${res.count} ${res.count === 1 ? 'memory' : 'memories'} into Memory tab.`
            : 'No new project or experience claims found to extract from this session.',
      });
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Memory extraction failed.' });
    } finally {
      setExtractingMemoryId(null);
    }
  };

  const handleDeleteHistoryConfirmed = async () => {
    const id = deleteTargetId;
    setDeleteTargetId(null);
    if (!id) return;
    const prevHistory = history;
    const prevSelected = selectedHistory;
    setHistory((prev) => prev.filter((h) => h.id !== id));
    if (selectedHistory?.id === id) setSelectedHistory(null);
    try {
      await deleteInterviewRecord(id);
    } catch (err: unknown) {
      setHistory(prevHistory);
      if (prevSelected?.id === id) setSelectedHistory(prevSelected);
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete interview session.' });
    }
  };

  const animatedHistory = useAnimatedRows(history, (item) => item.id, {
    isLoading: historyLoading,
  });

  const voiceAvailable = Boolean(status?.available && status?.pty_supported);
  const canStart = Boolean(!starting && !isActiveSession && (sessionMode === 'text' || sessionMode === 'recorded' || voiceAvailable));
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
    const subscores = rec?.subscores || [];

    return (
      <div className="space-y-5">
        <section className="rounded-card border border-hair-strong bg-panel p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">
                <span>Interview Evaluation</span>
                <span>·</span>
                <span className="normal-case tracking-normal text-ink-3">
                  {rec?.mode === 'recorded' ? 'Voice (Turn-Based)' : rec?.mode === 'text' ? 'Text + Code' : 'Live Voice'}
                </span>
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

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isEvaluating ? (
                <div className="inline-flex items-center gap-2 rounded-control border border-hair-strong bg-card px-3 py-1.5 text-[12px] text-ink-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" />
                  <span>Evaluating…</span>
                </div>
              ) : rec ? (
                <>
                  <div className="flex items-center gap-2 rounded-control border border-hair-strong bg-canvas px-3 py-1.5">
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
                  <Button variant="secondary" size="md" onClick={() => void handleRegenerateFeedback(rec.id)}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    Re-evaluate
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    loading={extractingMemoryId === rec.id}
                    onClick={() => void handleExtractMemories(rec.id)}
                  >
                    <Brain className="h-3.5 w-3.5" />
                    Extract Memories
                  </Button>
                </>
              ) : null}

              {showNewInterviewBtn && (
                <Button variant="primary" size="md" onClick={handleResetToSetup}>
                  <Plus className="h-3.5 w-3.5" />
                  New Mock Interview
                </Button>
              )}
            </div>
          </div>
        </section>

        {!isEvaluating && subscores.length > 0 && (
          <section className="rounded-card border border-hair bg-panel overflow-hidden">
            <div className="px-4 py-3 border-b border-hair text-[13px] font-semibold text-ink">
              Rubric Breakdown
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-hair">
              {subscores.map((sub) => (
                <div key={sub.criterion} className="bg-panel p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-ink">{sub.criterion}</span>
                    <span className="font-mono text-[12.5px] font-semibold text-ink">{sub.score}/100</span>
                  </div>
                  <div className="h-1 bg-elevated rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        sub.score >= 80 ? 'bg-ok' : sub.score >= 60 ? 'bg-info' : sub.score >= 40 ? 'bg-warn' : 'bg-bad'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, sub.score))}%` }}
                    />
                  </div>
                  {sub.note && <p className="text-[11.5px] leading-relaxed text-ink-3">{sub.note}</p>}
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-4">
          {isEvaluating ? (
            <div className="rounded-card border border-hair bg-panel p-5 flex items-center gap-3 text-[12.5px] text-ink-2">
              <Loader2 className="h-4 w-4 animate-spin text-ink-3 shrink-0" />
              <span>Analyzing interview responses and generating rubric feedback…</span>
            </div>
          ) : parsedFeedback ? (
            <>
              {parsedFeedback.assessment && (
                <div className="rounded-card border border-hair-strong bg-panel p-4 sm:p-5 space-y-2.5">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                    <Sparkles className="h-4 w-4 text-ink-2" />
                    <h3>Overall Assessment</h3>
                  </div>
                  <Markdown content={parsedFeedback.assessment} className="max-w-[72ch]" />
                </div>
              )}

              {(parsedFeedback.strengths || parsedFeedback.weaknesses) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                      <CheckCircle2 className="h-4 w-4 text-ok" />
                      <h3>Strengths</h3>
                    </div>
                    {parsedFeedback.strengths ? (
                      <Markdown content={parsedFeedback.strengths} />
                    ) : (
                      <p className="text-[12px] text-ink-3">No strengths noted in this session.</p>
                    )}
                  </div>

                  <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                      <AlertTriangle className="h-4 w-4 text-warn" />
                      <h3>Weaknesses &amp; Gaps</h3>
                    </div>
                    {parsedFeedback.weaknesses ? (
                      <Markdown content={parsedFeedback.weaknesses} />
                    ) : (
                      <p className="text-[12px] text-ink-3">No specific gaps recorded.</p>
                    )}
                  </div>
                </div>
              )}

              {(parsedFeedback.improvements || parsedFeedback.questions) && (
                <div
                  className={`grid grid-cols-1 gap-4 ${
                    parsedFeedback.improvements && parsedFeedback.questions ? 'md:grid-cols-2' : ''
                  }`}
                >
                  {parsedFeedback.improvements && (
                    <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                      <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                        <TrendingUp className="h-4 w-4 text-ink-2" />
                        <h3>Improvement Suggestions</h3>
                      </div>
                      <Markdown content={parsedFeedback.improvements} />
                    </div>
                  )}

                  {parsedFeedback.questions && (
                    <div className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                      <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                        <ListChecks className="h-4 w-4 text-ink-2" />
                        <h3>Question-by-Question Notes</h3>
                      </div>
                      <Markdown content={parsedFeedback.questions} />
                    </div>
                  )}
                </div>
              )}

              {parsedFeedback.extras.map((ex, i) => (
                <div key={`${ex.title}-${i}`} className="rounded-card border border-hair bg-panel p-4 sm:p-5 space-y-2.5">
                  <h3 className="text-[13px] font-semibold text-ink">{ex.title}</h3>
                  <Markdown content={ex.body} />
                </div>
              ))}
            </>
          ) : (
            <div className="rounded-card border border-hair bg-panel p-4 flex items-center justify-between gap-3 text-[12.5px] text-ink-3">
              <span>No feedback generated for this session yet.</span>
              {rec && (
                <Button variant="secondary" size="md" onClick={() => void handleRegenerateFeedback(rec.id)}>
                  Generate Feedback
                </Button>
              )}
            </div>
          )}
        </section>

        {rec?.workspace_text && rec.workspace_text.trim() !== '' && (
          <section className="rounded-card border border-hair bg-panel overflow-hidden">
            <div className="border-b border-hair px-4 py-2.5 flex items-center gap-2 text-[13px] font-semibold text-ink">
              <Code2 className="h-4 w-4 text-ink-2" />
              <span>Code / Architecture Snapshot</span>
            </div>
            <pre className="p-4 bg-canvas font-mono text-[12px] leading-relaxed text-ink-2 whitespace-pre-wrap overflow-x-auto">
              {rec.workspace_text}
            </pre>
          </section>
        )}

        <section className="rounded-card border border-hair bg-panel overflow-hidden">
          <button
            type="button"
            onClick={() => setTranscriptOpen((prev) => !prev)}
            className="w-full border-b border-hair px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-card-hover transition-colors"
          >
            <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <MessageSquare className="h-4 w-4 text-ink-2" />
              <span>Conversation Transcript</span>
              <span className="font-mono text-[11px] font-normal text-ink-3">
                ({interviewerTurnCount + candidateTurnCount} exchanges)
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11.5px] text-ink-3">
              {transcriptOpen ? 'Collapse' : 'Expand'}
              {transcriptOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>

          {transcriptOpen && (
            <div className="p-4 sm:p-5 bg-canvas">
              <ConversationTranscript
                turns={recordTurns}
                rawLog={rec?.raw_log}
                hideEndingSystemMarkers
                onSaveTurnToMemory={(turn) => handleSaveTurnToMemory(turn, rec?.id)}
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
      {/* Sub-header */}
      <div className="flex-none border-b border-hair bg-panel px-4 sm:px-5 py-2.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-control border border-hair bg-canvas p-0.5">
          <button
            type="button"
            onClick={() => setTab('session')}
            className={`h-7 px-3 rounded-[4px] text-[12px] transition-colors ${
              tab === 'session' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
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
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-[4px] text-[12px] transition-colors ${
              tab === 'history' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>History</span>
            <span className="font-mono text-[10.5px] text-ink-3">{history.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('memory')}
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-[4px] text-[12px] transition-colors ${
              tab === 'memory' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
            }`}
          >
            <Brain className="h-3.5 w-3.5" />
            <span>Memory</span>
            {memoryStats && memoryStats.total > 0 && (
              <span className="font-mono text-[10.5px] text-ink-3">{memoryStats.total}</span>
            )}
          </button>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {statusLoading ? (
            <span className="inline-flex items-center gap-1.5 rounded-control border border-hair bg-card px-2.5 py-1 text-[11px] text-ink-3">
              <Loader2 className="h-3 w-3 animate-spin" />
              Checking audio…
            </span>
          ) : status ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-[11px] ${
                !status.pty_supported || !status.available
                  ? 'border-warn-line bg-warn-bg text-warn'
                  : !status.authenticated
                    ? 'border-warn-line bg-warn-bg text-warn'
                    : 'border-ok-line bg-ok-bg text-ok'
              }`}
            >
              {voiceAvailable && status.authenticated ? (
                <CheckCircle2 className="h-3 w-3 shrink-0" />
              ) : (
                <AlertTriangle className="h-3 w-3 shrink-0" />
              )}
              <span>
                {!voiceAvailable
                  ? 'Text + Code Ready'
                  : !status.authenticated
                    ? 'Voice Sign-In Needed'
                    : 'Voice & Text Ready'}
              </span>
            </span>
          ) : null}

          {!isActiveSession && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowDiagnostics((v) => !v)}
            >
              <Settings2 className="h-3 w-3" />
              Environment
            </Button>
          )}
        </div>
      </div>

      {tab === 'session' && isActiveSession ? (
        <div className="flex-1 min-h-0 flex flex-col mx-auto w-full max-w-[1440px] px-4 sm:px-6 py-4 gap-3 overflow-hidden">
          {banner && banner.kind !== 'info' && (
            <Banner
              tone={banner.kind === 'error' ? 'error' : 'warn'}
              icon={banner.kind === 'error' ? <AlertCircle className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              action={
                voiceUnavailableWarn && activeMode === 'voice' ? (
                  <Button variant="secondary" size="xs" onClick={handleTriggerVoice}>
                    Reconnect Voice
                  </Button>
                ) : undefined
              }
            >
              {banner.text}
            </Banner>
          )}

          {/* Active Control Bar */}
          <section
            className={`flex-none rounded-card border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
              activeMeta.tone === 'ok'
                ? 'border-ok-line bg-ok-bg'
                : activeMeta.tone === 'warn'
                  ? 'border-warn-line bg-warn-bg'
                  : 'border-hair-strong bg-panel'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2.5">
                {sessionState === 'voice_live' || sessionState === 'active' ? (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-control border bg-canvas px-2 py-0.5 text-[11px] font-medium ${
                      activeMode === 'voice' && sessionState === 'voice_live' && micMuted
                        ? 'border-bad-line text-bad'
                        : 'border-ok-line text-ok'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        activeMode === 'voice' && sessionState === 'voice_live' && micMuted
                          ? 'bg-bad'
                          : 'bg-ok'
                      }`}
                    />
                    {turnState === 'thinking' || uploadingAudio
                      ? uploadingAudio
                        ? 'Transcribing & Thinking…'
                        : 'Interviewer Thinking…'
                      : turnState === 'speaking'
                        ? 'Interviewer Speaking'
                        : activeMode === 'recorded' && isRecordingAnswer
                          ? `Recording ${formatDuration(recElapsed)}`
                          : activeMode === 'voice' && sessionState === 'voice_live' && micMuted
                            ? voiceControls.inputMode === 'push_to_talk'
                              ? 'Hold Space to Speak'
                              : 'Mic Muted'
                            : voiceControls.pttActive
                              ? 'Push-to-Talk Live'
                              : activeMode === 'recorded'
                                ? 'Voice (Turn-Based)'
                                : activeMeta.label}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-hair-strong bg-card px-2 py-0.5 text-[11px] font-medium text-ink-2">
                    {sessionState === 'auth_required' ? (
                      <AlertTriangle className="h-3 w-3 text-warn" />
                    ) : (
                      <Loader2 className="h-3 w-3 animate-spin text-ink-3" />
                    )}
                    {activeMeta.label}
                  </span>
                )}
                {sessionState === 'voice_live' && <MicLevelBars active={!micMuted} muted={micMuted} />}
                <span className="text-[13px] font-semibold text-ink truncate">{activeTargetTitle}</span>
                <span className="text-[12px] text-ink-3 hidden sm:inline">· {interviewFocus}</span>
              </div>
              <p className="text-[12px] text-ink-2 truncate">
                {activeMode === 'recorded'
                  ? isRecordingAnswer
                    ? 'Recording full answer (no 1s cutoff) — press Space or Stop & Send when finished.'
                    : 'Click Record Answer or press Spacebar to speak uninterrupted — pause to think anytime.'
                  : activeMode === 'voice' && sessionState === 'voice_live' && voiceControls.inputMode === 'push_to_talk'
                    ? 'Push to Talk active — hold Spacebar (when not typing) or Hold to Talk to speak.'
                    : activeMode === 'voice' && sessionState === 'voice_live' && micMuted
                      ? 'Microphone muted — click Mute (M) or hold Spacebar to speak.'
                      : activeMode === 'voice' && sessionState === 'voice_live' && voiceControls.inputMode === 'open_mic'
                        ? 'Open Mic active — switch to Push to Talk (Space) if Gemini Live interrupts short pauses.'
                        : activeMeta.sub}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeMode === 'recorded' && isSpeechSynthesisSupported() && (
                <Button
                  type="button"
                  variant={speakReplies ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={() => setSpeakReplies((v) => !v)}
                  title={speakReplies ? 'Mute spoken interviewer replies' : 'Read interviewer replies aloud'}
                >
                  {speakReplies ? <Volume2 className="h-3.5 w-3.5 text-ok" /> : <VolumeX className="h-3.5 w-3.5" />}
                  {speakReplies ? 'Voice On' : 'Voice Off'}
                </Button>
              )}
              {activeMode === 'voice' && (
                <>
                  <MicMuteButton
                    muted={micMuted}
                    disabled={sessionState !== 'voice_live'}
                    onToggle={() => sendMuteState(!micMutedRef.current)}
                  />
                  <VoiceInputModeToggle
                    inputMode={voiceControls.inputMode}
                    disabled={sessionState === 'stopping'}
                    onChange={handleInputModeChange}
                  />
                </>
              )}
              <Button
                type="button"
                variant={workspaceOpen ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => {
                  if (!workspaceOpen && !workspaceText) {
                    const lang = defaultLangForFocus(interviewFocus);
                    setWorkspaceLang(lang);
                    setWorkspaceText(defaultWorkspaceTemplate(interviewFocus, lang));
                  }
                  setWorkspaceOpen((v) => !v);
                }}
              >
                <Code2 className="h-3.5 w-3.5" />
                {workspaceOpen ? 'Hide Pad' : 'Code / Design Pad'}
              </Button>

              <div className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair bg-canvas px-2.5 font-mono text-[12px] text-ink">
                <Clock className="h-3.5 w-3.5 text-ink-3" />
                <span>{formatDuration(elapsedSec)}</span>
              </div>

              <Button variant="danger" size="md" loading={stopping} onClick={() => void handleStop()}>
                {!stopping && <Square className="h-3 w-3 fill-current" />}
                {stopping ? 'Ending…' : 'End Interview'}
              </Button>
            </div>
          </section>

          {/* Active Session Memory Drawer */}
          {sessionId && (
            <SessionMemoryDrawer
              sessionKind="interview"
              sessionId={sessionId}
              isLiveVoice={activeMode === 'voice' && sessionState === 'voice_live'}
              onMemorySaved={() => void loadStatus(false)}
            />
          )}

          {/* Split Workspace: Code/Design Pad + Live Conversation */}
          <div className={`flex-1 min-h-0 grid gap-3 ${workspaceOpen ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
            {workspaceOpen && (
              <InterviewCodePad
                focus={interviewFocus}
                language={workspaceLang}
                value={workspaceText}
                disabled={sessionState === 'stopping' || streamingTurn}
                sending={sendingWorkspace}
                onLanguageChange={setWorkspaceLang}
                onChange={setWorkspaceText}
                onSendSnapshot={() => void handleSendWorkspace()}
              />
            )}

            <section className="flex-1 min-h-0 flex flex-col rounded-card border border-hair-strong bg-canvas overflow-hidden">
              <div className="flex-none border-b border-hair bg-panel px-4 py-2 flex items-center justify-between text-[11.5px] text-ink-3">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink-2">
                  <MessageSquare className="h-3.5 w-3.5" />
                  {activeMode === 'voice' ? 'Live Interview Transcript' : 'Interview Thread'}
                </span>
                <span className="font-mono text-[11px]">
                  {turns.filter((t) => t.speaker !== 'system').length} turns
                </span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4">
                {turns.length === 0 && !streamingTurn ? (
                  <div className="h-full flex flex-col items-center justify-center text-center text-[12.5px] text-ink-3 space-y-2">
                    {sessionState === 'voice_live' ? (
                      <>
                        <Mic className="h-5 w-5 text-ok" />
                        <span className="text-ink-2">Microphone ready — waiting for Question 1…</span>
                      </>
                    ) : (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin text-ink-3" />
                        <span>{activeMode === 'voice' ? 'Connecting interview room…' : 'Interviewer is preparing Question 1…'}</span>
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    <ConversationTranscript
                      turns={turns}
                      onSaveTurnToMemory={sessionId ? (turn) => handleSaveTurnToMemory(turn, sessionId) : undefined}
                      endRef={transcriptEndRef}
                    />
                    {streamingTurn && (
                      <div className="mt-4 max-w-[76ch] rounded-card border border-hair border-l-2 border-l-ink-3 bg-panel px-4 py-3 space-y-1.5">
                        <div className="flex items-center gap-2 text-[11.5px] font-semibold text-ink-2">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>Interviewer</span>
                        </div>
                        {streamingText && (
                          <div className="whitespace-pre-wrap text-[13px] leading-[1.6] text-ink-2">
                            {streamingText}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              <form onSubmit={handleSendNote} className="flex-none border-t border-hair bg-panel px-3.5 py-2.5 flex flex-wrap items-end gap-2">
                {activeMode === 'recorded' && (
                  <div className="flex items-center gap-2">
                    {isRecordingAnswer ? (
                      <>
                        <Button
                          type="button"
                          variant="danger"
                          size="lg"
                          onClick={() => void stopAndSendRecordedAnswer()}
                          title="Finish recording and send answer (Space)"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          <span>Stop &amp; Send ({formatDuration(recElapsed)})</span>
                          <span
                            className="ml-1 inline-block h-2 w-2 rounded-full bg-current transition-transform"
                            style={{ transform: `scale(${1 + recLevel * 0.6})` }}
                          />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="lg"
                          onClick={cancelRecordedAnswer}
                          title="Discard recording"
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="primary"
                        size="lg"
                        loading={uploadingAudio}
                        disabled={streamingTurn || sessionState === 'stopping'}
                        onClick={() => void startRecordedAnswer()}
                        title="Record your full spoken answer without 1s cutoff (Space)"
                      >
                        <Mic className="h-3.5 w-3.5" />
                        <span>{uploadingAudio ? 'Transcribing…' : 'Record Answer'}</span>
                      </Button>
                    )}
                  </div>
                )}
                {activeMode === 'voice' &&
                  sessionState === 'voice_live' &&
                  (voiceControls.inputMode === 'push_to_talk' || micMuted) && (
                    <HoldToTalkButton
                      active={voiceControls.pttActive}
                      bindPttButton={voiceControls.bindPttButton}
                      idleLabel={voiceControls.inputMode === 'push_to_talk' ? 'Hold to Talk' : 'Hold to Unmute'}
                      activeLabel="Speaking… Release"
                      size="lg"
                    />
                  )}
                <textarea
                  rows={activeMode === 'text' ? 2 : 1}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendNote();
                    }
                  }}
                  disabled={sendingNote || streamingTurn || uploadingAudio || sessionState === 'stopping'}
                  placeholder={
                    activeMode === 'text'
                      ? 'Type your answer, complexity analysis, or clarifying question… (Enter to send)'
                      : activeMode === 'recorded'
                        ? 'Or type a clarification / note… (Press Space outside box to record voice)'
                        : 'Send a written clarification or note to the interviewer…'
                  }
                  className="flex-1 min-h-[38px] max-h-28 resize-none px-3 py-2 rounded-control border border-hair bg-canvas text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card disabled:opacity-50"
                />
                <Button
                  type="submit"
                  variant={activeMode === 'recorded' ? 'secondary' : 'primary'}
                  size="lg"
                  disabled={!noteInput.trim() || sendingNote || streamingTurn || uploadingAudio || sessionState === 'stopping'}
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </Button>
                {activeMode === 'voice' && sessionState === 'voice_live' && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    disabled={sendingNote}
                    title="Nudge the interviewer to ask the next deep follow-up question if it paused after praise"
                    onClick={() => {
                      if (!sessionId) return;
                      setSendingNote(true);
                      const nudge = 'Please ask your next follow-up question.';
                      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                        wsRef.current.send(JSON.stringify({ type: 'note', text: nudge }));
                        setSendingNote(false);
                      } else {
                        void sendInterviewNote(sessionId, nudge).finally(() => setSendingNote(false));
                      }
                    }}
                  >
                    Next Q
                  </Button>
                )}
              </form>
            </section>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1320px] px-4 sm:px-6 py-5 space-y-4">
            {showDiagnostics && (
              <section className="rounded-card border border-hair-strong bg-panel p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12.5px] font-semibold text-ink">Voice Environment &amp; Advanced</div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={statusLoading}
                    onClick={() => void loadStatus(true)}
                  >
                    <RefreshCw className="h-3 w-3" />
                    Re-check Environment
                  </Button>
                </div>
                {statusCheckedMsg && <div className="text-[12px] text-ink-2">{statusCheckedMsg}</div>}
                {status && (
                  <div className="text-[11.5px] font-mono text-ink-3 space-y-1">
                    <div>PTY Supported: {String(status.pty_supported)} · Binary: {status.path || 'none'} {status.version ? `(${status.version})` : ''}</div>
                    <div>Auth: {status.auth_detail || (status.authenticated ? 'Signed in' : 'Sign-in required')}</div>
                  </div>
                )}
                <label className="inline-flex items-center gap-2 text-[11.5px] text-ink-3 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={authorizeFiles}
                    onChange={(e) => setAuthorizeFiles(e.target.checked)}
                    className="rounded border-hair-strong bg-card accent-ink"
                  />
                  Authorize extra local file paths for tool reading during voice sessions
                </label>
                {authorizeFiles && (
                  <textarea
                    rows={2}
                    value={authorizedPathsText}
                    onChange={(e) => setAuthorizedPathsText(e.target.value)}
                    placeholder="Exact file paths (one per line or comma-separated)…"
                    className="w-full rounded-control border border-hair bg-canvas p-2.5 font-mono text-[11.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
                  />
                )}
              </section>
            )}

            {statusError && (
              <Banner tone="error" icon={<AlertCircle className="h-4 w-4" />}>
                {statusError}
              </Banner>
            )}

            {status && sessionMode === 'voice' && (!status.pty_supported || !status.available) && (
              <Banner tone="warn" icon={<AlertTriangle className="h-4 w-4" />}>
                <div className="space-y-1">
                  <div className="font-semibold">Live voice runtime unavailable</div>
                  <div className="text-ink-2">Switch to <strong>Text + Code</strong> mode below to run full DSA, System Design, or Behavioral interviews without audio.</div>
                </div>
              </Banner>
            )}

            {status && sessionMode === 'voice' && status.available && !status.authenticated && (
              <Banner tone="warn" icon={<AlertTriangle className="h-4 w-4" />}>
                <strong>Sign-in needed for Live Voice:</strong>{' '}
                Run <code className="font-mono">agy login</code> in a terminal, or switch to <strong>Text + Code</strong> mode.
              </Banner>
            )}

            {banner && (banner.kind !== 'info' || !isCompletedSession) && (
              <Banner
                tone={banner.kind === 'error' ? 'error' : banner.kind === 'warn' ? 'warn' : 'neutral'}
                icon={
                  banner.kind === 'error' ? (
                    <AlertCircle className="h-4 w-4" />
                  ) : banner.kind === 'warn' ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <Info className="h-4 w-4 text-ink-3" />
                  )
                }
              >
                {banner.text}
              </Banner>
            )}

            {tab === 'memory' ? (
              <MemoryPanel onStatsChange={setMemoryStats} />
            ) : tab === 'history' ? (
              <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-5 items-start">
                <section className="rounded-card border border-hair bg-panel overflow-hidden lg:sticky lg:top-0">
                  <div className="border-b border-hair px-3.5 py-2.5 flex items-center justify-between">
                    <h2 className="text-[13px] font-semibold text-ink">Saved Sessions</h2>
                    {historyLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" />}
                  </div>
                  <div className="divide-y divide-hair max-h-[calc(100dvh-210px)] overflow-y-auto">
                    {animatedHistory.length === 0 ? (
                      <div className="p-6 text-center text-[12px] text-ink-3">
                        No mock interviews recorded yet. Start one from the Interview tab.
                      </div>
                    ) : (
                      animatedHistory.map(({ item, motion }) => {
                        const active = selectedHistory?.id === item.id;
                        const notEvaluated = isScoreNotEvaluated(item);
                        return (
                          <div
                            key={item.id}
                            className={`p-3 flex items-start gap-2 transition-colors duration-[120ms] ${rowMotionClass(motion)} ${
                              active ? 'bg-elevated' : 'hover:bg-card-hover'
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
                              <div className="text-[12.5px] font-medium text-ink truncate">
                                {item.company_name || item.role
                                  ? `${item.company_name || 'General'} — ${item.role || 'Practice'}`
                                  : 'General Mock Interview'}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-3">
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
                              <div className="text-[10.5px] text-ink-4">
                                {relativeTime(item.started_at)} · {endReasonLabel(item.end_reason)}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTargetId(item.id)}
                              title="Delete session"
                              aria-label="Delete session"
                              className="grid h-7 w-7 shrink-0 place-items-center rounded-control text-ink-4 hover:bg-bad-bg hover:text-bad transition-colors"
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
                    <div className="rounded-card border border-hair bg-panel">
                      <EmptyState
                        icon={<History className="w-4 h-4" />}
                        title="Select a saved interview"
                        description="Choose a previous session on the left to review its rubric breakdown and conversation transcript."
                      />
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
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">Interview Setup</h2>
                    <div className="inline-flex flex-wrap items-center rounded-control border border-hair bg-canvas p-0.5">
                      <button
                        type="button"
                        onClick={() => setSessionMode('recorded')}
                        title="Record complete spoken answers without 1-second VAD cutoffs"
                        className={`h-7 px-3 rounded-[4px] text-[12px] inline-flex items-center gap-1.5 transition-colors ${
                          sessionMode === 'recorded' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
                        }`}
                      >
                        <Radio className="h-3 w-3" />
                        Voice (Turn-Based)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSessionMode('voice')}
                        disabled={!voiceAvailable}
                        title="Real-time Gemini Live audio via agy /voice live (Push to Talk)"
                        className={`h-7 px-3 rounded-[4px] text-[12px] inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 ${
                          sessionMode === 'voice' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
                        }`}
                      >
                        <Mic className="h-3 w-3" />
                        Live Voice
                      </button>
                      <button
                        type="button"
                        onClick={() => setSessionMode('text')}
                        className={`h-7 px-3 rounded-[4px] text-[12px] inline-flex items-center gap-1.5 transition-colors ${
                          sessionMode === 'text' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
                        }`}
                      >
                        <Code2 className="h-3 w-3" />
                        Text + Code
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <span className="block text-[11.5px] font-medium text-ink-2">Placement Drive (optional)</span>
                      <Select
                        size="lg"
                        wrapperClassName="w-full"
                        value={selectedDriveId}
                        onChange={(e) => setSelectedDriveId(Number(e.target.value) || 0)}
                      >
                        <option value={0} className="bg-panel">Custom / General Practice</option>
                        {placements.map((p) => (
                          <option key={p.id} value={p.id} className="bg-panel">
                            #{String(p.report_number).padStart(3, '0')} {p.company_name} — {p.role}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <span className="block text-[11.5px] font-medium text-ink-2">Round Focus</span>
                      <Select
                        size="lg"
                        wrapperClassName="w-full"
                        value={interviewFocus}
                        onChange={(e) => setInterviewFocus(e.target.value)}
                      >
                        {FOCUS_OPTIONS.map((opt) => (
                          <option key={opt} value={opt} className="bg-panel">
                            {opt}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  {selectedDriveId === 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="block space-y-1.5">
                        <span className="text-[11.5px] font-medium text-ink-2">Company (optional)</span>
                        <input
                          value={customCompany}
                          onChange={(e) => setCustomCompany(e.target.value)}
                          placeholder="e.g., Razorpay"
                          className="w-full h-9 px-2.5 rounded-control border border-hair bg-canvas text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
                        />
                      </label>
                      <label className="block space-y-1.5">
                        <span className="text-[11.5px] font-medium text-ink-2">Target Role (optional)</span>
                        <input
                          value={customRole}
                          onChange={(e) => setCustomRole(e.target.value)}
                          placeholder="e.g., Backend Engineer Intern"
                          className="w-full h-9 px-2.5 rounded-control border border-hair bg-canvas text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
                        />
                      </label>
                    </div>
                  )}

                  {selectedDrive && (
                    <div className="rounded-control border border-hair bg-canvas p-3 text-[12px] space-y-1.5">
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

                  <div className="rounded-control border border-hair-strong bg-canvas p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-ink cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeResume}
                          onChange={(e) => setIncludeResume(e.target.checked)}
                          disabled={!defaultResume?.exists}
                          className="rounded border-hair-strong bg-card accent-ink"
                        />
                        <FileText className="h-3.5 w-3.5 text-ink-2" />
                        Include candidate resume
                      </label>
                      {defaultResume?.exists ? (
                        <span className="rounded-control border border-ok-line bg-ok-bg px-2 py-0.5 text-[10.5px] font-mono text-ok">
                          {defaultResume.source_label}: {defaultResume.name}
                        </span>
                      ) : (
                        <span className="text-[11px] text-ink-4">No default resume detected</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 pt-0.5">
                    {selectedDrive && (
                      <label className="inline-flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeReport}
                          onChange={(e) => setIncludeReport(e.target.checked)}
                          className="rounded border-hair-strong bg-card accent-ink"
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
                        className="rounded border-hair-strong bg-card accent-ink"
                      />
                      Include candidate profile summary
                      {!profile && <span className="text-ink-4">(none configured)</span>}
                    </label>
                    <label className="inline-flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeMemory}
                        onChange={(e) => setIncludeMemory(e.target.checked)}
                        className="rounded border-hair-strong bg-card accent-ink"
                      />
                      <span>Use Learned Memory</span>
                      {memoryStats && memoryStats.total > 0 && (
                        <span className="rounded-control border border-ok-line bg-ok-bg px-1.5 py-px font-mono text-[10.5px] text-ok">
                          {memoryStats.projects} proj · {memoryStats.follow_ups} follow-ups
                        </span>
                      )}
                    </label>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-[11.5px] font-medium text-ink-2">
                      Additional Context, Job Description, or Round Notes
                    </span>
                    <textarea
                      rows={3}
                      value={pastedContext}
                      onChange={(e) => setPastedContext(e.target.value)}
                      placeholder="Paste JD requirements, system architecture notes, or specific topics to focus on…"
                      className="w-full rounded-control border border-hair bg-canvas p-3 text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card resize-y"
                    />
                  </label>

                  <div className="space-y-2 border-t border-hair pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11.5px] text-ink-3">
                        Attach JD or notes (<code className="font-mono">.txt, .md, .pdf, .docx</code>)
                      </span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".txt,.md,.csv,.json,.pdf,.doc,.docx"
                        onChange={(e) => void handleUpload(e.target.files)}
                        className="hidden"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Paperclip className="h-3 w-3" />
                        Attach file
                      </Button>
                    </div>

                    <AttachmentPills
                      files={attachments}
                      uploading={uploading}
                      onRemove={(path) => setAttachments((prev) => prev.filter((f) => f.path !== path))}
                      compact
                    />
                  </div>
                </section>

                <div className="space-y-4">
                  <section className="rounded-card border border-hair bg-panel p-4 space-y-3">
                    <h2 className="text-[13.5px] font-semibold tracking-[-0.015em] text-ink">Round Format</h2>
                    <ul className="space-y-2 text-[12px] text-ink-2 leading-relaxed">
                      <li className="flex gap-2">
                        <span className="mt-2 h-1 w-1 rounded-full bg-ink-3 shrink-0" />
                        <span>
                          {focusNeedsWorkspace(interviewFocus)
                            ? 'Opens with an interactive Code / Architecture Pad alongside the interviewer.'
                            : 'Tailored round pacing anchored to your target role, JD, and resume.'}
                        </span>
                      </li>
                      <li className="flex gap-2">
                        <span className="mt-2 h-1 w-1 rounded-full bg-ink-3 shrink-0" />
                        <span>
                          {sessionMode === 'recorded'
                            ? 'Turn-based voice recording — speak full answers with zero 1s VAD cutoff, plus spoken replies.'
                            : sessionMode === 'voice'
                              ? 'Real-time Gemini Live voice (Push to Talk) with written note & code snapshot support.'
                              : 'Fast text + code round via persistent interviewer context (no mic needed).'}
                        </span>
                      </li>
                      <li className="flex gap-2">
                        <span className="mt-2 h-1 w-1 rounded-full bg-ink-3 shrink-0" />
                        <span>Generates 4-dimension rubric subscores with transcript quotes after ending.</span>
                      </li>
                    </ul>
                    {sessionMode === 'voice' && (
                      <div className="pt-2 border-t border-hair flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-medium text-ink-2">Mic Mode</span>
                        <VoiceInputModeToggle
                          inputMode={voiceControls.inputMode}
                          onChange={handleInputModeChange}
                        />
                      </div>
                    )}
                  </section>

                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    loading={starting}
                    disabled={!canStart}
                    onClick={() => void handleStart()}
                    className="w-full h-10"
                  >
                    <Play className="h-4 w-4" />
                    <span>
                      {sessionMode === 'recorded'
                        ? 'Start Turn-Based Voice Interview'
                        : sessionMode === 'voice'
                          ? 'Start Live Interview'
                          : 'Start Text + Code Interview'}
                    </span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTargetId)}
        title="Delete interview session?"
        body="This permanently removes the saved transcript and evaluation for this mock interview."
        confirmLabel="Delete session"
        danger
        onClose={() => setDeleteTargetId(null)}
        onConfirm={() => void handleDeleteHistoryConfirmed()}
      />
    </div>
  );
};
