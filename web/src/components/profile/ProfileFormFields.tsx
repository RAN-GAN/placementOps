import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { asNumber, asString } from '../../lib/profile';

export const PROFILE_FIELD_CLASS =
  'w-full h-9 px-2.5 rounded-control border border-hair bg-[#08080a] text-[12px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]';
export const PROFILE_FIELD_LG_CLASS =
  'w-full h-10 px-3 rounded-lg border border-hair bg-[#08080a] text-[14px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]';
export const PROFILE_LABEL_CLASS = 'flex items-center gap-1.5 text-[11px] text-ink-3 mb-1';
export const PROFILE_LABEL_LG_CLASS = 'flex items-center gap-2 text-[13px] text-ink-2 mb-1.5';
export const PROFILE_SECTION_CLASS = 'text-[10px] uppercase tracking-[0.08em] text-ink-4';
export const PROFILE_ADD_BTN_CLASS =
  'inline-flex h-8 items-center gap-1.5 rounded-control border border-hair px-2.5 text-[11px] text-ink-2 hover:border-hair-strong hover:text-white';

export type FieldBadge = 'missing' | 'required' | 'optional' | 'parsed';

const BadgeTag: React.FC<{ badge?: FieldBadge; comfortable?: boolean }> = ({ badge, comfortable }) => {
  if (!badge) return null;
  const sizeCls = comfortable ? 'text-[10px] px-2 py-0.5' : 'text-[9px] px-1.5 py-px';
  if (badge === 'required') {
    return (
      <span className={`ml-auto rounded border border-[#5a2a2a] bg-[#1a0b0b] font-mono uppercase tracking-[0.04em] text-bad ${sizeCls}`}>
        Required
      </span>
    );
  }
  if (badge === 'missing') {
    return (
      <span className={`ml-auto rounded border border-[#4a3512] bg-[#1a1306] font-mono uppercase tracking-[0.04em] text-warn ${sizeCls}`}>
        Missing
      </span>
    );
  }
  if (badge === 'optional') {
    return (
      <span className={`ml-auto rounded border border-hair bg-[#111113] font-mono uppercase tracking-[0.04em] text-ink-4 ${sizeCls}`}>
        Optional
      </span>
    );
  }
  return (
    <span className={`ml-auto rounded border border-[#163a2a] bg-[#071912] font-mono uppercase tracking-[0.04em] text-ok ${sizeCls}`}>
      Parsed
    </span>
  );
};

export const TextField: React.FC<{
  label: string;
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  type?: string;
  span2?: boolean;
  badge?: FieldBadge;
  comfortable?: boolean;
}> = ({ label, value, onChange, placeholder, mono, type, span2, badge, comfortable }) => (
  <div className={span2 ? 'sm:col-span-2' : ''}>
    <label className={comfortable ? PROFILE_LABEL_LG_CLASS : PROFILE_LABEL_CLASS}>
      <span>{label}</span>
      <BadgeTag badge={badge} comfortable={comfortable} />
    </label>
    <input
      type={type || 'text'}
      value={asString(value)}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${comfortable ? PROFILE_FIELD_LG_CLASS : PROFILE_FIELD_CLASS}${mono ? ' font-mono' : ''}${badge === 'required' ? ' border-[#5a2a2a]' : badge === 'missing' ? ' border-[#4a3512]' : ''}`}
    />
  </div>
);

export const NumberField: React.FC<{
  label: string;
  value: unknown;
  onChange: (value: number) => void;
  placeholder?: string;
  badge?: FieldBadge;
  comfortable?: boolean;
  allowEmpty?: boolean;
}> = ({ label, value, onChange, placeholder, badge, comfortable, allowEmpty }) => {
  const [text, setText] = useState(() => {
    const initial = asNumber(value);
    return initial === '' ? '' : String(initial);
  });

  useEffect(() => {
    const incoming = asNumber(value);
    const currentParsed = text.trim() === '' ? '' : parseFloat(text);
    if (incoming !== currentParsed) {
      setText(incoming === '' ? '' : String(incoming));
    }
  }, [value]);

  return (
    <div>
      <label className={comfortable ? PROFILE_LABEL_LG_CLASS : PROFILE_LABEL_CLASS}>
        <span>{label}</span>
        <BadgeTag badge={badge} comfortable={comfortable} />
      </label>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (next.trim() === '' && allowEmpty) {
            onChange(undefined as unknown as number);
            return;
          }
          const parsed = parseFloat(next);
          onChange(Number.isFinite(parsed) ? parsed : (allowEmpty ? (undefined as unknown as number) : 0));
        }}
        className={`${comfortable ? PROFILE_FIELD_LG_CLASS : PROFILE_FIELD_CLASS} font-mono${badge === 'required' ? ' border-[#5a2a2a]' : badge === 'missing' ? ' border-[#4a3512]' : ''}`}
      />
    </div>
  );
};

export const TextArea: React.FC<{
  label?: string;
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  mono?: boolean;
  comfortable?: boolean;
}> = ({ label, value, onChange, placeholder, rows = 3, mono, comfortable }) => (
  <div>
    {label && <label className={comfortable ? PROFILE_LABEL_LG_CLASS : PROFILE_LABEL_CLASS}>{label}</label>}
    <textarea
      rows={rows}
      value={asString(value)}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`w-full resize-y border border-hair bg-[#08080a] p-2.5 leading-relaxed text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d] ${comfortable ? 'rounded-lg text-[14px]' : 'rounded-control text-[12px]'}${mono ? ' font-mono' : ''}`}
    />
  </div>
);

export const ChipList: React.FC<{
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
  placeholder?: string;
  badge?: FieldBadge;
  comfortable?: boolean;
}> = ({ label, items, onChange, placeholder, badge, comfortable }) => {
  const [text, setText] = useState('');

  const commit = () => {
    const parts = text
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const next = [...items];
    for (const part of parts) if (!next.includes(part)) next.push(part);
    onChange(next);
    setText('');
  };

  return (
    <div>
      <label className={comfortable ? PROFILE_LABEL_LG_CLASS : PROFILE_LABEL_CLASS}>
        <span>{label}</span>
        <BadgeTag badge={badge} comfortable={comfortable} />
      </label>
      <div
        className={`flex flex-wrap items-center gap-1.5 border bg-[#08080a] p-2 transition-colors focus-within:border-hair-strong ${comfortable ? 'rounded-lg' : 'rounded-control'} ${badge === 'required' ? 'border-[#5a2a2a]' : badge === 'missing' ? 'border-[#4a3512]' : 'border-hair'}`}
      >
        {items.map((item, index) => (
          <span
            key={`${item}-${index}`}
            className={`inline-flex max-w-full items-center gap-1 rounded-full border border-hair bg-[#121214] text-ink-2 ${comfortable ? 'py-1 pl-3 pr-1.5 text-[12px]' : 'py-1 pl-2.5 pr-1.5 text-[11px]'}`}
          >
            <span className="truncate">{item}</span>
            <button
              type="button"
              aria-label={`Remove ${item}`}
              onClick={() => onChange(items.filter((_, i) => i !== index))}
              className="grid h-4 w-4 place-items-center rounded-full text-ink-4 hover:bg-[#242428] hover:text-white"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </span>
        ))}
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Backspace' && !text && items.length > 0) onChange(items.slice(0, -1));
          }}
          onBlur={() => {
            if (text.trim()) commit();
          }}
          placeholder={items.length === 0 ? placeholder || 'Type and press Enter' : 'Add more…'}
          className={`min-w-[120px] flex-1 bg-transparent px-1 text-ink placeholder:text-ink-4 outline-none ${comfortable ? 'h-7 text-[14px]' : 'h-6 text-[12px]'}`}
        />
      </div>
    </div>
  );
};
