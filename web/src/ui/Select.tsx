import React from 'react';
import { ChevronDown } from 'lucide-react';

interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: 'sm' | 'md' | 'lg';
  prefixLabel?: string;
  leadingIcon?: React.ReactNode;
  wrapperClassName?: string;
}

const SIZE_CLS = {
  sm: 'h-7 text-[11.5px] pl-2 pr-6',
  md: 'h-8 text-[12px] pl-2.5 pr-7',
  lg: 'h-9 text-[12.5px] pl-3 pr-8',
};

export const Select: React.FC<SelectProps> = ({
  size = 'md',
  prefixLabel,
  leadingIcon,
  wrapperClassName = '',
  className = '',
  children,
  ...rest
}) => {
  return (
    <label
      className={`relative inline-flex items-center rounded-control border border-hair bg-card text-ink-2 transition-colors hover:border-hair-strong focus-within:border-hair-strong ${wrapperClassName}`}
    >
      {leadingIcon && <span className="pl-2.5 text-ink-3 shrink-0 pointer-events-none">{leadingIcon}</span>}
      {prefixLabel && <span className="pl-2.5 text-[11.5px] text-ink-4 shrink-0 select-none pointer-events-none">{prefixLabel}</span>}
      <select
        className={`appearance-none bg-transparent text-ink outline-none cursor-pointer w-full [color-scheme:dark] [&>option]:bg-panel [&>option]:text-ink ${SIZE_CLS[size]} ${prefixLabel || leadingIcon ? 'pl-1.5' : ''} ${className}`}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-3"
      />
    </label>
  );
};
