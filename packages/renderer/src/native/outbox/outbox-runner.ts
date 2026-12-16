import { FileUploadFailedError } from "../../file-upload.ts";
import type { Dispatcher, DispatcherError } from "../../headless/index.ts";
import type { NativeFileServer } from "../file-server.ts";
import type { DeviceFile } from "../system-controls.ts";
import {
  isOutboxItemOf,
  type OutboxFile,
  type OutboxItem,
  type OutboxStore,
} from "./outbox-store.ts";

export type OutboxSendOutcome =
  | "sent"
  /** `noNetwork` ends the pass: the next items would only hit the same missing connection. */
  | { readonly retry: true; readonly noNetwork?: true }
  | { readonly failed: string };

export type OutboxSendContext = {
  readonly dispatcher: Dispatcher;
  readonly fileServer: NativeFileServer;
  /** Stored durably before it resolves; the item carries it on the next attempt, also after a restart. */
  readonly saveProgress: (progress: unknown) => Promise<void>;
  /** The copy of an item file in the device store, ready for `fileServer.upload`. */
  readonly storedFile: (file: OutboxFile) => Promise<DeviceFile | undefined>;
};

export type OutboxSender = (item: OutboxItem, ctx: OutboxSendContext) => Promise<OutboxSendOutcome>;

export const OUTBOX_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000];
export const OUTBOX_UNEXPECTED_ERROR_KEY = "kumiko.native.outbox.error.unexpected";

/** Starts `run` after `ms`; the returned function cancels it. */
export type OutboxSchedule = (run: () => void, ms: number) => () => void;

function isNoNetworkStatus(status: number | undefined): status is undefined | 0 {
  return status === undefined || status === 0;
}

// 401 counts too: the session ended, the items wait for the same user to sign in again.
function isRetryableStatus(status: number | undefined): boolean {
  return (
    isNoNetworkStatus(status) || status === 401 || status === 408 || status === 429 || status >= 500
  );
}

// Creating a record whose id already has events: an earlier attempt arrived and only its answer was lost.
function isAlreadyCreated(error: DispatcherError, createdId: string): boolean {
  return (
    error.code === "version_conflict" &&
    error.details?.["entityId"] === createdId &&
    error.details["expectedVersion"] === 0
  );
}

/**
 * The outcome a sender returns for a failed dispatcher call: network, 5xx and 429 are tried again, everything else fails.
 * `createdId` is the id the call creates a record with: if that record exists already, the entry counts as sent.
 */
export function outboxOutcomeOfError(
  error: DispatcherError,
  createdId?: string,
): OutboxSendOutcome {
  if (createdId !== undefined && isAlreadyCreated(error, createdId)) return "sent";
  if (isNoNetworkStatus(error.httpStatus)) return { retry: true, noNetwork: true };
  return isRetryableStatus(error.httpStatus) ? { retry: true } : { failed: error.i18nKey };
}

// A fetch that never reached the server throws a TypeError; that is a network failure, not a broken item.
function outcomeOfThrown(error: unknown): OutboxSendOutcome {
  if (error instanceof FileUploadFailedError) {
    if (!error.fromServer) return { retry: true, noNetwork: true };
    if (isRetryableStatus(error.httpStatus)) return { retry: true };
    return { failed: error.i18nKey ?? OUTBOX_UNEXPECTED_ERROR_KEY };
  }
  if (error instanceof TypeError) return { retry: true, noNetwork: true };
  return { failed: OUTBOX_UNEXPECTED_ERROR_KEY };
}

type PassResult = "done" | "retry-later";

export type OutboxRunner = {
  /** Sends waiting items now; `resetBackoff` starts the wait over at the shortest delay. */
  readonly kick: (options?: { readonly resetBackoff?: boolean }) => void;
  readonly stop: () => void;
};

/** One item at a time, oldest first, only the user's own. A retry waits 5 s, 15 s, 30 s, then every 60 s. */
export function createOutboxRunner(options: {
  readonly store: OutboxStore;
  readonly userId: string;
  readonly tenantId: string | undefined;
  readonly senders: () => Readonly<Record<string, OutboxSender>>;
  readonly sendContext: () => Pick<OutboxSendContext, "dispatcher" | "fileServer">;
  /** True only when the device reports no connection; unknown counts as online. */
  readonly isOffline: () => boolean;
  readonly schedule: OutboxSchedule;
}): OutboxRunner {
  const { store, userId, tenantId } = options;
  let stopped = false;
  let running = false;
  let again = false;
  let retryStep = 0;
  let cancelTimer: (() => void) | undefined;

  function nextSendable(triedThisPass: ReadonlySet<string>): OutboxItem | undefined {
    const senders = options.senders();
    return store
      .snapshot()
      .find(
        (item) =>
          item.state === "waiting" &&
          item.unreadable !== true &&
          !triedThisPass.has(item.id) &&
          !store.isSent(item.id) &&
          isOutboxItemOf(item, userId, tenantId) &&
          senders[item.kind] !== undefined,
      );
  }

  async function sendOne(item: OutboxItem, sender: OutboxSender): Promise<OutboxSendOutcome> {
    const sending = await store.update(item.id, (current) => ({ ...current, state: "sending" }));
    if (sending === undefined) return "sent";
    try {
      return await sender(sending, {
        ...options.sendContext(),
        saveProgress: async (progress) => {
          await store.update(item.id, (current) => ({ ...current, progress: progress ?? null }));
        },
        storedFile: store.storedFile,
      });
    } catch (error) {
      return outcomeOfThrown(error);
    }
  }

  // Each waiting item gets one try per pass, so one the server keeps refusing never holds back the younger ones.
  async function drain(): Promise<PassResult> {
    // A failed clean-up must not hold back the items that did load.
    await store.ready.catch(() => undefined);
    for (const item of store.snapshot()) {
      if (store.isSent(item.id)) await store.removeSent(item.id);
    }
    const triedThisPass = new Set<string>();
    let result: PassResult = "done";
    while (!stopped && !options.isOffline()) {
      const item = nextSendable(triedThisPass);
      const sender = item === undefined ? undefined : options.senders()[item.kind];
      if (item === undefined || sender === undefined) return result;
      triedThisPass.add(item.id);
      const outcome = await sendOne(item, sender);
      if (outcome === "sent") {
        await store.removeSent(item.id);
        retryStep = 0;
      } else if ("retry" in outcome) {
        await store.update(item.id, ({ errorKey: _errorKey, ...current }) => ({
          ...current,
          state: "waiting",
          attempts: current.attempts + 1,
        }));
        if (outcome.noNetwork === true) return "retry-later";
        result = "retry-later";
      } else {
        await store.update(item.id, (current) => ({
          ...current,
          state: "failed",
          attempts: current.attempts + 1,
          errorKey: outcome.failed,
        }));
      }
    }
    return result;
  }

  function scheduleRetry(): void {
    const delay =
      OUTBOX_RETRY_DELAYS_MS[Math.min(retryStep, OUTBOX_RETRY_DELAYS_MS.length - 1)] ?? 60_000;
    retryStep += 1;
    cancelTimer = options.schedule(() => {
      cancelTimer = undefined;
      kick();
    }, delay);
  }

  async function pass(): Promise<void> {
    running = true;
    let result: PassResult = "done";
    try {
      do {
        again = false;
        result = await drain();
      } while (again && !stopped);
    } catch {
      // A store write failed; the item keeps its last durable state and the timer tries again.
      result = "retry-later";
    } finally {
      running = false;
    }
    if (!stopped && result === "retry-later" && !options.isOffline()) scheduleRetry();
  }

  function kick(kickOptions?: { readonly resetBackoff?: boolean }): void {
    if (stopped) return;
    if (kickOptions?.resetBackoff === true) retryStep = 0;
    cancelTimer?.();
    cancelTimer = undefined;
    if (running) {
      again = true;
      return;
    }
    void pass();
  }

  return {
    kick,
    stop: () => {
      stopped = true;
      cancelTimer?.();
      cancelTimer = undefined;
    },
  };
}
