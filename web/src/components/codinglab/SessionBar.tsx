import React, { useEffect, useState } from 'react';
import { Clock, Send, Square, Code2, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Button } from '../../ui';
import { CodingSession } from './api';

interface SessionBarProps {
  session: CodingSession;
  submitting: boolean;
  stopping: boolean;
  explorerOpen?: boolean;
  onToggleExplorer?: () => void;
  onSubmit: () => void;
  onStop: () => void;
}

function formatRemaining(expiresAt?: string): { text: string; urgent: boolean } {
  if (!expiresAt) return { text: '--:--', urgent: false };
  const diff = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return { text, urgent: diff > 0 && diff <= 300 };
}

export const SessionBar: React.FC<SessionBarProps> = ({
  session,
  submitting,
  stopping,
  explorerOpen = true,
  onToggleExplorer,
  onSubmit,
  onStop,
}) => {
  const [rem, setRem] = useState(() => formatRemaining(session.expires_at));

  useEffect(() => {
    setRem(formatRemaining(session.expires_at));
    if (session.state !== 'RUNNING') return;
    const id = window.setInterval(() => {
      setRem(formatRemaining(session.expires_at));
    }, 1000);
    return () => window.clearInterval(id);
  }, [session.expires_at, session.state]);

  return (
    <header className="h-[46px] px-3 border-b border-hair bg-panel flex items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        {onToggleExplorer && (
          <button
            type="button"
            onClick={onToggleExplorer}
            title={explorerOpen ? 'Collapse file explorer' : 'Expand file explorer'}
            aria-label={explorerOpen ? 'Collapse file explorer' : 'Expand file explorer'}
            className="h-7 w-7 rounded-control grid place-items-center text-ink-3 hover:text-ink hover:bg-card-hover transition-colors shrink-0"
          >
            {explorerOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
          </button>
        )}
        <Code2 className="w-4 h-4 text-accent shrink-0" />
        <span className="text-[13px] font-semibold text-ink truncate">{session.challenge_title}</span>
        <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded border border-hair bg-card text-ink-3 shrink-0">
          v{session.challenge_version}
        </span>
        <span
          className={`font-mono text-[10.5px] px-1.5 py-0.5 rounded border shrink-0 ${
            session.state === 'RUNNING'
              ? 'border-ok-line bg-ok-bg text-ok'
              : session.state === 'SUBMITTED'
                ? 'border-info-line bg-info-bg text-info'
                : 'border-hair bg-card text-ink-3'
          }`}
        >
          {session.state}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {session.state === 'RUNNING' && (
          <div
            className={`flex items-center gap-1.5 px-2 py-1 rounded border font-mono text-[11.5px] ${
              rem.urgent
                ? 'border-warn-line bg-warn-bg text-warn'
                : 'border-hair bg-card text-ink-2'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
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
