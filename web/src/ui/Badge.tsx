import React from 'react';
import { EligibilityVerdict, PlacementStatus } from '../types';

export const VERDICT_META: Record<
  EligibilityVerdict,
  { label: string; dot: string; text: string; bg: string; line: string }
> = {
  ELIGIBLE: {
    label: 'Eligible',
    dot: 'bg-ok',
    text: 'text-ok',
    bg: 'bg-ok-bg',
    line: 'border-ok-line',
  },
  BORDERLINE: {
    label: 'Borderline',
    dot: 'bg-warn',
    text: 'text-warn',
    bg: 'bg-warn-bg',
    line: 'border-warn-line',
  },
  INELIGIBLE: {
    label: 'Ineligible',
    dot: 'bg-bad',
    text: 'text-bad',
    bg: 'bg-bad-bg',
    line: 'border-bad-line',
  },
};

export const STAGE_LABELS: Record<PlacementStatus, string> = {
  Discovered: 'Discovered',
  Applied: 'Applied',
  'OA Scheduled': 'Assessment',
  Interview: 'Interview',
  Offer: 'Offer',
  Rejected: 'Closed',
};

export const VerdictBadge: React.FC<{
  verdict: EligibilityVerdict | string;
  subtle?: boolean;
  uppercase?: boolean;
}> = ({ verdict, subtle, uppercase }) => {
  const meta = VERDICT_META[verdict as EligibilityVerdict] ?? {
    label: String(verdict || 'Unknown'),
    dot: 'bg-ink-4',
    text: 'text-ink-3',
    bg: 'bg-card',
    line: 'border-hair',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[11.5px] font-medium ${
        subtle && verdict === 'ELIGIBLE' ? 'text-ink-3' : meta.text
      }`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
      <span>{uppercase ? meta.label.toUpperCase() : meta.label}</span>
    </span>
  );
};

export const Kbd: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => (
  <kbd
    className={`inline-flex items-center justify-center rounded border border-hair bg-panel px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-3 ${className}`}
  >
    {children}
  </kbd>
);

export const Banner: React.FC<{
  tone: 'error' | 'warn' | 'ok' | 'info' | 'neutral';
  icon?: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}> = ({ tone, icon, children, action, className = '' }) => {
  const toneCls = {
    error: 'border-bad-line bg-bad-bg text-bad',
    warn: 'border-warn-line bg-warn-bg text-warn',
    ok: 'border-ok-line bg-ok-bg text-ok',
    info: 'border-info-line bg-info-bg text-info',
    neutral: 'border-hair-strong bg-panel text-ink-2',
  }[tone];

  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={`flex items-start gap-2.5 rounded-card border px-3 py-2 text-[12px] leading-relaxed ${toneCls} ${className}`}
    >
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="shrink-0 flex items-center gap-1.5">{action}</div>}
    </div>
  );
};
