// The contract a provider adapter (anthropic, openai, openai-compatible, mock) implements, and the
// lookup of the adapters mounted in a registry. An adapter registers at one of three extension
// points under its connection kind; credentials are never its business, ai-foundation hands it
// the finished route.

import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import type { AiProviderContext } from "../ai-provider-context.ts";
import type { ProviderRoute } from "../providers/provider-credentials.ts";
import type {
  LLMProvider,
  ModelCapabilities,
  SpeechModelCapabilities,
  SpeechProvider,
  TranscribeModelCapabilities,
  TranscribeProvider,
} from "../providers/types.ts";
import type { ConnectionCtx, PROVIDER_EXTENSIONS } from "./resolver.ts";
import type { CatalogModelRecord, ModelScope } from "./types.ts";

/** Per-call overrides of a plugin's own config. A pipeline step carries these
 *  so one step can run on a different model than the tenant default. */
export type LLMProviderOverrides = {
  readonly model?: string;
  /** `image`: the call sends photos; it runs on the image assignment and falls back to the text one. */
  readonly capability?: "text" | "image";
};

/** What a plugin's `build` receives: ai-foundation has already resolved and validated the model. */
export type LLMProviderBuildOverrides = {
  readonly model: string;
  readonly connectionId: string;
  /** The listing entry of the model, when the connection's catalog knows it. */
  readonly catalogModel?: CatalogModelRecord;
};

/** What a modality plugin's `build` receives: ai-foundation has already resolved and validated the model. */
export type ModalityProviderBuildOverrides = LLMProviderBuildOverrides;

/** What a speech plugin's `build` receives; the voice is the tenant's standard-model setting. */
export type SpeechProviderBuildOverrides = LLMProviderBuildOverrides & {
  readonly voice?: string;
};

/** The model surface every provider plugin shares across text, transcription and speech. */
export type ProviderModelSurface<Capabilities> = {
  /** `undefined` = the model is unknown to this plugin for that connection. */
  readonly capabilitiesFor: (
    ctx: ConnectionCtx,
    scope: ModelScope,
    model: string,
  ) => Promise<Capabilities | undefined>;
  /** Models offered in dropdowns and named in the "unknown model" error. */
  readonly modelsFor: (ctx: ConnectionCtx, scope: ModelScope) => Promise<readonly string[]>;
  /** The model a call uses when the tenant picked none. Absent = a tenant has to pick one. */
  readonly defaultModel?: string;
};

/**
 * LLM-Provider-Plugin contract. A provider-feature registers one plugin per connection kind
 * (`anthropic`, `openai`, `openai-compatible`) via `r.applyExtension({ name: "llmProvider",
 * entity: "<kind>", build })`. Credentials are not the plugin's business: ai-foundation resolves the
 * connection and hands the finished `route` to `build`.
 *
 * `build(ctx, tenantId, overrides, route)` constructs an LLMProvider for the model
 * ai-foundation resolved (`overrides.model`). Per-call construction so a tenant editing a
 * connection sees the change on the next request. `capabilitiesFor` returning `undefined`
 * rejects a model before `build` runs.
 */
export type LLMProviderPlugin = ProviderModelSurface<ModelCapabilities> & {
  readonly build: (
    ctx: ConnectionCtx,
    tenantId: string,
    overrides: LLMProviderBuildOverrides,
    route: ProviderRoute,
  ) => Promise<LLMProvider>;
  /** Where the adapter talks to when a route names no endpoint; the egress guard of the model listing needs a target. */
  readonly defaultEndpoint?: string;
  /**
   * Lists the models the connection offers, over `fetchImpl` (egress-guarded by ai-foundation
   * to the route's endpoint). Absent: the connection has no live listing and `modelsFor` alone decides.
   */
  readonly listModels?: (
    route: ProviderRoute,
    fetchImpl: typeof fetch,
  ) => Promise<readonly CatalogModelRecord[]>;
};

/** A plugin serving exactly one fixed model from an already-built provider. */
export function singleModelPlugin(
  provider: LLMProvider,
  options: { readonly model?: string } = {},
): LLMProviderPlugin {
  const model = options.model ?? provider.id;
  return {
    build: async () => provider,
    capabilitiesFor: async (_ctx, _scope, requested) =>
      requested === model ? provider.capabilities : undefined,
    modelsFor: async () => [model],
    defaultModel: model,
  };
}

/**
 * Transcribe-Provider-Plugin contract (V2). Registers via
 * `r.applyExtension({ name: "transcribeProvider", entity: "<kind>", ...plugin })`. Same model surface and build
 * mechanics as LLMProviderPlugin: ai-foundation resolves the model and the route, `build`
 * only constructs the provider.
 */
export type TranscribeProviderPlugin = ProviderModelSurface<TranscribeModelCapabilities> & {
  readonly build: (
    ctx: AiProviderContext,
    tenantId: string,
    overrides: ModalityProviderBuildOverrides,
    route: ProviderRoute,
  ) => Promise<TranscribeProvider>;
};

/**
 * Speech-Provider-Plugin contract (Text→Voice). Registers via
 * `r.applyExtension({ name: "speechProvider", entity: "<kind>", ...plugin })`; same mechanics as
 * TranscribeProviderPlugin.
 */
export type SpeechProviderPlugin = ProviderModelSurface<SpeechModelCapabilities> & {
  readonly build: (
    ctx: AiProviderContext,
    tenantId: string,
    overrides: SpeechProviderBuildOverrides,
    route: ProviderRoute,
  ) => Promise<SpeechProvider>;
};

const SINGLE_MODEL_TRANSCRIBE_CAPABILITIES: TranscribeModelCapabilities = {
  inputMimeTypes: ["audio/webm", "audio/mp4", "audio/wav", "audio/mpeg", "audio/ogg"],
  streaming: false,
};

const SINGLE_MODEL_SPEECH_CAPABILITIES: SpeechModelCapabilities = {
  voices: [],
  outputFormats: ["mp3"],
};

/** A transcription plugin serving one fixed model from an already-built provider. */
export function singleModelTranscribePlugin(
  provider: TranscribeProvider,
  options: {
    readonly model?: string;
    readonly capabilities?: TranscribeModelCapabilities;
  } = {},
): TranscribeProviderPlugin {
  const model = options.model ?? provider.id;
  const capabilities = options.capabilities ?? SINGLE_MODEL_TRANSCRIBE_CAPABILITIES;
  return {
    build: async () => provider,
    capabilitiesFor: async (_ctx, _scope, requested) =>
      requested === model ? capabilities : undefined,
    modelsFor: async () => [model],
    defaultModel: model,
  };
}

/** A speech plugin serving one fixed model from an already-built provider. */
export function singleModelSpeechPlugin(
  provider: SpeechProvider,
  options: {
    readonly model?: string;
    readonly capabilities?: SpeechModelCapabilities;
  } = {},
): SpeechProviderPlugin {
  const model = options.model ?? provider.id;
  const capabilities = options.capabilities ?? SINGLE_MODEL_SPEECH_CAPABILITIES;
  return {
    build: async () => provider,
    capabilitiesFor: async (_ctx, _scope, requested) =>
      requested === model ? capabilities : undefined,
    modelsFor: async () => [model],
    defaultModel: model,
  };
}

export type ProviderExtensionName = (typeof PROVIDER_EXTENSIONS)[number];

// Extension-usage options are unknown, so an adapter written against another contract would
// otherwise fail later with "build is not a function".
function hasProviderPluginMembers(value: unknown): value is ProviderModelSurface<unknown> & {
  readonly build: (...args: never[]) => Promise<unknown>;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "build" in value &&
    typeof value.build === "function" &&
    "capabilitiesFor" in value &&
    typeof value.capabilitiesFor === "function" &&
    "modelsFor" in value &&
    typeof value.modelsFor === "function"
  );
}

/** The adapters mounted at one extension point, keyed by connection kind (adapter id). */
export function mountedPlugins<Plugin>(
  registry: Registry,
  extension: ProviderExtensionName,
): ReadonlyMap<string, Plugin> {
  return new Map(
    registry.getExtensionUsages(extension).map((usage) => {
      if (!hasProviderPluginMembers(usage.options)) {
        throw new Error(
          `ai-foundation: ${extension} plugin "${usage.entityName}" must provide build, capabilitiesFor and modelsFor`,
        );
      }
      // @cast-boundary engine-payload — members checked above; the extension name fixes the concrete plugin type
      return [usage.entityName, usage.options as Plugin] as const;
    }),
  );
}

export function llmPlugins(registry: Registry): ReadonlyMap<string, LLMProviderPlugin> {
  return mountedPlugins<LLMProviderPlugin>(registry, "llmProvider");
}

export function transcribePlugins(
  registry: Registry,
): ReadonlyMap<string, TranscribeProviderPlugin> {
  return mountedPlugins<TranscribeProviderPlugin>(registry, "transcribeProvider");
}

export function speechPlugins(registry: Registry): ReadonlyMap<string, SpeechProviderPlugin> {
  return mountedPlugins<SpeechProviderPlugin>(registry, "speechProvider");
}
