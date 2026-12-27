import React from 'react';
import { Clock } from 'lucide-react';
import { Markdown } from '../../lib/markdown';

interface BriefPaneProps {
  title: string;
  version: string;
  difficulty: string;
  durationMinutes: number;
  language: string;
  brief?: string;
  description?: string;
  className?: string;
}

export const BriefPane: React.FC<BriefPaneProps> = ({
  title,
  version,
  difficulty,
  durationMinutes,
  language,
  brief,
  description,
  className,
}) => {
  const content = (brief || description || 'No problem brief provided for this challenge.').trim();

  return (
    <div className={`h-full overflow-y-auto p-4 space-y-4 ${className || ''}`}>
      <div className="space-y-1.5 border-b border-hair pb-3">
        <h2 className="text-[14.5px] font-semibold leading-snug text-ink">{title}</h2>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-ink-3">
          <span>v{version}</span>
          <span>·</span>
          <span className="capitalize">{difficulty}</span>
          <span>·</span>
          <span className="uppercase">{language}</span>
          <span>·</span>
          <span className="inline-flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {durationMinutes}m
          </span>
        </div>
      </div>

      <Markdown content={content} className="text-[12.5px] leading-[1.6]" />
    </div>
  );
};
