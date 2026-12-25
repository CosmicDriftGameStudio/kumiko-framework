// Settles what a chat call consumed when it did not end with a clean response:
// a stream the consumer abandoned, a stream that threw mid-way, a call that
// failed after the provider already reported usage. Shared by the metering
// wrapper (books it) and withProvenance (logs it), so both agree.
//
// Client-safe: no node imports.

import { scanPdfStructure } from "./pdf-structure-scan.ts";
import { isCallAbortError } from "./provider-failure.ts";
import type {
  ChatRequest,
  ChatResponse,
  ChatStreamDelta,
  ContentBlock,
  TokenUsage,
} from "./types.ts";

/** An error that knows what the failed call already consumed. */
export interface UsageBearingError extends Error {
  readonly usage: TokenUsage;
  /** True when `usage` was estimated from streamed characters, not reported. */
  readonly usageEstimated?: boolean;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isUsageBearingError(error: unknown): error is UsageBearingError {
  if (!(error instanceof Error) || !("usage" in error)) return false;
  const { usage } = error;
  return (
    typeof usage === "object" &&
    usage !== null &&
    "inputTokens" in usage &&
    "outputTokens" in usage &&
    isFiniteNumber(usage.inputTokens) &&
    isFiniteNumber(usage.outputTokens)
  );
}

/** Lets a failed stream's error carry what the call already consumed, so a caller that only sees
 *  the error (the usage deltas were stripped on the way) books it instead of releasing a reservation. */
export function attachSettledUsage(error: unknown, settled: SettledUsage | undefined): void {
  // skip: nothing consumed, no error object to carry it, or it already carries its own usage
  if (settled === undefined || !(error instanceof Error) || isUsageBearingError(error)) return;
  Object.assign(error, {
    usage: settled.usage,
    ...(settled.estimated && { usageEstimated: true }),
  });
}

export type UsageOutcome =
  | { readonly kind: "done"; readonly response: ChatResponse }
  | { readonly kind: "error"; readonly error: unknown }
  | { readonly kind: "aborted" };

export type SettledUsage = { readonly usage: TokenUsage; readonly estimated: boolean };

export type UsageTracker = {
  /** Feeds one delta in; false = the delta is bookkeeping and must not reach the consumer. */
  readonly observe: (delta: ChatStreamDelta) => boolean;
  /** undefined = nothing to book. */
  readonly settle: (outcome: UsageOutcome) => SettledUsage | undefined;
};

const CHARS_PER_TOKEN = 4;

const tokensForChars = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);

// A heuristic, not a bound: ASCII runs at 4 chars per token (dense text such as code or digits can
// tokenize denser), everything else (CJK, emoji) at one token per UTF-16 unit.

// Base64 payloads are billed by pixels / pages, not characters: counting them as text would
// over-reserve by orders of magnitude and trip the monthly cap on one attachment.
const IMAGE_TOKENS = 1600;
const PDF_TOKENS_PER_PAGE = 3000;
// Compressed object streams hide the page objects; assume dense pages then.
const PDF_FALLBACK_BYTES_PER_PAGE = 100 * 1024;
// Hard bound on scan work: PDFs beyond this are scanned only up to here, the size estimate still uses the full length.
const PDF_MAX_SCANNED_BYTES = 32 * 1024 * 1024;
// Anthropic PDF page limit per request: a larger PDF is rejected, so it can never cost more than this.
const PDF_MAX_PAGES = 100;

type BinaryBlock = Extract<ContentBlock, { readonly data: string }>;

function isBinaryBlock(block: ContentBlock): block is BinaryBlock {
  return "data" in block;
}

function pdfPageCount(base64: string): number {
  const pdf = Buffer.from(base64, "base64");
  const scan = scanPdfStructure(pdf.subarray(0, PDF_MAX_SCANNED_BYTES).toString("latin1"));
  const byteEstimate = Math.ceil(pdf.length / PDF_FALLBACK_BYTES_PER_PAGE);
  // A /Pages /Count can be a decoy or stale and object streams can hide the real page tree, so
  // neither it nor the visible page objects lower the byte estimate once an object stream is present.
  // Price: large scans with an object stream are over-estimated by size, also where the estimate
  // is booked as actual usage (a call cut by abort or deadline before the first usage delta).
  const structureIncomplete =
    scan.hasObjectStream || scan.truncated || pdf.length > PDF_MAX_SCANNED_BYTES;
  const pages = Math.max(
    scan.declaredPages,
    scan.pageObjects,
    structureIncomplete ? byteEstimate : 0,
  );
  return Math.min(PDF_MAX_PAGES, pages > 0 ? pages : Math.max(1, byteEstimate));
}

// Blocks are reused across agent rounds; decoding a history PDF every round would be pure waste.
const blockTokensCache = new WeakMap<BinaryBlock, number>();

function binaryBlockTokens(block: BinaryBlock): number {
  if (block.type === "image") return IMAGE_TOKENS;
  const cached = blockTokensCache.get(block);
  if (cached !== undefined) return cached;
  const tokens = pdfPageCount(block.data) * PDF_TOKENS_PER_PAGE;
  blockTokensCache.set(block, tokens);
  return tokens;
}

function withoutBinaryPayloads(messages: ChatRequest["messages"]): {
  messages: ChatRequest["messages"];
  binaryTokens: number;
} {
  let binaryTokens = 0;
  const stripped = messages.map((message) => {
    if (typeof message.content === "string") return message;
    const content = message.content.map((block) => {
      if (!isBinaryBlock(block)) return block;
      binaryTokens += binaryBlockTokens(block);
      return { ...block, data: "" };
    });
    return { ...message, content };
  });
  return { messages: stripped, binaryTokens };
}

export function estimateInputTokens(request: ChatRequest): number {
  const cacheable = withoutBinaryPayloads(request.cacheable);
  const dynamic = withoutBinaryPayloads(request.messages);
  const binaryTokens = cacheable.binaryTokens + dynamic.binaryTokens;
  const serialized = JSON.stringify({
    cacheable: cacheable.messages,
    messages: dynamic.messages,
    tools: request.tools,
  });
  let asciiChars = 0;
  for (let index = 0; index < serialized.length; index++) {
    if (serialized.charCodeAt(index) < 0x80) asciiChars++;
  }
  return tokensForChars(asciiChars) + (serialized.length - asciiChars) + binaryTokens;
}

export function createUsageTracker(request: ChatRequest): UsageTracker {
  let firstDeltaSeen = false;
  let lastUsage: TokenUsage | undefined;
  let streamedChars = 0;

  return {
    observe(delta) {
      firstDeltaSeen = true;
      switch (delta.kind) {
        case "usage":
          lastUsage = delta.usage;
          return false;
        case "text":
          streamedChars += delta.text.length;
          return true;
        case "tool-call-start":
          streamedChars += delta.name.length;
          return true;
        case "tool-call-delta":
          streamedChars += delta.inputDelta.length;
          return true;
        case "tool-call-end":
        case "done":
          return true;
      }
    },

    settle(outcome) {
      if (outcome.kind === "done") return { usage: outcome.response.usage, estimated: false };
      if (outcome.kind === "error" && isUsageBearingError(outcome.error)) {
        return { usage: outcome.error.usage, estimated: outcome.error.usageEstimated === true };
      }
      // Connection failed before the first byte: the provider never started
      // the call, so nothing was consumed. A non-streaming chat() that throws
      // lands here too — without a usage-bearing error we cannot know whether
      // the provider billed anything, and inventing a number would book spend
      // that may not exist. The exception is a call cut by an abort or deadline:
      // the request was sent and the provider may bill it, so a client that
      // disconnects must not get the call for free.
      const requestSent =
        outcome.kind === "aborted" || (outcome.kind === "error" && isCallAbortError(outcome.error));
      if (!firstDeltaSeen && lastUsage === undefined && !requestSent) return undefined;

      const inputEstimated = lastUsage === undefined;
      const outputEstimate = tokensForChars(streamedChars);
      const reportedOutput = lastUsage?.outputTokens ?? 0;
      const outputTokens = Math.max(reportedOutput, outputEstimate);
      return {
        usage: {
          inputTokens: lastUsage?.inputTokens ?? estimateInputTokens(request),
          outputTokens,
          ...(lastUsage?.cacheCreationInputTokens !== undefined && {
            cacheCreationInputTokens: lastUsage.cacheCreationInputTokens,
          }),
          ...(lastUsage?.cacheReadInputTokens !== undefined && {
            cacheReadInputTokens: lastUsage.cacheReadInputTokens,
          }),
        },
        estimated: inputEstimated || outputTokens > reportedOutput,
      };
    },
  };
}
