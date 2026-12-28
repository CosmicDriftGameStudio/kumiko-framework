import { AsyncLocalStorage } from "node:async_hooks";
import { markCallNotSent, ProviderCallNotSentError } from "./provider-failure.ts";
import type {
  ChatRequest,
  ChatResponse,
  ChatStreamDelta,
  LLMProvider,
  TokenUsage,
} from "./types.ts";
import { createUsageTracker, type UsageOutcome } from "./usage-settlement.ts";

/** What admit holds for one call: exactly one of book (usage known) or release (nothing consumed). */
export type AiCallSpendHold = {
  readonly book: (usage: TokenUsage) => Promise<void>;
  readonly release: () => Promise<void>;
  /** Output tokens the hold still covers; the call is clamped to it. Absent: no ceiling. */
  readonly maxTokensCeiling?: number;
};

// Rides on request.maxTokensCeiling, which model-settings applies after prompt and tenant settings.
function withHoldCeiling(request: ChatRequest, hold: AiCallSpendHold): ChatRequest {
  const ceiling = hold.maxTokensCeiling;
  if (ceiling === undefined) return request;
  return { ...request, maxTokensCeiling: Math.min(request.maxTokensCeiling ?? ceiling, ceiling) };
}

/** admit throws (e.g. CapExceededError) to refuse a call before the provider sees it;
 *  book and release must never throw, the call is already paid or never started. */
export type AiCallSpendMeter = {
  readonly admit: (request: ChatRequest) => Promise<AiCallSpendHold>;
};

const spendMeterStorage = new AsyncLocalStorage<AiCallSpendMeter>();

export function withAiCallSpendMeter<T>(meter: AiCallSpendMeter, fn: () => Promise<T>): Promise<T> {
  return spendMeterStorage.run(meter, fn);
}

// A refused or already aborted call never reached the provider: nothing to book.
async function admitCall(meter: AiCallSpendMeter, request: ChatRequest): Promise<AiCallSpendHold> {
  const hold = await meter.admit(request).catch((error: unknown) => {
    throw markCallNotSent(error);
  });
  if (request.signal?.aborted) {
    await hold.release();
    throw new ProviderCallNotSentError(request.signal.reason);
  }
  return hold;
}

async function* meteredStream(
  original: (request: ChatRequest) => AsyncIterable<ChatStreamDelta>,
  meter: AiCallSpendMeter,
  request: ChatRequest,
): AsyncIterable<ChatStreamDelta> {
  const hold = await admitCall(meter, request);
  const tracker = createUsageTracker(request);
  let settledOnce = false;
  const settleOnce = async (outcome: UsageOutcome): Promise<void> => {
    if (settledOnce) return;
    settledOnce = true;
    const settled = tracker.settle(outcome);
    if (settled) await hold.book(settled.usage);
    else await hold.release();
  };
  try {
    for await (const delta of original(withHoldCeiling(request, hold))) {
      tracker.observe(delta);
      if (delta.kind === "done") await settleOnce({ kind: "done", response: delta.response });
      // usage deltas pass through: withProvenance, outside, strips them
      yield delta;
    }
  } catch (error) {
    await settleOnce({ kind: "error", error });
    throw error;
  } finally {
    await settleOnce({ kind: "aborted" });
  }
}

export function withScopedSpendMetering(provider: LLMProvider): LLMProvider {
  const originalChat = provider.chat.bind(provider);
  const chat = async (request: ChatRequest): Promise<ChatResponse> => {
    const meter = spendMeterStorage.getStore();
    if (meter === undefined) return originalChat(request);
    const hold = await admitCall(meter, request);
    const tracker = createUsageTracker(request);
    const bookOutcome = async (outcome: UsageOutcome): Promise<void> => {
      const settled = tracker.settle(outcome);
      if (settled) await hold.book(settled.usage);
      else await hold.release();
    };
    let response: ChatResponse;
    try {
      response = await originalChat(withHoldCeiling(request, hold));
    } catch (error) {
      await bookOutcome({ kind: "error", error });
      throw error;
    }
    await bookOutcome({ kind: "done", response });
    return response;
  };

  const originalChatStream = provider.chatStream?.bind(provider);
  // Not an async generator: the store must be read at call time, ALS does not survive a yield.
  const chatStream = originalChatStream
    ? (request: ChatRequest): AsyncIterable<ChatStreamDelta> => {
        const meter = spendMeterStorage.getStore();
        return meter === undefined
          ? originalChatStream(request)
          : meteredStream(originalChatStream, meter, request);
      }
    : undefined;

  // Object.create keeps prototype members (capabilities, id) that a spread would drop.
  const wrapped = Object.create(provider) as LLMProvider;
  Object.defineProperty(wrapped, "chat", {
    value: chat,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  if (chatStream) {
    Object.defineProperty(wrapped, "chatStream", {
      value: chatStream,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return wrapped;
}
