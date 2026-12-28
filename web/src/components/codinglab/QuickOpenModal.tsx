import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, Search, CornerDownLeft } from 'lucide-react';
import { Modal } from '../../ui';
import { getFileAccentClass } from './labUtils';

interface QuickOpenModalProps {
  open: boolean;
  files: string[];
  onClose: () => void;
  onSelect: (filePath: string) => void;
}

export const QuickOpenModal: React.FC<QuickOpenModalProps> = ({
  open,
  files,
  onClose,
  onSelect,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files.slice(0, 40);
    return files
      .map((f) => {
        const low = f.toLowerCase();
        const base = low.split('/').pop() || low;
        let score = 0;
        if (base === q) score = 100;
        else if (base.startsWith(q)) score = 80;
        else if (base.includes(q)) score = 50;
        else if (low.includes(q)) score = 20;
        else {
          let qi = 0;
          for (let i = 0; i < low.length && qi < q.length; i++) {
            if (low[i] === q[qi]) qi++;
          }
          if (qi === q.length) score = 5;
        }
        return { f, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.f.length - b.f.length)
      .slice(0, 40)
      .map((item) => item.f);
  }, [files, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const pick = (filePath: string) => {
    onSelect(filePath);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      align="top"
      ariaLabel="Quick open file"
      zClass="z-palette"
      initialFocusRef={inputRef}
      panelClassName="w-full max-w-[520px] rounded-card border border-hair-strong bg-panel shadow-2xl overflow-hidden"
    >
      <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-hair">
        <Search className="w-3.5 h-3.5 text-ink-4 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((i) => Math.min(matches.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && matches[activeIdx]) {
              e.preventDefault();
              pick(matches[activeIdx]);
            }
          }}
          placeholder="Open file…"
          className="flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-4 focus:outline-none"
        />
        <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded-control border border-hair bg-card text-ink-4">
          esc
        </kbd>
      </div>

      <div className="max-h-[320px] overflow-y-auto p-1">
        {matches.length === 0 ? (
          <div className="py-8 text-center text-[12.5px] text-ink-4">
            No matching files
          </div>
        ) : (
          matches.map((filePath, idx) => {
            const parts = filePath.split('/');
            const name = parts.pop() || filePath;
            const dir = parts.join('/');
            const active = idx === activeIdx;
            return (
              <button
                key={filePath}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => pick(filePath)}
                className={`w-full px-2.5 py-1.5 rounded-control flex items-center gap-2 text-left transition-colors ${
                  active ? 'bg-elevated text-ink' : 'text-ink-2 hover:bg-card'
                }`}
              >
                <FileCode2 className={`w-3.5 h-3.5 shrink-0 ${getFileAccentClass(filePath)}`} />
                <span className="font-mono text-[12px] font-medium truncate">{name}</span>
                {dir && (
                  <span className="font-mono text-[11px] text-ink-4 truncate flex-1">{dir}</span>
                )}
                {active && <CornerDownLeft className="w-3 h-3 text-ink-4 shrink-0" />}
              </button>
            );
          })
        )}
      </div>
    </Modal>
  );
};
