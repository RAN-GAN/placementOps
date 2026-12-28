import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2, RefreshCw } from 'lucide-react';
import { CodingSession, buildWSURL, restartService } from './api';
import { useToast } from '../../ui';

interface LogsPaneProps {
  sessionId: string;
  token: string;
  services: string[];
  running: boolean;
  onServiceRestarted?: (updated?: CodingSession) => void;
}

const MAX_LOG_CHARS = 120_000;
const ANSI_REGEX = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

function stripAnsi(input: string): string {
  return input.replace(ANSI_REGEX, '');
}

export const LogsPane: React.FC<LogsPaneProps> = ({
  sessionId,
  token,
  services,
  running,
  onServiceRestarted,
}) => {
  const { push } = useToast();
  const defaultSvc = services.includes('app') ? 'app' : services[0] || 'app';
  const [service, setService] = useState(defaultSvc);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [restarting, setRestarting] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [reconnectTick, setReconnectTick] = useState(0);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (services.length > 0 && !services.includes(service)) {
      setService(services.includes('app') ? 'app' : services[0]);
    }
  }, [services, service]);

  useEffect(() => {
    if (!running || !service) {
      setStatus('disconnected');
      return;
    }
    setText('');
    setStatus('connecting');
    const ws = new WebSocket(buildWSURL(sessionId, token, 'logs', service));

    ws.onopen = () => setStatus('connected');
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === 'log' && typeof msg.data === 'string') {
          const clean = stripAnsi(msg.data);
          setText((prev) => {
            const next = prev + clean;
            return next.length > MAX_LOG_CHARS ? next.slice(next.length - MAX_LOG_CHARS) : next;
          });
        } else if (msg.type === 'error' && msg.data) {
          setText((prev) => prev + `\n[error] ${msg.data}\n`);
        }
      } catch {
        // Ignore malformed frames.
      }
    };
    ws.onclose = () => setStatus('disconnected');
    ws.onerror = () => setStatus('disconnected');

    return () => {
      ws.close();
    };
  }, [sessionId, token, running, service, reconnectTick]);

  useEffect(() => {
    if (autoScroll) {
      endRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [text, autoScroll]);

  const handleRestart = async () => {
    setRestarting(true);
    try {
      const res = await restartService(sessionId, token, service);
      onServiceRestarted?.(res.session);
      push(`Restarted ${service}`, 'success');
      setReconnectTick((n) => n + 1);
    } catch (err) {
      push(err instanceof Error ? err.message : `Failed to restart ${service}`, 'error');
    } finally {
      setRestarting(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-editor min-h-0">
      <div className="h-8 px-3 border-b border-hair bg-panel/60 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-[11px] text-ink-2 min-w-0">
          {services.length > 1 ? (
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="bg-card border border-hair rounded-control px-1.5 py-0.5 font-mono text-[10.5px] text-ink"
            >
              {services.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          ) : (
            <span className="font-mono text-[11px] text-ink-2">{service}</span>
          )}
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              status === 'connected' ? 'bg-ok' : status === 'connecting' ? 'bg-warn' : 'bg-ink-4'
            }`}
          />
          <span className="font-mono text-[10.5px] text-ink-4 capitalize">{status}</span>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] shrink-0">
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={`h-5 px-2 rounded-control border text-[10.5px] font-medium transition-colors ${
              autoScroll
                ? 'border-hair-strong bg-elevated text-ink'
                : 'border-hair bg-transparent text-ink-4 hover:text-ink-2'
            }`}
          >
            Follow
          </button>
          <button
            type="button"
            onClick={() => setText('')}
            className="h-6 w-6 rounded-control grid place-items-center text-ink-3 hover:text-ink hover:bg-card transition-colors"
            title="Clear logs"
          >
            <Trash2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            disabled={restarting || !running}
            onClick={() => void handleRestart()}
            className="h-6 px-2 rounded-control border border-hair bg-card hover:bg-card-hover text-ink-2 hover:text-ink inline-flex items-center gap-1 disabled:opacity-50 transition-colors"
            title="Restart service"
          >
            <RefreshCw className={`w-3 h-3 ${restarting ? 'animate-spin' : ''}`} />
            Restart
          </button>
          <button
            type="button"
            onClick={() => setReconnectTick((n) => n + 1)}
            className="h-6 w-6 rounded-control grid place-items-center text-ink-3 hover:text-ink hover:bg-card transition-colors"
            title="Reconnect logs stream"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>
      </div>

      <pre className="flex-1 min-h-0 overflow-auto px-3.5 py-2.5 font-mono text-[11.5px] leading-[1.6] text-ink-2 whitespace-pre-wrap break-words">
        {text || (running ? `Waiting for logs from ${service}…` : 'Start the session to stream server logs.')}
        <div ref={endRef} />
      </pre>
    </div>
  );
};
