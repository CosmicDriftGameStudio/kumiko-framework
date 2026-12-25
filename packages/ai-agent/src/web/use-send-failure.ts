import type { StreamStatus } from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { useCallback, useState } from "react";

export type SendFailure = {
  /** Changes with every new failure, also one that persisted no turn, so per-failure UI restarts. */
  readonly failureKey: number;
  /** An error turn at the end of the transcript only explains this failure if a turn landed after the last send. */
  readonly turnPersistedSinceSend: boolean;
  /** Call right before sending, for sends whose status change the panel may not render in between. */
  readonly markSend: () => void;
};

type Tracked = {
  readonly status: StreamStatus;
  readonly error: DispatcherError | null;
  readonly turnCount: number;
  readonly failureSerial: number;
  readonly turnCountAtSend: number | null;
};

export function useSendFailure(
  error: DispatcherError | null,
  status: StreamStatus,
  turnCount: number,
): SendFailure {
  const [tracked, setTracked] = useState<Tracked>({
    status,
    error,
    turnCount,
    failureSerial: 0,
    turnCountAtSend: null,
  });

  // Derived during render from the previous state, so a discarded render leaves nothing behind.
  let next = tracked;
  // Sends from outside the panel (clarify, approve) show up only as the status turning to streaming.
  if (status === "streaming" && tracked.status !== "streaming") {
    next = { ...next, turnCountAtSend: turnCount };
  }
  if (error !== tracked.error) {
    next = { ...next, failureSerial: next.failureSerial + (error === null ? 0 : 1) };
  }
  if (
    next !== tracked ||
    status !== tracked.status ||
    turnCount !== tracked.turnCount ||
    error !== tracked.error
  ) {
    next = { ...next, status, error, turnCount };
    setTracked(next);
  }

  const markSend = useCallback(() => {
    setTracked((current) => ({ ...current, turnCountAtSend: current.turnCount }));
  }, []);

  return {
    failureKey: next.failureSerial,
    turnPersistedSinceSend: next.turnCountAtSend === null || turnCount > next.turnCountAtSend,
    markSend,
  };
}
