import { egress } from "@cosmicdrift/kumiko-framework/http";
import { createFallbackLogger, errorKindOf } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import { presentationOf } from "./push-presentation.ts";
import { pushTokenHashOf } from "./token-hash.ts";
import {
  DEVICE_NOT_REGISTERED_CODE,
  type PushMessage,
  PushPermanentError,
  type PushPresentation,
  type PushTransport,
} from "./types.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
export const EXPO_PUSH_ERROR_CODES = [
  DEVICE_NOT_REGISTERED_CODE,
  "InvalidCredentials",
  "MessageTooBig",
  "MessageRateExceeded",
  "MismatchSenderId",
] as const;

// A retry cannot fix these: the token is gone, the credentials are wrong or the message is too big.
const PERMANENT_ERROR_CODES: ReadonlySet<string> = new Set([
  DEVICE_NOT_REGISTERED_CODE,
  "InvalidCredentials",
  "MessageTooBig",
  "MismatchSenderId",
]);
const RECEIPT_DELAY_MS = 60_000;
const RECEIPT_RETRY_DELAY_MS = 300_000;
const RECEIPT_MAX_ATTEMPTS = 3;
const FETCH_TIMEOUT_MS = 10_000;
const RECEIPT_BATCH_SIZE = 1000;
const HASH_PREFIX_LENGTH = 8;
const externalFetch = egress({ kind: "external" });

const detailsSchema = z.object({ error: z.string().optional() });

const ticketSchema = z.object({
  data: z.object({
    id: z.string().optional(),
    status: z.enum(["ok", "error"]),
    details: detailsSchema.optional(),
  }),
});

const receiptsSchema = z.object({
  data: z.record(
    z.string(),
    z.object({
      status: z.enum(["ok", "error"]),
      details: detailsSchema.optional(),
    }),
  ),
});

type ExpoPushErrorCode = (typeof EXPO_PUSH_ERROR_CODES)[number] | "other";

export function expoErrorCodeOf(raw: string | undefined): ExpoPushErrorCode {
  return EXPO_PUSH_ERROR_CODES.find((code) => code === raw) ?? "other";
}

interface PendingTicket {
  readonly id: string;
  readonly tokenHash: string;
  readonly attempts: number;
}

export interface ExpoPushTransportOptions {
  readonly presentation?: (message: PushMessage) => PushPresentation;
  /** Expo access token; projects with "Enhanced Security for Push Notifications" refuse requests without it. */
  readonly accessToken?: string;
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  readonly schedule?: (run: () => Promise<void>, delayMs: number) => void;
  readonly log?: { info(message: string): void; warn(message: string): void };
  readonly onDeviceNotRegistered?: (tokenHash: string) => Promise<void>;
}

function isClientRejection(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function hashPrefixOf(tokenHash: string): string {
  return tokenHash.slice(0, HASH_PREFIX_LENGTH);
}

function scheduleWithTimer(run: () => Promise<void>, delayMs: number): void {
  const timer = setTimeout(() => void run(), delayMs);
  timer.unref?.();
}

interface ChunkResult {
  ok: number;
  error: number;
  unresolved: PendingTicket[];
}

export function createExpoPushTransport(options?: ExpoPushTransportOptions): PushTransport {
  const doFetch = options?.fetch ?? externalFetch;
  const schedule = options?.schedule ?? scheduleWithTimer;
  const log = options?.log ?? createFallbackLogger("push");
  const onDeviceNotRegistered = options?.onDeviceNotRegistered;
  const presentation = options?.presentation;
  const requestHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    ...(options?.accessToken !== undefined && { Authorization: `Bearer ${options.accessToken}` }),
  };

  // Expo asks senders to stop sending to a token it reports as unregistered.
  async function removeDeadDevice(tokenHash: string): Promise<void> {
    if (onDeviceNotRegistered === undefined) return;
    try {
      await onDeviceNotRegistered(tokenHash);
    } catch (err) {
      log.warn(`push.unregister_failed ${hashPrefixOf(tokenHash)} ${errorKindOf(err)}`);
    }
  }
  // ponytail: tickets live in memory only, a restart inside the wait loses them; a table only once that hurts.
  // An unresolved receipt is asked for again (60 s, +5 min, +5 min); only after the last try it counts as pending.
  let fresh: PendingTicket[] = [];
  let flushScheduled = false;

  async function resolveChunk(chunk: readonly PendingTicket[]): Promise<ChunkResult> {
    const result: ChunkResult = { ok: 0, error: 0, unresolved: [] };
    try {
      const response = await doFetch(EXPO_RECEIPTS_URL, {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({ ids: chunk.map((ticket) => ticket.id) }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        log.warn(`push.receipts fetch_failed ${response.status}`);
        result.unresolved.push(...chunk);
        return result;
      }
      const { data } = receiptsSchema.parse(await response.json());
      for (const ticket of chunk) {
        const receipt = data[ticket.id];
        if (receipt === undefined) {
          result.unresolved.push(ticket);
        } else if (receipt.status === "ok") {
          result.ok += 1;
        } else {
          result.error += 1;
          const code = expoErrorCodeOf(receipt.details?.error);
          log.warn(`push.receipt ${code} ${hashPrefixOf(ticket.tokenHash)}`);
          if (code === DEVICE_NOT_REGISTERED_CODE) await removeDeadDevice(ticket.tokenHash);
        }
      }
    } catch (err) {
      log.warn(`push.receipts fetch_failed ${errorKindOf(err)}`);
      return { ok: 0, error: 0, unresolved: [...chunk] };
    }
    return result;
  }

  async function flush(batch: readonly PendingTicket[]): Promise<void> {
    let ok = 0;
    let error = 0;
    const unresolved: PendingTicket[] = [];
    for (let start = 0; start < batch.length; start += RECEIPT_BATCH_SIZE) {
      const chunk = await resolveChunk(batch.slice(start, start + RECEIPT_BATCH_SIZE));
      ok += chunk.ok;
      error += chunk.error;
      unresolved.push(...chunk.unresolved);
    }
    const retries = unresolved
      .map((ticket) => ({ ...ticket, attempts: ticket.attempts + 1 }))
      .filter((ticket) => ticket.attempts < RECEIPT_MAX_ATTEMPTS);
    log.info(
      `push.receipts ok=${ok} error=${error} retrying=${retries.length} gave_up=${unresolved.length - retries.length}`,
    );
    if (retries.length > 0) schedule(() => flush(retries), RECEIPT_RETRY_DELAY_MS);
  }

  function scheduleFirstFlush() {
    if (flushScheduled) return;
    flushScheduled = true;
    schedule(() => {
      const batch = fresh;
      fresh = [];
      flushScheduled = false;
      return flush(batch);
    }, RECEIPT_DELAY_MS);
  }

  return {
    async send(message) {
      const response = await doFetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          ...presentationOf(message, presentation),
          to: message.token,
          title: message.title,
          body: message.body,
          data: message.data,
          ...(message.timeToLiveSeconds !== undefined && { ttl: message.timeToLiveSeconds }),
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        const reason = `expo push failed with status ${response.status}`;
        // A 4xx other than 408 and 429 rejects this request itself; sending it again cannot help.
        if (isClientRejection(response.status)) throw new PushPermanentError(reason);
        throw new Error(reason);
      }
      const { data: ticket } = ticketSchema.parse(await response.json());
      const tokenHash = pushTokenHashOf(message.token);
      if (ticket.status === "ok") {
        if (ticket.id !== undefined) {
          fresh.push({ id: ticket.id, tokenHash, attempts: 0 });
          scheduleFirstFlush();
        }
        return;
      }
      const code = expoErrorCodeOf(ticket.details?.error);
      log.warn(`push.ticket ${code} ${hashPrefixOf(tokenHash)}`);
      if (code === DEVICE_NOT_REGISTERED_CODE) await removeDeadDevice(tokenHash);
      // The code, never Expo's free text: that can carry the push token and delivery logs the message.
      if (PERMANENT_ERROR_CODES.has(code)) throw new PushPermanentError(code);
      throw new Error(code);
    },
  };
}
