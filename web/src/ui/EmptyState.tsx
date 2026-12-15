import React from 'react';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actions,
  className = '',
}) => (
  <div className={`flex flex-col items-center justify-center text-center px-6 py-12 ${className}`}>
    {icon && (
      <div className="mb-3.5 grid h-10 w-10 place-items-center rounded-card border border-hair-strong bg-card text-ink-2">
        {icon}
      </div>
    )}
    <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-ink">{title}</h3>
    {description && (
      <p className="mt-1.5 max-w-[360px] text-[12px] leading-relaxed text-ink-3">{description}</p>
    )}
    {actions && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{actions}</div>}
  </div>
);
