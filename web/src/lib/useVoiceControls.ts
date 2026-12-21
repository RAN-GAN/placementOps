import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { VoiceInputMode } from '../types';

const STORAGE_KEY = 'placement.voice.inputMode';
const DEFAULT_RELEASE_TAIL_MS = 250;

export function readSavedVoiceInputMode(fallback: VoiceInputMode = 'open_mic'): VoiceInputMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'push_to_talk' || raw === 'open_mic') return raw;
  } catch {
    // Ignore storage access errors.
  }
  return fallback;
}

export function saveVoiceInputMode(mode: VoiceInputMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors.
  }
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"], .cm-editor, [role="textbox"]')) return true;
  }
  return false;
}

export type SpacePttPolicy = 'off' | 'ptt_only' | 'ptt_or_muted' | 'always';

export interface UseVoiceControlsOptions {
  /** Whether voice keyboard shortcuts (Space PTT & M mute) are active. */
  enabled: boolean;
  /** Default input mode when no preference has been saved in localStorage. */
  defaultInputMode?: VoiceInputMode;
  /** When Spacebar should act as Push-to-Talk (default 'ptt_or_muted'). */
  spacePttPolicy?: SpacePttPolicy;
  /** Current microphone mute state (used when spacePttPolicy is 'ptt_or_muted'). */
  isMuted?: boolean;
  /** Whether pressing M toggles mute (defaults to `enabled` when onToggleMute is provided). */
  muteShortcutEnabled?: boolean;
  /** Grace tail in ms after releasing Spacebar/PTT before calling onPttEnd (default 250ms). */
  releaseTailMs?: number;
  onPttStart: () => void;
  onPttEnd: () => void;
  onToggleMute?: () => void;
}

export interface UseVoiceControlsResult {
  inputMode: VoiceInputMode;
  setInputMode: (mode: VoiceInputMode) => void;
  pttActive: boolean;
  cancelPtt: () => void;
  bindPttButton: {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => void;
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => void;
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => void;
  };
}

export function useVoiceControls({
  enabled,
  defaultInputMode = 'open_mic',
  spacePttPolicy = 'ptt_or_muted',
  isMuted = false,
  muteShortcutEnabled,
  releaseTailMs = DEFAULT_RELEASE_TAIL_MS,
  onPttStart,
  onPttEnd,
  onToggleMute,
}: UseVoiceControlsOptions): UseVoiceControlsResult {
  const [inputMode, setInputModeState] = useState<VoiceInputMode>(() => readSavedVoiceInputMode(defaultInputMode));
  const [pttActive, setPttActive] = useState(false);

  const spacePttEnabled =
    spacePttPolicy === 'always' ||
    (spacePttPolicy === 'ptt_only' && inputMode === 'push_to_talk') ||
    (spacePttPolicy === 'ptt_or_muted' && (inputMode === 'push_to_talk' || isMuted));

  const pttSourceRef = useRef<'space' | 'pointer' | null>(null);
  const pttEngagedRef = useRef(false);
  const releaseTimerRef = useRef<number | null>(null);

  const onPttStartRef = useRef(onPttStart);
  const onPttEndRef = useRef(onPttEnd);
  const onToggleMuteRef = useRef(onToggleMute);
  onPttStartRef.current = onPttStart;
  onPttEndRef.current = onPttEnd;
  onToggleMuteRef.current = onToggleMute;

  const setInputMode = useCallback((mode: VoiceInputMode) => {
    setInputModeState(mode);
    saveVoiceInputMode(mode);
  }, []);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current !== null) {
      window.clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
  }, []);

  const endPttImmediately = useCallback(() => {
    clearReleaseTimer();
    pttSourceRef.current = null;
    if (pttEngagedRef.current) {
      pttEngagedRef.current = false;
      setPttActive(false);
      onPttEndRef.current();
    } else {
      setPttActive(false);
    }
  }, [clearReleaseTimer]);

  const beginPtt = useCallback(
    (source: 'space' | 'pointer') => {
      clearReleaseTimer();
      pttSourceRef.current = source;
      if (!pttEngagedRef.current) {
        pttEngagedRef.current = true;
        setPttActive(true);
        onPttStartRef.current();
      } else {
        setPttActive(true);
      }
    },
    [clearReleaseTimer],
  );

  const schedulePttRelease = useCallback(() => {
    pttSourceRef.current = null;
    clearReleaseTimer();
    if (!pttEngagedRef.current) {
      setPttActive(false);
      return;
    }
    if (releaseTailMs > 0) {
      releaseTimerRef.current = window.setTimeout(() => {
        releaseTimerRef.current = null;
        if (pttEngagedRef.current) {
          pttEngagedRef.current = false;
          setPttActive(false);
          onPttEndRef.current();
        }
      }, releaseTailMs);
    } else {
      pttEngagedRef.current = false;
      setPttActive(false);
      onPttEndRef.current();
    }
  }, [clearReleaseTimer, releaseTailMs]);

  useEffect(() => {
    if (!enabled) {
      endPttImmediately();
      return;
    }

    const canMute = muteShortcutEnabled ?? Boolean(onToggleMuteRef.current);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (canMute && (e.key === 'm' || e.key === 'M') && !e.repeat) {
        e.preventDefault();
        onToggleMuteRef.current?.();
        return;
      }

      if ((e.code === 'Space' || e.key === ' ') && pttSourceRef.current === 'space') {
        e.preventDefault();
        return;
      }

      if (spacePttEnabled && (e.code === 'Space' || e.key === ' ')) {
        e.preventDefault();
        if (e.repeat) return;
        beginPtt('space');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (pttSourceRef.current === 'space' && (e.code === 'Space' || e.key === ' ')) {
        e.preventDefault();
        schedulePttRelease();
      }
    };

    const onBlur = () => {
      if (pttEngagedRef.current) {
        endPttImmediately();
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden && pttEngagedRef.current) {
        endPttImmediately();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enabled, spacePttEnabled, muteShortcutEnabled, beginPtt, schedulePttRelease, endPttImmediately]);

  useEffect(() => {
    return () => {
      clearReleaseTimer();
    };
  }, [clearReleaseTimer]);

  const bindPttButton = useMemo(
    () => ({
      onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignore pointer capture errors.
        }
        beginPtt('pointer');
      },
      onPointerUp: () => {
        if (pttSourceRef.current === 'pointer') {
          schedulePttRelease();
        }
      },
      onPointerCancel: () => {
        if (pttSourceRef.current === 'pointer') {
          endPttImmediately();
        }
      },
      onLostPointerCapture: () => {
        if (pttSourceRef.current === 'pointer') {
          schedulePttRelease();
        }
      },
    }),
    [beginPtt, schedulePttRelease, endPttImmediately],
  );

  return {
    inputMode,
    setInputMode,
    pttActive,
    cancelPtt: endPttImmediately,
    bindPttButton,
  };
}
