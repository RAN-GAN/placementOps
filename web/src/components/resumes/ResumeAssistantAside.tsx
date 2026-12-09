import React, { useEffect, useRef, useState } from 'react';
import {
  Placement,
  ResumeAssistantMessage,
  ResumeRecord,
} from '../../types';
import {
  markResumeAssistantApplied,
  streamResumeAssistant,
} from '../../lib/api';
import {
  Sparkles, Send, Check, RotateCcw, X, Loader2, Square, FileCode2,
} from 'lucide-react';

interface Props {
  resume: ResumeRecord;
  currentSource: string;
  messages: ResumeAssistantMessage[];
  targetPlacement?: Placement | null;
  onMessagesChange: (next: ResumeAssistantMessage[]) => void;
  onApplyProposedSource: (proposedSource: string, msgId: number) => void;
  canRevert: boolean;
  onRevertLastApply: () => void;
  onClose?: () => void;
}

export const ResumeAssistantAside: React.FC<Props> = ({
  resume,
  currentSource,
  messages,
  targetPlacement,
  onMessagesChange,
  onApplyProposedSource,
  canRevert,
  onRevertLastApply,
  onClose,
}) => {
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [streamError, setStreamError] = useState('');
  const [discardedIds, setDiscardedIds] = useState<Record<number, boolean>>({});
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  useEffect(() => {
    setDiscardedIds({});
    setStreamError('');
    setStatusText('');
  }, [resume.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const quickChips = [
    'Fit cleanly on 1 page',
    'Strengthen action verbs & metrics',
    targetPlacement
      ? `Tailor bullets for ${targetPlacement.company_name} (${targetPlacement.role})`
      : 'Emphasize backend & systems projects',
  ];

  const handleSend = async (customPrompt?: string) => {
    const text = (customPrompt ?? prompt).trim();
    if (!text || streaming) return;

    if (!customPrompt) setPrompt('');
    setStreamError('');
    setStatusText('Connecting to Pops…');
    setStreaming(true);

    const optimisticUser: ResumeAssistantMessage = {
      id: -Date.now(),
      resume_id: resume.id,
      role: 'user',
      content: text,
      proposed_source: '',
      applied: false,
      created_at: new Date().toISOString(),
    };
    onMessagesChange([...messagesRef.current, optimisticUser]);

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      await streamResumeAssistant(
        resume.id,
        { prompt: text, source_content: currentSource },
        {
          signal: ac.signal,
          onEvent: (event, data) => {
            if (event === 'status' && data?.message) {
              setStatusText(String(data.message));
            } else if (event === 'tool' && data?.name) {
              setStatusText(`Running ${String(data.name)}…`);
            } else if (event === 'text' && data?.text) {
              setStatusText('Drafting Typst edits…');
            } else if (event === 'proposal' && data?.message) {
              const savedMsg = data.message as ResumeAssistantMessage;
              onMessagesChange([...messagesRef.current, savedMsg]);
            } else if (event === 'error' && data?.message) {
              setStreamError(String(data.message));
            } else if (event === 'done' && data?.status === 'error' && data?.error) {
              setStreamError(String(data.error));
            }
          },
        },
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setStreamError(err?.message || 'Failed to reach Pops assistant.');
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setStatusText('');
    }
  };

  const handleApply = async (msg: ResumeAssistantMessage) => {
    if (!msg.proposed_source) return;
    onApplyProposedSource(msg.proposed_source, msg.id);
    onMessagesChange(
      messagesRef.current.map((m) => (m.id === msg.id ? { ...m, applied: true } : m)),
    );
    if (msg.id > 0) {
      try {
        await markResumeAssistantApplied(resume.id, msg.id);
      } catch {
        // Non-blocking: editor state is already updated.
      }
    }
  };

  return (
    <aside className="flex h-full w-full flex-col border-l border-hair bg-panel">
      <div className="flex h-10 flex-none items-center justify-between border-b border-hair px-3">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <Sparkles className="h-3.5 w-3.5 text-ink-2" />
          <span>Resume Assistant</span>
        </div>
        <div className="flex items-center gap-1.5">
          {canRevert && (
            <button
              type="button"
              onClick={onRevertLastApply}
              title="Revert last applied edit"
              className="inline-flex h-6 items-center gap-1 rounded-control border border-hair px-2 text-[11px] text-ink-2 hover:border-hair-strong hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Revert
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Hide assistant"
              className="grid h-6 w-6 place-items-center rounded-control text-ink-3 hover:bg-card-hover hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {targetPlacement && (
        <div className="flex-none border-b border-hair bg-card px-3 py-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-ink">
              {targetPlacement.company_name} — {targetPlacement.role}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-ok">
              {targetPlacement.match_score}% fit
            </span>
          </div>
          {targetPlacement.matching_skills?.length > 0 && (
            <div className="mt-1 truncate text-[10px] text-ink-3">
              <span className="text-ok">Match:</span>{' '}
              {targetPlacement.matching_skills.slice(0, 6).join(', ')}
            </div>
          )}
          {targetPlacement.missing_skills?.length > 0 && (
            <div className="mt-0.5 truncate text-[10px] text-ink-4">
              <span className="text-warn">Gaps:</span>{' '}
              {targetPlacement.missing_skills.slice(0, 4).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Quick Prompt Chips */}
      <div className="flex-none border-b border-hair px-3 py-2">
        <div className="flex flex-wrap gap-1.5">
          {quickChips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={streaming}
              onClick={() => void handleSend(chip)}
              className="rounded-control border border-hair bg-card px-2 py-1 text-left text-[11px] text-ink-2 transition-colors hover:border-hair-strong hover:bg-card-hover hover:text-white disabled:opacity-40"
            >
              {chip}
            </button>
          ))}
        </div>
      </div>

      {/* Chat History */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && !streaming && (
          <div className="rounded-card border border-hair bg-card p-3 text-[12px] leading-relaxed text-ink-3">
            Ask <span className="font-medium text-ink-2">Pops</span> to tighten spacing to 1 page,
            reorder projects, or rewrite bullets using your real projects from{' '}
            <span className="font-mono text-ink-2">profile.json</span> and{' '}
            <span className="font-mono text-ink-2">cv.md</span>. Proposals stay staged until you
            click <span className="text-ink">Apply</span>.
          </div>
        )}

        {messages.map((m) => {
          const isUser = m.role === 'user';
          const hasProposal = !isUser && Boolean(m.proposed_source?.trim()) && !discardedIds[m.id];

          return (
            <div key={m.id} className={`space-y-1.5 ${isUser ? 'text-right' : ''}`}>
              <div
                className={`inline-block max-w-full rounded-card border px-2.5 py-2 text-left text-[12px] leading-relaxed ${
                  isUser
                    ? 'border-hair-strong bg-[#141416] text-ink'
                    : 'border-hair bg-card text-ink-2'
                }`}
              >
                <div className="whitespace-pre-wrap break-words">{m.content}</div>
              </div>

              {hasProposal && (
                <div className="rounded-card border border-hair-strong bg-[#0d0d10] p-2.5 text-left">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
                      <FileCode2 className="h-3.5 w-3.5 text-info" />
                      <span>Proposed Typst Update</span>
                    </div>
                    <span className="font-mono text-[10px] text-ink-4">
                      {m.proposed_source.split('\n').length} lines
                    </span>
                  </div>

                  <div className="mt-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleApply(m)}
                      className={`inline-flex h-7 items-center gap-1 rounded-control px-2.5 text-[11px] font-semibold transition-colors ${
                        m.applied
                          ? 'border border-ok/30 bg-[#0a1a14] text-ok'
                          : 'bg-[#ededed] text-black hover:bg-white'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      {m.applied ? 'Re-apply to Editor' : 'Apply to Editor'}
                    </button>
                    {!m.applied && (
                      <button
                        type="button"
                        onClick={() => setDiscardedIds((prev) => ({ ...prev, [m.id]: true }))}
                        className="inline-flex h-7 items-center gap-1 rounded-control border border-hair px-2 text-[11px] text-ink-3 hover:border-hair-strong hover:text-ink"
                      >
                        Discard
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {streaming && (
          <div className="flex items-center gap-2 rounded-card border border-hair bg-card px-2.5 py-2 text-[11px] text-ink-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-2" />
            <span className="truncate">{statusText || 'Working…'}</span>
          </div>
        )}

        {streamError && (
          <div className="rounded-card border border-[#3b1d1d] bg-[#170d0d] px-2.5 py-2 text-[11px] text-bad">
            {streamError}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="flex-none border-t border-hair bg-canvas p-2.5"
      >
        <div className="flex items-end gap-1.5">
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Ask Pops to edit this resume…"
            className="min-h-[54px] flex-1 resize-none rounded-control border border-hair bg-card px-2.5 py-1.5 text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              title="Stop"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-control border border-hair-strong bg-card text-bad hover:bg-card-hover"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!prompt.trim()}
              title="Send"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-[#ededed] text-black hover:bg-white disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </form>
    </aside>
  );
};
