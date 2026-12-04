export type DeadlineState = 'none' | 'past' | 'urgent' | 'later';

const DAY_MS = 86_400_000;

/** Parse the loose deadline strings stored in the tracker ("2026-11-06 23:55"). */
export function deadlineState(value: string): DeadlineState {
  if (!value || !value.trim()) return 'none';

  const raw = value.trim().replace(' ', 'T');
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return 'later';

  const diff = ts - Date.now();
  if (diff < 0) return 'past';
  if (diff <= 2 * DAY_MS) return 'urgent';
  return 'later';
}

export const deadlineClass: Record<DeadlineState, string> = {
  none: 'text-ink-3',
  past: 'text-ink-4',
  urgent: 'text-[#d99a2b]',
  later: 'text-ink-3',
};

/** Compact "2h ago" label for persisted conversation timestamps. */
export function relativeTime(value: string): string {
  if (!value || !value.trim()) return 'just now';
  const normalized = value.trim().replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`;
  const ts = Date.parse(withZone);
  if (Number.isNaN(ts)) return 'recently';

  const diff = Date.now() - ts;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < DAY_MS) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 30 * DAY_MS) return `${Math.floor(diff / DAY_MS)}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Short label for the advance-stage shortcut on a pipeline card. */
export const ADVANCE_LABEL: Record<string, string> = {
  Discovered: 'Apply',
  Applied: 'OA',
  'OA Scheduled': 'Interview',
  Interview: 'Offer',
};
