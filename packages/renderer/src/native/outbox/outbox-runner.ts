import { FileUploadFailedError } from "../../file-upload.ts";
import type { Dispatcher, DispatcherError } from "../../headless/index.ts";
import type { NativeFileServer } from "../file-server.ts";
import { RequestTimedOutError } from "../query-timeout.ts";
import { NetworkUnreachableError } from "../server-access.ts";
import type { DeviceFile } from "../system-controls.ts";
import {
  isOutboxItemOf,
  type OutboxFile,
  type OutboxItem,
  type OutboxStore,
} from "./outbox-store.ts";

export type OutboxSendOutcome =
  | "sent"
  /**
   * `noNetwork` ends the pass: the next items would only hit the same missing connection.
   * `cutOff` (a timeout or abort with the network up) lets the younger items go on; after `OUTBOX_CUT_OFF_ATTEMPTS` of them in a row the item fails.
   * `serverDown` (5xx, 408) names the server as the reason in the list.
   */
  | {
      readonly retry: true;
      readonly noNetwork?: true;
      readonly cutOff?: true;
      readonly serverDown?: true;
    }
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
/** Cut-off requests in a row one item may collect before it is listed as not sent, so a request that always hangs cannot hold the queue forever. */
export const OUTBOX_CUT_OFF_ATTEMPTS = 5;
export const OUTBOX_UNEXPECTED_ERROR_KEY = "kumiko.native.outbox.error.unexpected";
export const OUTBOX_NO_CONNECTION_KEY = "kumiko.native.outbox.error.noConnection";
export const OUTBOX_SERVER_UNAVAILABLE_KEY = "kumiko.native.outbox.error.serverUnavailable";
export const OUTBOX_GAVE_UP_KEY = "kumiko.native.outbox.error.gaveUp";

/** Starts `run` after `ms`; the returned function cancels it. */
export type OutboxSchedule = (run: () => void, ms: number) => () => void;

function isNoNetworkStatus(status: number | undefined): status is undefined | 0 {
  return status === undefined || status === 0;
}

function isServerDownStatus(status: number | undefined): boolean {
  return status === 408 || (status !== undefined && status >= 500);
}

// 401 counts too: the session ended, the items wait for the same user to sign in again.
function isRetryableStatus(status: number | undefined): boolean {
  return (
    isNoNetworkStatus(status) || status === 401 || status === 408 || status === 429 || status >= 500
  );
}

function retryOutcomeOf(status: number | undefined): OutboxSendOutcome {
  return isServerDownStatus(status) ? { retry: true, serverDown: true } : { retry: true };
}

// Creating a record whose id already has events: an earlier attempt arrived and only its answer was lost.
function isAlreadyCreated(error: DispatcherError, createdId: string): boolean {
  return (
    error.code === "version_conflict" &&
    error.details?.["entityId"] === createdId &&
    error.details["expectedVersion"] === 0
  );
}

// The live dispatcher reports an abort or a timeout with status 0, like a missing network.
function isCutOffDispatch(error: DispatcherError): boolean {
  return (
    isNoNetworkStatus(error.httpStatus) &&
    (error.code === "aborted" || error.details?.["timedOut"] === true)
  );
}

/**
 * The outcome a sender returns for a failed dispatcher call: network, 5xx and 429 are tried again, everything else fails.
 * An aborted or timed-out call is `cutOff`, so it does not stop the younger entries.
 * `createdId` is the id the call creates a record with: if that record exists already, the entry counts as sent.
 */
export function outboxOutcomeOfError(
  error: DispatcherError,
  createdId?: string,
): OutboxSendOutcome {
  if (createdId !== undefined && isAlreadyCreated(error, createdId)) return "sent";
  if (isCutOffDispatch(error)) return { retry: true, cutOff: true };
  if (isNoNetworkStatus(error.httpStatus)) return { retry: true, noNetwork: true };
  if (!isRetryableStatus(error.httpStatus)) return { failed: error.i18nKey };
  return retryOutcomeOf(error.httpStatus);
}

// A request cut off by a timeout or an abort ended without an answer: the server may just be slow or stopped, so it is tried again.
function isCutOffRequest(error: unknown): boolean {
  if (error instanceof RequestTimedOutError) return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

// Only a request that never reached the server (or was cut off without an answer) is a network failure; any other TypeError is a bug in the sender or its data and fails the item.
function outcomeOfThrown(error: unknown): OutboxSendOutcome {
  if (isCutOffRequest(error)) return { retry: true, cutOff: true };
  if (error instanceof FileUploadFailedError) {
    if (!error.fromServer) return { retry: true, noNetwork: true };
    if (!isRetryableStatus(error.httpStatus)) {
      return { failed: error.i18nKey ?? OUTBOX_UNEXPECTED_ERROR_KEY };
    }
    return retryOutcomeOf(error.httpStatus);
  }
  if (error instanceof NetworkUnreachableError) return { retry: true, noNetwork: true };
  return { failed: OUTBOX_UNEXPECTED_ERROR_KEY };
}

function cutOffsInARow(item: OutboxItem): number {
  return (item.cutOffs ?? 0) + 1;
}

// The reason stays on the waiting item, so the list can say why it has not gone out yet; 401 and 429 carry none, the server did answer.
function retriedItem(
  current: OutboxItem,
  outcome: { readonly noNetwork?: true; readonly cutOff?: true; readonly serverDown?: true },
  exhausted: boolean,
): OutboxItem {
  const { errorKey: _previous, cutOffs: _inARow, ...rest } = current;
  const errorKey = reasonKeyOf(outcome);
  return {
    ...rest,
    state: exhausted ? "failed" : "waiting",
    attempts: current.attempts + 1,
    ...(outcome.cutOff === true && { cutOffs: cutOffsInARow(current) }),
    ...(errorKey !== undefined && { errorKey }),
    ...(exhausted && { errorKey: OUTBOX_GAVE_UP_KEY }),
  };
}

function reasonKeyOf(outcome: {
  readonly noNetwork?: true;
  readonly cutOff?: true;
  readonly serverDown?: true;
}): string | undefined {
  if (outcome.noNetwork === true || outcome.cutOff === true) return OUTBOX_NO_CONNECTION_KEY;
  return outcome.serverDown === true ? OUTBOX_SERVER_UNAVAILABLE_KEY : undefined;
}

type PassResult = "done" | "retry-later";

// Which runner is sending an item right now; a replaced runner may still be mid-send when its successor starts.
const sendersByStore = new WeakMap<OutboxStore, Map<string, object>>();

function sendersOf(store: OutboxStore): Map<string, object> {
  const known = sendersByStore.get(store);
  if (known !== undefined) return known;
  const created = new Map<string, object>();
  sendersByStore.set(store, created);
  return created;
}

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
  const self = {};
  const sendingNow = sendersOf(store);
  let releasing = false;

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

  function isStuckSending(item: OutboxItem): boolean {
    if (item.state !== "sending" || sendingNow.has(item.id) || store.isSent(item.id)) return false;
    return isOutboxItemOf(item, userId, tenantId);
  }

  // A write after the send attempt can fail (disk full) and leave "sending" behind, which nothing would pick up again.
  async function releaseStuckSending(): Promise<void> {
    releasing = true;
    try {
      for (const item of store.snapshot()) {
        if (!isStuckSending(item)) continue;
        await store.update(item.id, (current) => ({ ...current, state: "waiting" }));
      }
    } finally {
      releasing = false;
    }
  }

  // "no-network" ends the pass: the next items would only hit the same missing connection.
  async function sendAndRecord(
    item: OutboxItem,
    sender: OutboxSender,
  ): Promise<PassResult | "no-network"> {
    sendingNow.set(item.id, self);
    try {
      const outcome = await sendOne(item, sender);
      if (outcome === "sent") {
        await store.removeSent(item.id);
        retryStep = 0;
        return "done";
      }
      if ("retry" in outcome) {
        const exhausted = outcome.cutOff === true && cutOffsInARow(item) >= OUTBOX_CUT_OFF_ATTEMPTS;
        await store.update(item.id, (current) => retriedItem(current, outcome, exhausted));
        if (outcome.noNetwork === true) return "no-network";
        return exhausted ? "done" : "retry-later";
      }
      await store.update(item.id, (current) => ({
        ...current,
        state: "failed",
        attempts: current.attempts + 1,
        errorKey: outcome.failed,
      }));
      return "done";
    } finally {
      // Right after the store write, not one await later: by then a successor may have put its own mark on the item.
      sendingNow.delete(item.id);
    }
  }

  // Each waiting item gets one try per pass, so one the server keeps refusing never holds back the younger ones.
  async function drain(): Promise<PassResult> {
    // A failed clean-up must not hold back the items that did load.
    await store.ready.catch(() => undefined);
    // Removing first: a sent item must not be written back to waiting, and a full disk is freed by the removal.
    for (const item of store.snapshot()) {
      if (store.isSent(item.id)) await store.removeSent(item.id);
    }
    await releaseStuckSending();
    const triedThisPass = new Set<string>();
    let result: PassResult = "done";
    while (!stopped && !options.isOffline()) {
      const item = nextSendable(triedThisPass);
      const sender = item === undefined ? undefined : options.senders()[item.kind];
      if (item === undefined || sender === undefined) return result;
      triedThisPass.add(item.id);
      const recorded = await sendAndRecord(item, sender);
      if (recorded === "no-network") return "retry-later";
      if (recorded === "retry-later") result = "retry-later";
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

  const itemStates = () => new Map(store.snapshot().map((item) => [item.id, item.state]));

  // A replaced runner puts its item back to "waiting" after this one finished its pass; without a nudge it would lie until the next foreground.
  let lastStates = itemStates();
  const stopWatching = store.subscribe(() => {
    const previous = lastStates;
    lastStates = itemStates();
    const releasedByOther = store.snapshot().some((item) => {
      if (item.state !== "waiting" || previous.get(item.id) !== "sending") return false;
      return sendingNow.get(item.id) !== self && isOutboxItemOf(item, userId, tenantId);
    });
    if (releasedByOther && !releasing) kick();
  });

  return {
    kick,
    stop: () => {
      stopped = true;
      stopWatching();
      cancelTimer?.();
      cancelTimer = undefined;
    },
  };
}
