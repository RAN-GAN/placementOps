import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type RowMotionState = 'idle' | 'entering' | 'exiting';

export interface AnimatedRow<T> {
  key: string | number;
  item: T;
  motion: RowMotionState;
}

interface UseAnimatedRowsOptions {
  exitMs?: number;
  enterMs?: number;
  isLoading?: boolean;
  resetKey?: string | number;
}

export function rowMotionClass(motion: RowMotionState): string {
  if (motion === 'entering') return 'motion-row-enter';
  if (motion === 'exiting') return 'motion-row-exit';
  return '';
}

export function useAnimatedRows<T>(
  items: T[],
  getKey: (item: T) => string | number,
  options: UseAnimatedRowsOptions = {},
): AnimatedRow<T>[] {
  const { exitMs = 150, enterMs = 150, isLoading = false, resetKey } = options;

  const [rows, setRows] = useState<AnimatedRow<T>[]>(() =>
    items.map((item) => ({ key: getKey(item), item, motion: 'idle' })),
  );

  const hydratedRef = useRef<boolean>(!isLoading || items.length > 0);
  const prevResetKeyRef = useRef(resetKey);
  const enterTimersRef = useRef<Map<string | number, number>>(new Map());
  const exitTimersRef = useRef<Map<string | number, number>>(new Map());
  const getKeyRef = useRef(getKey);
  getKeyRef.current = getKey;

  useEffect(() => {
    const enterTimers = enterTimersRef.current;
    const exitTimers = exitTimersRef.current;
    return () => {
      enterTimers.forEach((t) => window.clearTimeout(t));
      enterTimers.clear();
      exitTimers.forEach((t) => window.clearTimeout(t));
      exitTimers.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const scheduleEnterDone = (key: string | number) => {
      if (enterTimersRef.current.has(key)) {
        window.clearTimeout(enterTimersRef.current.get(key));
      }
      const tid = window.setTimeout(() => {
        enterTimersRef.current.delete(key);
        setRows((prev) =>
          prev.map((r) => (r.key === key && r.motion === 'entering' ? { ...r, motion: 'idle' } : r)),
        );
      }, enterMs);
      enterTimersRef.current.set(key, tid);
    };

    const scheduleExitDone = (key: string | number) => {
      if (exitTimersRef.current.has(key)) return;
      const tid = window.setTimeout(() => {
        exitTimersRef.current.delete(key);
        setRows((prev) => prev.filter((r) => !(r.key === key && r.motion === 'exiting')));
      }, exitMs);
      exitTimersRef.current.set(key, tid);
    };

    // If filter/sort/view resetKey changed, snap immediately without animating old items out.
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      enterTimersRef.current.forEach((t) => window.clearTimeout(t));
      enterTimersRef.current.clear();
      exitTimersRef.current.forEach((t) => window.clearTimeout(t));
      exitTimersRef.current.clear();
      setRows(items.map((item) => ({ key: getKeyRef.current(item), item, motion: 'idle' })));
      if (!isLoading || items.length > 0) hydratedRef.current = true;
      return;
    }

    // Wait for initial load hydration before animating subsequent additions.
    if (!hydratedRef.current) {
      if (!isLoading || items.length > 0) {
        hydratedRef.current = true;
      }
      setRows(items.map((item) => ({ key: getKeyRef.current(item), item, motion: 'idle' })));
      return;
    }

    setRows((prevRows) => {
      const nextMap = new Map<string | number, T>();
      const nextOrder: Array<{ key: string | number; item: T }> = [];
      for (const item of items) {
        const k = getKeyRef.current(item);
        nextMap.set(k, item);
        nextOrder.push({ key: k, item });
      }

      const prevByKey = new Map<string | number, AnimatedRow<T>>();
      for (const r of prevRows) prevByKey.set(r.key, r);

      const merged: AnimatedRow<T>[] = [];
      const placed = new Set<string | number>();

      // Interleave exiting rows near their original positions while building the new order.
      let prevIdx = 0;
      for (const { key, item } of nextOrder) {
        while (prevIdx < prevRows.length) {
          const prevEntry = prevRows[prevIdx];
          if (nextMap.has(prevEntry.key) || placed.has(prevEntry.key)) {
            if (prevEntry.key === key) {
              prevIdx += 1;
              break;
            }
            prevIdx += 1;
            continue;
          }
          // Removed item -> keep briefly in exiting state
          placed.add(prevEntry.key);
          if (enterTimersRef.current.has(prevEntry.key)) {
            window.clearTimeout(enterTimersRef.current.get(prevEntry.key));
            enterTimersRef.current.delete(prevEntry.key);
          }
          merged.push({ ...prevEntry, motion: 'exiting' });
          scheduleExitDone(prevEntry.key);
          prevIdx += 1;
        }

        placed.add(key);
        const existing = prevByKey.get(key);
        if (!existing) {
          merged.push({ key, item, motion: 'entering' });
          scheduleEnterDone(key);
        } else if (existing.motion === 'exiting') {
          // Rolled back / re-added before exit completed
          if (exitTimersRef.current.has(key)) {
            window.clearTimeout(exitTimersRef.current.get(key));
            exitTimersRef.current.delete(key);
          }
          merged.push({ key, item, motion: 'entering' });
          scheduleEnterDone(key);
        } else {
          merged.push({ key, item, motion: existing.motion });
        }
      }

      // Append any trailing removed rows
      for (const prevEntry of prevRows) {
        if (!placed.has(prevEntry.key) && !nextMap.has(prevEntry.key)) {
          placed.add(prevEntry.key);
          if (enterTimersRef.current.has(prevEntry.key)) {
            window.clearTimeout(enterTimersRef.current.get(prevEntry.key));
            enterTimersRef.current.delete(prevEntry.key);
          }
          merged.push({ ...prevEntry, motion: 'exiting' });
          scheduleExitDone(prevEntry.key);
        }
      }

      return merged;
    });
  }, [items, enterMs, exitMs, isLoading, resetKey]);

  return rows;
}
