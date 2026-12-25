// LLMProvider — the common interface every concrete provider implementation
// (Anthropic, OpenAI, local Ollama) has to fulfil.
//
// **Why an abstraction instead of using the Anthropic SDK directly:**
//   Anthropic is the default, but a self-hosting operator may want to point
//   Ollama at their own Llama or Mistral endpoint. If the calls depended
//   directly on the Anthropic SDK, switching would be a refactor through every
//   AI feature package. With this abstraction it is a config switch.
//
// **Capabilities:**
//   - `chat` (mandatory): multi-turn conversation with a system prompt. Covers
//     single-turn calls and is the foundation for conversations.
//   - `streaming` (optional): server-sent events / stream API for live output.
//     Providers without it fall back to a buffered response.
//   - `tool-use` (optional): structured tool calls instead of free text. With
//     it the result arrives directly as the JSON argument of the tool call, so
//     no parsing and validating afterwards. Anthropic and OpenAI have it,
//     Ollama depends on the model.

import type { ToolDefinition } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import * as z from "zod";

// =============================================================================
// Token usage — shared shape for cost tracking and rate-limit accounting.
// Returned on ChatResponse and passed through unchanged by consumer features.
// Anthropic and OpenAI both use the input/output pair; add further counters
// here as optional fields.
// =============================================================================

export type TokenUsage = {
  /** Tokens read from the prompt that were NOT served from cache.
   *  Charged at full provider rate. */
  readonly inputTokens: number;
  /** Tokens the model generated. Charged at provider output-rate
   *  (typically 5x input-rate for Anthropic + OpenAI). */
  readonly outputTokens: number;
  /** Tokens written into the prompt-cache (first-call cost — Anthropic
   *  charges 25% premium over normal input for writing). Undefined when
   *  the provider doesn't expose caching (e.g. local Ollama). */
  readonly cacheCreationInputTokens?: number;
  /** Tokens served from prompt-cache (subsequent-call savings —
   *  Anthropic charges 10% of normal input-rate). Undefined when the
   *  provider doesn't expose caching. */
  readonly cacheReadInputTokens?: number;
  /** Subset of outputTokens spent on reasoning/thinking. Not a separate price
   *  bucket — the only way to price the provider's `effort` knob. */
  readonly reasoningTokens?: number;
};

// =============================================================================
// Chat-Message-Shape — provider-agnostic
// =============================================================================

export const IMAGE_INPUT_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export const BINARY_DOCUMENT_MIME_TYPES = ["application/pdf"] as const;
export const TEXT_DOCUMENT_MIME_TYPES = ["text/plain", "text/csv"] as const;
export const CONTENT_INPUT_MIME_TYPES = [
  ...IMAGE_INPUT_MIME_TYPES,
  ...BINARY_DOCUMENT_MIME_TYPES,
  ...TEXT_DOCUMENT_MIME_TYPES,
] as const;
export type ContentInputMimeType = (typeof CONTENT_INPUT_MIME_TYPES)[number];

import { AI_EFFORTS, type AiEffort } from "../web.ts";

export { AI_EFFORTS, type AiEffort };

export function isAiEffort(value: unknown): value is AiEffort {
  return AI_EFFORTS.some((effort) => effort === value);
}

export type ChatRole = "system" | "user" | "assistant";

/**
 * Content of a chat message — either a plain string (single text block, the default for a user
 * prompt) or a structured block list for multi-turn tool use (for example a validation loop).
 *
 * **Anthropic compatibility:** matches the native API: `messages[i].content` accepts a `string` or
 * an array of typed blocks. OpenAI's API is similar (tool_calls and tool-role messages).
 *
 * **When a string, when blocks?**
 *   - User prompt: string (free text needs no multiple blocks)
 *   - Assistant turn with tool use: ContentBlock[] (text blocks and tool_use blocks)
 *   - User turn with a tool result: ContentBlock[] (tool_result blocks)
 *
 * The provider translates both forms into its native shape.
 */
export type ContentBlock =
  | {
      readonly type: "document";
      /** Base64-encoded file bytes (no data-URI prefix). */
      readonly data: string;
      /** Binary document format — PDF is the one format both
       *  Anthropic's native document block and this contract commit
       *  to. A provider that can't handle a document block MUST throw
       *  a clear error, never silently drop it to text (a caller
       *  expecting the model to see the PDF would otherwise get a
       *  plausible-looking but PDF-blind answer). */
      readonly mimeType: "application/pdf";
      readonly title?: string;
    }
  | {
      readonly type: "document";
      /** Plain-text document content — sent inline, never base64. */
      readonly text: string;
      readonly mimeType: "text/plain" | "text/csv";
      readonly title?: string;
    }
  | {
      readonly type: "image";
      /** Base64-encoded image bytes (no data-URI prefix). */
      readonly data: string;
      /** Anthropic + OpenAI-vision both commit to these four raster
       *  formats — a provider that can't handle an image block MUST
       *  throw a clear error, never silently drop it to text (same
       *  rule as the document block above). */
      readonly mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
    }
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "tool_use";
      /** Anthropic assigns this ID per tool_use block ("toolu_..."). The next turn references it as `toolUseId` in the tool_result. */
      readonly id: string;
      readonly name: string;
      readonly input: Readonly<Record<string, unknown>>;
    }
  | {
      readonly type: "tool_result";
      /** ID of the matching tool_use block from the previous assistant turn. */
      readonly toolUseId: string;
      /** Tool output. String content covers most cases (validation error texts, success acks). Structured output goes through JSON.stringify into the content. */
      readonly content: string;
      /** Marks the tool_result as an error (validation failure, runtime exception).
       *  Anthropic reacts to this with a focused "fix it" behaviour. */
      readonly isError?: boolean;
    };

export type ChatMessage = {
  readonly role: ChatRole;
  /** String (single text block, default) or structured blocks (multi-turn tool-use
   *  round trip). The provider maps both forms to its native API. */
  readonly content: string | readonly ContentBlock[];
};

// =============================================================================
// Tool-call shape — opt-in, falls back to JSON in the content when not
// supported
// =============================================================================

// One definition shared with the framework's tool catalog, so its tools pass straight into ChatRequest.tools.
export type { ToolDefinition };

export type ToolCall = {
  /** Provider-assigned ID of the tool_use block (Anthropic: "toolu_..."), so the caller can
   *  match a tool_result with `toolUseId` in the next turn. Optional because older providers may not
   *  provide one; multi-turn tool loops require it. */
  readonly id?: string;
  readonly name: string;
  /** Parsed args matching the tool's inputSchema. Provider parses it
   *  out of its native format (Anthropic: tool_use block, OpenAI:
   *  tool_calls[i].function.arguments JSON-string). */
  readonly input: Readonly<Record<string, unknown>>;
};

// =============================================================================
// Request / Response shapes
// =============================================================================

export type ChatRequest = {
  /** Static prefix — content the caller marks as cacheable. Large static context
   *  and system instructions land here. Anthropic places cache_control
   *  breakpoints at the end of this prefix so subsequent requests
   *  read from cache (~10% of normal cost) instead of re-sending the
   *  full payload. OpenAI/Ollama adapters pass this through
   *  as the prefix to their own caching pipeline.
   *
   *  Split rule: messages with `role: "system"` map to Anthropic's
   *  system field; user/assistant turns map to the start of the
   *  messages array. The non-cacheable `messages` field below
   *  receives the volatile per-request content. */
  readonly cacheable: readonly ChatMessage[];
  /** Index into `cacheable` of the last message of the caller's previous request. Anthropic looks
   *  back only about 20 content blocks from a breakpoint for an earlier cache entry, so a request
   *  that appends more than that needs a breakpoint where the previous one ended. */
  readonly previousRequestEnd?: number;
  /** Per-request tail that gets no cache breakpoint. Callers whose history
   *  grows across requests put it into `cacheable` instead. */
  readonly messages: readonly ChatMessage[];
  /** Optional tool catalogue. If supplied, the provider asks for
   *  tool-use; if the provider doesn't support tools, it ignores
   *  this and emits text. Stable tools (the same
   *  definitions on every call) are cached implicitly — Anthropic's prefix-cache
   *  spans `tools → system → messages`, so a system-block cache
   *  also covers the tool definitions. */
  readonly tools?: readonly ToolDefinition[];
  /** Force tool-call output. Without this, capable models (Opus 4.7)
   *  follow the system-prompt instruction and call tools; weaker
   *  models (Sonnet 4.6, Haiku 4.5, Ollama) decide they can answer in
   *  text instead — producing text-only responses that fail
   *  downstream parse + metric checks.
   *
   *  Set this whenever the caller WANTS a tool-call out — the
   *  system-prompt is documentation, this is the enforcement.
   *
   *  Variants:
   *    - `{ type: "auto" }` — model decides (= omit field, default).
   *    - `{ type: "any" }`  — must call SOME tool, model picks which.
   *    - `{ type: "tool", name: "X" }` — must call this exact tool.
   *
   *  Provider-Mapping:
   *    - Anthropic: 1:1 to `tool_choice` on models with native forced
   *      tool_choice support. On models without it (Opus 5.5, Fable 5.1,
   *      Mythos 5.1), the provider emulates: `tool_choice:{type:"auto"}`
   *      + a steering system-instruction + `strict` where the schema
   *      allows, and throws `AnthropicMissingToolCallError` if the model
   *      answers in text anyway.
   *    - OpenAI-compat: → `tool_choice` ("auto"|"required"|{type,name}).
   *      Local Ollama may ignore this entirely; quality varies by model. */
  readonly toolChoice?:
    | { readonly type: "auto" }
    | { readonly type: "any" }
    | { readonly type: "tool"; readonly name: string };
  /** Output-token cap. Resolved and clamped by ai-foundation before it
   *  reaches a plugin-built provider. */
  readonly maxTokens?: number;
  /** Reasoning effort. Resolved and clamped to the model's supported levels
   *  by ai-foundation; absent when the model knows no effort. */
  readonly effort?: AiEffort;
  /** Internal: set only by the platform-key metering layer to the output
   *  tokens the remaining budget still covers. Consumed and stripped by
   *  model-settings, never sent to a provider SDK. */
  readonly maxTokensCeiling?: number;
  /** Cuts the provider call (client gone, deadline hit). Providers hand it to their HTTP client. */
  readonly signal?: AbortSignal;
};

/** Upper bound for one chat call; a provider that accepts the connection and never answers is cut here. */
export const CHAT_CALL_TIMEOUT_MS = 120_000;

/** Upper bound for one model-listing request to a provider endpoint. */
export const MODEL_LISTING_TIMEOUT_MS = 30_000;

/** What the model-settings step actually sent, next to what was asked for. */
export type AppliedModelSettings = {
  readonly effort?: { readonly requested?: AiEffort; readonly applied?: AiEffort };
  readonly maxTokens: { readonly requested?: number; readonly applied: number };
  readonly streamed: boolean;
};

export type ChatResponse = {
  /** Free-text part of the response. Empty string if the model
   *  emitted only tool-calls. */
  readonly text: string;
  /** Tool-calls the model wants the caller to execute. Empty
   *  array if no tools requested or the model chose to answer in
   *  text. */
  readonly toolCalls: readonly ToolCall[];
  /** Token-counts — for cost-tracking + rate-limit accounting. */
  readonly usage: TokenUsage;
  /** Reason the model stopped:
   *  - `end_turn` — natural finish.
   *  - `max_tokens` — hit the output cap; truncated.
   *  - `tool_use` — model wants caller to execute a tool, then re-call.
   *  - `refusal` — model declined for safety-policy reasons. NOT a bug,
   *    NOT retry-able with the same prompt. Surface to user; consider
   *    rephrasing.
   *  - `error` — provider returned an unmapped or null stop-reason.
   *    May be retry-able depending on the underlying cause.
   */
  readonly stopReason: "end_turn" | "max_tokens" | "tool_use" | "refusal" | "error";
  /** Model that actually answered — provider routing (OpenRouter) or an
   *  alias can make this differ from the requested model. */
  readonly respondedModel?: string;
  /** OpenRouter: which upstream served the request. Undefined elsewhere. */
  readonly respondedProvider?: string;
  /** Provider's own call id (Anthropic `message.id`, OpenRouter generation
   *  id) — lets provenance queries join back to the provider's own logs. */
  readonly providerCallId?: string;
  /** Actual billed USD cost, only when the provider reports it itself
   *  (e.g. OpenRouter) — depends on the routed upstream, not reconstructable. */
  readonly reportedCostUsd?: number;
  /** Id of this call's provenance record. Stamped by `withProvenance`;
   *  absent when a provider is used outside that decorator (e.g. a script). */
  readonly callId?: string;
  /** Groups the calls of one unit of work — equals `callId` when the call
   *  runs outside a `withAiRun` scope, so queries never special-case "no run". */
  readonly runId?: string;
  /** Stamped by `withModelSettings`; read by `withProvenance`. */
  readonly appliedSettings?: AppliedModelSettings;
};

// =============================================================================
// Streaming — opt-in, returns an async-iterable of deltas
// =============================================================================

export type ChatStreamDelta =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "tool-call-start"; readonly name: string }
  | { readonly kind: "tool-call-delta"; readonly inputDelta: string }
  | { readonly kind: "tool-call-end" }
  /** Cumulative usage so far (each one replaces the previous). Lets a metering
   *  wrapper settle tokens when the stream is cut short. Consumers never see
   *  it: `withProvenance`, the outermost wrapper, drops it. */
  | { readonly kind: "usage"; readonly usage: TokenUsage }
  | { readonly kind: "done"; readonly response: ChatResponse };

// =============================================================================
// LLMProvider — the contract every provider implementation fulfills
// =============================================================================

export type ModelCapabilities = {
  /** Effort levels the model accepts. Empty = the model knows no effort. */
  readonly efforts: readonly AiEffort[];
  readonly maxOutputTokens: number;
  /** Highest `maxTokens` the provider accepts without streaming. */
  readonly maxNonStreamingOutputTokens: number;
  /** Input context window in tokens as the provider documents or reports it. Absent = unknown; never estimated. */
  readonly contextWindowTokens?: number;
  /** MIME types accepted natively in `document`/`image` content blocks. A
   *  block outside this list is rejected before the call (see `ContentBlock`). */
  readonly inputMimeTypes: readonly ContentInputMimeType[];
  readonly toolUse: boolean;
  readonly forcedToolChoice: boolean;
  readonly streaming: boolean;
};

/** Per-prompt / per-step model choice; unset fields fall back to code and tenant defaults. */
export type ModelSettings = {
  readonly providerId?: string;
  readonly model?: string;
  readonly effort?: AiEffort;
  readonly maxTokens?: number;
};

export const MAX_MODEL_SETTINGS_OUTPUT_TOKENS = 1_000_000;
/** Smallest output budget a call is worth starting with; also the floor of `defaultMaxTokens`. */
export const MIN_OUTPUT_TOKENS = 256;
// Matches createTextField's default maxLength, which the prompt-store
// providerId/model columns use.
export const MODEL_SETTINGS_TEXT_MAX_LENGTH = 200;

export const modelSettingsSchema = z.object({
  providerId: z.string().min(1).max(MODEL_SETTINGS_TEXT_MAX_LENGTH).optional(),
  model: z.string().min(1).max(MODEL_SETTINGS_TEXT_MAX_LENGTH).optional(),
  effort: z.enum(AI_EFFORTS).optional(),
  maxTokens: z.number().int().positive().max(MAX_MODEL_SETTINGS_OUTPUT_TOKENS).optional(),
});

export type LLMProvider = {
  /** Stable id ("anthropic", "openai", "ollama"). Used for logging
   *  + per-provider rate-limit accounting. */
  readonly id: string;
  /** Human-readable name shown in admin UI. */
  readonly displayName: string;
  /** Capabilities of the model this provider was built for. */
  readonly capabilities: ModelCapabilities;

  /** Send a chat completion request, await the full response. */
  readonly chat: (request: ChatRequest) => Promise<ChatResponse>;

  /** Stream a chat completion. Throws if `capabilities.streaming` is
   *  false. Callers should check before calling. */
  readonly chatStream?: (request: ChatRequest) => AsyncIterable<ChatStreamDelta>;
};

// =============================================================================
// Transcribe-Provider — Voice→Text contract (V2). Analog to LLMProvider:
// the foundation knows ONLY this interface; concrete providers (Whisper,
// a self-hosted transcription service, a cloud STT) register as `transcribeProvider`-plugins
// and own their own SDK + config + secret. Deliberately a SEPARATE
// extension-point, NOT an `audio` ContentBlock on ChatRequest — speech-to-
// text and chat are different modalities with different providers.
// =============================================================================

export type TranscribeRequest = {
  /** Raw audio bytes. */
  readonly audio: Uint8Array;
  /** MIME type of the audio (e.g. "audio/webm", "audio/mp4", "audio/wav"). */
  readonly mimeType: string;
  /** Optional spoken-language hint (ISO-639-1, e.g. "de"). Omit → auto-detect. */
  readonly language?: string;
};

export type TranscribeResponse = {
  /** The transcribed text. */
  readonly text: string;
  /** Detected/used language (ISO-639-1), if the provider reports it. */
  readonly language?: string;
  /** Audio duration in seconds, if the provider reports it. */
  readonly durationSeconds?: number;
};

/** What a transcription model accepts. */
export type TranscribeModelCapabilities = {
  /** Audio MIME types the model takes, e.g. "audio/webm". */
  readonly inputMimeTypes: readonly string[];
  /** true: the model can transcribe a live audio stream. */
  readonly streaming: boolean;
};

/** Sample rate of the PCM16 mono little-endian audio a stream session takes. */
export { TRANSCRIBE_STREAM_SAMPLE_RATE } from "../web.ts";

export type TranscribeStreamOptions = {
  /** Spoken-language hint (ISO-639-1). Omit → auto-detect. */
  readonly language?: string;
  /** Aborting closes the session and releases the upstream. */
  readonly signal: AbortSignal;
  /** Gets the full text so far, not the delta. */
  readonly onPartial: (text: string) => void;
  /** An upstream failure while the session is open; a pending `finish()` rejects as well. */
  readonly onError: (error: Error) => void;
};

export type TranscribeStreamSession = {
  /** PCM16 mono little-endian at TRANSCRIBE_STREAM_SAMPLE_RATE. */
  readonly appendAudio: (pcm16: Uint8Array) => void;
  /** Commits the audio and resolves with the final text, shaped like the Promise path. */
  readonly finish: () => Promise<TranscribeResponse>;
  /** Idempotent; releases the upstream. */
  readonly close: () => void;
};

export type TranscribeProvider = {
  /** Stable id ("whisper", "self-hosted", ...). Logging + accounting. */
  readonly id: string;
  /** Human-readable name shown in admin UI. */
  readonly displayName: string;
  /** Transcribe audio bytes to text. */
  readonly transcribe: (request: TranscribeRequest) => Promise<TranscribeResponse>;
  /**
   * Live transcription. Resolves once the upstream is open and configured; rejects when
   * the signal aborts first, after releasing whatever it opened.
   */
  readonly openStream?: (options: TranscribeStreamOptions) => Promise<TranscribeStreamSession>;
};

/** What the streaming factory hands out: a provider that is known to stream. */
export type TranscribeStreamProvider = Pick<TranscribeProvider, "id" | "displayName"> & {
  readonly openStream: NonNullable<TranscribeProvider["openStream"]>;
};

// =============================================================================
// Speech-Provider — Text→Voice contract. Mirror of the Transcribe-Provider in
// the opposite direction; own extension-point (`speechProvider`) because TTS
// backends differ from chat and STT backends.
// =============================================================================

export const SPEECH_AUDIO_FORMATS = ["mp3", "opus", "aac", "flac", "wav"] as const;
export type SpeechAudioFormat = (typeof SPEECH_AUDIO_FORMATS)[number];

export type SpeechRequest = {
  /** The text to speak. */
  readonly text: string;
  /** Voice id; omit → the provider's configured default voice. */
  readonly voice?: string;
  /** Spoken-language hint (ISO-639-1). Providers whose API has no language parameter ignore it. */
  readonly language?: string;
  /** Omit → "mp3". */
  readonly format?: SpeechAudioFormat;
};

export type SpeechResponse = {
  readonly audio: Uint8Array;
  /** MIME type of `audio` (e.g. "audio/mpeg"). */
  readonly mimeType: string;
};

/** What a speech model offers. */
export type SpeechModelCapabilities = {
  readonly voices: readonly string[];
  readonly outputFormats: readonly SpeechAudioFormat[];
};

export type SpeechProvider = {
  /** Stable id ("openai-compat", ...). Logging + accounting. */
  readonly id: string;
  /** Human-readable name shown in admin UI. */
  readonly displayName: string;
  /** Synthesize speech from text. */
  readonly speak: (request: SpeechRequest) => Promise<SpeechResponse>;
};
