import React from 'react';
import { Mic, MicOff, Radio } from 'lucide-react';
import type { VoiceInputMode } from '../types';
import type { UseVoiceControlsResult } from '../lib/useVoiceControls';

interface VoiceInputModeToggleProps {
  inputMode: VoiceInputMode;
  onChange: (mode: VoiceInputMode) => void;
  disabled?: boolean;
}

export const VoiceInputModeToggle: React.FC<VoiceInputModeToggleProps> = ({
  inputMode,
  onChange,
  disabled = false,
}) => {
  return (
    <div
      className="inline-flex h-8 items-center rounded-control border border-hair bg-canvas p-0.5"
      role="group"
      aria-label="Microphone input mode"
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange('open_mic')}
        title="Open Mic — microphone stays live unless muted (hold Space while muted to temporarily unmute)"
        className={`h-7 px-2.5 rounded-[4px] text-[11.5px] transition-colors disabled:opacity-40 ${
          inputMode === 'open_mic' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
        }`}
      >
        Open Mic
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange('push_to_talk')}
        title="Push to Talk — hold Spacebar or the Talk button to speak"
        className={`h-7 px-2.5 rounded-[4px] text-[11.5px] transition-colors disabled:opacity-40 ${
          inputMode === 'push_to_talk' ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
        }`}
      >
        Push to Talk
      </button>
    </div>
  );
};

interface MicMuteButtonProps {
  muted: boolean;
  onToggle: () => void;
  disabled?: boolean;
  compact?: boolean;
}

export const MicMuteButton: React.FC<MicMuteButtonProps> = ({
  muted,
  onToggle,
  disabled = false,
  compact = false,
}) => {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      aria-pressed={muted}
      title={muted ? 'Unmute microphone (M) — or hold Space to talk' : 'Mute microphone (M)'}
      className={`btn-interactive inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 text-[12px] font-medium transition-colors disabled:opacity-40 ${
        muted
          ? 'border-bad-line bg-bad-bg text-bad hover:opacity-90'
          : 'border-hair-strong bg-canvas text-ink hover:bg-card-hover'
      }`}
    >
      {muted ? <MicOff className="h-3.5 w-3.5 shrink-0" /> : <Mic className="h-3.5 w-3.5 shrink-0 text-ok" />}
      <span>{muted ? 'Muted' : compact ? 'Mic' : 'Mute'}</span>
      <kbd className="hidden sm:inline-flex items-center rounded border border-hair px-1 font-mono text-[10px] text-ink-3">
        M
      </kbd>
    </button>
  );
};

interface HoldToTalkButtonProps {
  active: boolean;
  bindPttButton: UseVoiceControlsResult['bindPttButton'];
  disabled?: boolean;
  idleLabel?: string;
  activeLabel?: string;
  size?: 'md' | 'lg';
  className?: string;
}

export const HoldToTalkButton: React.FC<HoldToTalkButtonProps> = ({
  active,
  bindPttButton,
  disabled = false,
  idleLabel = 'Hold to Talk',
  activeLabel = 'Listening… Release',
  size = 'md',
  className = '',
}) => {
  const heightClass = size === 'lg' ? 'h-9 px-3.5 text-[12.5px]' : 'h-8 px-3 text-[12px]';
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      {...bindPttButton}
      title="Hold button or Spacebar to speak; release to mute/send"
      className={`btn-interactive select-none touch-none inline-flex items-center justify-center gap-2 rounded-control border font-medium transition-colors disabled:opacity-40 ${heightClass} ${
        active
          ? 'border-ok-line bg-ok-bg text-ok ring-1 ring-ok-line'
          : 'border-hair-strong bg-elevated text-ink hover:bg-card-hover'
      } ${className}`}
    >
      {active ? <Radio className="h-3.5 w-3.5 animate-pulse text-ok" /> : <Mic className="h-3.5 w-3.5 text-ink-2" />}
      <span>{active ? activeLabel : idleLabel}</span>
      <kbd className="hidden sm:inline-flex items-center rounded border border-hair bg-canvas px-1.5 py-px font-mono text-[10px] text-ink-3">
        Space
      </kbd>
    </button>
  );
};
