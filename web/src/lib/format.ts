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

/** Short label for the advance-stage shortcut on a pipeline card. */
export const ADVANCE_LABEL: Record<string, string> = {
  Discovered: 'Apply',
  Applied: 'OA',
  'OA Scheduled': 'Interview',
  Interview: 'Offer',
};
