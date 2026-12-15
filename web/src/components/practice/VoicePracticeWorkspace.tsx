import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  InterviewState,
  InterviewStatus,
  InterviewTurnState,
  InterviewWSEvent,
  PracticeActivity,
  PracticeBrief,
  PracticeModuleMeta,
  PracticeSession,
  PracticeTurn,
} from '../../types';
import {
  createPracticeSession,
  evaluatePracticeSession,
  fetchPracticeSession,
  getInterviewWSURL,
  sendInterviewNote,
  startPracticeQAVoice,
  stopPracticeSession,
  streamPracticeTurn,
  submitPracticeAudioTurn,
} from '../../lib/api';
import {
  AudioCaptureSession,
  isSpeechSynthesisSupported,
  speakTextAloud,
  startAudioCapture,
  stopSpeechAloud,
} from '../../lib/audioRecorder';
import { Banner, Button } from '../../ui';
import { EtiquetteChecklist, WebcamMirrorPanel } from './MediaCoachTools';
import { PracticeResultView } from './PracticeResultView';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Mic,
  Play,
  Send,
  Sparkles,
  Square,
  Timer,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';

interface Props {
  mod: PracticeModuleMeta;
  activity: PracticeActivity;
  topic: string;
  selectedBrief: PracticeBrief | null;
  difficulty: string;
  placementId?: number;
  customContext?: string;
  voiceStatus: InterviewStatus | null;
  agentAvailable: boolean;
  onSessionCompleted: () => void;
  onSessionActiveChange?: (active: boolean) => void;
}

type WorkspaceStage =
  | 'setup'
  | 'prep'
  | 'recording'
  | 'uploading'
  | 'idle'
  | 'qa_prompt'
  | 'qa_voice'
  | 'evaluating'
  | 'completed';

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function speakerBadgeClass(speaker: string): string {
  switch (speaker) {
    case 'candidate':
      return 'border-hair-strong bg-elevated text-ink';
    case 'peer_1':
      return 'border-ok-line bg-ok-bg text-ink';
    case 'peer_2':
      return 'border-warn-line bg-warn-bg text-ink';
    case 'moderator':
      return 'border-info-line bg-info-bg text-ink';
    default:
      return 'border-hair bg-panel text-ink';
  }
}

export const VoicePracticeWorkspace: React.FC<Props> = ({
  mod,
  activity,
  topic,
  selectedBrief,
  difficulty,
  placementId,
  customContext,
  voiceStatus,
  agentAvailable,
  onSessionCompleted,
  onSessionActiveChange,
}) => {
  const isTimedTalk = Boolean(activity.prompt_style === 'timed_talk' || (activity.prep_seconds && activity.prep_seconds > 0));
  const prepTarget = activity.prep_seconds || 0;
  const speakTarget = activity.speak_seconds || 0;

  const [stage, setStage] = useState<WorkspaceStage>('setup');
  const [practiceSession, setPracticeSession] = useState<PracticeSession | null>(null);
  const [turns, setTurns] = useState<PracticeTurn[]>([]);
  const [banner, setBanner] = useState<{ kind: 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [starting, setStarting] = useState(false);

  // Prep & recording state
  const [prepRemaining, setPrepRemaining] = useState(0);
  const [prepNotes, setPrepNotes] = useState('');
  const [recElapsed, setRecElapsed] = useState(0);
  const [micLevel, setMicLevel] = useState(0);

  // Multi-turn & optional TTS state
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const [checklistNotes, setChecklistNotes] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState<string[]>([]);

  // Public Speaking conditional Live Voice Q&A state
  const [qaQuestions, setQaQuestions] = useState<string[]>([]);
  const [voiceSessionId, setVoiceSessionId] = useState<string | null>(null);
  const [qaState, setQaState] = useState<InterviewState>('stopped');
  const [qaTurnState, setQaTurnState] = useState<InterviewTurnState>('');
  const [qaTurns, setQaTurns] = useState<PracticeTurn[]>([]);
  const [qaStopping, setQaStopping] = useState(false);
  const [qaElapsed, setQaElapsed] = useState(0);
  const [qaLiveStartedAt, setQaLiveStartedAt] = useState<number | null>(null);
  const [qaVoiceWarn, setQaVoiceWarn] = useState(false);

  const captureRef = useRef<AudioCaptureSession | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const practiceIdRef = useRef<string | null>(null);
  const voiceSessionIdRef = useRef<string | null>(null);
  const finishingRecordingRef = useRef(false);
  const qaStopFallbackRef = useRef<number | null>(null);

  useEffect(() => {
    practiceIdRef.current = practiceSession?.id || null;
  }, [practiceSession?.id]);

  useEffect(() => {
    voiceSessionIdRef.current = voiceSessionId;
  }, [voiceSessionId]);

  useEffect(() => {
    onSessionActiveChange?.(stage !== 'setup');
  }, [stage, onSessionActiveChange]);

  useEffect(() => {
    return () => {
      onSessionActiveChange?.(false);
      captureRef.current?.cancel();
      captureRef.current = null;
      stopSpeechAloud();
      if (qaStopFallbackRef.current !== null) {
        window.clearTimeout(qaStopFallbackRef.current);
        qaStopFallbackRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          /* ignore */
        }
      }
      if (voiceSessionIdRef.current && practiceIdRef.current) {
        navigator.sendBeacon?.(`/api/practice/sessions/${encodeURIComponent(practiceIdRef.current)}/stop`);
      }
    };
  }, [onSessionActiveChange]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, qaTurns, stage]);

  // Prep countdown timer (auto-starts recording at 00:00)
  useEffect(() => {
    if (stage !== 'prep') return;
    if (prepRemaining <= 0) {
      void beginRecording();
      return;
    }
    const t = window.setTimeout(() => setPrepRemaining((v) => Math.max(0, v - 1)), 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, prepRemaining]);

  // Active recording timer (auto-stops & submits when timed speech reaches speakTarget)
  useEffect(() => {
    if (stage !== 'recording') return;
    const interval = window.setInterval(() => {
      setRecElapsed((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [stage]);

  useEffect(() => {
    if (stage === 'recording' && isTimedTalk && speakTarget > 0 && recElapsed >= speakTarget) {
      void stopAndSendRecording();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, recElapsed, isTimedTalk, speakTarget]);

  // Live Voice Q&A elapsed timer
  useEffect(() => {
    if (stage !== 'qa_voice' || qaState !== 'voice_live' || !qaLiveStartedAt) return;
    setQaElapsed(Math.floor((Date.now() - qaLiveStartedAt) / 1000));
    const timer = window.setInterval(() => {
      setQaElapsed(Math.floor((Date.now() - qaLiveStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage, qaState, qaLiveStartedAt]);

  // Connect WebSocket when Public Speaking Live Voice Q&A triggers
  useEffect(() => {
    if (!voiceSessionId) return;
    const ws = new WebSocket(getInterviewWSURL(voiceSessionId));
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      let msg: InterviewWSEvent | null = null;
      try {
        msg = JSON.parse(String(ev.data)) as InterviewWSEvent;
      } catch {
        return;
      }
      if (!msg || msg.type === 'output') return;

      if (msg.type === 'transcript' && msg.turn) {
        if (msg.turn.speaker === 'system') return;
        const mapped: PracticeTurn = {
          seq: msg.turn.seq,
          speaker: msg.turn.speaker === 'candidate' ? 'candidate' : 'coach',
          label: msg.turn.speaker === 'candidate' ? (msg.turn.text.startsWith('[Note] ') ? 'You (Note)' : 'You') : 'Audience Q&A',
          text: msg.turn.text,
          timestamp: msg.turn.timestamp,
        };
        setQaTurns((prev) => {
          if (mapped.seq !== undefined) {
            const idx = prev.findIndex((t) => t.seq === mapped.seq);
            if (idx >= 0) {
              const copy = prev.slice();
              copy[idx] = mapped;
              return copy;
            }
          }
          return [...prev, mapped];
        });
        return;
      }

      if (msg.turn_state !== undefined) {
        setQaTurnState(msg.turn_state);
      }
      if (msg.state) {
        setQaState(msg.state);
        if (msg.state === 'voice_live') {
          setQaLiveStartedAt((prev) => prev || Date.now());
          setQaVoiceWarn(false);
          setBanner(null);
        }
        if (msg.state === 'stopped' || msg.state === 'error') {
          if (qaStopFallbackRef.current !== null) {
            window.clearTimeout(qaStopFallbackRef.current);
            qaStopFallbackRef.current = null;
          }
          setQaStopping(false);
          setQaTurnState('');
          setStage((cur) => (cur === 'qa_voice' ? 'evaluating' : cur));
        }
      }

      if (msg.type === 'error' || msg.state === 'error') {
        setBanner({ kind: 'error', text: msg.message || 'Live Q&A voice error.' });
      } else if (msg.state === 'auth_required' || msg.code === 'auth_required') {
        setBanner({ kind: 'warn', text: msg.message || 'Sign-in required (`agy login`) for Live Voice Q&A.' });
      } else if (msg.code === 'voice_unavailable') {
        setQaVoiceWarn(true);
        setBanner({ kind: 'warn', text: 'Live voice channel did not activate cleanly. Click Reconnect Voice or finish with recorded Q&A.' });
      } else if (msg.type === 'warning') {
        setBanner({ kind: 'warn', text: msg.message || 'Voice quota warning.' });
      }
    };

    ws.onclose = () => {
      if (wsRef.current === ws) wsRef.current = null;
      if (qaStopFallbackRef.current !== null) {
        window.clearTimeout(qaStopFallbackRef.current);
        qaStopFallbackRef.current = null;
      }
      setQaStopping(false);
      setQaState((prev) => (prev === 'error' || prev === 'auth_required' ? prev : 'stopped'));
      setStage((cur) => (cur === 'qa_voice' ? 'evaluating' : cur));
    };

    return () => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      }
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [voiceSessionId]);

  const qaActive = Boolean(
    voiceSessionId &&
      ['starting', 'connecting_voice', 'voice_live', 'auth_required', 'stopping'].includes(qaState),
  );

  // Poll persisted PracticeSession once Live Voice Q&A ends (finalizeVoicePractice runs evaluation asynchronously)
  useEffect(() => {
    if ((stage !== 'qa_voice' && stage !== 'evaluating') || !practiceSession || !voiceSessionId || qaActive) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const fresh = await fetchPracticeSession(practiceSession.id);
        if (cancelled) return;
        setPracticeSession(fresh);
        if (fresh.feedback_status === 'ready' || fresh.feedback_status === 'failed') {
          setStage('completed');
          onSessionCompleted();
          return;
        }
        timer = window.setTimeout(poll, 1400);
      } catch {
        if (!cancelled) timer = window.setTimeout(poll, 2000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [stage, practiceSession?.id, voiceSessionId, qaActive, onSessionCompleted]);

  const activeBrief = practiceSession?.brief || (!topic.trim() ? selectedBrief : null);

  const gdCounts = useMemo(() => {
    if (mod.id !== 'group_discussion') return null;
    let you = 0;
    let ananya = 0;
    let rohan = 0;
    for (const t of turns) {
      if (t.speaker === 'candidate') you += 1;
      else if (t.speaker === 'peer_1') ananya += 1;
      else if (t.speaker === 'peer_2') rohan += 1;
    }
    return { you, ananya, rohan };
  }, [mod.id, turns]);

  const speakNewReplyIfEnabled = (newTurns: PracticeTurn[]) => {
    if (!ttsEnabled || newTurns.length === 0) return;
    const combined = newTurns
      .filter((t) => t.speaker !== 'candidate' && t.speaker !== 'system')
      .map((t) => (t.label && mod.id === 'group_discussion' ? `${t.label}: ${t.text}` : t.text))
      .join(' ');
    if (combined) speakTextAloud(combined);
  };

  const ensureSessionCreated = async (): Promise<PracticeSession> => {
    if (practiceSession) return practiceSession;
    const res = await createPracticeSession({
      module_id: mod.id,
      activity_type: activity.id,
      mode: 'voice',
      placement_id: placementId || undefined,
      topic: topic.trim() || selectedBrief?.title || '',
      brief: !topic.trim() ? selectedBrief || undefined : undefined,
      prompt_context: [customContext, checklistNotes].filter(Boolean).join('\n') || undefined,
      difficulty,
    });
    const created = res.session;
    setPracticeSession(created);
    if (created.turns && created.turns.length > 0) {
      setTurns(created.turns);
      speakNewReplyIfEnabled(created.turns);
    }
    return created;
  };

  const beginRecording = async (sessionOverride?: PracticeSession) => {
    setBanner(null);
    stopSpeechAloud();
    finishingRecordingRef.current = false;
    try {
      if (!sessionOverride && !practiceSession) {
        await ensureSessionCreated();
      }
      const capture = await startAudioCapture(setMicLevel);
      captureRef.current = capture;
      setRecElapsed(0);
      setStage('recording');
    } catch (err: unknown) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not access microphone.',
      });
      setStage(practiceSession ? 'idle' : 'setup');
    }
  };

  const handleStartSession = async (withPrep: boolean) => {
    if (starting) return;
    setStarting(true);
    setBanner(null);
    setTurns([]);
    setDeliveryNotes([]);
    setQaQuestions([]);
    setQaTurns([]);
    setVoiceSessionId(null);

    try {
      const created = await ensureSessionCreated();
      if (isTimedTalk && withPrep && prepTarget > 0) {
        setPrepRemaining(prepTarget);
        setStage('prep');
      } else if (isTimedTalk) {
        await beginRecording(created);
      } else {
        setStage('idle');
      }
    } catch (err: unknown) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to start practice session.',
      });
    } finally {
      setStarting(false);
    }
  };

  const cancelRecording = () => {
    captureRef.current?.cancel();
    captureRef.current = null;
    setMicLevel(0);
    setRecElapsed(0);
    if (isTimedTalk && turns.length === 0) {
      setStage('setup');
    } else if (qaQuestions.length > 0) {
      setStage('qa_prompt');
    } else {
      setStage('idle');
    }
  };

  const runEvaluation = async (sessId: string) => {
    setStage('evaluating');
    setBanner(null);
    try {
      const evaluated = await evaluatePracticeSession(sessId, {
        checklist_notes: checklistNotes || undefined,
      });
      setPracticeSession(evaluated);
      setStage('completed');
      onSessionCompleted();
    } catch (err: unknown) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Evaluation failed.',
      });
      setStage('idle');
    }
  };

  const launchLiveVoiceQandA = async (sessId: string, questions: string[]) => {
    if (!voiceStatus?.available || !voiceStatus?.pty_supported) {
      setStage('qa_prompt');
      return;
    }
    try {
      const qaRes = await startPracticeQAVoice(sessId, questions);
      setPracticeSession(qaRes.session);
      setQaState('starting');
      setQaTurns([]);
      setQaElapsed(0);
      setQaLiveStartedAt(null);
      setVoiceSessionId(qaRes.voice_session_id);
      setStage('qa_voice');
    } catch (err: unknown) {
      setBanner({
        kind: 'warn',
        text:
          (err instanceof Error ? err.message : 'Live Voice Q&A could not start.') +
          ' You can record your Q&A answer below or finish & score your speech.',
      });
      setStage('qa_prompt');
    }
  };

  const stopAndSendRecording = async () => {
    if (finishingRecordingRef.current) return;
    const capture = captureRef.current;
    if (!capture) return;
    finishingRecordingRef.current = true;
    captureRef.current = null;

    setStage('uploading');
    setBanner(null);

    let capturedUrl: string | null = null;
    try {
      const captured = await capture.stop();
      capturedUrl = captured.previewUrl;
      const activeSess = await ensureSessionCreated();
      const resp = await submitPracticeAudioTurn(
        activeSess.id,
        captured.blob,
        captured.filename,
        captured.durationSec,
        prepNotes,
      );
      setPracticeSession(resp.session);
      setTurns(resp.session.turns || []);
      if (resp.delivery_notes) {
        setDeliveryNotes((prev) => [...prev, resp.delivery_notes!]);
      }

      if (mod.id === 'public_speaking' && resp.ask_questions) {
        const qs = resp.questions && resp.questions.length > 0 ? resp.questions : ['Walk me through the strongest evidence behind your main takeaway.'];
        setQaQuestions(qs);
        await launchLiveVoiceQandA(activeSess.id, qs);
        return;
      }

      if (resp.completed) {
        await runEvaluation(activeSess.id);
        return;
      }

      speakNewReplyIfEnabled(resp.reply_turns || []);
      setStage(qaQuestions.length > 0 ? 'qa_prompt' : 'idle');
    } catch (err: unknown) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not process recorded audio.',
      });
      if (qaQuestions.length > 0) {
        setStage('qa_prompt');
      } else if (isTimedTalk && turns.length === 0) {
        setStage('prep');
        setPrepRemaining(0);
      } else {
        setStage('idle');
      }
    } finally {
      if (capturedUrl) URL.revokeObjectURL(capturedUrl);
      finishingRecordingRef.current = false;
    }
  };

  const handleSendTextFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = noteInput.trim();
    if (!msg || !practiceSession || sendingNote) return;

    if (stage === 'qa_voice' && voiceSessionId) {
      setSendingNote(true);
      try {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'note', text: msg }));
        } else {
          await sendInterviewNote(voiceSessionId, msg);
        }
        setNoteInput('');
      } catch (err: unknown) {
        setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send note.' });
      } finally {
        setSendingNote(false);
      }
      return;
    }

    setSendingNote(true);
    setNoteInput('');
    const optimistic: PracticeTurn = {
      speaker: 'candidate',
      label: 'You (Note)',
      text: msg,
      timestamp: Date.now(),
    };
    setTurns((prev) => [...prev, optimistic]);
    try {
      let latestSess = practiceSession;
      let completedNow = false;
      let newReplies: PracticeTurn[] = [];
      await streamPracticeTurn(
        practiceSession.id,
        { message: msg },
        {
          onEvent: (event, data) => {
            if (event === 'turns' && Array.isArray(data?.turns)) {
              newReplies = data.turns as PracticeTurn[];
              setTurns((prev) => [...prev, ...newReplies]);
            } else if (event === 'error' && data?.message) {
              setBanner({ kind: 'error', text: String(data.message) });
            } else if (event === 'done') {
              if (data?.session) latestSess = data.session as PracticeSession;
              if (data?.completed) completedNow = true;
            }
          },
        },
      );
      setPracticeSession(latestSess);
      speakNewReplyIfEnabled(newReplies);
      if (completedNow) {
        await runEvaluation(latestSess.id);
      }
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send note.' });
    } finally {
      setSendingNote(false);
    }
  };

  const handleStopQAVoice = async () => {
    if (!practiceSession || qaStopping) return;
    setQaStopping(true);
    setQaState('stopping');
    const sessId = practiceSession.id;
    const finishStopUI = () => {
      if (qaStopFallbackRef.current !== null) {
        window.clearTimeout(qaStopFallbackRef.current);
        qaStopFallbackRef.current = null;
      }
      setQaStopping(false);
      setQaState('stopped');
      setStage((cur) => (cur === 'qa_voice' ? 'evaluating' : cur));
    };
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'stop' }));
        qaStopFallbackRef.current = window.setTimeout(() => {
          void stopPracticeSession(sessId).catch(() => {}).finally(finishStopUI);
        }, 3500);
      } else {
        await stopPracticeSession(sessId);
        finishStopUI();
      }
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to stop Q&A session.' });
      setQaStopping(false);
    }
  };

  const handleRetryEval = async () => {
    if (!practiceSession) return;
    await runEvaluation(practiceSession.id);
  };

  const handleReset = () => {
    captureRef.current?.cancel();
    captureRef.current = null;
    stopSpeechAloud();
    setStage('setup');
    setPracticeSession(null);
    setTurns([]);
    setQaTurns([]);
    setQaQuestions([]);
    setVoiceSessionId(null);
    setQaState('stopped');
    setQaTurnState('');
    setBanner(null);
    setPrepRemaining(0);
    setPrepNotes('');
    setRecElapsed(0);
    setMicLevel(0);
    setDeliveryNotes([]);
  };

  if (stage === 'completed' && practiceSession) {
    const firstAudioUrl = (practiceSession.turns || []).find((t) => t.audio_url)?.audio_url || null;
    return (
      <PracticeResultView
        session={practiceSession}
        audioUrl={firstAudioUrl}
        onRetryEvaluate={() => void handleRetryEval()}
        onNewPractice={handleReset}
      />
    );
  }

  const canStart = agentAvailable && !starting;
  const speakRemaining = speakTarget > 0 ? Math.max(0, speakTarget - recElapsed) : 0;
  const speakPct = speakTarget > 0 ? Math.min(100, Math.round((recElapsed / speakTarget) * 100)) : 0;
  const prepPct = prepTarget > 0 ? Math.min(100, Math.round(((prepTarget - prepRemaining) / prepTarget) * 100)) : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
      <div className="min-w-0 space-y-4">
        {banner && (
          <Banner
            tone={banner.kind === 'error' ? 'error' : banner.kind === 'warn' ? 'warn' : 'neutral'}
            icon={banner.kind === 'error' ? <AlertCircle className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            action={
              qaVoiceWarn ? (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => wsRef.current?.send(JSON.stringify({ type: 'trigger_voice' }))}
                >
                  Reconnect Voice
                </Button>
              ) : undefined
            }
          >
            {banner.text}
          </Banner>
        )}

        {/* SETUP STAGE — Topic & Full Brief Shown Before Starting */}
        {stage === 'setup' && (
          <section className="rounded-card border border-hair bg-panel p-5 space-y-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                  {activity.title} · Recorded Voice Practice
                </span>
                {isTimedTalk && (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-hair-strong bg-canvas px-2.5 py-0.5 font-mono text-[11px] text-ink-2">
                    <Timer className="h-3 w-3 text-info" />
                    {formatSec(prepTarget)} Prep → {formatSec(speakTarget)} Speak
                  </span>
                )}
              </div>

              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
                {topic.trim() || activeBrief?.title || 'Fresh scenario on start'}
              </h3>

              {activeBrief ? (
                <div className="rounded-control border border-hair bg-canvas p-3.5 space-y-2 text-[12.5px] leading-relaxed">
                  {(activeBrief.persona_name || activeBrief.persona_role) && (
                    <div className="text-ink-2">
                      <span className="text-ink-3">Audience / Counterpart: </span>
                      <span className="font-medium text-ink">
                        {[activeBrief.persona_name, activeBrief.persona_role].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                  )}
                  <p className="text-ink-2">{activeBrief.setting}</p>
                  {activeBrief.stakes && (
                    <p className="text-[12px] text-ink-3">
                      <span className="font-medium text-ink">Stakes: </span>
                      {activeBrief.stakes}
                    </p>
                  )}
                  {activeBrief.constraints && activeBrief.constraints.length > 0 && (
                    <ul className="space-y-1 text-[11.5px] text-ink-3 pt-1.5 border-t border-hair">
                      {activeBrief.constraints.map((c, idx) => (
                        <li key={idx}>• {c}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="text-[12.5px] text-ink-3 leading-relaxed max-w-[62ch]">
                  {activity.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {isTimedTalk ? (
                <>
                  <Button
                    variant="primary"
                    size="lg"
                    loading={starting}
                    disabled={!canStart}
                    onClick={() => void handleStartSession(true)}
                  >
                    <Timer className="h-4 w-4" />
                    <span>Start {formatSec(prepTarget)} Prep Timer</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="lg"
                    loading={starting}
                    disabled={!canStart}
                    onClick={() => void handleStartSession(false)}
                  >
                    <Mic className="h-4 w-4" />
                    <span>Skip Prep &amp; Speak Now</span>
                  </Button>
                </>
              ) : (
                <Button
                  variant="primary"
                  size="lg"
                  loading={starting}
                  disabled={!canStart}
                  onClick={() => void handleStartSession(false)}
                >
                  <Play className="h-4 w-4" />
                  <span>Start Voice Practice</span>
                </Button>
              )}

              {!isTimedTalk && isSpeechSynthesisSupported() && (
                <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ttsEnabled}
                    onChange={(e) => setTtsEnabled(e.target.checked)}
                    className="rounded border-hair-strong bg-card accent-ink"
                  />
                  <span>Speak AI replies aloud</span>
                </label>
              )}
            </div>

            {!agentAvailable && (
              <div className="text-[12px] text-bad">
                `agy` CLI runtime is unavailable — check Setup to enable audio transcription and coaching.
              </div>
            )}
          </section>
        )}

        {/* PREP PHASE (1 MINUTE READING & PREPARATION) */}
        {stage === 'prep' && (
          <section className="rounded-card border border-info-line bg-panel overflow-hidden">
            <div className="px-4 py-3 border-b border-hair bg-info-bg flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Timer className="h-4 w-4 text-info" />
                <span className="text-[13px] font-semibold text-ink">
                  Preparation Time — Mic is OFF
                </span>
              </div>
              <span className="inline-flex h-8 items-center gap-1.5 rounded-control border border-info-line bg-canvas px-3 font-mono text-[13px] font-semibold text-info">
                {formatSec(prepRemaining)} left
              </span>
            </div>

            <div className="h-1 bg-canvas overflow-hidden">
              <div
                className="h-full w-full origin-left bg-info transition-transform duration-300"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, prepPct / 100))})` }}
              />
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                  Your Topic
                </div>
                <h3 className="text-[16px] font-semibold text-ink">
                  {practiceSession?.topic || topic || activeBrief?.title}
                </h3>
                {activeBrief && (
                  <p className="text-[12.5px] text-ink-2 leading-relaxed">{activeBrief.setting}</p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3 mb-1.5">
                  Quick Prep Outline (optional — stays visible while speaking)
                </label>
                <textarea
                  rows={4}
                  value={prepNotes}
                  onChange={(e) => setPrepNotes(e.target.value)}
                  placeholder="• Opening hook&#10;• Point 1&#10;• Point 2&#10;• Closing takeaway"
                  className="w-full rounded-control border border-hair bg-canvas p-3 text-[12.5px] leading-relaxed text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button variant="ghost" size="sm" onClick={handleReset}>
                  Cancel
                </Button>
                <Button variant="primary" size="lg" onClick={() => void beginRecording()}>
                  <Mic className="h-4 w-4" />
                  <span>Start Speaking Now ({formatSec(speakTarget)})</span>
                </Button>
              </div>
            </div>
          </section>
        )}

        {/* ACTIVE WORKSPACE (RECORDING / UPLOADING / MULTI-TURN IDLE / QA / EVALUATING) */}
        {(stage === 'recording' ||
          stage === 'uploading' ||
          stage === 'idle' ||
          stage === 'qa_prompt' ||
          stage === 'qa_voice' ||
          stage === 'evaluating') && (
          <section className="rounded-card border border-hair-strong bg-panel overflow-hidden flex flex-col">
            {/* Top Status Bar */}
            <div
              className={`px-4 py-3 border-b border-hair flex flex-wrap items-center justify-between gap-3 ${
                stage === 'recording'
                  ? 'bg-bad-bg'
                  : stage === 'qa_voice' && qaState === 'voice_live'
                    ? 'bg-ok-bg'
                    : 'bg-card'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {stage === 'recording' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-bad-line bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-bad">
                    <span className="h-2 w-2 rounded-full bg-bad animate-pulse" />
                    Recording… (pauses won&apos;t interrupt)
                  </span>
                ) : stage === 'uploading' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-hair-strong bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Transcribing &amp; Analyzing Audio…
                  </span>
                ) : stage === 'evaluating' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-hair-strong bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Generating Scorecard…
                  </span>
                ) : stage === 'qa_voice' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-ok-line bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-ok">
                    <span className="h-2 w-2 rounded-full bg-ok" />
                    {qaState === 'voice_live'
                      ? qaTurnState === 'thinking'
                        ? 'Audience Q&A · Thinking…'
                        : qaTurnState === 'speaking'
                          ? 'Audience Q&A · Speaking'
                          : 'Audience Q&A · Listening'
                      : 'Starting Live Q&A…'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-hair-strong bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                    <Mic className="h-3 w-3 text-ok" />
                    Ready for your voice turn
                  </span>
                )}
                <span className="text-[13px] font-medium text-ink truncate max-w-[260px]">
                  {practiceSession?.topic || topic || activeBrief?.title}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {stage === 'recording' && speakTarget > 0 && (
                  <span
                    className={`inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 font-mono text-[12px] ${
                      isTimedTalk
                        ? speakRemaining <= 30
                          ? 'border-warn-line bg-warn-bg text-warn'
                          : 'border-hair bg-canvas text-ink'
                        : 'border-hair bg-canvas text-ink'
                    }`}
                  >
                    <Timer className="h-3.5 w-3.5" />
                    {isTimedTalk
                      ? `${formatSec(speakRemaining)} left`
                      : `${formatSec(recElapsed)} / ${formatSec(speakTarget)}`}
                  </span>
                )}
                {stage === 'recording' && speakTarget === 0 && (
                  <span className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair bg-canvas px-2.5 font-mono text-[12px] text-ink">
                    <Clock className="h-3.5 w-3.5 text-ink-3" />
                    {formatSec(recElapsed)}
                  </span>
                )}
                {stage === 'qa_voice' && (
                  <>
                    <span className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair bg-canvas px-2.5 font-mono text-[12px] text-ink">
                      <Clock className="h-3.5 w-3.5 text-ink-3" />
                      {formatSec(qaElapsed)}
                    </span>
                    <Button variant="danger" size="md" loading={qaStopping} onClick={() => void handleStopQAVoice()}>
                      {!qaStopping && <Square className="h-3 w-3 fill-current" />}
                      End Q&amp;A &amp; Score
                    </Button>
                  </>
                )}
                {(stage === 'idle' || stage === 'qa_prompt') && turns.some((t) => t.speaker === 'candidate') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => practiceSession && void runEvaluation(practiceSession.id)}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Finish &amp; Evaluate</span>
                  </Button>
                )}
                {!isTimedTalk && isSpeechSynthesisSupported() && stage !== 'qa_voice' && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !ttsEnabled;
                      setTtsEnabled(next);
                      if (!next) stopSpeechAloud();
                    }}
                    title={ttsEnabled ? 'Mute spoken AI replies' : 'Speak AI replies aloud'}
                    className="btn-interactive grid h-8 w-8 place-items-center rounded-control border border-hair bg-canvas text-ink-2 hover:text-ink"
                  >
                    {ttsEnabled ? <Volume2 className="h-3.5 w-3.5 text-ok" /> : <VolumeX className="h-3.5 w-3.5" />}
                  </button>
                )}
              </div>
            </div>

            {stage === 'recording' && isTimedTalk && speakTarget > 0 && (
              <div className="h-1 bg-canvas overflow-hidden">
                <div
                  className={`h-full w-full origin-left transition-transform duration-300 ${
                    speakRemaining <= 30 ? 'bg-warn' : 'bg-ok'
                  }`}
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, speakPct / 100))})` }}
                />
              </div>
            )}

            {/* Conversation / Speech Stage */}
            <div className="h-[400px] overflow-y-auto p-4 bg-canvas space-y-3">
              {stage === 'recording' && isTimedTalk && turns.length === 0 ? (
                <div className="h-full flex flex-col justify-between gap-4">
                  <div className="rounded-card border border-hair bg-panel p-4 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                      Speaking Prompt
                    </div>
                    <div className="text-[15px] font-semibold text-ink">
                      {practiceSession?.topic || topic || activeBrief?.title}
                    </div>
                    {prepNotes.trim() && (
                      <div className="mt-2 pt-2 border-t border-hair">
                        <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-ink-4 mb-1">
                          Your Prep Outline
                        </div>
                        <pre className="whitespace-pre-wrap font-sans text-[12px] text-ink-2 leading-relaxed">
                          {prepNotes}
                        </pre>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col items-center justify-center py-4 space-y-3">
                    <div className="flex items-end gap-1 h-8">
                      {Array.from({ length: 12 }).map((_, i) => {
                        const threshold = (i + 1) / 12;
                        const active = micLevel >= threshold * 0.65;
                        const barPx = Math.max(6, Math.round(active ? 10 + micLevel * 22 : 6));
                        return (
                          <span
                            key={i}
                            className={`h-8 w-1.5 origin-bottom rounded-full transition-colors duration-75 ${
                              active ? 'bg-ok' : 'bg-hair-strong'
                            }`}
                            style={{ transform: `scaleY(${barPx / 32})` }}
                          />
                        );
                      })}
                    </div>
                    <p className="text-[12px] text-ink-3 text-center">
                      Speak at your own pace. Take pauses naturally — nothing will interrupt you until you finish or time runs out.
                    </p>
                  </div>
                </div>
              ) : turns.length === 0 && qaTurns.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-[12.5px] text-ink-3 space-y-2">
                  <Mic className="h-5 w-5 text-ok" />
                  <span className="text-ink-2">Click Record Response below whenever you&apos;re ready to speak.</span>
                </div>
              ) : (
                <>
                  {turns
                    .filter((t) => t.speaker !== 'system')
                    .map((t, idx) => {
                      const isCand = t.speaker === 'candidate';
                      return (
                        <div key={`${t.timestamp}-${idx}`} className={`flex flex-col ${isCand ? 'items-end' : 'items-start'}`}>
                          <div className={`max-w-[74ch] rounded-card border px-3.5 py-2.5 space-y-2 ${speakerBadgeClass(t.speaker)}`}>
                            <div className="flex items-center justify-between gap-3 text-[11px] font-semibold">
                              <span className="inline-flex items-center gap-1.5">
                                {isCand ? <User className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
                                <span>{t.label || (isCand ? 'You' : 'Coach')}</span>
                              </span>
                              {!isCand && isSpeechSynthesisSupported() && (
                                <button
                                  type="button"
                                  onClick={() => speakTextAloud(t.text)}
                                  title="Read aloud"
                                  className="text-ink-3 hover:text-ink"
                                >
                                  <Volume2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                            <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">
                              {t.text}
                            </div>
                            {isCand && t.audio_url && (
                              <audio controls preload="none" src={t.audio_url} className="w-full h-8 min-w-[220px]" />
                            )}
                          </div>
                        </div>
                      );
                    })}

                  {qaTurns.map((t, idx) => {
                    const isCand = t.speaker === 'candidate';
                    return (
                      <div key={`qa-${t.timestamp}-${idx}`} className={`flex flex-col ${isCand ? 'items-end' : 'items-start'}`}>
                        <div className={`max-w-[74ch] rounded-card border px-3.5 py-2.5 ${speakerBadgeClass(t.speaker)}`}>
                          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold">
                            {isCand ? <User className="h-3 w-3" /> : <Mic className="h-3 w-3 text-ok" />}
                            <span>{t.label}</span>
                          </div>
                          <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">
                            {t.text}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {deliveryNotes.length > 0 && stage !== 'recording' && (
                    <div className="rounded-control border border-hair bg-panel px-3 py-2 text-[11.5px] text-ink-3">
                      <span className="font-medium text-ink">Vocal Delivery Note: </span>
                      {deliveryNotes[deliveryNotes.length - 1]}
                    </div>
                  )}
                </>
              )}
              <div ref={endRef} />
            </div>

            {/* Bottom Action Bar */}
            {stage === 'recording' ? (
              <div className="border-t border-hair bg-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-bad animate-pulse" />
                  <div className="w-28 h-2 rounded-full bg-canvas border border-hair overflow-hidden">
                    <div
                      className="h-full w-full origin-left bg-ok transition-transform duration-75"
                      style={{ transform: `scaleX(${Math.max(0, Math.min(1, micLevel))})` }}
                    />
                  </div>
                  <span className="font-mono text-[11.5px] text-ink-3">{formatSec(recElapsed)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="md" onClick={cancelRecording}>
                    Discard
                  </Button>
                  <Button variant="primary" size="lg" onClick={() => void stopAndSendRecording()}>
                    <Send className="h-3.5 w-3.5" />
                    <span>{isTimedTalk ? 'Finish & Send Speech' : 'Stop & Send Audio'}</span>
                  </Button>
                </div>
              </div>
            ) : stage === 'uploading' || stage === 'evaluating' ? (
              <div className="border-t border-hair bg-panel px-4 py-3 flex items-center gap-2 text-[12.5px] text-ink-3">
                <Loader2 className="h-4 w-4 animate-spin text-ink-2" />
                <span>
                  {stage === 'uploading'
                    ? 'Listening to your audio, transcribing, and preparing response…'
                    : 'Scoring your session against the rubric…'}
                </span>
              </div>
            ) : (
              <div className="border-t border-hair bg-panel px-3.5 py-2.5 space-y-2">
                {stage === 'qa_prompt' && qaQuestions.length > 0 && (
                  <div className="rounded-control border border-info-line bg-info-bg px-3 py-2 text-[12px] text-ink-2 space-y-1">
                    <div className="font-semibold text-ink">Audience Q&amp;A Triggered</div>
                    {qaQuestions.map((q, i) => (
                      <div key={i}>• {q}</div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {stage !== 'qa_voice' && (
                    <Button variant="primary" size="lg" onClick={() => void beginRecording()}>
                      <Mic className="h-4 w-4" />
                      <span>{stage === 'qa_prompt' ? 'Record Q&A Answer' : 'Record Response'}</span>
                    </Button>
                  )}

                  <form onSubmit={handleSendTextFallback} className="flex-1 min-w-[200px] flex items-center gap-2">
                    <input
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      disabled={sendingNote || qaStopping}
                      placeholder={
                        stage === 'qa_voice'
                          ? 'Send a written note to the live Q&A…'
                          : 'Or type a written response / note…'
                      }
                      className="flex-1 h-9 px-3 rounded-control border border-hair bg-canvas text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
                    />
                    <Button
                      type="submit"
                      variant="secondary"
                      size="lg"
                      disabled={!noteInput.trim() || sendingNote || qaStopping}
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send
                    </Button>
                  </form>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Right Rail: Scenario Brief + GD Balance + Rubric + Local Tools */}
      <div className="space-y-4">
        <section className="rounded-card border border-hair bg-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-ink">Scenario Brief</span>
            <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3 capitalize">
              {difficulty}
            </span>
          </div>
          {activeBrief ? (
            <div className="space-y-2 text-[12px] leading-relaxed">
              {(activeBrief.persona_name || activeBrief.persona_role) && (
                <div className="rounded-control border border-hair bg-canvas px-2.5 py-1.5 text-ink-2">
                  <span className="text-ink-3">With: </span>
                  <span className="font-medium text-ink">
                    {[activeBrief.persona_name, activeBrief.persona_role].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
              <p className="text-ink-3">{activeBrief.setting}</p>
              {activeBrief.stakes && (
                <div className="rounded-control border border-hair bg-canvas px-2.5 py-2 text-[11.5px] text-ink-2">
                  <span className="font-medium text-ink">Stakes: </span>
                  {activeBrief.stakes}
                </div>
              )}
              {activeBrief.constraints && activeBrief.constraints.length > 0 && (
                <ul className="space-y-1 text-[11.5px] text-ink-3 pt-1.5 border-t border-hair">
                  {activeBrief.constraints.map((c, idx) => (
                    <li key={idx}>• {c}</li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="text-[12px] leading-relaxed text-ink-3">{activity.description}</p>
          )}
        </section>

        {gdCounts && practiceSession && (
          <section className="rounded-card border border-hair bg-panel p-4 space-y-2.5">
            <div className="text-[12.5px] font-semibold text-ink">Discussion Balance</div>
            <div className="grid grid-cols-3 gap-2 text-center font-mono text-[11px]">
              <div className="rounded-control border border-hair bg-canvas py-1.5">
                <div className="text-ink-3">You</div>
                <div className="text-ink font-semibold">{gdCounts.you}</div>
              </div>
              <div className="rounded-control border border-ok-line bg-ok-bg py-1.5">
                <div className="text-ok">Ananya</div>
                <div className="text-ink font-semibold">{gdCounts.ananya}</div>
              </div>
              <div className="rounded-control border border-warn-line bg-warn-bg py-1.5">
                <div className="text-warn">Rohan</div>
                <div className="text-ink font-semibold">{gdCounts.rohan}</div>
              </div>
            </div>
          </section>
        )}

        <section className="rounded-card border border-hair bg-panel p-4 space-y-2.5">
          <div className="text-[12.5px] font-semibold text-ink">Evaluation Rubric</div>
          <ul className="space-y-1.5 text-[12px] text-ink-2">
            {mod.rubric_criteria.map((c) => (
              <li key={c} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-ink-3 shrink-0" />
                <span>{c}</span>
              </li>
            ))}
          </ul>
        </section>

        {mod.has_webcam_mirror && <WebcamMirrorPanel />}
        {mod.has_checklist && <EtiquetteChecklist onSummaryChange={setChecklistNotes} />}
      </div>
    </div>
  );
};
