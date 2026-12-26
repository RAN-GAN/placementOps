import React, { useState } from 'react';
import { ExternalLink, RefreshCw, Globe } from 'lucide-react';

interface PreviewPaneProps {
  previewUrls: Record<string, string>;
  running: boolean;
}

export const PreviewPane: React.FC<PreviewPaneProps> = ({ previewUrls, running }) => {
  const services = Object.keys(previewUrls);
  const [selectedService, setSelectedService] = useState(services[0] || '');
  const [reloadTick, setReloadTick] = useState(0);

  const activeService = selectedService && previewUrls[selectedService] ? selectedService : services[0] || '';
  const url = activeService ? previewUrls[activeService] : '';

  return (
    <div className="flex flex-col h-full bg-panel min-h-0">
      <div className="h-9 px-2.5 border-b border-hair flex items-center gap-2 shrink-0">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${running && url ? 'bg-ok' : 'bg-ink-4'}`} />
        {services.length > 1 ? (
          <select
            value={activeService}
            onChange={(e) => setSelectedService(e.target.value)}
            className="bg-card border border-hair rounded px-1.5 py-0.5 text-[11px] font-mono text-ink"
          >
            {services.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        ) : (
          <span className="text-[11px] font-mono text-ink-2 truncate">{activeService || 'Preview'}</span>
        )}
        <div className="flex-1 min-w-0 font-mono text-[10.5px] text-ink-4 truncate">
          {url || 'No preview exposed'}
        </div>
        {url && (
          <>
            <button
              type="button"
              title="Reload preview"
              onClick={() => setReloadTick((n) => n + 1)}
              className="p-1 rounded hover:bg-card-hover text-ink-3 hover:text-ink"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              title="Open in new tab"
              className="p-1 rounded hover:bg-card-hover text-ink-3 hover:text-ink"
            >
              <ExternalLink className="w-3 h-3" />
            </a>
          </>
        )}
      </div>

      {running && url ? (
        <iframe
          key={`${url}-${reloadTick}`}
          src={url}
          title={`Preview ${activeService}`}
          className="flex-1 w-full border-0 bg-white"
        />
      ) : (
        <div className="flex-1 grid place-items-center text-ink-4 text-[12px] p-4 text-center">
          <div>
            <Globe className="w-7 h-7 mx-auto mb-2 opacity-40" />
            <div>{running ? 'This challenge exposes no preview URL.' : 'Start the session to view the live preview.'}</div>
          </div>
        </div>
      )}
    </div>
  );
};
