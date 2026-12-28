import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Send,
  Square,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
} from 'lucide-react';
import { Button } from '../../ui';
import { CodingSession } from './api';

interface SessionBarProps {
  session: CodingSession;
  submitting: boolean;
  stopping: boolean;
  explorerOpen?: boolean;
  onToggleExplorer?: () => void;
  onQuickOpen?: () => void;
  onExpire?: () => void;
  onSubmit: () => void;
  onStop: () => void;
}

function formatRemaining(expiresAt?: string): { text: string; urgent: boolean; expired: boolean; diff: number } {
  if (!expiresAt) return { text: '--:--', urgent: false, expired: false, diff: -1 };
  const diff = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return { text, urgent: diff > 0 && diff <= 300, expired: diff === 0, diff };
}

export const SessionBar: React.FC<SessionBarProps> = ({
  session,
  submitting,
  stopping,
  explorerOpen = true,
  onToggleExplorer,
  onQuickOpen,
  onExpire,
  onSubmit,
  onStop,
}) => {
  const [rem, setRem] = useState(() => formatRemaining(session.expires_at));
  const firedExpireKeyRef = useRef<string | null>(null);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    const expireKey = `${session.id}:${session.expires_at || ''}`;
    const tick = () => {
      const next = formatRemaining(session.expires_at);
      setRem(next);
      if (
        session.state === 'RUNNING' &&
        session.expires_at &&
        next.expired &&
        firedExpireKeyRef.current !== expireKey
      ) {
        firedExpireKeyRef.current = expireKey;
        onExpireRef.current?.();
      }
    };
    tick();
    if (session.state !== 'RUNNING') return;
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [session.id, session.expires_at, session.state]);

  return (
    <header className="h-[44px] px-3 border-b border-hair bg-panel flex items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-2 min-w-0 flex-1">
        {onToggleExplorer && (
          <button
            type="button"
            onClick={onToggleExplorer}
            title={explorerOpen ? 'Hide files (⌘B)' : 'Show files (⌘B)'}
            aria-label={explorerOpen ? 'Hide files' : 'Show files'}
            className="h-7 w-7 rounded-control grid place-items-center text-ink-3 hover:text-ink hover:bg-card-hover transition-colors shrink-0"
          >
            {explorerOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
          </button>
        )}
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            session.state === 'RUNNING' ? 'bg-ok' : 'bg-ink-4'
          }`}
        />
        <span className="text-[13px] font-semibold text-ink truncate">
          {session.challenge_title}
        </span>
        <span className="font-mono text-[10.5px] text-ink-4 shrink-0 hidden sm:inline">
          v{session.challenge_version}
        </span>
      </div>

      {onQuickOpen && (
        <button
          type="button"
          onClick={onQuickOpen}
          className="hidden lg:flex items-center justify-between gap-2 h-7 px-2.5 rounded-control border border-hair bg-canvas hover:border-hair-strong text-[11.5px] text-ink-4 hover:text-ink-2 transition-colors w-48 shrink-0"
        >
          <span className="flex items-center gap-1.5">
            <Search className="w-3 h-3" />
            Quick open…
          </span>
          <kbd className="font-mono text-[10px] text-ink-4">⌘P</kbd>
        </button>
      )}

      <div className="flex items-center gap-2 shrink-0 justify-end flex-1 sm:flex-initial">
        {session.state === 'RUNNING' && (
          <div
            className={`h-6 flex items-center gap-1.5 px-2 rounded-control border font-mono text-[11.5px] tabular-nums ${
              rem.expired
                ? 'border-bad-line bg-bad-bg text-bad animate-pulse'
                : rem.urgent
                  ? 'border-warn-line bg-warn-bg text-warn'
                  : 'border-hair bg-card text-ink-2'
            }`}
          >
            <Clock className="w-3 h-3" />
            <span>{rem.text}</span>
          </div>
        )}
        <Button
          variant="ghost"
          size="xs"
          loading={stopping}
          disabled={stopping || submitting}
          onClick={onStop}
        >
          <Square className="w-3 h-3" />
          Stop
        </Button>
        <Button
          variant="primary"
          size="xs"
          loading={submitting}
          disabled={submitting || stopping || session.state !== 'RUNNING'}
          onClick={onSubmit}
        >
          <Send className="w-3 h-3" />
          Submit
        </Button>
      </div>
    </header>
  );
};
