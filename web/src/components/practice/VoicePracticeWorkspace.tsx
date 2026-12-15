import React, { useEffect, useRef, useState } from 'react';
import {
  InterviewState,
  InterviewStatus,
  InterviewTurn,
  InterviewTurnState,
  InterviewWSEvent,
  PracticeActivity,
  PracticeBrief,
  PracticeModuleMeta,
  PracticeSession,
} from '../../types';
import {
  createPracticeSession,
  evaluatePracticeSession,
  fetchPracticeSession,
  getInterviewWSURL,
  sendInterviewNote,
  stopPracticeSession,
} from '../../lib/api';
import { Banner, Button } from '../../ui';
import { AudioSelfRecorder, EtiquetteChecklist, WebcamMirrorPanel } from './MediaCoachTools';
import { PracticeResultView } from './PracticeResultView';
import {
  AlertCircle, AlertTriangle, Clock, Loader2, Mic, Play, Send, Square, Timer, User,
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
  onSessionCompleted: () => void;
  onSessionActiveChange?: (active: boolean) => void;
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parsePersonaTurn(modId: string, brief: PracticeBrief | undefined | null, t: InterviewTurn): { speaker: string; label: string; body: string }[] {
  if (t.speaker === 'candidate') {
    const isNote = t.text.startsWith('[Note] ');
    return [{ speaker: 'candidate', label: isNote ? 'You (Note)' : 'You', body: isNote ? t.text.slice(7) : t.text }];
  }
  if (modId === 'group_discussion') {
    const regex = /\[(Moderator|Ananya|Rohan)\]\s*/g;
    const matches = Array.from(t.text.matchAll(regex));
    if (matches.length > 0) {
      const out: { speaker: string; label: string; body: string }[] = [];
      for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        const tag = m[1];
        const start = (m.index ?? 0) + m[0].length;
        const end = i + 1 < matches.length ? (matches[i + 1].index ?? t.text.length) : t.text.length;
        const body = t.text.slice(start, end).trim();
        if (!body) continue;
        const speaker = tag === 'Ananya' ? 'peer_1' : tag === 'Rohan' ? 'peer_2' : 'moderator';
        out.push({ speaker, label: tag, body });
      }
      if (out.length > 0) return out;
    }
    return [{ speaker: 'moderator', label: 'GD Panel', body: t.text }];
  }
  if (modId === 'interview_etiquette') {
    return [{ speaker: 'coach', label: 'HR Panel', body: t.text }];
  }
  if (modId === 'critical_thinking' || modId === 'teamwork' || modId === 'leadership') {
    const label = brief?.persona_name
      ? brief.persona_role
        ? `${brief.persona_name} · ${brief.persona_role}`
        : brief.persona_name
      : 'Partner';
    return [{ speaker: 'stakeholder', label, body: t.text }];
  }
  return [{ speaker: 'coach', label: 'Coach', body: t.text }];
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
  onSessionCompleted,
  onSessionActiveChange,
}) => {
  const [practiceSession, setPracticeSession] = useState<PracticeSession | null>(null);
  const [voiceSessionId, setVoiceSessionId] = useState<string | null>(null);
  const [sessionState, setSessionState] = useState<InterviewState>('stopped');
  const [turnState, setTurnState] = useState<InterviewTurnState>('');
  const [voiceUnavailableWarn, setVoiceUnavailableWarn] = useState(false);
  const [turns, setTurns] = useState<InterviewTurn[]>([]);
  const [banner, setBanner] = useState<{ kind: 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const [prepRemaining, setPrepRemaining] = useState<number>(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveStartedAt, setLiveStartedAt] = useState<number | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [autoRecord, setAutoRecord] = useState(true);
  const [checklistNotes, setChecklistNotes] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const practiceIdRef = useRef<string | null>(null);

  useEffect(() => {
    practiceIdRef.current = practiceSession?.id || null;
  }, [practiceSession?.id]);

  // Prep countdown timer (auto-starts voice when it hits 0 if triggered via Prep & Start)
  const [autoLaunchAfterPrep, setAutoLaunchAfterPrep] = useState(false);
  useEffect(() => {
    if (prepRemaining <= 0) {
      if (autoLaunchAfterPrep) {
        setAutoLaunchAfterPrep(false);
        void handleStartVoice();
      }
      return;
    }
    const t = window.setTimeout(() => setPrepRemaining((v) => Math.max(0, v - 1)), 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepRemaining, autoLaunchAfterPrep]);

  // Active speaking timer
  useEffect(() => {
    if (sessionState !== 'voice_live' || !liveStartedAt) return;
    setElapsedSec(Math.floor((Date.now() - liveStartedAt) / 1000));
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - liveStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionState, liveStartedAt]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  useEffect(() => {
    const onBeforeUnload = () => {
      const id = practiceIdRef.current;
      if (id) {
        navigator.sendBeacon?.(`/api/practice/sessions/${encodeURIComponent(id)}/stop`);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Connect WebSocket when voiceSessionId is active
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
        setTurns((prev) => {
          if (msg!.turn!.seq !== undefined) {
            const idx = prev.findIndex((t) => t.seq === msg!.turn!.seq);
            if (idx >= 0) {
              const copy = prev.slice();
              copy[idx] = msg!.turn!;
              return copy;
            }
          }
          return [...prev, msg!.turn!];
        });
        return;
      }

      if (msg.turn_state !== undefined) {
        setTurnState(msg.turn_state);
      }

      if (msg.state) {
        setSessionState(msg.state);
        if (msg.state === 'voice_live') {
          setLiveStartedAt((prev) => prev || Date.now());
          setVoiceUnavailableWarn(false);
          setBanner(null);
        }
        if (msg.state === 'stopped' || msg.state === 'error') {
          setStopping(false);
          setTurnState('');
        }
      }

      if (msg.type === 'error' || msg.state === 'error') {
        setBanner({ kind: 'error', text: msg.message || 'Voice session error.' });
      } else if (msg.state === 'auth_required' || msg.code === 'auth_required') {
        setBanner({ kind: 'warn', text: msg.message || 'Sign-in required (`agy login`).' });
      } else if (msg.code === 'voice_unavailable') {
        setVoiceUnavailableWarn(true);
        setBanner({ kind: 'warn', text: 'Live voice channel did not activate cleanly. Click Reconnect Voice.' });
      } else if (msg.type === 'warning') {
        setBanner({ kind: 'warn', text: msg.message || 'Voice quota warning.' });
      } else if (msg.type === 'status' && msg.message && msg.state !== 'voice_live' && msg.state !== 'stopping' && msg.code !== 'usage_reminder') {
        setBanner({ kind: 'info', text: msg.message });
      }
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
        } catch { /* ignore */ }
      }
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [voiceSessionId]);

  const isActive = Boolean(
    voiceSessionId &&
      ['starting', 'connecting_voice', 'voice_live', 'auth_required', 'stopping'].includes(sessionState),
  );
  const isCompleted = Boolean(practiceSession && voiceSessionId && !isActive);

  useEffect(() => {
    onSessionActiveChange?.(Boolean(isActive || isCompleted));
  }, [isActive, isCompleted, onSessionActiveChange]);

  useEffect(() => {
    return () => onSessionActiveChange?.(false);
  }, [onSessionActiveChange]);

  // Poll persisted PracticeSession for evaluation once voice session finishes
  useEffect(() => {
    if (!practiceSession || !isCompleted) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const fresh = await fetchPracticeSession(practiceSession.id);
        if (cancelled) return;
        setPracticeSession(fresh);
        if (fresh.feedback_status === 'ready' || fresh.feedback_status === 'failed') {
          onSessionCompleted();
          return;
        }
        timer = window.setTimeout(poll, 1500);
      } catch {
        if (!cancelled) timer = window.setTimeout(poll, 2000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [practiceSession?.id, isCompleted, onSessionCompleted]);

  const handleStartVoice = async () => {
    if (starting || isActive) return;
    setStarting(true);
    setBanner(null);
    setVoiceUnavailableWarn(false);
    setTurns([]);
    setElapsedSec(0);
    setLiveStartedAt(null);
    setPrepRemaining(0);
    setAutoLaunchAfterPrep(false);
    setTurnState('');

    try {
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
      setPracticeSession(res.session);
      setSessionState('starting');
      setVoiceSessionId(res.voice_session_id || null);
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to start voice session.' });
    } finally {
      setStarting(false);
    }
  };

  const handleStopVoice = async () => {
    if (!practiceSession || stopping) return;
    setStopping(true);
    setSessionState('stopping');
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'stop' }));
      } else {
        await stopPracticeSession(practiceSession.id);
      }
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to stop session.' });
      setStopping(false);
    }
  };

  const handleSendNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = noteInput.trim();
    if (!text || !voiceSessionId || sendingNote) return;
    setSendingNote(true);
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'note', text }));
      } else {
        await sendInterviewNote(voiceSessionId, text);
      }
      setNoteInput('');
    } catch (err: unknown) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not send note.' });
    } finally {
      setSendingNote(false);
    }
  };

  const handleRetryEval = async () => {
    if (!practiceSession) return;
    const updated = await evaluatePracticeSession(practiceSession.id, {
      checklist_notes: checklistNotes || undefined,
    });
    setPracticeSession(updated);
    onSessionCompleted();
  };

  const handleReset = () => {
    setPracticeSession(null);
    setVoiceSessionId(null);
    setSessionState('stopped');
    setTurnState('');
    setTurns([]);
    setBanner(null);
    setElapsedSec(0);
    setLiveStartedAt(null);
    setPrepRemaining(0);
    setAutoLaunchAfterPrep(false);
  };

  if (isCompleted && practiceSession) {
    return (
      <PracticeResultView
        session={practiceSession}
        audioUrl={audioUrl}
        onRetryEvaluate={() => void handleRetryEval()}
        onNewPractice={handleReset}
      />
    );
  }

  const canStart = Boolean(voiceStatus?.available && voiceStatus?.pty_supported && !starting && !isActive);
  const activeBrief = practiceSession?.brief || (!topic.trim() ? selectedBrief : null);
  const speakTarget = activity.speak_seconds || 0;
  const speakRemaining = speakTarget > 0 ? Math.max(0, speakTarget - elapsedSec) : 0;
  const speakPct = speakTarget > 0 ? Math.min(100, Math.round((elapsedSec / speakTarget) * 100)) : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
      <div className="min-w-0 space-y-4">
        {banner && (
          <Banner
            tone={banner.kind === 'error' ? 'error' : banner.kind === 'warn' ? 'warn' : 'neutral'}
            icon={banner.kind === 'error' ? <AlertCircle className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            action={
              voiceUnavailableWarn ? (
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

        {!isActive ? (
          <section className="rounded-card border border-hair bg-panel p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                {activity.title} · Voice Session
              </div>
              <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink">
                {topic.trim() || activeBrief?.title || 'Fresh scenario on start'}
              </h3>
              <p className="text-[12.5px] text-ink-3 leading-relaxed max-w-[60ch]">
                {activeBrief
                  ? 'Review the scenario brief and evaluation rubric on the right, then launch live voice when ready.'
                  : activity.description}
              </p>
            </div>

            {activity.prep_seconds && activity.prep_seconds > 0 && (
              <div className="rounded-control border border-hair bg-canvas p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Timer className="h-4 w-4 text-info" />
                  <div>
                    <div className="text-[12.5px] font-medium text-ink">
                      {prepRemaining > 0
                        ? `Prep Countdown: ${formatSec(prepRemaining)} (auto-starts mic at 00:00)`
                        : `${activity.prep_seconds}s Prep → ${formatSec(speakTarget)} Talk + Q&A`}
                    </div>
                    <div className="text-[11px] text-ink-3">
                      Outline your opening hook, 3 key points, and closing before speaking.
                    </div>
                  </div>
                </div>
                {prepRemaining > 0 ? (
                  <div className="flex items-center gap-1.5">
                    <Button variant="secondary" size="sm" onClick={() => { setPrepRemaining(0); setAutoLaunchAfterPrep(false); }}>
                      Cancel
                    </Button>
                    <Button variant="primary" size="sm" onClick={() => void handleStartVoice()}>
                      Skip to Mic
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canStart}
                    onClick={() => {
                      setPrepRemaining(activity.prep_seconds || 30);
                      setAutoLaunchAfterPrep(true);
                    }}
                  >
                    Start {activity.prep_seconds}s Prep &amp; Talk
                  </Button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                variant="primary"
                size="lg"
                loading={starting}
                disabled={!canStart}
                onClick={() => void handleStartVoice()}
              >
                <Play className="h-4 w-4" />
                <span>Start Live Voice Session</span>
              </Button>
              {mod.has_audio_replay && (
                <label className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoRecord}
                    onChange={(e) => setAutoRecord(e.target.checked)}
                    className="rounded border-hair-strong bg-card accent-ink"
                  />
                  Auto-record local audio for playback
                </label>
              )}
              {!voiceStatus?.available && (
                <span className="text-[12px] text-bad">Voice runtime unavailable — check Setup or switch to Scenario mode if supported.</span>
              )}
            </div>
          </section>
        ) : (
          <section className="rounded-card border border-hair-strong bg-panel overflow-hidden flex flex-col">
            <div
              className={`px-4 py-3 border-b border-hair flex flex-wrap items-center justify-between gap-3 ${
                sessionState === 'voice_live' ? 'bg-ok-bg' : 'bg-card'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {sessionState === 'voice_live' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-ok-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-ok">
                    <span className="h-2 w-2 rounded-full bg-ok" />
                    {turnState === 'thinking'
                      ? 'Thinking…'
                      : turnState === 'speaking'
                        ? 'Speaking'
                        : 'Listening'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-control border border-hair-strong bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-2">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {sessionState === 'connecting_voice' ? 'Connecting Audio…' : sessionState === 'stopping' ? 'Wrapping Up…' : 'Preparing Room…'}
                  </span>
                )}
                <span className="text-[13px] font-medium text-ink truncate max-w-[260px]">
                  {practiceSession?.topic || topic || 'Live practice'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {speakTarget > 0 && sessionState === 'voice_live' ? (
                  <span
                    className={`inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 font-mono text-[12px] ${
                      speakRemaining === 0
                        ? 'border-info-line bg-info-bg text-info'
                        : speakRemaining <= 30
                          ? 'border-warn-line bg-warn-bg text-warn'
                          : 'border-hair bg-canvas text-ink'
                    }`}
                  >
                    <Timer className="h-3.5 w-3.5" />
                    {speakRemaining > 0 ? `${formatSec(speakRemaining)} talk left` : `${formatSec(elapsedSec)} (Q&A)`}
                  </span>
                ) : (
                  <span className="inline-flex h-8 items-center gap-1.5 rounded-control border border-hair bg-canvas px-2.5 font-mono text-[12px] text-ink">
                    <Clock className="h-3.5 w-3.5 text-ink-3" />
                    {formatSec(elapsedSec)}
                  </span>
                )}
                <Button variant="danger" size="md" loading={stopping} onClick={() => void handleStopVoice()}>
                  {!stopping && <Square className="h-3 w-3 fill-current" />}
                  End &amp; Score
                </Button>
              </div>
            </div>

            {speakTarget > 0 && sessionState === 'voice_live' && (
              <div className="h-1 bg-canvas overflow-hidden">
                <div
                  className={`h-full w-full origin-left transition-transform duration-300 ${
                    speakRemaining === 0 ? 'bg-info' : speakRemaining <= 30 ? 'bg-warn' : 'bg-ok'
                  }`}
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, speakPct / 100))})` }}
                />
              </div>
            )}

            <div className="h-[400px] overflow-y-auto p-4 bg-canvas space-y-3">
              {turns.filter((t) => t.speaker !== 'system').length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-[12.5px] text-ink-3 space-y-2">
                  {sessionState === 'voice_live' ? (
                    <>
                      <Mic className="h-5 w-5 text-ok" />
                      <span className="text-ink-2">Microphone ready — speak naturally to begin.</span>
                    </>
                  ) : (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin text-ink-3" />
                      <span>Starting live voice coach…</span>
                    </>
                  )}
                </div>
              ) : (
                turns
                  .filter((t) => t.speaker !== 'system')
                  .flatMap((t, idx) =>
                    parsePersonaTurn(mod.id, activeBrief, t).map((parsed, subIdx) => {
                      const isCand = parsed.speaker === 'candidate';
                      return (
                        <div key={`${t.timestamp}-${idx}-${subIdx}`} className={`flex flex-col ${isCand ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`max-w-[72ch] rounded-card border px-3.5 py-2.5 ${
                              isCand
                                ? 'border-hair-strong bg-elevated text-ink'
                                : parsed.speaker === 'peer_1'
                                  ? 'border-ok-line bg-ok-bg text-ink'
                                  : parsed.speaker === 'peer_2'
                                    ? 'border-warn-line bg-warn-bg text-ink'
                                    : parsed.speaker === 'moderator'
                                      ? 'border-info-line bg-info-bg text-ink'
                                      : 'border-hair bg-panel text-ink'
                            }`}
                          >
                            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold">
                              {isCand ? <User className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                              <span>{parsed.label}</span>
                            </div>
                            <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">
                              {parsed.body}
                            </div>
                          </div>
                        </div>
                      );
                    }),
                  )
              )}
              <div ref={endRef} />
            </div>

            <form onSubmit={handleSendNote} className="border-t border-hair bg-panel px-3.5 py-2.5 flex items-center gap-2">
              <input
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                disabled={sendingNote || sessionState === 'stopping'}
                placeholder="Send a written note or summary to the session…"
                className="flex-1 h-9 px-3 rounded-control border border-hair bg-canvas text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
              />
              <Button
                type="submit"
                variant="secondary"
                size="lg"
                disabled={!noteInput.trim() || sendingNote || sessionState === 'stopping'}
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </Button>
            </form>
          </section>
        )}
      </div>

      {/* Right Rail: Scenario Brief + Rubric + Local Media Tools */}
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

        {mod.has_audio_replay && (
          <AudioSelfRecorder
            onRecordingReady={setAudioUrl}
            autoActive={autoRecord ? sessionState === 'voice_live' : undefined}
          />
        )}
        {mod.has_webcam_mirror && <WebcamMirrorPanel />}
        {mod.has_checklist && <EtiquetteChecklist onSummaryChange={setChecklistNotes} />}
      </div>
    </div>
  );
};
