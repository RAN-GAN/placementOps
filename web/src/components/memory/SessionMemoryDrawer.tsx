import React, { useCallback, useEffect, useState } from 'react';
import { Brain, Check, ChevronDown, ChevronUp, Pin, Plus } from 'lucide-react';
import { MemoryCategory, SessionMemorySnapshot } from '../../types';
import {
  fetchInterviewSessionMemory,
  fetchPracticeSessionMemory,
  pinInterviewSessionMemory,
  pinPracticeSessionMemory,
} from '../../lib/api';
import { Button } from '../../ui';

interface SessionMemoryDrawerProps {
  sessionKind: 'interview' | 'practice';
  sessionId: string;
  isLiveVoice?: boolean;
  onMemorySaved?: () => void;
}

export const SessionMemoryDrawer: React.FC<SessionMemoryDrawerProps> = ({
  sessionKind,
  sessionId,
  isLiveVoice = false,
  onMemorySaved,
}) => {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<SessionMemorySnapshot | null>(null);
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('project');
  const [remindAgent, setRemindAgent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');

  const loadSnapshot = useCallback(async () => {
    if (!sessionId) return;
    try {
      const data =
        sessionKind === 'interview'
          ? await fetchInterviewSessionMemory(sessionId)
          : await fetchPracticeSessionMemory(sessionId);
      setSnapshot(data);
    } catch {
      // Ignore transient poll errors during session setup.
    }
  }, [sessionId, sessionKind]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handlePin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedText = text.trim();
    const cleanedSubj = subject.trim();
    if ((!cleanedText && !cleanedSubj) || saving) return;

    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      const payload = {
        category,
        subject: cleanedSubj || undefined,
        text: cleanedText || cleanedSubj,
        pinned: true,
        remind_agent: remindAgent,
      };
      if (sessionKind === 'interview') {
        await pinInterviewSessionMemory(sessionId, payload);
      } else {
        await pinPracticeSessionMemory(sessionId, payload);
      }
      setSubject('');
      setText('');
      setSavedNotice(remindAgent ? 'Saved & anchored to interviewer' : 'Saved to session memory');
      await loadSnapshot();
      onMemorySaved?.();
      window.setTimeout(() => setSavedNotice(''), 2500);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save memory.');
    } finally {
      setSaving(false);
    }
  };

  const learnedCount = snapshot?.learned_memories?.length ?? 0;
  const pinnedCount = snapshot?.pinned_facts?.length ?? 0;

  return (
    <section className="flex-none rounded-card border border-hair bg-panel overflow-hidden">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadSnapshot();
        }}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-card-hover transition-colors"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Brain className="h-3.5 w-3.5 text-ok shrink-0" />
          <span className="text-[12px] font-medium text-ink">Session Working Memory</span>
          <span className="rounded-control border border-hair bg-canvas px-1.5 py-px font-mono text-[10.5px] text-ink-3">
            {learnedCount} loaded · {pinnedCount} pinned now
          </span>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-[11px] text-ok">
              <Check className="h-3 w-3" />
              {savedNotice}
            </span>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] text-ink-3 shrink-0">
          {open ? 'Hide' : 'Pin / View'}
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>

      {open && (
        <div className="border-t border-hair bg-canvas/70 p-3.5 space-y-3">
          <form onSubmit={handlePin} className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-[130px_180px_minmax(0,1fr)] gap-2">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MemoryCategory)}
                className="h-8 px-2 rounded-control border border-hair bg-panel text-[11.5px] text-ink outline-none focus:border-hair-strong"
              >
                <option value="project">Project</option>
                <option value="experience">Experience</option>
                <option value="story">Story</option>
                <option value="technical_claim">Tech Claim</option>
                <option value="fact">Fact</option>
              </select>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Project / Topic name"
                className="h-8 px-2.5 rounded-control border border-hair bg-panel text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
              />
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Key detail to remember (e.g., Redis Lua scripts at 10k RPS, fixed hot-key skew)…"
                className="h-8 px-2.5 rounded-control border border-hair bg-panel text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-[11.5px] text-ink-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={remindAgent}
                  onChange={(e) => setRemindAgent(e.target.checked)}
                  className="rounded border-hair-strong bg-card accent-ink"
                />
                <span>
                  {isLiveVoice
                    ? 'Also send live anchor to interviewer right now (prompts an immediate follow-up)'
                    : 'Also insert anchor turn into current session'}
                </span>
              </label>

              <Button type="submit" variant="secondary" size="sm" loading={saving} disabled={!text.trim() && !subject.trim()}>
                <Plus className="h-3 w-3" />
                Save to Memory
              </Button>
            </div>
            {error && <div className="text-[11.5px] text-bad">{error}</div>}
          </form>

          {pinnedCount > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">
                Pinned During This Session
              </div>
              <div className="flex flex-wrap gap-1.5">
                {snapshot?.pinned_facts.map((fact, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded-control border border-ok-line bg-ok-bg px-2 py-0.5 text-[11px] text-ink"
                  >
                    <Pin className="h-2.5 w-2.5 text-ok shrink-0" />
                    <span className="truncate max-w-[320px]">{fact}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {learnedCount > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">
                Active Prior Memories &amp; Follow-Up Targets
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
                {snapshot?.learned_memories.slice(0, 6).map((m) => (
                  <div key={m.id} className="rounded-control border border-hair bg-panel px-2.5 py-2 text-[11.5px]">
                    <div className="font-semibold text-ink truncate">{m.subject}</div>
                    {m.summary && <div className="text-ink-3 line-clamp-2 mt-0.5">{m.summary}</div>}
                    {m.follow_ups?.length > 0 && (
                      <div className="text-[11px] text-ok mt-1 truncate">
                        Next: {m.follow_ups[0]}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
