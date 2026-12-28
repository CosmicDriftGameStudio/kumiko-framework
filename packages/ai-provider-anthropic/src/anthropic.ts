// Anthropic LLMProvider — concrete implementation against the
// `@anthropic-ai/sdk`. Default model is `claude-sonnet-4-6`, a much
// cheaper model than Opus with comparable tool use.
//
// Sonnet 4.6 also has the 1M context window.
//
// **Model capabilities vary and drift over time** (adaptive-thinking
// support, forced tool_choice support, allowed effort levels, output limits) —
// see `resolveModelCapabilities` below for the per-model table. Effort and
// maxTokens arrive already resolved and clamped on the request (ai-foundation).
//
// **Cache_control placement:** We put one breakpoint on the last
// system text-block. Per Anthropic's prefix-match contract this caches
// `tools → system` together, which is exactly what we want — static
// context (in system) and the stable tool definitions cache as one
// prefix. If the caller supplies cacheable user/assistant turns
// (multi-turn scenario), we add a second breakpoint at the
// last cacheable turn. Max 4 breakpoints; we use at most 3.
//
// **What we don't do:** pass `temperature`/`top_p`/`top_k` (removed on
// 4.7, would 400). pass `budget_tokens` (removed on 4.7). use the
// "tool runner" helper (we want explicit control over the
// tool-result loop — the calling feature decides what to do with the tool call
// or emit them for review).

import Anthropic, { type ClientOptions } from "@anthropic-ai/sdk";
import type {
  AiEffort,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ChatStreamDelta,
  LLMProvider,
  ModelCapabilities,
  TokenUsage,
  ToolCall,
  ToolDefinition,
  UsageBearingError,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  AI_EFFORTS,
  CHAT_CALL_TIMEOUT_MS,
  CONTENT_INPUT_MIME_TYPES,
  egressFetchFor,
  withChatRetries,
} from "@cosmicdrift/kumiko-ai-foundation";

// =============================================================================
// Config
// =============================================================================

export type AnthropicProviderConfig = {
  /** null = keyless (tenant-chosen endpoint that authenticates itself); no env var is ever consulted. */
  readonly apiKey: string | null;
  /** Non-default endpoint (tenant or platform). Undefined = api.anthropic.com. */
  readonly baseURL?: string;
  /** Model ID. Defaults to `claude-sonnet-4-6` — much cheaper
   *  than Opus with comparable tool use. Capabilities
   *  (adaptive-thinking, forced tool_choice, allowed efforts, limits) are
   *  resolved per model, see `resolveModelCapabilities`. */
  readonly model?: string;
  /** Deadline for one chat call; default {@link CHAT_CALL_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
};

// Sonnet 4.6 offers comparable tool use to Opus at a fraction of the
// cost. Override via config.model for tasks needing a different model's
// capabilities (higher effort ceiling, larger training-data breadth, etc).
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-6";
export const DEFAULT_BASE_URL = "https://api.anthropic.com";
// Transport fallback for callers without ai-foundation's model-settings step
// (a provider built directly); ai-foundation always sets maxTokens.
const UNRESOLVED_MAX_TOKENS = 16000;

// =============================================================================
// Model capabilities — declarative per-model-family table
// =============================================================================
//
// A row covers its exact id and dated snapshots of it (`<id>-YYYYMMDD`). Any other
// suffix, such as a newer point version, is unknown and resolves to `undefined`:
// it must not inherit capabilities it may not have.

const ADAPTIVE_EFFORTS_STANDARD: readonly AiEffort[] = AI_EFFORTS;
const ADAPTIVE_EFFORTS_NO_XHIGH: readonly AiEffort[] = ["low", "medium", "high", "max"];

// The SDK refuses non-streaming requests above ~21_333 max_tokens; 16000 keeps
// clear of that for every model.
const MAX_NON_STREAMING_OUTPUT_TOKENS = 16000;
// Output limits follow Anthropic's model table: 128K for the listed families,
// 64K for Haiku 4.5. Unlisted models get the conservative 64K.
const MAX_OUTPUT_TOKENS_STANDARD = 128_000;
const MAX_OUTPUT_TOKENS_HAIKU_4_5 = 64_000;
const MAX_OUTPUT_TOKENS_UNLISTED = 64_000;
// Context windows follow Anthropic's model table (checked 2026-12-25): 1M for the listed families,
// 200K for Haiku 4.5. claude-mythos-5 has no row there, so it carries none.
const CONTEXT_WINDOW_TOKENS_STANDARD = 1_000_000;
const CONTEXT_WINDOW_TOKENS_HAIKU_4_5 = 200_000;

function anthropicCapabilities(
  overrides: Pick<ModelCapabilities, "efforts" | "forcedToolChoice"> &
    Partial<Pick<ModelCapabilities, "maxOutputTokens" | "contextWindowTokens">>,
): ModelCapabilities {
  return {
    maxOutputTokens: MAX_OUTPUT_TOKENS_STANDARD,
    maxNonStreamingOutputTokens: MAX_NON_STREAMING_OUTPUT_TOKENS,
    inputMimeTypes: CONTENT_INPUT_MIME_TYPES,
    toolUse: true,
    streaming: true,
    ...overrides,
  };
}

const HAIKU_4_5 = anthropicCapabilities({
  efforts: [],
  forcedToolChoice: true,
  maxOutputTokens: MAX_OUTPUT_TOKENS_HAIKU_4_5,
  contextWindowTokens: CONTEXT_WINDOW_TOKENS_HAIKU_4_5,
});
const STANDARD = anthropicCapabilities({
  efforts: ADAPTIVE_EFFORTS_STANDARD,
  forcedToolChoice: true,
  contextWindowTokens: CONTEXT_WINDOW_TOKENS_STANDARD,
});
const STANDARD_EMULATED_TOOL_CHOICE = anthropicCapabilities({
  efforts: ADAPTIVE_EFFORTS_STANDARD,
  forcedToolChoice: false,
  contextWindowTokens: CONTEXT_WINDOW_TOKENS_STANDARD,
});
const NO_XHIGH = anthropicCapabilities({
  efforts: ADAPTIVE_EFFORTS_NO_XHIGH,
  forcedToolChoice: true,
  contextWindowTokens: CONTEXT_WINDOW_TOKENS_STANDARD,
});

const STANDARD_UNKNOWN_CONTEXT_WINDOW = anthropicCapabilities({
  efforts: ADAPTIVE_EFFORTS_STANDARD,
  forcedToolChoice: true,
});

const MODEL_CAPABILITIES: ReadonlyArray<readonly [string, ModelCapabilities]> = [
  ["claude-opus-4-6", NO_XHIGH],
  ["claude-opus-4-7", STANDARD],
  ["claude-opus-4-8", STANDARD],
  ["claude-sonnet-4-6", NO_XHIGH],
  ["claude-haiku-4-5", HAIKU_4_5],
  ["claude-opus-5", STANDARD],
  ["claude-sonnet-5", STANDARD],
  ["claude-sonnet-5-5", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-opus-5-5", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-fable-5", STANDARD],
  ["claude-fable-5-1", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-mythos-5", STANDARD_UNKNOWN_CONTEXT_WINDOW],
  ["claude-mythos-5-1", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-opus-5-6", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-sonnet-5-6", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-fable-5-2", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-mythos-5-2", STANDARD_EMULATED_TOOL_CHOICE],
  ["claude-haiku-5-5", STANDARD],
];

export function anthropicModelPrefixes(): readonly string[] {
  return MODEL_CAPABILITIES.map(([prefix]) => prefix);
}

const SNAPSHOT_DATE_SUFFIX = /-\d{8}$/;

export function resolveModelCapabilities(model: string): ModelCapabilities | undefined {
  const family = model.replace(SNAPSHOT_DATE_SUFFIX, "");
  return MODEL_CAPABILITIES.find(([id]) => id === family)?.[1];
}

// A model outside the table can only reach here through a direct
// `createAnthropicProvider` call; ai-foundation rejects it earlier.
const UNLISTED_MODEL_CAPABILITIES = anthropicCapabilities({
  efforts: [],
  forcedToolChoice: true,
  maxOutputTokens: MAX_OUTPUT_TOKENS_UNLISTED,
});

// The SDK falls back to ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN /
// ANTHROPIC_BASE_URL for anything left undefined, and to an ambient
// credential chain (env federation, config files) when neither key nor token
// is a value. It also merges ANTHROPIC_CUSTOM_HEADERS into the default
// headers. Any of those would send the host's own credentials to a
// tenant-chosen endpoint, so never consult the host's env: key, token and base
// URL are always passed explicitly, every header named in
// ANTHROPIC_CUSTOM_HEADERS is declared omitted, and the webhook signing key
// (default ANTHROPIC_WEBHOOK_SIGNING_KEY) is nulled. Keyless: an empty token
// skips the chain, and the auth headers are declared omitted so the SDK's
// header check lets the request through.
function hostCustomHeaderNames(): string[] {
  // Same parsing as the SDK: one `Name: value` per line, split at the first colon.
  const raw = process.env["ANTHROPIC_CUSTOM_HEADERS"];
  if (raw === undefined || raw === "") return [];
  const names: string[] = [];
  for (const line of raw.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.substring(0, colon).trim();
    if (name !== "") names.push(name);
  }
  return names;
}

// A tenant picks the custom endpoint, so no answer of it may be buffered without a bound.
const MAX_ENDPOINT_RESPONSE_BYTES = 32 * 1024 * 1024;

function cappedEgressFetch(baseURL: string): NonNullable<ClientOptions["fetch"]> {
  const guarded = egressFetchFor(baseURL);
  return async (input, init) => {
    const response = await guarded(input, init);
    if (!response.body) return response;
    let receivedBytes = 0;
    const capped = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          receivedBytes += chunk.byteLength;
          if (receivedBytes > MAX_ENDPOINT_RESPONSE_BYTES) {
            controller.error(
              new Error(`anthropic: response exceeds ${MAX_ENDPOINT_RESPONSE_BYTES} bytes`),
            );
            return;
          }
          controller.enqueue(chunk);
        },
      }),
    );
    return new Response(capped, response);
  };
}

// No SDK retries: the SDK would follow a 429 Retry-After unbounded and sleep through an abort
// signal. chat() runs the bounded retry from ai-foundation; streaming turns never retry.
function createAnthropicClient(config: AnthropicProviderConfig): Anthropic {
  const baseURL = config.baseURL ?? DEFAULT_BASE_URL;
  // Only a non-default endpoint needs the SSRF guard; api.anthropic.com goes over plain fetch.
  const customEndpoint = config.baseURL === undefined ? {} : { fetch: cappedEgressFetch(baseURL) };
  const omittedHostHeaders: Record<string, null> = {};
  for (const name of hostCustomHeaderNames()) omittedHostHeaders[name] = null;
  if (config.apiKey === null) {
    return new Anthropic({
      apiKey: null,
      authToken: "",
      maxRetries: 0,
      baseURL,
      webhookKey: null,
      defaultHeaders: { ...omittedHostHeaders, "X-Api-Key": null, Authorization: null },
      ...customEndpoint,
    });
  }
  return new Anthropic({
    apiKey: config.apiKey,
    authToken: null,
    maxRetries: 0,
    baseURL,
    webhookKey: null,
    defaultHeaders: omittedHostHeaders,
    ...customEndpoint,
  });
}

// =============================================================================
// Public factory
// =============================================================================

export function createAnthropicProvider(config: AnthropicProviderConfig): LLMProvider {
  return createProviderForClient(
    createAnthropicClient(config),
    config.model ?? DEFAULT_ANTHROPIC_MODEL,
    config.timeoutMs,
  );
}

// The SDK's own timer stops at the response headers; only this signal also cuts a stalled body.
function deadlineSignal(caller: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const deadline = AbortSignal.timeout(timeoutMs);
  return caller ? AbortSignal.any([caller, deadline]) : deadline;
}

function requestOptions(signal: AbortSignal, timeoutMs: number) {
  return { timeout: timeoutMs, maxRetries: 0, signal };
}

// A fired signal surfaces as whatever the SDK or the body reader makes of it, and the SDK's own
// deadline as an APIConnectionTimeoutError whose name stays "Error". Both must read as a timeout.
function deadlineAsTimeout(error: unknown, signal: AbortSignal): unknown {
  const reason: unknown = signal.reason;
  const deadlineFired = reason instanceof Error && reason.name === "TimeoutError";
  if (!deadlineFired && !(error instanceof Anthropic.APIConnectionTimeoutError)) return error;
  const timeout = new Error("The AI provider call hit its deadline.", { cause: error });
  timeout.name = "TimeoutError";
  return timeout;
}

function isAnthropicConnectionError(error: unknown): boolean {
  return (
    error instanceof Anthropic.APIConnectionError &&
    !(error instanceof Anthropic.APIConnectionTimeoutError)
  );
}

// Seam for tests: the chat/chatStream wiring runs against a stubbed SDK client.
export function createProviderForClient(
  client: Anthropic,
  model: string,
  timeoutMs: number = CHAT_CALL_TIMEOUT_MS,
): LLMProvider {
  return {
    id: "anthropic",
    displayName: "Anthropic Claude",
    capabilities: resolveModelCapabilities(model) ?? UNLISTED_MODEL_CAPABILITIES,
    chat: async (request) => {
      const params = buildParams(request, model);
      const signal = deadlineSignal(request.signal, timeoutMs);
      const message = await withChatRetries(
        (remainingMs) => client.messages.create(params, requestOptions(signal, remainingMs)),
        {
          signal: request.signal,
          totalTimeoutMs: timeoutMs,
          isRetryableConnectionError: isAnthropicConnectionError,
        },
      ).catch((error: unknown) => {
        throw deadlineAsTimeout(error, signal);
      });
      const response = mapResponse(message);
      assertEmulatedToolCall(response, request, model);
      return response;
    },
    // @wrapper-known semantic-alias
    chatStream: (request) => streamMessages(client, request, model, timeoutMs),
  };
}

// =============================================================================
// Pure helpers — exported so tests can hit them without mocking the SDK
// =============================================================================

export type AnthropicChatParams = Omit<Anthropic.MessageCreateParamsNonStreaming, "tools"> & {
  tools?: Anthropic.Tool[];
};

/**
 * Translate our ChatRequest into Anthropic's MessageCreateParams.
 *
 * The buildup steps in order:
 *   1. Split `cacheable` into system-role messages + non-system turns.
 *   2. Map system messages to a `system` array of text blocks; place
 *      cache_control on the LAST block (caches tools + system).
 *   3. Map non-system cacheable turns + dynamic messages into the
 *      `messages` array; place a second cache_control on the last
 *      cacheable turn if any exist, and a third where the caller's
 *      previous request ended (`previousRequestEnd`).
 *   4. Resolve tools + tool_choice — natively for models that support
 *      forced tool_choice, emulated (auto + steering + strict) for
 *      models that don't (see `resolveToolConfig`).
 *   5. Pin model + adaptive thinking + effort per the model's
 *      resolved capabilities.
 */
export function buildParams(request: ChatRequest, model: string): AnthropicChatParams {
  const capabilities = resolveModelCapabilities(model) ?? UNLISTED_MODEL_CAPABILITIES;
  const cacheableSystems = request.cacheable.filter((m) => m.role === "system");
  const cacheableTurns = request.cacheable.filter((m) => m.role !== "system");

  // System: array of text-blocks, last one carries cache_control. If no
  // system messages were supplied, omit the field entirely (Anthropic
  // accepts no system).
  //
  // System-message content must be a string (system prompts are
  // text-only) — block-content in the system slot is illegal in
  // Anthropic's API, so we throw explicitly on misuse instead of
  // producing a confusing 400 downstream.
  const systemBlocks: Anthropic.TextBlockParam[] | undefined =
    cacheableSystems.length > 0
      ? cacheableSystems.map((m, i) => {
          if (typeof m.content !== "string") {
            throw new Error(
              "Anthropic provider: system message content must be a string (not ContentBlock[]). System messages carry text-only instructions.",
            );
          }
          return {
            type: "text" as const,
            text: m.content,
            ...(i === cacheableSystems.length - 1
              ? { cache_control: { type: "ephemeral" as const } }
              : {}),
          };
        })
      : undefined;

  // Messages: prepend cacheable non-system turns, then dynamic messages.
  // Cache_control on the last cacheable turn (if any) — this is the
  // second breakpoint for multi-turn scenarios.
  const previousEndTurn = previousRequestEndTurnIndex(request);
  const messages: Anthropic.MessageParam[] = [
    ...cacheableTurns.map((m, i) =>
      mapTurnMessage(m, i === cacheableTurns.length - 1 || i === previousEndTurn),
    ),
    ...request.messages.map((m) => mapTurnMessage(m, false)),
  ];

  const toolConfig = resolveToolConfig(request, model);
  const system =
    toolConfig.steeringBlock !== undefined
      ? [...(systemBlocks ?? []), toolConfig.steeringBlock]
      : systemBlocks;

  const params: AnthropicChatParams = {
    model,
    max_tokens: request.maxTokens ?? UNRESOLVED_MAX_TOKENS,
    ...(capabilities.efforts.length > 0 && {
      thinking: { type: "adaptive" },
      ...(request.effort !== undefined && { output_config: { effort: request.effort } }),
    }),
    messages,
    ...(system !== undefined ? { system } : {}),
    ...(toolConfig.tools !== undefined ? { tools: toolConfig.tools } : {}),
    ...(toolConfig.toolChoice !== undefined ? { tool_choice: toolConfig.toolChoice } : {}),
  };
  return params;
}

// Map our provider-agnostic toolChoice to Anthropic's tool_choice shape.
// Anthropic's API: { type: "auto" } | { type: "any" } | { type: "tool", name: string }.
// 1:1 mapping — the field-names match. Function exists to (1) make the
// type-narrowing explicit, (2) provide a fail-loud default if a new
// toolChoice variant gets added without provider-update, and (3) give
// tests a stable seam to assert against.
function mapToolChoice(
  choice: NonNullable<ChatRequest["toolChoice"]>,
): Anthropic.MessageCreateParamsNonStreaming["tool_choice"] {
  switch (choice.type) {
    case "auto":
      return { type: "auto" };
    case "any":
      return { type: "any" };
    case "tool":
      return { type: "tool", name: choice.name };
  }
}

// =============================================================================
// Forced tool_choice — native mapping vs. emulation for models that 400
// on tool_choice forcing tool use
// =============================================================================

type ForcedToolChoice = Exclude<NonNullable<ChatRequest["toolChoice"]>, { readonly type: "auto" }>;

function isForcedToolChoiceType(
  choice: NonNullable<ChatRequest["toolChoice"]>,
): choice is ForcedToolChoice {
  return choice.type === "any" || choice.type === "tool";
}

// Forced tool_choice only applies when tools are actually supplied —
// mirrors the pre-existing "toolChoice set but tools empty → dropped"
// 400-avoidance behavior.
function resolveForcedToolChoice(request: ChatRequest): ForcedToolChoice | undefined {
  if (!request.tools || request.tools.length === 0) return undefined;
  if (request.toolChoice === undefined) return undefined;
  return isForcedToolChoiceType(request.toolChoice) ? request.toolChoice : undefined;
}

// Single source of truth for "is this request forcing tool use on a
// model that can't force it natively".
function resolveEmulatedForcedToolChoice(
  request: ChatRequest,
  model: string,
): ForcedToolChoice | undefined {
  const forced = resolveForcedToolChoice(request);
  if (forced === undefined) return undefined;
  return (resolveModelCapabilities(model) ?? UNLISTED_MODEL_CAPABILITIES).forcedToolChoice
    ? undefined
    : forced;
}

type ToolConfig = {
  readonly tools?: Anthropic.Tool[];
  readonly toolChoice?: Anthropic.MessageCreateParamsNonStreaming["tool_choice"];
  readonly steeringBlock?: Anthropic.TextBlockParam;
};

// Emulates forced tool_choice for models that would 400 on it: auto +
// strict (where the schema allows) + a steering instruction. The model
// can still legally decline in text — callers rely on
// assertEmulatedToolCall to catch that.
function resolveToolConfig(request: ChatRequest, model: string): ToolConfig {
  if (!request.tools || request.tools.length === 0) return {};

  const emulatedForcedChoice = resolveEmulatedForcedToolChoice(request, model);
  if (emulatedForcedChoice === undefined) {
    return {
      tools: request.tools.map((tool) => mapTool(tool, false)),
      toolChoice: request.toolChoice ? mapToolChoice(request.toolChoice) : undefined,
    };
  }

  let emulatedTools: readonly ToolDefinition[] = request.tools;
  if (emulatedForcedChoice.type === "tool") {
    const target = request.tools.find((tool) => tool.name === emulatedForcedChoice.name);
    if (target === undefined) {
      throw new Error(
        `Anthropic provider: tool_choice targets "${emulatedForcedChoice.name}", which is not in the supplied tools for model "${model}"`,
      );
    }
    emulatedTools = [target];
  }

  const strictCompatible = emulatedTools.filter((tool) =>
    isStrictToolSchemaCompatible(tool.inputSchema),
  );
  const strictAllowed = fitsStrictRequestBudget(strictCompatible.map((tool) => tool.inputSchema));

  return {
    tools: emulatedTools.map((tool) =>
      mapTool(tool, strictAllowed && strictCompatible.includes(tool)),
    ),
    toolChoice: { type: "auto" },
    steeringBlock: {
      type: "text",
      text:
        emulatedForcedChoice.type === "tool"
          ? `Respond by calling the \`${emulatedForcedChoice.name}\` tool. Do not answer in plain text.`
          : "Respond by calling one of the provided tools. Do not answer in plain text.",
    },
  };
}

// =============================================================================
// Strict-tool-use schema compatibility
// =============================================================================
//
// Allowlist, not a blocklist: an unrecognized keyword (`oneOf`, `not`,
// `if`/`then`/`else`, `patternProperties`, `$ref`, ...) is rejected even
// though we've never heard of it, because a false "compatible" would 400
// the live call on exactly the models that need emulation. The allowed
// set mirrors Anthropic's documented structured-outputs JSON-Schema
// subset.

const STRICT_ALLOWED_SCHEMA_KEYS = new Set([
  "type",
  "properties",
  "required",
  "items",
  "enum",
  "const",
  "anyOf",
  "allOf",
  "description",
  "title",
  "pattern",
  "additionalProperties",
  "format",
]);

const STRICT_ALLOWED_FORMATS = new Set([
  "date-time",
  "time",
  "date",
  "duration",
  "email",
  "hostname",
  "uri",
  "ipv4",
  "ipv6",
  "uuid",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isObjectSchema(schema: Record<string, unknown>): boolean {
  const type = schema["type"];
  if (type === "object") return true;
  if (Array.isArray(type) && type.includes("object")) return true;
  return "properties" in schema;
}

function childSchemasOf(schema: Record<string, unknown>): unknown[] {
  const properties = schema["properties"];
  const propertySchemas = isPlainRecord(properties) ? Object.values(properties) : [];
  const items = schema["items"];
  const itemSchema = items !== undefined && !Array.isArray(items) ? [items] : [];
  const anyOf = schema["anyOf"];
  const allOf = schema["allOf"];
  return [
    ...propertySchemas,
    ...itemSchema,
    ...(Array.isArray(anyOf) ? anyOf : []),
    ...(Array.isArray(allOf) ? allOf : []),
  ];
}

// Anthropic caps strict tool use per request, across all strict schemas
// together; one over-budget request 400s, so strict is then dropped for all tools.
const STRICT_MAX_TOOLS_PER_REQUEST = 20;
const STRICT_MAX_OPTIONAL_PARAMS_PER_REQUEST = 24;
const STRICT_MAX_UNION_PARAMS_PER_REQUEST = 16;

function isUnionSchema(schema: unknown): boolean {
  if (!isPlainRecord(schema)) return false;
  return Array.isArray(schema["anyOf"]) || Array.isArray(schema["type"]);
}

function countStrictParams(schema: unknown, totals: { optional: number; union: number }): void {
  // skip: only object schemas contribute strict parameters
  if (!isPlainRecord(schema)) return;
  const properties = schema["properties"];
  if (isPlainRecord(properties)) {
    const required = Array.isArray(schema["required"]) ? schema["required"] : [];
    for (const [name, child] of Object.entries(properties)) {
      if (!required.includes(name)) totals.optional++;
      if (isUnionSchema(child)) totals.union++;
    }
  }
  for (const child of childSchemasOf(schema)) countStrictParams(child, totals);
}

export function fitsStrictRequestBudget(strictSchemas: readonly unknown[]): boolean {
  if (strictSchemas.length > STRICT_MAX_TOOLS_PER_REQUEST) return false;
  const totals = { optional: 0, union: 0 };
  for (const schema of strictSchemas) countStrictParams(schema, totals);
  return (
    totals.optional <= STRICT_MAX_OPTIONAL_PARAMS_PER_REQUEST &&
    totals.union <= STRICT_MAX_UNION_PARAMS_PER_REQUEST
  );
}

export function isStrictToolSchemaCompatible(schema: unknown): boolean {
  if (!isPlainRecord(schema)) return false;
  if (!Object.keys(schema).every((key) => STRICT_ALLOWED_SCHEMA_KEYS.has(key))) return false;
  if (Array.isArray(schema["items"])) return false;

  const additionalProperties = schema["additionalProperties"];
  if (additionalProperties !== undefined && additionalProperties !== false) return false;
  if (isObjectSchema(schema) && additionalProperties !== false) return false;

  const format = schema["format"];
  if (format !== undefined && (typeof format !== "string" || !STRICT_ALLOWED_FORMATS.has(format))) {
    return false;
  }

  return childSchemasOf(schema).every((child) => isStrictToolSchemaCompatible(child));
}

// =============================================================================
// Missing-tool-call verification (emulated forced tool_choice)
// =============================================================================

export class AnthropicMissingToolCallError extends Error implements UsageBearingError {
  override readonly name = "AnthropicMissingToolCallError";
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
      `Anthropic provider: model "${model}" was steered to call ${expected} but ended the turn without a tool call (stopReason: "${stopReason}")`,
    );
    this.usage = usage;
    this.model = model;
    this.toolChoice = toolChoice;
    this.stopReason = stopReason;
  }
}

/**
 * Throws when emulated forcing produced no tool call and the model quietly
 * answered in text (`end_turn`). Other stop-reasons are left to the
 * caller's existing stopReason handling.
 */
export function assertEmulatedToolCall(
  response: ChatResponse,
  request: ChatRequest,
  model: string,
): void {
  const emulatedForcedChoice = resolveEmulatedForcedToolChoice(request, model);
  if (
    emulatedForcedChoice !== undefined &&
    response.toolCalls.length === 0 &&
    response.stopReason === "end_turn"
  ) {
    throw new AnthropicMissingToolCallError(
      model,
      emulatedForcedChoice,
      response.stopReason,
      response.usage,
    );
  }
}

// Anthropic returns the cache fields as nullable — null means caching wasn't
// active on this call (no cache_control breakpoints). Drop the field rather
// than emit 0, so downstream cost-reports can distinguish "no cache" from
// "cache miss".
function mapUsage(usage: {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_creation_input_tokens?: number | null;
  readonly cache_read_input_tokens?: number | null;
}): TokenUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    ...(usage.cache_creation_input_tokens != null && {
      cacheCreationInputTokens: usage.cache_creation_input_tokens,
    }),
    ...(usage.cache_read_input_tokens != null && {
      cacheReadInputTokens: usage.cache_read_input_tokens,
    }),
  };
}

// message_delta usage is cumulative, but its input/cache fields are nullable:
// null keeps what message_start reported.
function mergeDeltaUsage(previous: TokenUsage, delta: Anthropic.MessageDeltaUsage): TokenUsage {
  return mapUsage({
    input_tokens: delta.input_tokens ?? previous.inputTokens,
    output_tokens: delta.output_tokens,
    cache_creation_input_tokens:
      delta.cache_creation_input_tokens ?? previous.cacheCreationInputTokens,
    cache_read_input_tokens: delta.cache_read_input_tokens ?? previous.cacheReadInputTokens,
  });
}

/**
 * Pull text + tool-calls out of an Anthropic response and present the
 * provider-agnostic ChatResponse shape.
 */
export function mapResponse(message: Anthropic.Message): ChatResponse {
  let text = "";
  const toolCalls: ToolCall[] = [];
  for (const block of message.content) {
    if (block.type === "text") {
      text += block.text;
    } else if (block.type === "tool_use") {
      toolCalls.push({
        id: block.id,
        name: block.name,
        input: block.input as Readonly<Record<string, unknown>>,
      });
    }
    // Other block types (thinking, server_tool_use, etc.) are ignored
    // for now — our consumers only care about the text+tools surface.
  }
  return {
    text,
    toolCalls,
    usage: mapUsage(message.usage),
    stopReason: mapStopReason(message.stop_reason),
    respondedModel: message.model,
    providerCallId: message.id,
  };
}

export function mapStopReason(
  reason: Anthropic.Message["stop_reason"],
): ChatResponse["stopReason"] {
  switch (reason) {
    case "end_turn":
    case "stop_sequence":
      return "end_turn";
    case "max_tokens":
      return "max_tokens";
    case "tool_use":
    case "pause_turn":
      // pause_turn = server-side tool waiting (web_search, code_execution,
      // computer_use); same caller semantics as tool_use: re-call to continue.
      // Not yet supported: mapResponse() extracts only text + toolCalls, but a
      // server-side-tool loop needs the FULL assistant content (text, thinking,
      // server_tool_use blocks) echoed back 1:1, else Anthropic 400s on the
      // truncated prior turn. Until a raw-content passthrough exists, use only
      // custom tools, not server-side ones.
      return "tool_use";
    case "refusal":
      // Distinct from "error": the model deliberately declined per its
      // safety policy. Caller should NOT retry with the same prompt
      // (would just re-trigger the refusal). Surface to user, suggest
      // rephrasing, or log + escalate.
      return "refusal";
    default:
      // null or any future stop-reason we haven't mapped yet → error.
      // Defensive default: callers can decide whether to retry, log, or
      // surface to user.
      return "error";
  }
}

// =============================================================================
// Internal mapping helpers
// =============================================================================

// `previousRequestEnd` indexes `cacheable`, system messages included; breakpoints sit on turns only.
function previousRequestEndTurnIndex(request: ChatRequest): number | undefined {
  const end = request.previousRequestEnd;
  if (end === undefined || request.cacheable[end]?.role === "system") return undefined;
  const turnsUpToEnd = request.cacheable.slice(0, end + 1).filter((m) => m.role !== "system");
  return turnsUpToEnd.length === 0 ? undefined : turnsUpToEnd.length - 1;
}

function mapTurnMessage(message: ChatMessage, isLastCacheable: boolean): Anthropic.MessageParam {
  if (message.role === "system") {
    throw new Error(
      "Anthropic provider: system messages belong in cacheable[] (mapped to the system field), not in turn messages",
    );
  }

  // String-content: single text-block (default for an initial
  // user prompt). Block-array: multi-block-turn (tool_use, tool_result —
  // used by multi-turn loops).
  if (typeof message.content === "string") {
    return {
      role: message.role,
      content: [
        {
          type: "text",
          text: message.content,
          ...(isLastCacheable ? { cache_control: { type: "ephemeral" as const } } : {}),
        },
      ],
    };
  }

  // ContentBlock-array → Anthropic blocks. cache_control on the LAST
  // block only when this turn isLastCacheable.
  const blocks = message.content.map((block, i, arr) => {
    const isLastBlock = i === arr.length - 1;
    const cacheControl =
      isLastCacheable && isLastBlock ? { cache_control: { type: "ephemeral" as const } } : {};
    if (block.type === "document") {
      const title = "title" in block && block.title ? { title: block.title } : {};
      if ("data" in block) {
        return {
          type: "document" as const,
          source: { type: "base64" as const, media_type: block.mimeType, data: block.data },
          ...title,
          ...cacheControl,
        };
      }
      return {
        type: "document" as const,
        source: { type: "text" as const, media_type: "text/plain" as const, data: block.text },
        ...title,
        ...cacheControl,
      };
    }
    if (block.type === "image") {
      return {
        type: "image" as const,
        source: { type: "base64" as const, media_type: block.mimeType, data: block.data },
        ...cacheControl,
      };
    }
    if (block.type === "text") {
      return { type: "text" as const, text: block.text, ...cacheControl };
    }
    if (block.type === "tool_use") {
      return {
        type: "tool_use" as const,
        id: block.id,
        name: block.name,
        input: block.input,
        ...cacheControl,
      };
    }
    // tool_result
    return {
      type: "tool_result" as const,
      tool_use_id: block.toolUseId,
      content: block.content,
      ...(block.isError ? { is_error: true } : {}),
      ...cacheControl,
    };
  });

  return {
    role: message.role,
    content: blocks,
  };
}

function mapTool(tool: ToolDefinition, strict: boolean): Anthropic.Tool {
  return {
    name: tool.name,
    description: tool.description,
    // Anthropic requires the input_schema's top-level `type` to be
    // "object". The provider-agnostic shape doesn't enforce that — we
    // trust the caller, the SDK will 400 on a malformed schema.
    input_schema: tool.inputSchema as Anthropic.Tool["input_schema"],
    ...(strict ? { strict: true } : {}),
  };
}

// =============================================================================
// Streaming
// =============================================================================

type StreamBlockKind = "text" | "tool_use" | "other";

// Maps one Anthropic stream event to zero or more deltas. Block kinds and the
// running usage are threaded in because they span events.
function* deltasForStreamEvent(
  event: Anthropic.MessageStreamEvent,
  blockKinds: Map<number, StreamBlockKind>,
  usageRef: { current: TokenUsage | undefined },
): Generator<ChatStreamDelta> {
  if (event.type === "message_start") {
    usageRef.current = mapUsage(event.message.usage);
    yield { kind: "usage", usage: usageRef.current };
  } else if (event.type === "message_delta") {
    usageRef.current = mergeDeltaUsage(
      usageRef.current ?? { inputTokens: 0, outputTokens: 0 },
      event.usage,
    );
    yield { kind: "usage", usage: usageRef.current };
  } else if (event.type === "content_block_start") {
    const kind: StreamBlockKind =
      event.content_block.type === "text"
        ? "text"
        : event.content_block.type === "tool_use"
          ? "tool_use"
          : "other";
    blockKinds.set(event.index, kind);
    if (event.content_block.type === "tool_use") {
      yield { kind: "tool-call-start", name: event.content_block.name };
    }
  } else if (event.type === "content_block_delta") {
    if (event.delta.type === "text_delta") {
      yield { kind: "text", text: event.delta.text };
    } else if (event.delta.type === "input_json_delta") {
      yield { kind: "tool-call-delta", inputDelta: event.delta.partial_json };
    }
  } else if (event.type === "content_block_stop") {
    if (blockKinds.get(event.index) === "tool_use") {
      yield { kind: "tool-call-end" };
    }
  }
}

/**
 * Stream a chat completion as ChatStreamDelta events. Anthropic's
 * stream emits typed events; we map them to our provider-agnostic
 * delta union and emit a final "done" event with the assembled
 * ChatResponse so callers don't need to re-collect deltas.
 */
async function* streamMessages(
  client: Anthropic,
  request: ChatRequest,
  model: string,
  timeoutMs: number,
): AsyncIterable<ChatStreamDelta> {
  const params = buildParams(request, model);
  const signal = deadlineSignal(request.signal, timeoutMs);
  const stream = client.messages.stream(params, requestOptions(signal, timeoutMs));

  // Track which content-blocks are tool-use so we can emit
  // tool-call-end at content_block_stop. Index → block.type.
  const blockKinds = new Map<number, StreamBlockKind>();
  const usageRef: { current: TokenUsage | undefined } = { current: undefined };
  // Leaving early (consumer return(), error) must cut the HTTP request, or the
  // model keeps generating tokens nobody reads. A finished stream is not aborted.
  let completed = false;

  try {
    for await (const event of stream) {
      yield* deltasForStreamEvent(event, blockKinds, usageRef);
    }

    const finalMessage = await stream.finalMessage();
    completed = true;
    const response = mapResponse(finalMessage);
    assertEmulatedToolCall(response, request, model);
    yield { kind: "done", response };
  } catch (error) {
    throw completed ? error : deadlineAsTimeout(error, signal);
  } finally {
    if (!completed) stream.abort();
  }
}
