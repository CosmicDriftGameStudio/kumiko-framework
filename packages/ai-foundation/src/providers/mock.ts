// Mock LLMProvider — deterministic, zero-network, scriptable. Used in
// every feature unit test so we don't pay tokens or depend on Anthropic
// availability.
//
// **Why scriptable instead of canned-response:** feature tests need to
// exercise multi-turn flows (refinement, validation-retry-loop) where
// the response depends on the request. A "always returns 'hello world'"
// mock can't drive those tests. The scripted-response model lets each
// test plant a sequence of responses; the mock pops them in order.
//
// **Why a mock not a stub of the SDK:** stubbing `@anthropic-ai/sdk`'s
// `client.messages.create` couples tests to the SDK's exact return
// shape. If the SDK adds a new content-block-type tomorrow, every AI
// test breaks. By mocking at the LLMProvider boundary, our tests
// exercise the provider-agnostic contract — exactly what feature callers
// see — and stay decoupled from SDK churn.

import type {
  ChatRequest,
  ChatResponse,
  ContentInputMimeType,
  LLMProvider,
  ModelCapabilities,
} from "./types.ts";
import { AI_EFFORTS, CONTENT_INPUT_MIME_TYPES } from "./types.ts";

// =============================================================================
// Public API
// =============================================================================

export type MockProviderConfig = {
  /** Override the default response that's used when no scripted
   *  response is queued. Useful for "happy path" tests that don't
   *  care about the exact reply. */
  readonly defaultResponse?: ChatResponse;
  /** Override the accepted document/image MIME types — defaults to all
   *  of them. Tests that assert on `attachment_type_unsupported`
   *  restrict this to simulate a provider that can't see PDFs. */
  readonly inputMimeTypes?: readonly ContentInputMimeType[];
  /** Override single capabilities (limits, efforts, streaming) — the defaults are generous. */
  readonly capabilities?: Partial<ModelCapabilities>;
};

const MOCK_OUTPUT_TOKEN_LIMIT = 200_000;

export type MockRequestCondition = {
  /** Text the request must contain: message text, text documents, tool results and tool-call inputs (as JSON), cacheable and messages alike. */
  readonly requestIncludes?: string | undefined;
  /** Name of a tool the request must offer. */
  readonly toolOffered?: string | undefined;
};

export class MockProviderHttpError extends Error {
  readonly httpStatus: number;
  constructor(httpStatus: number) {
    super(`mock provider answered HTTP ${httpStatus}`);
    this.name = "MockProviderHttpError";
    this.httpStatus = httpStatus;
  }
}

/**
 * Mock provider for tests. Returns scripted responses in FIFO order;
 * falls back to a default response if nothing's queued. Records every
 * request so tests can assert on what was sent (cacheable shape, tool
 * definitions, max-tokens, etc.).
 *
 * Usage:
 *   const provider = createMockProvider();
 *   provider.script({ text: "ticket summary", toolCalls: [], ... });
 *   await provider.chat(request);  // returns the scripted response
 *   provider.requests[0];           // inspect what was sent
 */
export type MockScriptOptions = {
  /** The answer goes to the first request matching the condition; requests that do not match leave it queued. */
  readonly when?: MockRequestCondition;
  /** chatStream pauses once, after at least `afterChars` characters of text were emitted, so a
   *  client (or a screenshot) can observe a half-streamed answer. */
  readonly streamHold?: { readonly afterChars: number; readonly ms: number };
};

export type MockProvider = LLMProvider & {
  /** Queue a response. Subsequent chat()/chatStream() calls pop in
   *  FIFO order. */
  readonly script: (response: ChatResponse, options?: MockScriptOptions) => void;
  /** Convenience: queue a tool-call-only response (stopReason="tool_use",
   *  text="", single toolCalls entry) — eliminates the repeated
   *  `script({ text: "", toolCalls: [{ id, name, input }], stopReason:
   *  "tool_use" })` boilerplate. */
  readonly scriptToolCall: (name: string, input: Readonly<Record<string, unknown>>) => void;
  /** Convenience: queue an error/refusal response (text="", toolCalls=[],
   *  stopReason="refusal"|"error"|"max_tokens") for negative-path tests
   *  that exercise refusal/error handling. */
  readonly scriptError: (reason: "refusal" | "error" | "max_tokens") => void;
  /** Queue a failure: the matching call throws a `MockProviderHttpError`, which `classifyProviderFailure` reads by its `httpStatus`. */
  readonly scriptFailure: (
    httpStatus: number,
    options?: { readonly when?: MockRequestCondition },
  ) => void;
  /** Every chat()/chatStream() call records its request, then waits until `releaseAnswers()`. */
  readonly holdAnswers: () => void;
  readonly releaseAnswers: () => void;
  /** Recorded requests, oldest first. Cleared by reset(). */
  readonly requests: readonly ChatRequest[];
  /** Convenience: assert the last chat() call carried the given text in
   *  its `cacheable` block. Throws with a clear message when
   *  `requests.length === 0` or the text is not found — replaces the
   *  manual `expect(provider.requests.at(-1)?.cacheable.some(...))`
   *  assertion. */
  readonly assertLastRequestCached: (text: string) => void;
  /** Drain queue + recorded requests. Tests usually call this in
   *  beforeEach to start clean. */
  readonly reset: () => void;
};

type QueuedAnswer =
  | {
      readonly kind: "response";
      readonly response: ChatResponse;
      readonly when?: MockRequestCondition;
    }
  | {
      readonly kind: "failure";
      readonly httpStatus: number;
      readonly when?: MockRequestCondition;
    };

const DEFAULT_RESPONSE: ChatResponse = {
  text: "(mock response — script() to override)",
  toolCalls: [],
  usage: { inputTokens: 0, outputTokens: 0 },
  stopReason: "end_turn",
};

export function createMockProvider(config: MockProviderConfig = {}): MockProvider {
  const fallback = config.defaultResponse ?? DEFAULT_RESPONSE;
  const queue: QueuedAnswer[] = [];
  const streamHolds = new WeakMap<ChatResponse, NonNullable<MockScriptOptions["streamHold"]>>();
  const requests: ChatRequest[] = [];
  let toolCallSeq = 0;

  let heldAnswers: PromiseWithResolvers<void> | undefined;

  const nextResponse = async (request: ChatRequest): Promise<ChatResponse> => {
    requests.push(request);
    if (heldAnswers) await heldAnswers.promise;
    const index = queue.findIndex(
      (entry) => entry.when === undefined || matchesCondition(request, entry.when),
    );
    const [entry] = index === -1 ? [] : queue.splice(index, 1);
    if (entry === undefined) return fallback;
    if (entry.kind === "failure") throw new MockProviderHttpError(entry.httpStatus);
    return entry.response;
  };

  const releaseAnswers = (): void => {
    heldAnswers?.resolve();
    heldAnswers = undefined;
  };

  return {
    id: "mock",
    displayName: "Mock Provider",
    capabilities: {
      efforts: AI_EFFORTS,
      maxOutputTokens: MOCK_OUTPUT_TOKEN_LIMIT,
      maxNonStreamingOutputTokens: MOCK_OUTPUT_TOKEN_LIMIT,
      inputMimeTypes: config.inputMimeTypes ?? CONTENT_INPUT_MIME_TYPES,
      toolUse: true,
      forcedToolChoice: true,
      streaming: true,
      ...config.capabilities,
    },
    chat: async (request) => nextResponse(request),
    chatStream: async function* (request) {
      const response = await nextResponse(request);
      // Emit text in chunks so streaming consumers exercise the same
      // delta-handling code-path they'd hit in production.
      const hold = streamHolds.get(response);
      let emitted = 0;
      let held = false;
      for (const chunk of chunkText(response.text)) {
        yield { kind: "text", text: chunk };
        emitted += chunk.length;
        if (hold !== undefined && !held && emitted >= hold.afterChars) {
          held = true;
          await new Promise((resolve) => setTimeout(resolve, hold.ms));
        }
      }
      for (const tool of response.toolCalls) {
        yield { kind: "tool-call-start", name: tool.name };
        yield {
          kind: "tool-call-delta",
          inputDelta: JSON.stringify(tool.input),
        };
        yield { kind: "tool-call-end" };
      }
      yield { kind: "done", response };
    },
    script: (response, options) => {
      if (options?.streamHold !== undefined) streamHolds.set(response, options.streamHold);
      queue.push({ kind: "response", response, ...(options?.when && { when: options.when }) });
    },
    scriptToolCall: (name, input) => {
      toolCallSeq += 1;
      queue.push({
        kind: "response",
        response: {
          text: "",
          toolCalls: [{ id: `toolu_mock_${toolCallSeq}`, name, input }],
          usage: { inputTokens: 0, outputTokens: 0 },
          stopReason: "tool_use",
        },
      });
    },
    scriptError: (reason) => {
      queue.push({
        kind: "response",
        response: {
          text: "",
          toolCalls: [],
          usage: { inputTokens: 0, outputTokens: 0 },
          stopReason: reason,
        },
      });
    },
    scriptFailure: (httpStatus, options) => {
      queue.push({
        kind: "failure",
        httpStatus,
        ...(options?.when && { when: options.when }),
      });
    },
    holdAnswers: () => {
      heldAnswers ??= Promise.withResolvers<void>();
    },
    releaseAnswers,
    get requests() {
      // Clone before returning. The TypeScript signature says
      // `readonly ChatRequest[]`, but a plain getter would still hand
      // out the live internal array — `(provider.requests as ChatRequest[])
      // .push(...)` would silently mutate test bookkeeping. Clone
      // makes the readonly contract honest at runtime.
      return [...requests];
    },
    assertLastRequestCached: (text) => {
      const last = requests.at(-1);
      if (!last) {
        throw new Error(
          `assertLastRequestCached("${text.slice(0, 40)}${text.length > 40 ? "…" : ""}"): no recorded requests — provider was never called.`,
        );
      }
      const found = last.cacheable.some((m) => messageContainsText(m, text));
      if (!found) {
        const sample = last.cacheable
          .map((m) => `[${m.role}] ${summarizeContent(m.content)}`)
          .join("\n  ");
        throw new Error(
          `assertLastRequestCached: text not found in last request's cacheable block.\n` +
            `  searched: "${text.slice(0, 80)}${text.length > 80 ? "…" : ""}"\n` +
            `  cacheable (${last.cacheable.length} message(s)):\n  ${sample}`,
        );
      }
    },
    reset: () => {
      queue.length = 0;
      requests.length = 0;
      toolCallSeq = 0;
      releaseAnswers();
    },
  };
}

function matchesCondition(request: ChatRequest, when: MockRequestCondition): boolean {
  const textMatches =
    when.requestIncludes === undefined || requestText(request).includes(when.requestIncludes);
  const toolMatches =
    when.toolOffered === undefined ||
    (request.tools ?? []).some((tool) => tool.name === when.toolOffered);
  return textMatches && toolMatches;
}

function requestText(request: ChatRequest): string {
  const parts: string[] = [];
  for (const message of [...request.cacheable, ...request.messages]) {
    if (typeof message.content === "string") {
      parts.push(message.content);
      continue;
    }
    for (const block of message.content) {
      if (block.type === "text") parts.push(block.text);
      else if (block.type === "tool_result") parts.push(block.content);
      else if (block.type === "tool_use") parts.push(JSON.stringify(block.input));
      else if (block.type === "document" && !("data" in block)) parts.push(block.text);
    }
  }
  return parts.join("\n");
}

// Helper: text-contains check over ChatMessage.content (string OR ContentBlock[]).
function messageContainsText(message: ChatRequest["cacheable"][number], text: string): boolean {
  const content = message.content;
  if (typeof content === "string") return content.includes(text);
  for (const block of content) {
    if (block.type === "text" && block.text.includes(text)) return true;
  }
  return false;
}

// Helper: human-readable preview of ChatMessage.content for error messages.
function summarizeContent(content: ChatRequest["cacheable"][number]["content"]): string {
  if (typeof content === "string") {
    return content.length > 60 ? `${content.slice(0, 60)}…` : content;
  }
  return content
    .map((b) => {
      if (b.type === "text") return b.text.length > 60 ? `${b.text.slice(0, 60)}…` : b.text;
      if (b.type === "tool_use") return `<tool_use ${b.name}>`;
      if (b.type === "document")
        return "data" in b ? "<document application/pdf>" : `<document ${b.mimeType}>${b.text}`;
      if (b.type === "image") return `<image ${b.mimeType}>`;
      return "<tool_result>";
    })
    .join(" + ");
}

/**
 * Split a text into ~32-char chunks so streaming consumers see more
 * than one delta. Smaller chunks would inflate the test event count
 * without proving anything; larger chunks would let bugs in
 * delta-concatenation slip through.
 */
function chunkText(text: string): readonly string[] {
  if (text.length === 0) return [];
  const chunkSize = 32;
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.slice(i, i + chunkSize));
  }
  return chunks;
}
