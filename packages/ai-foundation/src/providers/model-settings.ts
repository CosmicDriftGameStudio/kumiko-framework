// The one place where a chat request meets model settings: prompt settings,
// code values and tenant defaults are merged, clamped to what the model
// supports and checked for content it cannot read. Providers only transport
// what comes out of here.

import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { AiFoundationReasons } from "../reasons.ts";
import {
  AI_EFFORTS,
  type AiEffort,
  type AppliedModelSettings,
  type ChatRequest,
  type ChatResponse,
  type ChatStreamDelta,
  type LLMProvider,
  type ModelCapabilities,
} from "./types.ts";
import { attachSettledUsage, createUsageTracker } from "./usage-settlement.ts";

export type ModelSettingsTenantDefaults = {
  readonly effort: AiEffort;
  readonly maxTokens: number;
};

export type PromptModelSettings = {
  readonly effort?: AiEffort;
  readonly maxTokens?: number;
};

export type ResolveChatRequestOptions = {
  readonly promptSettings: PromptModelSettings;
  readonly tenantDefaults: ModelSettingsTenantDefaults;
  readonly capabilities: ModelCapabilities;
  /** The provider can stream; without it an oversized `maxTokens` is clamped instead. */
  readonly canStream: boolean;
  /** Name shown in the error when an attachment type is not supported. */
  readonly modelLabel?: string;
};

export type ResolvedChatRequest = {
  readonly request: ChatRequest;
  readonly useStream: boolean;
  readonly applied: AppliedModelSettings;
};

function assertInputMimeTypesSupported(
  request: ChatRequest,
  capabilities: ModelCapabilities,
  modelLabel: string | undefined,
): void {
  for (const message of [...request.cacheable, ...request.messages]) {
    if (typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type !== "document" && block.type !== "image") continue;
      if (capabilities.inputMimeTypes.some((mimeType) => mimeType === block.mimeType)) continue;
      throw new UnprocessableError(AiFoundationReasons.inputMimeTypeNotSupported, {
        message: `${block.type} content of type "${block.mimeType}" is not supported by ${
          modelLabel === undefined ? "this model" : `model "${modelLabel}"`
        }. Supported: ${capabilities.inputMimeTypes.join(", ") || "<none>"}`,
        details: {
          mimeType: block.mimeType,
          supported: capabilities.inputMimeTypes,
          ...(modelLabel !== undefined && { model: modelLabel }),
        },
      });
    }
  }
}

function assertToolUseSupported(
  request: ChatRequest,
  capabilities: ModelCapabilities,
  modelLabel: string | undefined,
): void {
  const sendsTools = request.tools !== undefined && request.tools.length > 0;
  if (sendsTools && !capabilities.toolUse) {
    throw new UnprocessableError(AiFoundationReasons.toolUseNotSupported, {
      message: `Tool use is not supported by ${
        modelLabel === undefined ? "this model" : `model "${modelLabel}"`
      }`,
      details: { ...(modelLabel !== undefined && { model: modelLabel }) },
    });
  }
}

/** Highest supported level at or below the requested one, else the lowest supported one. */
export function clampEffort(
  requested: AiEffort,
  supported: readonly AiEffort[],
): AiEffort | undefined {
  if (supported.length === 0) return undefined;
  const requestedIndex = AI_EFFORTS.indexOf(requested);
  for (let index = requestedIndex; index >= 0; index--) {
    const candidate = AI_EFFORTS[index];
    if (candidate !== undefined && supported.includes(candidate)) return candidate;
  }
  return AI_EFFORTS.find((effort) => supported.includes(effort));
}

export type ResolvedMaxTokens = {
  readonly requested: number;
  readonly applied: number;
  readonly useStream: boolean;
};

export function resolveMaxTokens(
  request: ChatRequest,
  options: Pick<
    ResolveChatRequestOptions,
    "promptSettings" | "tenantDefaults" | "capabilities" | "canStream"
  >,
): ResolvedMaxTokens {
  const { promptSettings, tenantDefaults, capabilities } = options;
  const requested = promptSettings.maxTokens ?? request.maxTokens ?? tenantDefaults.maxTokens;
  let applied = Math.min(
    requested,
    capabilities.maxOutputTokens,
    request.maxTokensCeiling ?? Number.POSITIVE_INFINITY,
  );
  let useStream = false;
  if (applied > capabilities.maxNonStreamingOutputTokens) {
    if (capabilities.streaming && options.canStream) {
      useStream = true;
    } else {
      applied = capabilities.maxNonStreamingOutputTokens;
    }
  }
  return { requested, applied, useStream };
}

export function resolveChatRequest(
  request: ChatRequest,
  options: ResolveChatRequestOptions,
): ResolvedChatRequest {
  const { promptSettings, tenantDefaults, capabilities } = options;
  assertInputMimeTypesSupported(request, capabilities, options.modelLabel);
  assertToolUseSupported(request, capabilities, options.modelLabel);

  const requestedEffort = promptSettings.effort ?? request.effort ?? tenantDefaults.effort;
  const appliedEffort = clampEffort(requestedEffort, capabilities.efforts);

  const {
    requested: requestedMaxTokens,
    applied: appliedMaxTokens,
    useStream,
  } = resolveMaxTokens(request, options);

  const { effort: _dropped, maxTokensCeiling: _ceiling, ...requestWithoutEffort } = request;
  return {
    request: {
      ...requestWithoutEffort,
      maxTokens: appliedMaxTokens,
      ...(appliedEffort !== undefined && { effort: appliedEffort }),
    },
    useStream,
    applied: {
      effort: {
        requested: requestedEffort,
        ...(appliedEffort !== undefined && { applied: appliedEffort }),
      },
      maxTokens: { requested: requestedMaxTokens, applied: appliedMaxTokens },
      streamed: useStream,
    },
  };
}

async function chatViaStream(
  stream: AsyncIterable<ChatStreamDelta>,
  request: ChatRequest,
): Promise<ChatResponse> {
  const tracker = createUsageTracker(request);
  try {
    for await (const delta of stream) {
      tracker.observe(delta);
      if (delta.kind === "done") return delta.response;
    }
  } catch (error) {
    attachSettledUsage(error, tracker.settle({ kind: "error", error }));
    throw error;
  }
  const truncated = new Error("model-settings: stream ended without a final response");
  attachSettledUsage(truncated, tracker.settle({ kind: "aborted" }));
  throw truncated;
}

export type ModelSettingsWrapperOptions = {
  readonly promptSettings: PromptModelSettings;
  readonly tenantDefaults: ModelSettingsTenantDefaults;
  readonly capabilities: ModelCapabilities;
  readonly model: string;
};

function resolveOptionsFor(
  provider: LLMProvider,
  options: ModelSettingsWrapperOptions,
): ResolveChatRequestOptions {
  return {
    promptSettings: options.promptSettings,
    tenantDefaults: options.tenantDefaults,
    capabilities: options.capabilities,
    canStream: provider.chatStream !== undefined,
    modelLabel: options.model,
  };
}

/** The maxTokens `withModelSettings` would send for this request, ignoring any `maxTokensCeiling`. */
export function effectiveMaxOutputTokens(
  provider: LLMProvider,
  options: ModelSettingsWrapperOptions,
  request: ChatRequest,
): number {
  const { maxTokensCeiling: _ceiling, ...uncapped } = request;
  return resolveMaxTokens(uncapped, resolveOptionsFor(provider, options)).applied;
}

/**
 * Innermost wrapper around a plugin-built provider: every request passes
 * `resolveChatRequest` exactly once, and a `maxTokens` above the non-streaming
 * limit is served by consuming the provider's stream inside `chat()`.
 */
export function withModelSettings(
  provider: LLMProvider,
  options: ModelSettingsWrapperOptions,
): LLMProvider {
  const { capabilities } = options;
  const innerChatStream = provider.chatStream?.bind(provider);
  const resolveOptions = resolveOptionsFor(provider, options);
  const resolve = (request: ChatRequest) => resolveChatRequest(request, resolveOptions);

  const chat = async (request: ChatRequest): Promise<ChatResponse> => {
    const { request: resolvedRequest, useStream, applied } = resolve(request);
    const response =
      useStream && innerChatStream
        ? await chatViaStream(innerChatStream(resolvedRequest), resolvedRequest)
        : await provider.chat(resolvedRequest);
    return { ...response, appliedSettings: applied };
  };

  const chatStream = innerChatStream
    ? async function* (request: ChatRequest): AsyncIterable<ChatStreamDelta> {
        const { request: resolvedRequest, applied } = resolve(request);
        for await (const delta of innerChatStream(resolvedRequest)) {
          yield delta.kind === "done"
            ? { ...delta, response: { ...delta.response, appliedSettings: applied } }
            : delta;
        }
      }
    : undefined;

  // Object.create keeps prototype members that a spread would drop; the
  // capabilities are the ones this wrapper enforces, whatever the plugin declared.
  const wrapped = Object.create(provider) as LLMProvider;
  Object.defineProperty(wrapped, "capabilities", {
    value: capabilities,
    writable: true,
    enumerable: true,
    configurable: true,
  });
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
