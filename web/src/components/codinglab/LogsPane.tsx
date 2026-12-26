import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2, RefreshCw } from 'lucide-react';
import { buildWSURL, restartService } from './api';
import { useToast } from '../../ui';

interface LogsPaneProps {
  sessionId: string;
  token: string;
  services: string[];
  running: boolean;
}

const MAX_LOG_CHARS = 120_000;
const ANSI_REGEX = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

function stripAnsi(input: string): string {
  return input.replace(ANSI_REGEX, '');
}

export const LogsPane: React.FC<LogsPaneProps> = ({ sessionId, token, services, running }) => {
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
      await restartService(sessionId, token, service);
      push(`Restarted ${service}`, 'success');
      setReconnectTick((n) => n + 1);
    } catch (err) {
      push(err instanceof Error ? err.message : `Failed to restart ${service}`, 'error');
    } finally {
      setRestarting(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#050506] min-h-0">
      <div className="h-8 px-2.5 border-b border-hair bg-panel flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-[11px] text-ink-2 min-w-0">
          {services.length > 1 ? (
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="bg-card border border-hair rounded px-1.5 py-0.5 font-mono text-[10.5px] text-ink"
            >
              {services.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          ) : (
            <span className="font-mono text-[10.5px] text-ink">{service}</span>
          )}
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              status === 'connected' ? 'bg-ok' : status === 'connecting' ? 'bg-warn' : 'bg-ink-4'
            }`}
          />
          <span className="font-mono text-[10.5px] text-ink-4">{status}</span>
        </div>

        <div className="flex items-center gap-2 text-[11px] shrink-0">
          <label className="flex items-center gap-1 text-ink-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="accent-accent"
            />
            Auto-scroll
          </label>
          <button
            type="button"
            onClick={() => setText('')}
            className="text-ink-3 hover:text-ink flex items-center gap-1"
            title="Clear logs"
          >
            <Trash2 className="w-3 h-3" />
            Clear
          </button>
          <button
            type="button"
            disabled={restarting || !running}
            onClick={() => void handleRestart()}
            className="text-ink-3 hover:text-ink flex items-center gap-1 disabled:opacity-50"
            title="Restart service"
          >
            <RefreshCw className={`w-3 h-3 ${restarting ? 'animate-spin' : ''}`} />
            Restart
          </button>
          <button
            type="button"
            onClick={() => setReconnectTick((n) => n + 1)}
            className="text-ink-3 hover:text-ink flex items-center gap-1"
            title="Reconnect logs stream"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>
      </div>

      <pre className="flex-1 min-h-0 overflow-auto p-2.5 font-mono text-[11.5px] leading-relaxed text-ink-2 whitespace-pre-wrap break-words">
        {text || (running ? `Waiting for logs from ${service}… (console.log output appears here)` : 'Start the session to stream server logs.')}
        <div ref={endRef} />
      </pre>
    </div>
  );
};
