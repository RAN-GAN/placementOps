import React, { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { Kbd } from './Badge';

interface SearchInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  enableSlashShortcut?: boolean;
  className?: string;
  inputClassName?: string;
}

/**
 * Apple-style clearable search field with optional `/` keyboard focus shortcut.
 */
export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  placeholder = 'Search…',
  ariaLabel,
  enableSlashShortcut = false,
  className = '',
  inputClassName = 'w-[200px] sm:w-[230px]',
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!enableSlashShortcut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableSlashShortcut]);

  return (
    <div className={`relative flex items-center ${className}`}>
      <Search className="w-3.5 h-3.5 text-ink-4 absolute left-2.5 pointer-events-none" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        className={`h-8 pl-8 ${value ? 'pr-7' : enableSlashShortcut ? 'pr-8' : 'pr-2.5'} rounded-control border border-hair bg-canvas text-[12px] text-ink placeholder:text-ink-4 outline-none transition-colors hover:border-hair-strong focus:border-hair-strong [&::-webkit-search-cancel-button]:hidden ${inputClassName}`}
      />
      {value ? (
        <button
          type="button"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          aria-label="Clear search"
          className="absolute right-1.5 grid h-5 w-5 place-items-center rounded text-ink-3 hover:text-ink hover:bg-card-hover transition-colors"
        >
          <X className="w-3 h-3" />
        </button>
      ) : enableSlashShortcut ? (
        <Kbd className="absolute right-2 pointer-events-none hidden sm:inline-flex opacity-70">/</Kbd>
      ) : null}
    </div>
  );
};
