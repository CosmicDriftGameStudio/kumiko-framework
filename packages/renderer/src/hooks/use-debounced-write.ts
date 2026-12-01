import { useCallback, useEffect, useRef, useState } from "react";

/** What a write must answer with; a dispatcher write result fits. */
export type DebouncedWriteResult = { readonly isSuccess: boolean };

export type DebouncedWrite<T> = {
  /** Replaces the value waiting to be written and restarts the delay. */
  readonly schedule: (value: T) => void;
  /** Writes the waiting value now; resolves once nothing is waiting or running any more. */
  readonly flush: () => Promise<void>;
  /** True after the last write failed or rejected; the next successful write clears it. */
  readonly failed: boolean;
};

/**
 * Debounces saves of a value that changes often (a slider, a toggle row). One write runs at a time
 * and the newest value wins: a value scheduled while a write runs is written after it, values in
 * between are dropped. Unmounting writes the waiting value, so the last edit is not lost.
 */
export function useDebouncedWrite<T>(
  write: (value: T) => Promise<DebouncedWriteResult>,
  delayMs: number,
): DebouncedWrite<T> {
  const [failed, setFailed] = useState(false);
  const writeRef = useRef(write);
  const pending = useRef<{ readonly value: T } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef<Promise<void> | null>(null);
  useEffect(() => {
    writeRef.current = write;
  });

  const drain = useCallback((): Promise<void> => {
    if (running.current !== null) return running.current;
    // Nothing waiting: also keeps a loop that would end before its first await from being stored.
    if (pending.current === null) return Promise.resolve();
    const loop = (async () => {
      // The first write only starts after this tick, so `running` is set before the loop can end.
      await Promise.resolve();
      while (pending.current !== null) {
        const { value } = pending.current;
        pending.current = null;
        try {
          const result = await writeRef.current(value);
          setFailed(!result.isSuccess);
        } catch {
          setFailed(true);
        }
      }
      running.current = null;
    })();
    running.current = loop;
    return loop;
  }, []);

  const flush = useCallback((): Promise<void> => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    return drain();
  }, [drain]);

  const schedule = useCallback(
    (value: T): void => {
      pending.current = { value };
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void drain();
      }, delayMs);
    },
    [delayMs, drain],
  );

  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  return { schedule, flush, failed };
}
