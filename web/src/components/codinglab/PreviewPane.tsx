import React, { useState } from 'react';
import { ExternalLink, RefreshCw, Globe } from 'lucide-react';

interface PreviewPaneProps {
  previewUrls: Record<string, string>;
  running: boolean;
  reloadSignal?: number;
}

export const PreviewPane: React.FC<PreviewPaneProps> = ({ previewUrls, running, reloadSignal = 0 }) => {
  const services = Object.keys(previewUrls);
  const [selectedService, setSelectedService] = useState(services[0] || '');
  const [reloadTick, setReloadTick] = useState(0);

  const activeService = selectedService && previewUrls[selectedService] ? selectedService : services[0] || '';
  const url = activeService ? previewUrls[activeService] : '';

  return (
    <div className="flex flex-col h-full bg-panel min-h-0">
      <div className="h-9 px-2.5 border-b border-hair flex items-center gap-2 shrink-0">
        {services.length > 1 && (
          <select
            value={activeService}
            onChange={(e) => setSelectedService(e.target.value)}
            className="h-6 bg-card border border-hair rounded-control px-1.5 text-[11px] font-mono text-ink shrink-0"
          >
            {services.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        )}

        <div className="flex-1 min-w-0 h-6 px-2 rounded-control border border-hair bg-canvas flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              running && url ? 'bg-ok' : 'bg-ink-4'
            }`}
          />
          <span className="font-mono text-[10.5px] text-ink-3 truncate">
            {url || 'No preview exposed'}
          </span>
        </div>

        {url && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              title="Reload preview"
              onClick={() => setReloadTick((n) => n + 1)}
              className="h-6 w-6 rounded-control grid place-items-center hover:bg-card-hover text-ink-3 hover:text-ink transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              title="Open in new tab"
              className="h-6 w-6 rounded-control grid place-items-center hover:bg-card-hover text-ink-3 hover:text-ink transition-colors"
            >
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        )}
      </div>

      {running && url ? (
        <iframe
          key={`${url}-${reloadTick}-${reloadSignal}`}
          src={url}
          title={`Preview ${activeService}`}
          className="flex-1 w-full border-0 bg-white"
        />
      ) : (
        <div className="flex-1 grid place-items-center text-ink-4 p-6 text-center">
          <div className="space-y-2">
            <Globe className="w-6 h-6 mx-auto opacity-40" />
            <div className="text-[12px] text-ink-4">
              {running ? 'This challenge exposes no preview URL.' : 'Start the session to view the live preview.'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
