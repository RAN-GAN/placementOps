import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, ShieldAlert, Loader2 } from 'lucide-react';
import { Button, useToast } from '../../ui';
import { AssistantMessage, fetchAssistantHistory, sendAssistantMessage } from './api';

interface AssistantPaneProps {
  sessionId: string;
  token: string;
  activeFile: string | null;
}

const STARTER_PROMPTS = [
  "I'm stuck — where should I look first?",
  'Give me a subtle hint on the failing tests.',
  'What edge case should I double-check here?',
];

export const AssistantPane: React.FC<AssistantPaneProps> = ({ sessionId, token, activeFile }) => {
  const { push } = useToast();
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchAssistantHistory(sessionId, token)
      .then((list) => {
        if (!cancelled) setMessages(list);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, token]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleSend = async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text || sending) return;
    if (raw === undefined) setInput('');

    const optimistic: AssistantMessage = {
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setSending(true);
    try {
      const res = await sendAssistantMessage(sessionId, token, text, activeFile);
      setMessages((prev) => {
        const withoutOptimistic = prev.slice(0, -1);
        return [...withoutOptimistic, res.user_message, res.reply];
      });
    } catch (err) {
      setMessages((prev) => prev.slice(0, -1));
      if (raw === undefined) setInput(text);
      push(err instanceof Error ? err.message : 'Coach is unavailable right now', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-panel min-h-0">
      {/* Hint-only guardrail banner */}
      <div className="px-3 py-2 border-b border-hair bg-card flex items-start gap-2 shrink-0">
        <ShieldAlert className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
        <div className="text-[11px] text-ink-3 leading-snug">
          <span className="text-ink-2 font-medium">Hint-only coach.</span>{' '}
          Guides you with questions and nudges — won&apos;t edit code or reveal answers.
        </div>
      </div>

      {/* Chat body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {loading ? (
          <div className="text-[11.5px] text-ink-4 py-4 text-center">Loading coach…</div>
        ) : messages.length === 0 ? (
          <div className="space-y-3 py-2">
            <div className="text-center space-y-1">
              <Sparkles className="w-5 h-5 mx-auto text-accent/80" />
              <div className="text-[12px] text-ink-2 font-medium">Need a nudge?</div>
              <div className="text-[11px] text-ink-4">
                {activeFile ? (
                  <>Watching <span className="font-mono text-ink-3">{activeFile}</span> and your latest test run.</>
                ) : (
                  'Open a file or run tests, then ask where to look.'
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSend(prompt)}
                  className="w-full text-left px-2.5 py-1.5 rounded border border-hair bg-card hover:bg-card-hover hover:border-hair-strong text-[11.5px] text-ink-2 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, i) => (
            <div
              key={`${msg.created_at}-${i}`}
              className={`rounded-card px-2.5 py-2 text-[12px] leading-relaxed whitespace-pre-wrap break-words ${
                msg.role === 'user'
                  ? 'ml-6 bg-info-bg border border-info-line text-ink'
                  : 'mr-4 bg-card border border-hair text-ink-2'
              }`}
            >
              {msg.role === 'assistant' && (
                <div className="flex items-center gap-1 text-[10px] font-mono uppercase tracking-[0.06em] text-accent mb-1">
                  <Sparkles className="w-2.5 h-2.5" />
                  Coach
                </div>
              )}
              {msg.content}
            </div>
          ))
        )}

        {sending && (
          <div className="mr-4 rounded-card px-2.5 py-2 bg-card border border-hair text-[11.5px] text-ink-3 flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin text-accent" />
            Thinking of a hint…
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="p-2.5 border-t border-hair bg-panel shrink-0 space-y-1.5"
      >
        <textarea
          rows={2}
          value={input}
          disabled={sending}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder="Ask for a nudge… (Enter to send)"
          className="w-full resize-none rounded border border-hair bg-canvas px-2.5 py-1.5 text-[12px] text-ink placeholder:text-ink-4 focus:outline-none focus:border-accent"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] text-ink-4 truncate">
            {activeFile ? `Context: ${activeFile.split('/').pop()}` : 'Context: tests'}
          </span>
          <Button
            type="submit"
            variant="primary"
            size="xs"
            loading={sending}
            disabled={!input.trim() || sending}
          >
            <Send className="w-3 h-3" />
            Ask
          </Button>
        </div>
      </form>
    </div>
  );
};
