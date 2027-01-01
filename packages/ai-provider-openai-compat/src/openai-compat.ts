// OpenAI-Compat LLMProvider — concrete implementation against the
// OpenAI Chat-Completions API contract (`POST /v1/chat/completions`).
//
// **Why this single adapter covers many backends:**
//   OpenAI's API has become the lingua franca. ALL of these speak it
//   1:1 (some with minor quirks, all hit the same endpoint shape):
//     - api.openai.com (the original)
//     - Ollama        — http://localhost:11434/v1
//     - vLLM          — http://<vllm-server>/v1
//     - llama.cpp     — http://<llama-server>/v1
//     - DeepSeek-API
//     - OpenRouter (proxy to many providers)
//     - LM Studio, text-generation-webui (local UIs that expose OpenAI-compat)
//   One provider implementation covers bring-your-own-key and local LLMs
//   (EU compliance).
//
// **Streaming:** `chatStream` speaks the SSE variant of the same endpoint
//   (`stream: true`) and assembles the identical ChatResponse `chat` returns.
//
// **What's NOT here (intentionally):**
//   - **OpenAI-SDK dependency** — direct-fetch against the documented
//     HTTP contract. OpenAI's Node SDK is 100+ files of retry/streaming/
//     tool-runner overhead; for our 1-shot tool-use pattern a 50-LOC
//     fetch is enough. Keeps ai-foundation dep-light.
//   - **Anthropic-style cache_control** — OpenAI doesn't expose a
//     prefix-cache primitive. The provider silently ignores
//     `cacheable` vs `messages` distinction and sends them as one
//     ordered array. Only toward OpenRouter (endpoint host openrouter.ai)
//     the last `cacheable` entry is marked `cache_control: ephemeral`,
//     which OpenRouter forwards to backends that cache by breakpoint.
//   - **Reasoning-effort for plain chat models** — only a model whose tenant
//     profile sets `reasoningApi` gets `reasoning_effort`. `max_completion_tokens`
//     goes to those and to api.openai.com; every other server gets `max_tokens`.

import type {
  AiEffort,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ChatStreamDelta,
  LLMProvider,
  ModelCapabilities,
  ProviderRouting,
  TokenUsage,
  ToolCall,
  ToolDefinition,
  UsageBearingError,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  CHAT_CALL_TIMEOUT_MS,
  endpointEgressPolicy,
  retryAfterSecondsFromHeader,
  withChatRetries,
  withoutTrailingSlashes,
} from "@cosmicdrift/kumiko-ai-foundation";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { UNPROFILED_MODEL_PROFILE } from "./model-profile.ts";
import { isOpenRouterEndpoint } from "./provider-routing.ts";
import { readErrorBody, readTextCapped } from "./response-cap.ts";

// =============================================================================
// Config
// =============================================================================

export type OpenAICompatProviderConfig = {
  /** API key sent as `Authorization: Bearer <key>`. For local Ollama /
   *  vLLM that don't require auth, pass an empty string — the
   *  Authorization header is then omitted entirely. Cloud endpoints
   *  (OpenAI, OpenRouter) reject missing auth; local servers happily
   *  ignore it. */
  readonly apiKey: string;
  /** Model id. No default — varies wildly between backends:
   *  OpenAI: "gpt-4o", "gpt-4-turbo", "o1-preview"
   *  Ollama: "llama3.1:70b", "mistral", "qwen2.5-coder:32b"
   *  vLLM:   the model-id you started the server with
   *  Mandatory because there's no sensible cross-backend default. */
  readonly model: string;
  /** Base URL — default `https://api.openai.com/v1`. Strip any
   *  trailing slash; we append `/chat/completions`. Common values:
   *    https://api.openai.com/v1            (OpenAI)
   *    http://localhost:11434/v1            (Ollama)
   *    http://<host>:<port>/v1              (vLLM, llama.cpp, LM Studio)
   *    https://openrouter.ai/api/v1         (OpenRouter) */
  readonly endpoint?: string;
  /** Send `max_completion_tokens` + `reasoning_effort` instead of `max_tokens`. */
  readonly reasoningApi?: boolean;
  /** Deadline for one chat call; default {@link CHAT_CALL_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
  /** Capabilities of `model`. ai-foundation rejects tool use on `toolUse: false` models before the call; `forcedToolChoice: false` is emulated here. */
  readonly capabilities?: ModelCapabilities;
  /** OpenRouter `provider` object sent with every chat request; omit for other backends. */
  readonly providerRouting?: ProviderRouting;
};

const DEFAULT_ENDPOINT = "https://api.openai.com/v1";
const MAX_STREAM_BYTES = 64 * 1024 * 1024;
const MAX_SSE_LINE_CHARS = 4 * 1024 * 1024;

function chatCallSignal(caller: AbortSignal | undefined, timeoutMs: number | undefined) {
  const deadline = AbortSignal.timeout(timeoutMs ?? CHAT_CALL_TIMEOUT_MS);
  return caller ? AbortSignal.any([caller, deadline]) : deadline;
}

function truncateForError(text: string): string {
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

// =============================================================================
// Public factory
// =============================================================================

export function createOpenAICompatProvider(config: OpenAICompatProviderConfig): LLMProvider {
  const capabilities = config.capabilities ?? UNPROFILED_MODEL_PROFILE.capabilities;
  const target = resolveChatCompletionsUrl(config.endpoint);
  // OpenAI's own reasoning models refuse max_tokens and its listing does not say which they are.
  const { hostname } = new URL(target);
  const towardOpenAi = hostname === "api.openai.com" || hostname.endsWith(".api.openai.com");

  async function post(
    request: ChatRequest,
    stream: boolean,
    timeoutMs: number | undefined = config.timeoutMs,
  ) {
    const body = buildBody(
      request,
      config.model,
      config.reasoningApi ?? false,
      config.providerRouting,
      capabilities.forcedToolChoice,
      isOpenRouterEndpoint(target),
      stream,
      towardOpenAi || config.reasoningApi,
    );
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    // Empty apiKey ⇒ omit Authorization. Local Ollama / vLLM have no
    // auth gate; cloud endpoints will respond with 401 which surfaces
    // as a clear error below. Keeps "Tenant configures Ollama" a
    // zero-dummy-value flow.
    if (config.apiKey.length > 0) {
      headers["Authorization"] = `Bearer ${config.apiKey}`;
    }
    const signal = chatCallSignal(request.signal, timeoutMs);
    let response: Response;
    try {
      response = await egress(endpointEgressPolicy(target))(target, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (cause) {
      // Covers both an egress policy rejection (non-public/blocked endpoint,
      // bad scheme, DNS failure) and a genuine network error — the specific
      // reason stays in the cause chain for structured logging.
      throw new Error(`openai-compat: request to ${target} failed`, { cause });
    }
    if (!response.ok) {
      const errorText = await readErrorBody(response);
      // Preserve the full body in `cause` for log-aggregators; the
      // message itself stays bounded so console output / error UIs
      // don't get swamped by a 50KB stack-trace.
      const err = new Error(
        `openai-compat: HTTP ${response.status} from ${target} — ${truncateForError(errorText)}`,
      );
      const retryAfterSeconds = retryAfterSecondsFromHeader(response.headers.get("retry-after"));
      Object.assign(err, {
        httpStatus: response.status,
        body: errorText,
        headers: response.headers,
        ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
      });
      throw err;
    }
    return { response, signal };
  }

  function finish(request: ChatRequest, completion: OpenAIChatCompletionResponse): ChatResponse {
    try {
      const mapped = mapResponse(completion);
      assertEmulatedToolCall(mapped, request, config.model, capabilities.forcedToolChoice);
      return mapped;
    } catch (error) {
      // The provider answered and may have billed the tokens; a mapping
      // failure must not hide that from metering.
      if (error instanceof Error && completion.usage != null) {
        Object.assign(error, { usage: mapUsage(completion) });
      }
      throw error;
    }
  }

  async function* wholeCompletionDeltas(
    request: ChatRequest,
    response: Response,
  ): AsyncGenerator<ChatStreamDelta> {
    const completed = finish(request, await readCompletion(response, target));
    if (completed.text.length > 0) yield { kind: "text", text: completed.text };
    yield { kind: "done", response: completed };
  }

  return {
    id: "openai-compat",
    displayName: "OpenAI-Compatible",
    capabilities,
    chat: async (request) => {
      // Only post() is retried: a 200 answer and its tool check must never run twice, the call is billed.
      const { response } = await withChatRetries(
        (remainingMs) => post(request, false, remainingMs),
        { signal: request.signal, totalTimeoutMs: config.timeoutMs ?? CHAT_CALL_TIMEOUT_MS },
      );
      return finish(request, await readCompletion(response, target));
    },
    chatStream: async function* (request) {
      let opened: Awaited<ReturnType<typeof post>>;
      try {
        opened = await post(request, true);
      } catch (error) {
        if (!isHttpBadRequest(error)) throw error;
        // Older Azure, vLLM and llama.cpp builds reject stream / stream_options with 400: ask once without.
        const { response } = await post(request, false);
        yield* wholeCompletionDeltas(request, response);
        // skip: the non-streaming retry already delivered the whole answer
        return;
      }
      const { response, signal } = opened;
      // Some backends ignore `stream: true` and answer with the plain JSON completion.
      if (response.headers.get("content-type")?.includes("application/json")) {
        yield* wholeCompletionDeltas(request, response);
        // skip: the whole answer was already delivered as one completion
        return;
      }
      const accumulator = createStreamAccumulator();
      const end = { sawDoneMarker: false };
      try {
        for await (const data of readSseData(response, signal, target, end)) {
          const json = parseStreamEvent(data, target, accumulator);
          yield* accumulator.absorb(json, target);
        }
      } catch (error) {
        if (error instanceof Error) withStreamUsage(error, accumulator);
        throw error;
      }
      if (!end.sawDoneMarker && !accumulator.finished()) {
        throw withStreamUsage(truncatedStreamError(target), accumulator);
      }
      yield* accumulator.closeToolCalls();
      yield { kind: "done", response: finish(request, accumulator.completion()) };
    },
  };
}

function isHttpBadRequest(error: unknown): boolean {
  return error instanceof Error && "httpStatus" in error && error.httpStatus === 400;
}

async function readCompletion(
  response: Response,
  target: string,
): Promise<OpenAIChatCompletionResponse> {
  const json = parseJsonOrThrow<unknown>(
    await readTextCapped(response, `openai-compat: response from ${target}`),
    `openai-compat response from ${target}`,
  );
  const envelope = errorEnvelopeSchema.safeParse(json);
  if (envelope.success) throw envelopeError(target, envelope.data.error);
  const parsed = chatCompletionResponseSchema.safeParse(json);
  if (!parsed.success) throw malformedError(target, parsed.error, json);
  return parsed.data;
}

function envelopeError(target: string, error: { message: string; code?: number | string }): Error {
  const err = new Error(
    `openai-compat: ${target} responded HTTP 200 with an error envelope — ${truncateForError(error.message)}`,
  );
  Object.assign(err, {
    ...(error.code !== undefined && { providerErrorCode: error.code }),
  });
  return err;
}

function malformedError(target: string, error: z.ZodError, json: unknown): Error {
  const malformed = new Error(
    `openai-compat: malformed response from ${target} — ${truncateForError(
      error.issues
        .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
        .join("; "),
    )}`,
  );
  // The provider answered and may have billed the tokens.
  const reported = z.object({ usage: usageSchema }).safeParse(json);
  if (reported.success && reported.data.usage != null) {
    Object.assign(malformed, { usage: mapUsage(reported.data) });
  }
  return malformed;
}

// =============================================================================
// Streaming (SSE)
// =============================================================================

/** Yields the payload of each `data:` line; comment lines (`: OPENROUTER PROCESSING`) and blanks are skipped, `[DONE]` ends. */
async function* readSseData(
  response: Response,
  signal: AbortSignal,
  target: string,
  end: { sawDoneMarker: boolean },
): AsyncGenerator<string> {
  if (response.body === null) {
    throw new Error(`openai-compat: ${target} answered the stream request without a body`);
  }
  const reader = response.body.getReader();
  // A fetch that ignores the signal for its body must not leave the read hanging past the deadline.
  const cancelOnAbort = () => void reader.cancel(signal.reason).catch(() => undefined);
  signal.addEventListener("abort", cancelOnAbort, { once: true });
  const decoder = new TextDecoder();
  let pending = "";
  let receivedBytes = 0;
  try {
    while (true) {
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch (cause) {
        throw streamTransportError(`openai-compat: stream from ${target} failed`, cause);
      }
      if (chunk.done) break;
      receivedBytes += chunk.value.byteLength;
      if (receivedBytes > MAX_STREAM_BYTES) {
        throw new Error(`openai-compat: stream from ${target} exceeds ${MAX_STREAM_BYTES} bytes`);
      }
      pending += decoder.decode(chunk.value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      if (pending.length > MAX_SSE_LINE_CHARS) {
        throw new Error(
          `openai-compat: stream from ${target} sent a line over ${MAX_SSE_LINE_CHARS} characters`,
        );
      }
      for (const line of lines) {
        const data = sseDataOf(line);
        if (data === undefined) continue;
        if (data === "[DONE]") {
          end.sawDoneMarker = true;
          // skip: [DONE] is the SSE end marker
          return;
        }
        yield data;
      }
    }
    // Checked before the leftover: a deadline cuts a line in half, and parsing that fragment would
    // hide the timeout behind a non-JSON error.
    if (signal.aborted) {
      throw new Error(`openai-compat: stream from ${target} interrupted`, { cause: signal.reason });
    }
    const last = sseDataOf(pending + decoder.decode());
    if (last === "[DONE]") end.sawDoneMarker = true;
    else if (last !== undefined) yield last;
  } finally {
    signal.removeEventListener("abort", cancelOnAbort);
    await reader.cancel().catch(() => undefined);
  }
}

// A dropped connection is the provider being unreachable: classified as unavailable, not a plain failure.
function streamTransportError(message: string, cause?: unknown): Error {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  Object.assign(error, { httpStatus: 503 });
  return error;
}

function truncatedStreamError(target: string): Error {
  return streamTransportError(
    `openai-compat: stream from ${target} ended without a finish reason or [DONE]`,
  );
}

function sseDataOf(rawLine: string): string | undefined {
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  if (!line.startsWith("data:")) return undefined;
  const data = line.slice("data:".length).trim();
  return data.length > 0 ? data : undefined;
}

function parseStreamEvent(
  data: string,
  target: string,
  accumulator: StreamAccumulator,
): z.infer<typeof streamChunkSchema> {
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch (cause) {
    throw withStreamUsage(
      new Error(`openai-compat: non-JSON event from ${target} — ${truncateForError(data)}`, {
        cause,
      }),
      accumulator,
    );
  }
  const envelope = errorEnvelopeSchema.safeParse(json);
  if (envelope.success) {
    throw withStreamUsage(envelopeError(target, envelope.data.error), accumulator);
  }
  const parsed = streamChunkSchema.safeParse(json);
  if (!parsed.success)
    throw withStreamUsage(malformedError(target, parsed.error, json), accumulator);
  return parsed.data;
}

function withStreamUsage(error: Error, accumulator: StreamAccumulator): Error {
  const usage = accumulator.usageSoFar();
  if (usage !== undefined && !("usage" in error)) Object.assign(error, { usage });
  return error;
}

type StreamedToolCallFragment = NonNullable<
  NonNullable<
    NonNullable<z.infer<typeof streamChunkSchema>["choices"]>[number]["delta"]
  >["tool_calls"]
>[number];

type StreamedToolCall = { id?: string; name: string; args: string; started: boolean };

type StreamAccumulator = {
  absorb(chunk: z.infer<typeof streamChunkSchema>, target: string): Generator<ChatStreamDelta>;
  closeToolCalls(): Generator<ChatStreamDelta>;
  finished(): boolean;
  completion(): OpenAIChatCompletionResponse;
  usageSoFar(): TokenUsage | undefined;
};

function createStreamAccumulator(): StreamAccumulator {
  let id: string | null | undefined;
  let model: string | null | undefined;
  let provider: string | null | undefined;
  let text = "";
  let finishReason: string | null | undefined;
  let usage: z.infer<typeof usageSchema>;
  // Parallel calls interleave their fragments, joined by index; a backend that omits the index
  // is joined by id; a fragment with neither continues the call started last, or the call at its
  // position when the chunk carries several.
  const calls = new Map<number, StreamedToolCall>();
  let latestKey = 0;

  function callKeyOf(
    fragment: StreamedToolCallFragment,
    position: number,
    isOnlyFragment: boolean,
  ): number {
    if (fragment.index != null) return fragment.index;
    if (fragment.id == null) return isOnlyFragment ? latestKey : position;
    const known = [...calls].find(([, call]) => call.id === fragment.id);
    if (known) return known[0];
    const latest = calls.get(latestKey);
    return latest && latest.id === undefined ? latestKey : calls.size;
  }

  function* absorbToolCallFragment(
    fragment: StreamedToolCallFragment,
    position: number,
    isOnlyFragment: boolean,
  ): Generator<ChatStreamDelta> {
    latestKey = callKeyOf(fragment, position, isOnlyFragment);
    const call = calls.get(latestKey) ?? { name: "", args: "", started: false };
    calls.set(latestKey, call);
    if (fragment.id != null) call.id ??= fragment.id;
    // Some backends repeat the full name on every fragment; it is set once.
    if (call.name.length === 0 && fragment.function?.name) call.name = fragment.function.name;
    if (!call.started && call.name.length > 0) {
      call.started = true;
      yield { kind: "tool-call-start", name: call.name };
    }
    const argumentFragment = fragment.function?.arguments;
    if (argumentFragment != null && argumentFragment.length > 0) {
      call.args += argumentFragment;
      yield { kind: "tool-call-delta", inputDelta: argumentFragment };
    }
  }

  return {
    *absorb(chunk) {
      id ??= chunk.id;
      model ??= chunk.model;
      provider ??= chunk.provider;
      if (chunk.usage != null) {
        usage = chunk.usage;
        yield { kind: "usage", usage: mapUsage({ usage }) };
      }
      for (const choice of chunk.choices ?? []) {
        if (choice.finish_reason != null) finishReason = choice.finish_reason;
        const delta = choice.delta;
        if (delta === null || delta === undefined) continue;
        if (delta.content != null && delta.content.length > 0) {
          text += delta.content;
          yield { kind: "text", text: delta.content };
        }
        const fragments = delta.tool_calls ?? [];
        for (const [position, fragment] of fragments.entries()) {
          yield* absorbToolCallFragment(fragment, position, fragments.length === 1);
        }
      }
    },
    finished: () => finishReason != null,
    *closeToolCalls() {
      for (const call of calls.values()) {
        if (call.started) yield { kind: "tool-call-end" };
      }
    },
    completion() {
      const toolCalls = [...calls.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, call]) => ({
          ...(call.id !== undefined && { id: call.id }),
          function: { name: call.name, arguments: call.args },
        }));
      return {
        id,
        model,
        provider,
        choices: [
          {
            message: { content: text, ...(toolCalls.length > 0 && { tool_calls: toolCalls }) },
            finish_reason: finishReason,
          },
        ],
        usage,
      };
    },
    usageSoFar() {
      return usage == null ? undefined : mapUsage({ usage });
    },
  };
}

// =============================================================================
// Pure helpers — exported so tests can hit them without HTTP
// =============================================================================

function mapCacheable(request: ChatRequest, markCacheBreakpoint: boolean): OpenAIChatMessage[] {
  const mappedPerMessage = request.cacheable.map(mapMessage);
  const cacheable = mappedPerMessage.flat();
  if (!markCacheBreakpoint) return cacheable;
  const tailIndex = markLastMarkableAtOrBefore(cacheable, cacheable.length - 1);
  // previousRequestEnd indexes ChatMessages, which can flatten into several tool messages.
  const previousEnd = flattenedEndIndex(mappedPerMessage, request.previousRequestEnd);
  if (previousEnd !== undefined && (tailIndex === undefined || previousEnd < tailIndex)) {
    markLastMarkableAtOrBefore(cacheable, previousEnd);
  }
  return cacheable;
}

function markLastMarkableAtOrBefore(
  messages: OpenAIChatMessage[],
  fromIndex: number,
): number | undefined {
  for (let index = fromIndex; index >= 0; index--) {
    const message = messages[index];
    if (message === undefined) continue;
    const marked = withCacheBreakpoint(message);
    if (marked !== message) {
      messages[index] = marked;
      return index;
    }
  }
  return undefined;
}

function flattenedEndIndex(
  mapped: readonly (readonly OpenAIChatMessage[])[],
  previousRequestEnd: number | undefined,
): number | undefined {
  if (previousRequestEnd === undefined || previousRequestEnd < 0) return undefined;
  if (previousRequestEnd >= mapped.length) return undefined;
  let count = 0;
  for (let index = 0; index <= previousRequestEnd; index++) count += mapped[index]?.length ?? 0;
  return count - 1 < 0 ? undefined : count - 1;
}

/**
 * Translate ChatRequest into an OpenAI Chat-Completions request body.
 *
 * **Cacheable + messages flattening:** OpenAI doesn't expose a
 * prefix-cache primitive in the request shape (caching happens at the
 * account level via their own pipeline). We concatenate cacheable and
 * messages in order — system messages from `cacheable` go first, then
 * user/assistant turns from cacheable, then dynamic `messages`.
 */
export function buildBody(
  request: ChatRequest,
  model: string,
  reasoningApi = false,
  providerRouting?: ProviderRouting,
  forcedToolChoiceSupported = true,
  towardOpenRouter = false,
  stream = false,
  useMaxCompletionTokens = reasoningApi,
): OpenAIChatCompletionRequest {
  const cacheable = mapCacheable(request, towardOpenRouter);
  const messages = [...cacheable, ...request.messages.flatMap(mapMessage)];
  return {
    model,
    messages,
    ...(stream && { stream: true, stream_options: { include_usage: true } }),
    ...(request.maxTokens !== undefined &&
      (useMaxCompletionTokens
        ? { max_completion_tokens: request.maxTokens }
        : { max_tokens: request.maxTokens })),
    ...(reasoningApi &&
      request.effort !== undefined && { reasoning_effort: toReasoningEffort(request.effort) }),
    ...(request.tools && request.tools.length > 0 && { tools: request.tools.map(mapTool) }),
    ...(request.tools &&
      request.tools.length > 0 &&
      request.toolChoice && {
        tool_choice: forcedToolChoiceSupported
          ? mapToolChoice(request.toolChoice)
          : mapToolChoice({ type: "auto" }),
      }),
    ...(providerRouting !== undefined && { provider: providerRouting }),
    ...pdfPluginsOf(messages, towardOpenRouter),
  };
}

function pdfPluginsOf(
  messages: readonly OpenAIChatMessage[],
  towardOpenRouter: boolean,
): { readonly plugins?: readonly OpenRouterPlugin[] } {
  return towardOpenRouter && hasFilePart(messages)
    ? { plugins: [OPENROUTER_NATIVE_PDF_PLUGIN] }
    : {};
}

// Without the pin OpenRouter may fall back to third-party OCR (mistral-ocr), which breaks the EU/ZDR promise.
const OPENROUTER_NATIVE_PDF_PLUGIN: OpenRouterPlugin = {
  id: "file-parser",
  pdf: { engine: "native" },
};

function hasFilePart(messages: readonly OpenAIChatMessage[]): boolean {
  return messages.some(
    (message) =>
      Array.isArray(message.content) && message.content.some((part) => part.type === "file"),
  );
}

// OpenRouter reads the marker from a content part, so a plain string becomes one text part.
function withCacheBreakpoint(message: OpenAIChatMessage): OpenAIChatMessage {
  if (message.content === null) return message;
  if (message.role === "tool") {
    const textParts: readonly OpenAITextPart[] =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : message.content;
    const lastTextIndex = textParts.length - 1;
    // Anthropic behind OpenRouter rejects cache_control on an empty text block.
    if (lastTextIndex < 0 || textParts[lastTextIndex]?.text === "") return message;
    return {
      ...message,
      content: textParts.map((part, index) =>
        index === lastTextIndex ? { ...part, cache_control: { type: "ephemeral" } } : part,
      ),
    };
  }
  const parts: readonly OpenAIContentPart[] =
    typeof message.content === "string"
      ? [{ type: "text", text: message.content }]
      : message.content;
  const lastIndex = parts.findLastIndex((part) => part.type === "text");
  if (lastIndex === -1) return message;
  return {
    ...message,
    content: parts.map((part, index) =>
      index === lastIndex && part.type === "text"
        ? { ...part, cache_control: { type: "ephemeral" } }
        : part,
    ),
  };
}

// The API knows low/medium/high only; the higher levels are our vocabulary.
function toReasoningEffort(effort: AiEffort): "low" | "medium" | "high" {
  switch (effort) {
    case "low":
    case "medium":
    case "high":
      return effort;
    case "xhigh":
    case "max":
      return "high";
  }
}

export function resolveChatCompletionsUrl(endpoint: string = DEFAULT_ENDPOINT): string {
  return `${withoutTrailingSlashes(endpoint)}/chat/completions`;
}

type ForcedToolChoice = Exclude<NonNullable<ChatRequest["toolChoice"]>, { readonly type: "auto" }>;

function resolveEmulatedForcedToolChoice(
  request: ChatRequest,
  forcedToolChoiceSupported: boolean,
): ForcedToolChoice | undefined {
  if (forcedToolChoiceSupported || !request.tools || request.tools.length === 0) return undefined;
  const choice = request.toolChoice;
  return choice !== undefined && choice.type !== "auto" ? choice : undefined;
}

export class OpenAICompatMissingToolCallError extends Error implements UsageBearingError {
  override readonly name = "OpenAICompatMissingToolCallError";
  /** The turn ran to its end, so its tokens were spent even though the call failed. */
  readonly usage: TokenUsage;
  readonly model: string;
  readonly toolChoice: ForcedToolChoice;
  readonly stopReason: ChatResponse["stopReason"];

  constructor(
    model: string,
    toolChoice: ForcedToolChoice,
    stopReason: ChatResponse["stopReason"],
    usage: TokenUsage,
  ) {
    const expected = toolChoice.type === "tool" ? `the "${toolChoice.name}" tool` : "any tool";
    super(
      `openai-compat: model "${model}" cannot force tool use and was asked to call ${expected} but ended the turn without calling it (stopReason: "${stopReason}")`,
    );
    this.usage = usage;
    this.model = model;
    this.toolChoice = toolChoice;
    this.stopReason = stopReason;
  }
}

export function assertEmulatedToolCall(
  response: ChatResponse,
  request: ChatRequest,
  model: string,
  forcedToolChoiceSupported: boolean,
): void {
  const emulated = resolveEmulatedForcedToolChoice(request, forcedToolChoiceSupported);
  // skip: native forced tool choice, the provider enforces it itself
  if (emulated === undefined) return;
  const calledOtherToolOnly =
    emulated.type === "tool" &&
    response.toolCalls.length > 0 &&
    !response.toolCalls.some((call) => call.name === emulated.name);
  const endedWithoutToolCall =
    response.toolCalls.length === 0 && response.stopReason === "end_turn";
  if (calledOtherToolOnly || endedWithoutToolCall) {
    throw new OpenAICompatMissingToolCallError(
      model,
      emulated,
      response.stopReason,
      response.usage,
    );
  }
}

// Map our provider-agnostic toolChoice to OpenAI's tool_choice shape.
// OpenAI uses string-enums for the "auto"/"required" cases plus an
// object for explicit tool selection. Local Ollama follows the OpenAI
// shape but may ignore tool_choice entirely depending on the underlying
// model. Sending it anyway is safe — OpenAI-incompatible servers
// 400-error which surfaces as a clear caller error.
function mapToolChoice(choice: NonNullable<ChatRequest["toolChoice"]>): OpenAIToolChoice {
  switch (choice.type) {
    case "auto":
      return "auto";
    case "any":
      return "required";
    case "tool":
      return { type: "function", function: { name: choice.name } };
  }
}

// The code is upstream-controlled and ends up in logs: keep it to a plain
// identifier, and drop (rather than reject the envelope for) anything else.
const SAFE_ERROR_CODE = /^[\w.-]{1,64}$/;

// OpenRouter (and providers routed through it) answer moderation/upstream
// failures with HTTP 200 and this envelope instead of `choices`.
const errorEnvelopeSchema = z.object({
  error: z.object({
    message: z.string(),
    code: z
      .union([z.number().int(), z.string().regex(SAFE_ERROR_CODE)])
      .optional()
      .catch(undefined),
  }),
});

function mapUsage(response: Pick<OpenAIChatCompletionResponse, "usage">): TokenUsage {
  const cachedTokens = response.usage?.prompt_tokens_details?.cached_tokens;
  const cacheWriteTokens = response.usage?.prompt_tokens_details?.cache_write_tokens;
  const reasoningTokens = response.usage?.completion_tokens_details?.reasoning_tokens;
  return {
    // prompt_tokens includes cache hits and cache writes, unlike Anthropic's input_tokens —
    // subtract both so TokenUsage means the same across providers.
    inputTokens: Math.max(
      0,
      (response.usage?.prompt_tokens ?? 0) - (cachedTokens ?? 0) - (cacheWriteTokens ?? 0),
    ),
    outputTokens: response.usage?.completion_tokens ?? 0,
    ...(cachedTokens != null && { cacheReadInputTokens: cachedTokens }),
    ...(cacheWriteTokens != null && { cacheCreationInputTokens: cacheWriteTokens }),
    ...(reasoningTokens != null && { reasoningTokens }),
  };
}

/**
 * Pull text + tool-calls out of an OpenAI response and present the
 * provider-agnostic ChatResponse shape.
 */
export function mapResponse(response: OpenAIChatCompletionResponse): ChatResponse {
  const choice = response.choices[0];
  if (!choice) {
    throw new Error("openai-compat: response missing choices[0]");
  }
  const content = choice.message.content ?? "";
  const calls = choice.message.tool_calls ?? [];
  // A turn cut off at the token limit may break a call mid-arguments; the caller needs the stop reason.
  const toolCalls: ToolCall[] = (
    choice.finish_reason === "length" ? calls.filter(hasCompleteArguments) : calls
  ).map(mapToolCall);

  return {
    text: content,
    toolCalls,
    usage: mapUsage(response),
    stopReason: mapStopReason(choice.finish_reason),
    ...(response.model != null && { respondedModel: response.model }),
    ...(response.id != null && { providerCallId: response.id }),
    ...(response.provider != null && { respondedProvider: response.provider }),
    ...(response.usage?.cost != null && { reportedCostUsd: response.usage.cost }),
  };
}

export function mapStopReason(
  reason: string | null | undefined,
): "end_turn" | "max_tokens" | "tool_use" | "refusal" | "error" {
  switch (reason) {
    case "stop":
      return "end_turn";
    case "length":
      return "max_tokens";
    case "tool_calls":
      return "tool_use";
    case "content_filter":
      return "refusal";
    default:
      return "error";
  }
}

// =============================================================================
// Internal mappers
// =============================================================================

function unsupportedBlock(blockType: string, role: string): Error {
  return new Error(
    `ai-provider-openai-compat does not support "${blockType}" content blocks in a ${role} message (tool_use belongs to assistant, tool_result to user messages).`,
  );
}

// The title is the only way the model tells several documents in one request apart.
function pdfFileName(title: string | undefined): string {
  if (!title) return "document.pdf";
  return title.toLowerCase().endsWith(".pdf") ? title : `${title}.pdf`;
}

function mapMessage(message: ChatMessage): readonly OpenAIChatMessage[] {
  if (typeof message.content === "string") {
    return [{ role: message.role, content: message.content }];
  }
  const blocks = message.content;
  const toolUses = blocks.filter((block) => block.type === "tool_use");
  const toolResults = blocks.filter((block) => block.type === "tool_result");
  if (message.role === "assistant" && toolUses.length > 0) {
    const texts = blocks.flatMap((block) => {
      if (block.type === "text") return [block.text];
      if (block.type === "tool_use") return [];
      throw unsupportedBlock(block.type, message.role);
    });
    return [
      {
        role: "assistant",
        content: texts.length > 0 ? texts.join("\n") : null,
        tool_calls: toolUses.map((use) => ({
          id: use.id,
          type: "function",
          function: { name: use.name, arguments: JSON.stringify(use.input) },
        })),
      },
    ];
  }
  // text + image blocks map to OpenAI's multi-part content array (used by vision-capable models, e.g. OpenRouter).
  const parts = blocks.flatMap((block): OpenAIContentPart[] => {
    if (block.type === "text") return [{ type: "text", text: block.text }];
    if (block.type === "image") {
      return [
        {
          type: "image_url",
          image_url: { url: `data:${block.mimeType};base64,${block.data}` },
        },
      ];
    }
    if (block.type === "document" && message.role === "user") {
      if (block.mimeType !== "application/pdf") {
        return [
          { type: "text", text: block.title ? `${block.title}\n\n${block.text}` : block.text },
        ];
      }
      return [
        {
          type: "file",
          file: {
            filename: pdfFileName(block.title),
            file_data: `data:${block.mimeType};base64,${block.data}`,
          },
        },
      ];
    }
    // tool_result of a user message becomes tool-role messages below.
    if (block.type === "tool_result" && message.role === "user") return [];
    throw unsupportedBlock(block.type, message.role);
  });
  // OpenAI wants the tool messages directly after the assistant tool_calls, so the rest of the turn follows them.
  const toolMessages = toolResults.map(
    (result): OpenAIChatMessage => ({
      role: "tool",
      tool_call_id: result.toolUseId,
      // OpenAI has no is_error flag, so the failure is spelled out in the content.
      content: result.isError ? `Error: ${result.content}` : result.content,
    }),
  );
  if (toolMessages.length > 0 && parts.length === 0) return toolMessages;
  return [...toolMessages, { role: message.role, content: parts }];
}

function mapTool(tool: ToolDefinition): OpenAIToolDefinition {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  };
}

const toolArgumentsSchema = z.record(z.string(), z.unknown());

// Some compatible servers send "" for a tool without parameters.
function parseToolArguments(raw: string): Readonly<Record<string, unknown>> {
  return toolArgumentsSchema.parse(
    raw === "" ? {} : parseJsonOrThrow<unknown>(raw, "tool call arguments"),
  );
}

// Only asked for a turn cut off at the token limit, where an empty string is a call that never got its arguments.
function hasCompleteArguments(call: OpenAIToolCallResponse): boolean {
  if (call.function.arguments === "") return false;
  try {
    parseToolArguments(call.function.arguments);
    return true;
  } catch {
    return false;
  }
}

function mapToolCall(call: OpenAIToolCallResponse): ToolCall {
  // OpenAI returns tool-call args as a JSON-encoded STRING; parse it
  // out so the caller gets the same shape as Anthropic (already-parsed
  // object).
  let parsedInput: Readonly<Record<string, unknown>>;
  try {
    parsedInput = parseToolArguments(call.function.arguments);
  } catch (e) {
    throw new Error(
      `openai-compat: tool-call "${call.function.name}" returned non-JSON arguments — ${call.function.arguments.slice(0, 200)}`,
      { cause: e },
    );
  }
  // No provider id: the agent loop mints its own unique one, while compat servers may number calls per response.
  return {
    name: call.function.name,
    input: parsedInput,
  };
}

// =============================================================================
// OpenAI HTTP-shapes — typed enough to map without `any`, kept local
// so we don't take a SDK dependency.
// =============================================================================

type OpenAITextPart = {
  readonly type: "text";
  readonly text: string;
  readonly cache_control?: { readonly type: "ephemeral" };
};

type OpenAIContentPart =
  | OpenAITextPart
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } }
  | {
      readonly type: "file";
      readonly file: { readonly filename: string; readonly file_data: string };
    };

type OpenRouterPlugin = {
  readonly id: "file-parser";
  readonly pdf: { readonly engine: "native" };
};

type OpenAIToolCallRequest = {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
};

type OpenAIChatMessage =
  | {
      readonly role: "system" | "user";
      readonly content: string | readonly OpenAIContentPart[];
    }
  | {
      readonly role: "assistant";
      readonly content: string | readonly OpenAIContentPart[] | null;
      readonly tool_calls?: readonly OpenAIToolCallRequest[];
    }
  | {
      readonly role: "tool";
      readonly tool_call_id: string;
      readonly content: string | readonly OpenAITextPart[];
    };

type OpenAIToolDefinition = {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  };
};

type OpenAIToolChoice =
  "auto" | "required" | { readonly type: "function"; readonly function: { readonly name: string } };

type OpenAIChatCompletionRequest = {
  readonly model: string;
  readonly messages: readonly OpenAIChatMessage[];
  readonly max_tokens?: number;
  readonly max_completion_tokens?: number;
  readonly reasoning_effort?: "low" | "medium" | "high";
  readonly tools?: readonly OpenAIToolDefinition[];
  readonly tool_choice?: OpenAIToolChoice;
  readonly provider?: ProviderRouting;
  readonly plugins?: readonly OpenRouterPlugin[];
  readonly stream?: true;
  readonly stream_options?: { readonly include_usage: true };
};

const toolCallResponseSchema = z.object({
  id: z.string().optional(),
  type: z.string().optional(),
  function: z.object({
    name: z.string(),
    /** JSON-encoded string of the tool arguments. NOT pre-parsed by the API. */
    arguments: z.string(),
  }),
});

type OpenAIToolCallResponse = z.infer<typeof toolCallResponseSchema>;

const usageSchema = z
  .object({
    prompt_tokens: z.number().nullish(),
    completion_tokens: z.number().nullish(),
    /** OpenAI/OpenRouter extension. cached_tokens and OpenRouter's cache_write_tokens are
     *  SUBSETS of prompt_tokens, not additional — must be subtracted, not added. */
    prompt_tokens_details: z
      .object({ cached_tokens: z.number().nullish(), cache_write_tokens: z.number().nullish() })
      .nullish(),
    completion_tokens_details: z.object({ reasoning_tokens: z.number().nullish() }).nullish(),
    /** OpenRouter extension: actual billed USD cost for this call. */
    cost: z.number().nullish(),
  })
  .nullish();

const chatCompletionResponseSchema = z.object({
  /** Provider-assigned call id (OpenAI + OpenRouter). Absent on some
   *  local backends (Ollama, llama.cpp). */
  id: z.string().nullish(),
  /** Model that actually answered — can differ from the requested model
   *  under OpenRouter routing/aliases. */
  model: z.string().nullish(),
  /** OpenRouter extension: which upstream served the request. */
  provider: z.string().nullish(),
  choices: z.array(
    z.object({
      message: z.object({
        content: z.string().nullish(),
        tool_calls: z.array(toolCallResponseSchema).nullish(),
      }),
      finish_reason: z.string().nullish(),
    }),
  ),
  usage: usageSchema,
});

const streamChunkSchema = z.object({
  id: z.string().nullish(),
  model: z.string().nullish(),
  provider: z.string().nullish(),
  // The trailing usage chunk (stream_options.include_usage) has an empty or absent choices list.
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullish(),
            tool_calls: z
              .array(
                z.object({
                  index: z
                    .number()
                    .int()
                    .nonnegative()
                    .nullish()
                    .transform((v) => v ?? undefined),
                  id: z
                    .string()
                    .nullish()
                    .transform((v) => v || undefined),
                  function: z
                    .object({ name: z.string().nullish(), arguments: z.string().nullish() })
                    .nullish(),
                }),
              )
              .nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .nullish(),
  usage: usageSchema,
});

type OpenAIChatCompletionResponse = z.infer<typeof chatCompletionResponseSchema>;
