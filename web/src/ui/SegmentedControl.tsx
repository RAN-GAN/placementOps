import React from 'react';

export interface SegmentedOption<T extends string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedOption<T>[];
  ariaLabel: string;
  size?: 'sm' | 'md';
  surface?: 'canvas' | 'panel';
  className?: string;
}

/**
 * Apple-style tactile segmented control with proper ARIA tablist semantics.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = 'sm',
  surface = 'canvas',
  className = '',
}: SegmentedControlProps<T>) {
  const trackBg = surface === 'canvas' ? 'bg-canvas' : 'bg-panel';
  const itemHeight = size === 'sm' ? 'h-7 px-3 text-[12px]' : 'h-8 px-3.5 text-[12.5px]';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center rounded-control border border-hair ${trackBg} p-0.5 gap-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.id)}
            className={`${itemHeight} rounded-[5px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all duration-150 ${
              active
                ? 'bg-elevated text-ink font-medium shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)]'
                : 'text-ink-3 hover:text-ink'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}
