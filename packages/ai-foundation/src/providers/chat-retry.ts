import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { classifyProviderFailure, ProviderCallNotSentError } from "./provider-failure.ts";

// A timeout or a 429 is never retried: a retry would multiply the cost and the deadline, and a
// 429 Retry-After can be minutes. Only short, transient server faults are worth another attempt.
export const CHAT_MAX_RETRIES = 2;
export const MAX_RETRY_WAIT_MS = 5000;
const BACKOFF_BASE_MS = 500;

export type ChatRetryOptions = {
  readonly signal: AbortSignal | undefined;
  readonly totalTimeoutMs: number;
  readonly isRetryableConnectionError?: (error: unknown) => boolean;
};

function headerNumber(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (raw === null || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function serverHintMs(error: unknown): number | undefined {
  const headers = propertyOf(error, "headers");
  if (!(headers instanceof Headers)) return undefined;
  const ms = headerNumber(headers, "retry-after-ms");
  if (ms !== undefined) return ms;
  const seconds = headerNumber(headers, "retry-after");
  return seconds === undefined ? undefined : seconds * 1000;
}

export function retryWaitMs(error: unknown, attempt: number): number {
  const wait = serverHintMs(error) ?? BACKOFF_BASE_MS * 2 ** attempt;
  return Math.min(wait, MAX_RETRY_WAIT_MS);
}

function isRetryableChatFailure(error: unknown, options: ChatRetryOptions): boolean {
  return (
    classifyProviderFailure(error).failureClass === "unavailable" ||
    (options.isRetryableConnectionError?.(error) ?? false)
  );
}

function sleepUnlessAborted(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ProviderCallNotSentError(signal.reason));
    const onAbort = () => {
      clearTimeout(timer);
      // The retry was never sent; the signal's reason stays in the cause chain so a deadline still reads as a timeout.
      reject(new ProviderCallNotSentError(signal?.reason));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function withChatRetries<T>(
  run: (remainingMs: number) => Promise<T>,
  options: ChatRetryOptions,
): Promise<T> {
  const deadline = Date.now() + options.totalTimeoutMs;
  for (let attempt = 0; ; attempt++) {
    try {
      return await run(deadline - Date.now());
    } catch (error) {
      if (attempt >= CHAT_MAX_RETRIES || !isRetryableChatFailure(error, options)) throw error;
      const waitMs = retryWaitMs(error, attempt);
      if (deadline - Date.now() <= waitMs) throw error;
      await sleepUnlessAborted(waitMs, options.signal);
    }
  }
}
