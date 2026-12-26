import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { RotateCcw, TerminalSquare } from 'lucide-react';
import { buildWSURL } from './api';

interface TerminalPaneProps {
  sessionId: string;
  token: string;
  services: string[];
  running: boolean;
}

export const TerminalPane: React.FC<TerminalPaneProps> = ({ sessionId, token, services, running }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const defaultSvc = services.includes('app') ? 'app' : services[0] || 'app';
  const [service, setService] = useState(defaultSvc);
  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [reconnectTick, setReconnectTick] = useState(0);

  useEffect(() => {
    if (services.length > 0 && !services.includes(service)) {
      setService(services.includes('app') ? 'app' : services[0]);
    }
  }, [services, service]);

  useEffect(() => {
    if (!running || !hostRef.current) {
      setStatus('disconnected');
      return;
    }

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: {
        background: '#050506',
        foreground: '#f4f4f6',
        cursor: '#8ab4ff',
        selectionBackground: 'rgba(138, 180, 255, 0.25)',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(hostRef.current);
    fitAddon.fit();

    setStatus('connecting');
    const ws = new WebSocket(buildWSURL(sessionId, token, 'terminal', service));
    ws.binaryType = 'arraybuffer';

    const sendResize = () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };

    ws.onopen = () => {
      setStatus('connected');
      fitAddon.fit();
      sendResize();
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(ev.data));
      } else if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'error' && msg.data) {
            term.writeln(`\r\n\x1b[31m${msg.data}\x1b[0m`);
          }
        } catch {
          term.write(ev.data);
        }
      }
    };

    ws.onclose = () => {
      setStatus('disconnected');
      term.writeln('\r\n\x1b[90m[terminal disconnected]\x1b[0m');
    };

    ws.onerror = () => {
      setStatus('disconnected');
    };

    const dataSub = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        sendResize();
      } catch {
        // Ignore fit race while unmounting.
      }
    });
    resizeObserver.observe(hostRef.current);

    return () => {
      resizeObserver.disconnect();
      dataSub.dispose();
      ws.close();
      term.dispose();
    };
  }, [sessionId, token, running, service, reconnectTick]);

  return (
    <div className="flex flex-col h-full bg-[#050506] border-t border-hair">
      <div className="h-8 px-3 border-b border-hair bg-panel flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-[11px] font-medium text-ink-2">
          <TerminalSquare className="w-3.5 h-3.5 text-ink-3" />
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
            className={`w-1.5 h-1.5 rounded-full ${
              status === 'connected' ? 'bg-ok' : status === 'connecting' ? 'bg-warn' : 'bg-ink-4'
            }`}
          />
          <span className="font-mono text-[10.5px] text-ink-4">{status}</span>
        </div>
        {running && (
          <button
            type="button"
            onClick={() => setReconnectTick((n) => n + 1)}
            className="text-[11px] text-ink-3 hover:text-ink flex items-center gap-1"
            title="Reconnect terminal"
          >
            <RotateCcw className="w-3 h-3" />
            Reconnect
          </button>
        )}
      </div>
      <div ref={hostRef} className="flex-1 min-h-0 p-1.5 overflow-hidden" />
    </div>
  );
};
