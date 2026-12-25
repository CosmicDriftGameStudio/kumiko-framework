// Provider factories: turn a tenant's standard-model settings (or a prompt's explicit connection
// reference) into a ready provider. ONE chokepoint per modality resolves the connection, checks the
// model, enforces the platform tier allow-list when the connection is a platform one, and wires
// settings, metering and provenance around the provider.

import {
  CAP_COUNTER_FEATURE,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { requireDefined } from "@cosmicdrift/kumiko-bundled-features/foundation-shared";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { type AiProviderContext, meteringContextOf } from "./ai-provider-context.ts";
import {
  connectionsServing,
  extensionOfModality,
  modelsOfConnection,
} from "./connections/capability-filter.ts";
import { modelScopeFor } from "./connections/catalog.ts";
import { foundationKey } from "./connections/platform.ts";
import {
  type LLMProviderOverrides,
  type LLMProviderPlugin,
  llmPlugins,
  type ProviderModelSurface,
  type SpeechProviderPlugin,
  speechPlugins,
  type TranscribeProviderPlugin,
  transcribePlugins,
} from "./connections/plugins.ts";
import {
  adapterOfLocated,
  connectionIdOfLocated,
  locateConnection,
  platformConnectionIdOf,
  resolveConnection,
} from "./connections/resolver.ts";
import { operatorConfigValue } from "./connections/standard-model-lock.ts";
import type { CatalogModelRecord, ResolvedConnection } from "./connections/types.ts";
import {
  assertModelAllowedOnPlatformKey,
  FEATURE_NAME,
  foundationOptions,
} from "./foundation-options.ts";
import { normalizeAudioMimeType } from "./providers/audio-duration.ts";
import {
  type AiAvailabilityReason,
  availabilityReasonOf,
  ModelNotSelectedError,
  ProviderNotMountedError,
} from "./providers/availability.ts";
import type { CatalogCapabilities } from "./providers/model-serving.ts";
import {
  effectiveMaxOutputTokens,
  type ModelSettingsWrapperOptions,
  withModelSettings,
} from "./providers/model-settings.ts";
import { withScopedSpendMetering } from "./providers/nested-spend-meter.ts";
import {
  effectivePlatformTokenBudget,
  effectiveSpeechBudget,
  effectiveTranscriptionBudget,
  tenantTranscriptionLimit,
} from "./providers/platform-limits.ts";
import { withPlatformMetering } from "./providers/platform-metering.ts";
import { withProvenance } from "./providers/provenance.ts";
import { observeProviderKeySources } from "./providers/resolve-provider-api-key.ts";
import { withSpeechMetering } from "./providers/speech-metering.ts";
import {
  createStreamingSecondsLedger,
  remainingTranscriptionSeconds,
  type TranscriptionBudgetResolver,
  withTranscribeMetering,
} from "./providers/transcription-metering.ts";
import {
  type AiEffort,
  isAiEffort,
  type LLMProvider,
  type ModelCapabilities,
  type ModelSettings,
  type SpeechModelCapabilities,
  type SpeechProvider,
  type TranscribeModelCapabilities,
  type TranscribeProvider,
  type TranscribeRequest,
  type TranscribeStreamProvider,
} from "./providers/types.ts";
import { AiFoundationReasons } from "./reasons.ts";
import {
  isInheritedModel,
  modelForConnection,
  operatorChoice,
  type PickedModel,
  readSetting,
  type StandardChoice,
  standardChoice,
} from "./standard-choice.ts";
import type { AiCapability, AiModality } from "./web.ts";

const PROVIDER_CATALOG_QN = "ai-foundation:query:provider-catalog";

function requireRegistry(ctx: AiProviderContext, handlerName: string): Registry {
  if (!ctx.registry) {
    throw new Error(
      `${handlerName}: ctx.registry is missing — required to look up registered provider plugins`,
    );
  }
  return ctx.registry;
}

type TenantModelDefaults = {
  readonly effort: AiEffort;
  readonly maxTokens: number;
};

async function readTenantModelDefaults(
  ctx: AiProviderContext,
  tenantId: string,
  operatorEffort: boolean,
): Promise<TenantModelDefaults> {
  const ctxConfig = ctx.config;
  if (!ctxConfig) {
    throw new Error(
      `${FEATURE_NAME}: ctx.config is missing — feature requires the config-feature mounted in the registry`,
    );
  }
  const effort = requireDefined(
    operatorEffort
      ? await operatorConfigValue(ctx, tenantId, foundationKey("defaultEffort", "select").name)
      : await ctxConfig(foundationKey("defaultEffort", "select")),
    FEATURE_NAME,
    "defaultEffort",
  );
  const maxTokens = requireDefined(
    await ctxConfig(foundationKey("defaultMaxTokens", "number")),
    FEATURE_NAME,
    "defaultMaxTokens",
  );
  if (!isAiEffort(effort) || typeof maxTokens !== "number") {
    throw new Error(`${FEATURE_NAME}: defaultEffort/defaultMaxTokens config has an invalid value`);
  }
  return { effort, maxTokens };
}

async function requireModelCapabilities<Capabilities>(
  ctx: AiProviderContext,
  plugin: Pick<ProviderModelSurface<Capabilities>, "capabilitiesFor" | "modelsFor">,
  scope: Awaited<ReturnType<typeof modelScopeFor>>,
  connectionId: string,
  model: string,
): Promise<Capabilities> {
  const capabilities = await plugin.capabilitiesFor(ctx, scope, model);
  if (capabilities) return capabilities;
  const models = await plugin.modelsFor(ctx, scope);
  throw new UnprocessableError(AiFoundationReasons.unknownModel, {
    message: `unknown model "${model}" for connection "${connectionId}". Known: ${models.join(", ") || "<none>"}`,
    details: { model, providerId: connectionId, known: models },
  });
}

type Target<Capabilities, Plugin> = {
  readonly resolved: ResolvedConnection;
  readonly plugin: Plugin;
  readonly model: string;
  readonly capabilities: Capabilities;
  readonly catalogModel: CatalogModelRecord | undefined;
};

// The one place a connection becomes a checked adapter + model, for every modality and every entry
// path (standard model, prompt-named connection, availability probe): the platform tier
// allow-list is enforced here, not in the UI.
async function prepareTarget<Capabilities, Plugin extends ProviderModelSurface<Capabilities>>(
  ctx: AiProviderContext,
  tenantId: string,
  spec: {
    readonly modality: AiModality;
    readonly plugins: ReadonlyMap<string, Plugin>;
    readonly connection: string;
    readonly requestedModel: string | undefined;
    readonly modelInherited?: boolean;
    readonly modelKey: string;
  },
): Promise<Target<Capabilities, Plugin>> {
  const resolved = await resolveConnection(ctx, tenantId, spec.connection);
  const plugin = spec.plugins.get(resolved.adapter);
  if (!plugin) {
    throw new ProviderNotMountedError({
      feature: FEATURE_NAME,
      key: spec.modelKey,
      hint:
        `Connection "${spec.connection}" needs the "${resolved.adapter}" adapter for ${spec.modality}. ` +
        `Known: ${[...spec.plugins.keys()].join(", ") || "<none>"}. Mount the matching ai-provider-* feature.`,
    });
  }
  const scope = await modelScopeFor(ctx, tenantId, resolved.connectionId);
  const model = await modelForConnection(ctx, plugin, scope, {
    model: spec.requestedModel,
    modelInherited: spec.modelInherited,
  });
  if (model === undefined) {
    throw new ModelNotSelectedError({
      feature: FEATURE_NAME,
      key: spec.modelKey,
      hint: `Choose a model for this connection in the standard models ('${spec.modelKey}').`,
    });
  }
  const capabilities = await requireModelCapabilities<Capabilities>(
    ctx,
    plugin,
    scope,
    resolved.connectionId,
    model,
  );
  if (resolved.route.source === "system") {
    await assertModelAllowedOnPlatformKey(ctx, tenantId, spec.modality, model);
  }
  return {
    resolved,
    plugin,
    model,
    capabilities,
    catalogModel: scope.catalog?.find((entry) => entry.id === model),
  };
}

function keySourceOf(sources: ReadonlySet<"tenant" | "system">): "system" | "tenant" | undefined {
  return sources.has("system") ? "system" : sources.has("tenant") ? "tenant" : undefined;
}

type LlmTarget = {
  readonly connection: string;
  readonly model: string | undefined;
  readonly modelInherited?: boolean;
  readonly modelKey: string;
  /** Already resolved by the caller; looked up when omitted. */
  readonly onPlatform?: boolean;
};

async function buildLlmProvider(
  ctx: AiProviderContext,
  tenantId: string,
  target: LlmTarget,
  settings: Pick<ModelSettings, "effort" | "maxTokens">,
  handlerName: string,
): Promise<LLMProvider> {
  const registry = requireRegistry(ctx, handlerName);
  const onPlatform =
    target.onPlatform ??
    (await platformConnectionIdOf(ctx, tenantId, target.connection)) !== undefined;
  const tenantDefaults = await readTenantModelDefaults(ctx, tenantId, onPlatform);
  const {
    result: { provider, prepared },
    sources,
  } = await observeProviderKeySources(async () => {
    const prepared = await prepareTarget<ModelCapabilities, LLMProviderPlugin>(ctx, tenantId, {
      modality: "text",
      plugins: llmPlugins(registry),
      connection: target.connection,
      requestedModel: target.model,
      modelInherited: target.modelInherited,
      modelKey: target.modelKey,
    });
    const provider = await prepared.plugin.build(
      ctx,
      tenantId,
      {
        model: prepared.model,
        connectionId: prepared.resolved.connectionId,
        ...(prepared.catalogModel !== undefined && { catalogModel: prepared.catalogModel }),
      },
      prepared.resolved.route,
    );
    return { provider, prepared };
  });
  const usesPlatformKey = sources.has("system");
  const { model, capabilities, resolved } = prepared;
  // Chokepoint: every productive provider passes through here, so this is the one place that wires
  // model-settings resolution, ai-call provenance recording, platform-key metering and the spend
  // scope of an agent tool call. Metering is enforced at chat time, not here: capabilities-only
  // builds (ai-agent) must keep working when the platform budget is used up.
  const modelSettingsOptions: ModelSettingsWrapperOptions = {
    promptSettings: {
      ...(!onPlatform && settings.effort !== undefined && { effort: settings.effort }),
      ...(settings.maxTokens !== undefined && { maxTokens: settings.maxTokens }),
    },
    tenantDefaults,
    capabilities,
    model,
  };
  const withSettings = withModelSettings(provider, modelSettingsOptions);
  const metered =
    usesPlatformKey && registry.features.has(CAP_COUNTER_FEATURE)
      ? withPlatformMetering(withSettings, ctx, {
          tenantId,
          resolveBudget: effectivePlatformTokenBudget(
            foundationOptions(registry)?.resolvePlatformTokenBudget,
          ),
          tenantConfigurationLocked: isTenantConfigurationLockedFor(registry),
          maxOutputTokensFor: (request) =>
            effectiveMaxOutputTokens(provider, modelSettingsOptions, request),
        })
      : withSettings;
  const apiKeySource = keySourceOf(sources);
  return withProvenance(withScopedSpendMetering(metered), ctx, {
    tenantId,
    providerId: resolved.connectionId,
    handlerName,
    ...(apiKeySource !== undefined && { apiKeySource }),
    ...(target.model !== undefined && { requestedModel: model }),
  });
}

function isTenantConfigurationLockedFor(registry: Registry): boolean {
  return foundationOptions(registry)?.tenantConfigurable === false;
}

/**
 * Resolves the tenant's LLM provider from the standard models: the connection and model set for
 * text, or for images when `overrides.capability` is "image" (which falls back to text when no
 * image model is assigned).
 *
 *   const provider = await createLLMProviderForTenant(ctx, event.user.tenantId);
 *   const response = await provider.chat(request);
 */
export async function createLLMProviderForTenant(
  ctx: AiProviderContext,
  tenantId: string,
  handlerName = "ai-foundation:provider-factory",
  overrides?: LLMProviderOverrides & Pick<ModelSettings, "effort" | "maxTokens">,
): Promise<LLMProvider> {
  const choice = await standardChoice(ctx, tenantId, handlerName, overrides?.capability ?? "text");
  const { onPlatform } = choice;
  if (choice.connection === undefined) {
    const known = [...llmPlugins(requireRegistry(ctx, handlerName)).keys()].join(", ") || "<none>";
    throw new ModelNotSelectedError({
      feature: FEATURE_NAME,
      key: choice.connectionKey,
      hint:
        `Choose a connection in the standard models ('${choice.connectionKey}'). ` +
        `Mounted adapters: ${known}. Mount an ai-provider-* feature first if none is registered.`,
    });
  }
  return buildLlmProvider(
    ctx,
    tenantId,
    {
      connection: choice.connection,
      model: onPlatform ? choice.model : (overrides?.model ?? choice.model),
      modelInherited: overrides?.model === undefined && choice.modelInherited,
      modelKey: choice.modelKey,
      onPlatform,
    },
    { effort: onPlatform ? undefined : overrides?.effort, maxTokens: overrides?.maxTokens },
    handlerName,
  );
}

/**
 * Resolves the provider for ONE prompt or pipeline step. `providerId` (a connection reference:
 * a connection id, `platform:<slot>` or a pre-connection provider id), `model`, `effort` and
 * `maxTokens` win over code and tenant defaults; without any of them the behaviour is exactly
 * `createLLMProviderForTenant`.
 *
 * A caller naming its own `providerId` bypasses the standard models: the step is configured even
 * when the tenant never chose a default.
 */
export async function resolveProviderForModelSettings(
  ctx: AiProviderContext,
  tenantId: string,
  settings: ModelSettings,
  handlerName = "ai-foundation:model-settings-provider-factory",
  /** `image`: the call sends photos or scans, so the image assignment applies (falls back to text). */
  capability: "text" | "image" = "text",
): Promise<LLMProvider> {
  const { providerId, ...rest } = settings;
  if (providerId === undefined) {
    return createLLMProviderForTenant(ctx, tenantId, handlerName, { ...rest, capability });
  }
  if ((await platformConnectionIdOf(ctx, tenantId, providerId)) !== undefined) {
    // A platform connection named by a prompt or step does not pick the model: the operator's
    // assignment for the call's capability runs instead, or the tenant's standard models when the
    // operator set none.
    const operator = await operatorChoice(ctx, tenantId, capability);
    if (operator === undefined) {
      return createLLMProviderForTenant(ctx, tenantId, handlerName, {
        maxTokens: rest.maxTokens,
        capability,
      });
    }
    return buildLlmProvider(ctx, tenantId, operator, { maxTokens: rest.maxTokens }, handlerName);
  }
  return buildLlmProvider(
    ctx,
    tenantId,
    { connection: providerId, model: rest.model, modelKey: "textModel" },
    rest,
    handlerName,
  );
}

/**
 * One catalog row: a connection the tenant can use, the models it offers for the modality, their
 * capabilities and whether the tenant has a route (own or platform key) to it.
 */
export type ProviderCatalogEntry<Capabilities> = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly models: readonly string[];
  readonly capabilities: Readonly<Record<string, Capabilities>>;
  readonly isPlatform: boolean;
};

export type LLMProviderCatalogEntry = ProviderCatalogEntry<ModelCapabilities>;

/** The connections that can serve a modality plus their models: the option source for editors. */
export async function providerCatalog(
  ctx: AiProviderContext,
  tenantId: string,
  modality: AiModality,
): Promise<readonly ProviderCatalogEntry<CatalogCapabilities>[]> {
  requireRegistry(ctx, PROVIDER_CATALOG_QN);
  const capability: AiCapability = modality;
  const connections = await connectionsServing(ctx, tenantId, capability);
  return Promise.all(
    connections.map(async (connection) => {
      const { models, capabilities } = await modelsOfConnection(
        ctx,
        tenantId,
        connection,
        capability,
      );
      return {
        id: connection.id,
        name: connection.name,
        kind: connection.kind,
        models,
        capabilities,
        isPlatform: connection.isPlatform,
      };
    }),
  );
}

export async function llmProviderCatalog(
  ctx: AiProviderContext,
  tenantId: string,
): Promise<readonly LLMProviderCatalogEntry[]> {
  const entries = await providerCatalog(ctx, tenantId, "text");
  return entries.map((entry) => ({
    ...entry,
    // @cast-boundary the text modality only lists the capabilities of llm plugins
    capabilities: entry.capabilities as Readonly<Record<string, ModelCapabilities>>,
  }));
}

/** The capabilities of one model of one connection; the model defaults to the standard model of the capability. */
export async function connectionModelCapabilities(
  ctx: AiProviderContext,
  tenantId: string,
  connectionRef: string,
  requestedModel: string | undefined,
  capability: "text" | "image" = "text",
): Promise<{ readonly model: string; readonly capabilities: ModelCapabilities } | null> {
  const handlerName = "ai-foundation:query:model-capabilities";
  const registry = requireRegistry(ctx, handlerName);
  // An unknown reference is "no capabilities", the answer editors expect for a stale selection.
  const located = await locateConnection(ctx, tenantId, connectionRef).catch((err: unknown) => {
    if (err instanceof UnprocessableError) return undefined;
    throw err;
  });
  if (located === undefined) return null;
  const plugin = llmPlugins(registry).get(await adapterOfLocated(ctx, located));
  if (!plugin) return null;
  const onPlatform = located.origin === "platform";
  const choice = await standardChoice(ctx, tenantId, handlerName, capability);
  let standard: PickedModel;
  if (onPlatform) {
    // Same pick as resolveProviderForModelSettings: the operator's assignment for the capability, else the tenant's standard.
    const effective = (await operatorChoice(ctx, tenantId, capability)) ?? choice;
    if (effective.connection === undefined) return null;
    if (effective.connection !== connectionRef) {
      return connectionModelCapabilities(
        ctx,
        tenantId,
        effective.connection,
        undefined,
        capability,
      );
    }
    standard = { model: effective.model };
  } else {
    const model = await readSetting(ctx, handlerName, choice.modelKey);
    standard = {
      model,
      modelInherited: await isInheritedModel(ctx, tenantId, choice.modelKey),
    };
  }
  const scope = await modelScopeFor(ctx, tenantId, connectionIdOfLocated(located));
  const explicit = onPlatform ? undefined : requestedModel;
  const model = await modelForConnection(
    ctx,
    plugin,
    scope,
    explicit === undefined ? standard : { model: explicit },
  );
  if (model === undefined) return null;
  const capabilities = await plugin.capabilitiesFor(ctx, scope, model);
  return capabilities === undefined ? null : { model, capabilities };
}

/**
 * Rejects model settings no mounted adapter can serve. Without a `model` only the schema-level
 * shape of effort/maxTokens applies (the run-time clamp handles the rest). Returns the
 * capabilities of the checked model.
 */
export async function assertKnownModelSettings(
  ctx: AiProviderContext,
  tenantId: string,
  settings: ModelSettings,
): Promise<ModelCapabilities | undefined> {
  const { providerId, model, effort, maxTokens } = settings;
  if (model !== undefined && providerId === undefined) {
    throw new UnprocessableError(AiFoundationReasons.modelRequiresProviderId);
  }
  // skip: no providerId means the settings apply to the standard text connection, resolved at run time
  if (providerId === undefined) return undefined;
  const registry = requireRegistry(ctx, "ai-foundation:assert-model-settings");
  const located = await locateConnection(ctx, tenantId, providerId);
  const plugins = llmPlugins(registry);
  const plugin = plugins.get(await adapterOfLocated(ctx, located));
  if (!plugin) {
    const known = [...plugins.keys()];
    throw new UnprocessableError(AiFoundationReasons.unknownProvider, {
      message: `ai connection "${providerId}" has no mounted text adapter. Known adapters: ${known.join(", ") || "<none>"}`,
      details: { providerId, known },
    });
  }
  // skip: nothing to check against without a model
  if (model === undefined) return undefined;
  const connectionId = connectionIdOfLocated(located);
  const scope = await modelScopeFor(ctx, tenantId, connectionId);
  const capabilities = await requireModelCapabilities(ctx, plugin, scope, connectionId, model);
  // The platform key is shared: its tier allow-list is enforced when saving, not only when running.
  if (located.origin === "platform") {
    await assertModelAllowedOnPlatformKey(ctx, tenantId, "text", model);
  }
  if (effort !== undefined && !capabilities.efforts.includes(effort)) {
    throw new UnprocessableError(AiFoundationReasons.effortNotSupported, {
      message: `model "${model}" does not support effort "${effort}". Supported: ${capabilities.efforts.join(", ") || "<none>"}`,
      details: { model, effort, supported: capabilities.efforts },
    });
  }
  if (maxTokens !== undefined && maxTokens > capabilities.maxOutputTokens) {
    throw new UnprocessableError(AiFoundationReasons.maxTokensExceedsModel, {
      message: `maxTokens ${maxTokens} exceeds the ${capabilities.maxOutputTokens} output tokens model "${model}" allows`,
      details: { maxTokens, max: capabilities.maxOutputTokens, model },
    });
  }
  return capabilities;
}

type ModalityBuild<Provider, Capabilities> = {
  readonly provider: Provider;
  readonly capabilities: Capabilities;
  readonly providerId: string;
  readonly model: string;
  readonly usesPlatformKey: boolean;
};

async function requireStandardConnection(
  ctx: AiProviderContext,
  tenantId: string,
  handlerName: string,
  capability: "transcription" | "speech",
): Promise<StandardChoice & { readonly connection: string }> {
  const choice = await standardChoice(ctx, tenantId, handlerName, capability);
  if (choice.connection === undefined) {
    // Not `required: true` on the key: the modality is opt-in, an unset connection only blocks its calls.
    throw new ModelNotSelectedError({
      feature: FEATURE_NAME,
      key: choice.connectionKey,
      hint: `Choose a ${capability} connection in the standard models ('${choice.connectionKey}').`,
    });
  }
  return { ...choice, connection: choice.connection };
}

async function buildTranscribeTarget(
  ctx: AiProviderContext,
  tenantId: string,
  handlerName: string,
): Promise<ModalityBuild<TranscribeProvider, TranscribeModelCapabilities>> {
  const registry = requireRegistry(ctx, handlerName);
  const choice = await requireStandardConnection(ctx, tenantId, handlerName, "transcription");
  const { result, sources } = await observeProviderKeySources(async () => {
    const prepared = await prepareTarget<TranscribeModelCapabilities, TranscribeProviderPlugin>(
      ctx,
      tenantId,
      {
        modality: "transcription",
        plugins: transcribePlugins(registry),
        connection: choice.connection,
        requestedModel: choice.model,
        modelInherited: choice.modelInherited,
        modelKey: choice.modelKey,
      },
    );
    const provider = await prepared.plugin.build(
      ctx,
      tenantId,
      {
        model: prepared.model,
        connectionId: prepared.resolved.connectionId,
        ...(prepared.catalogModel !== undefined && { catalogModel: prepared.catalogModel }),
      },
      prepared.resolved.route,
    );
    return { provider, prepared };
  });
  return {
    provider: result.provider,
    capabilities: result.prepared.capabilities,
    providerId: result.prepared.resolved.connectionId,
    model: result.prepared.model,
    usesPlatformKey: sources.has("system"),
  };
}

async function buildSpeechTarget(
  ctx: AiProviderContext,
  tenantId: string,
  handlerName: string,
): Promise<ModalityBuild<SpeechProvider, SpeechModelCapabilities>> {
  const registry = requireRegistry(ctx, handlerName);
  const choice = await requireStandardConnection(ctx, tenantId, handlerName, "speech");
  const voice = await readSetting(ctx, handlerName, "speechVoice");
  const { result, sources } = await observeProviderKeySources(async () => {
    const prepared = await prepareTarget<SpeechModelCapabilities, SpeechProviderPlugin>(
      ctx,
      tenantId,
      {
        modality: "speech",
        plugins: speechPlugins(registry),
        connection: choice.connection,
        requestedModel: choice.model,
        modelInherited: choice.modelInherited,
        modelKey: choice.modelKey,
      },
    );
    const provider = await prepared.plugin.build(
      ctx,
      tenantId,
      {
        model: prepared.model,
        connectionId: prepared.resolved.connectionId,
        ...(prepared.catalogModel !== undefined && { catalogModel: prepared.catalogModel }),
        ...(voice !== undefined && { voice }),
      },
      prepared.resolved.route,
    );
    return { provider, prepared };
  });
  return {
    provider: result.provider,
    capabilities: result.prepared.capabilities,
    providerId: result.prepared.resolved.connectionId,
    model: result.prepared.model,
    usesPlatformKey: sources.has("system"),
  };
}

/**
 * Resolves the tenant's transcription provider from the standard models (`transcriptionConnection`
 * and `transcriptionModel`). 1:1 mirror of createLLMProviderForTenant.
 *
 *   const stt = await createTranscribeProviderForTenant(ctx, event.user.tenantId);
 *   const { text } = await stt.transcribe({ audio, mimeType: "audio/webm" });
 */
export async function createTranscribeProviderForTenant(
  ctx: AiProviderContext,
  tenantId: string,
  handlerName = "ai-foundation:transcribe-factory",
): Promise<TranscribeProvider> {
  const { provider, capabilities, providerId, model, usesPlatformKey } =
    await buildTranscribeTarget(ctx, tenantId, handlerName);
  const logged = usesPlatformKey
    ? logPlatformKeyCalls(provider, "transcribe", ctx, { tenantId, providerId, model, handlerName })
    : provider;
  const registry = requireRegistry(ctx, handlerName);
  const metered = registry.features.has(CAP_COUNTER_FEATURE)
    ? withTranscribeMetering(
        logged,
        ctx,
        effectiveTranscriptionBudget(foundationOptions(registry)?.resolveTranscriptionBudget, {
          usesPlatformKey,
        }),
      )
    : logged;
  return withInputFormatEnforcement(metered, capabilities.inputMimeTypes);
}

// Runs before any metering or network call. `openStream` is hidden: callers that stream use
// createStreamingTranscribeProviderForTenant, which applies its own gates.
function withInputFormatEnforcement(
  provider: TranscribeProvider,
  acceptedMimeTypes: readonly string[],
): TranscribeProvider {
  const accepted = acceptedMimeTypes.map(normalizeAudioMimeType);
  // Object.create keeps prototype members that a spread would drop on class providers.
  const enforcing = Object.create(provider) as TranscribeProvider;
  Object.defineProperty(enforcing, "transcribe", {
    value: async (request: TranscribeRequest) => {
      if (!accepted.includes(normalizeAudioMimeType(request.mimeType))) {
        throw new UnprocessableError(AiFoundationReasons.inputMimeTypeNotSupported, {
          message: `audio of type "${request.mimeType}" is not supported by this transcription model. Supported: ${acceptedMimeTypes.join(", ") || "<none>"}`,
          details: { mimeType: request.mimeType, supported: acceptedMimeTypes },
        });
      }
      return provider.transcribe(request);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(enforcing, "openStream", {
    value: undefined,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return enforcing;
}

/**
 * Resolves the tenant's transcribe-provider for a live audio stream. Throws
 * `streamingNotSupported` when the selected model or plugin cannot stream, and the budget
 * CapExceededError when the transcription limit is used up. `maxSeconds` is what is left
 * this period (null: no limit). The returned provider holds no handler context, so it may
 * outlive the handler; `bookSeconds` books streamed seconds against the budget resolved anew
 * with the context of the request that books.
 */
export async function createStreamingTranscribeProviderForTenant(
  ctx: AiProviderContext,
  tenantId: string,
  handlerName = "ai-foundation:transcribe-stream-factory",
): Promise<{
  readonly provider: TranscribeStreamProvider;
  readonly maxSeconds: number | null;
  /** Books the seconds (rounded up) and reports whether the budget is now used up. */
  readonly bookSeconds: (
    bookingCtx: AiProviderContext,
    seconds: number,
  ) => Promise<{ readonly exhausted: boolean }>;
  /**
   * Reserves up to `wantedSeconds` against the budget so parallel sessions cannot all see the whole
   * remainder; returns what was reserved (all of `wantedSeconds` without a limit). Idempotent.
   * Bookings then consume the reservation first.
   */
  readonly reserveSeconds: (
    reservingCtx: AiProviderContext,
    wantedSeconds: number,
  ) => Promise<number>;
  /** Gives back the unused part of the reservation when the session ends; idempotent, never throws. */
  readonly releaseReservation: (ctx: AiProviderContext) => Promise<void>;
  /** Logs the platform-key use; call it when the stream really starts, not on a mere probe. */
  readonly logPlatformKeyUse: () => void;
}> {
  const { provider, capabilities, providerId, model, usesPlatformKey } =
    await buildTranscribeTarget(ctx, tenantId, handlerName);
  const openStream = provider.openStream;
  if (capabilities.streaming !== true || openStream === undefined) {
    throw new UnprocessableError(AiFoundationReasons.streamingNotSupported, {
      message: `model "${model}" of provider "${providerId}" does not support live transcription`,
      details: { model, providerId },
    });
  }
  const registry = requireRegistry(ctx, handlerName);
  const resolveBudget = registry.features.has(CAP_COUNTER_FEATURE)
    ? effectiveTranscriptionBudget(foundationOptions(registry)?.resolveTranscriptionBudget, {
        usesPlatformKey,
      })
    : undefined;
  const budgetFor = async (budgetCtx: AiProviderContext) =>
    resolveBudget?.(meteringContextOf(budgetCtx));
  const budget = await budgetFor(ctx);
  const maxSeconds = budget ? await remainingTranscriptionSeconds(ctx, budget) : null;
  const ledger = createStreamingSecondsLedger(budgetFor);
  return {
    provider: {
      id: provider.id,
      displayName: provider.displayName,
      openStream: (options) => openStream.call(provider, options),
    },
    maxSeconds,
    // The reservation stays on the start period; a session lasts at most 300 s plus grace.
    bookSeconds: ledger.bookSeconds,
    reserveSeconds: ledger.reserveSeconds,
    releaseReservation: ledger.releaseReservation,
    logPlatformKeyUse: () => {
      // skip: a tenant key needs no platform-key notice
      if (!usesPlatformKey) return;
      ctx.obs.log.info("ai-foundation: transcribe stream on platform key", {
        tenantId,
        providerId,
        model,
        handlerName,
        apiKeySource: "system",
      });
    },
  };
}

/**
 * The transcription budget from the tenant's `monthlyTranscriptionSeconds` config: a positive
 * value caps the calendar month, unset counts only. Wired as `resolveTranscriptionBudget` it
 * also applies on the platform key and then replaces the platform limit, because a resolver
 * result always wins; leave the resolver out to get the platform limit with the tenant setting
 * as a lower bound.
 */
export const transcriptionBudgetFromConfig: TranscriptionBudgetResolver = async (ctx) => ({
  limit: await tenantTranscriptionLimit(ctx),
  periodStartIso: currentCalendarMonthStartIso(),
});

/**
 * Resolves the tenant's speech provider (Text→Voice) from the standard models. With
 * `resolveSpeechBudget` wired, every `speak` is capped and counted in characters.
 *
 *   const tts = await createSpeechProviderForTenant(ctx, event.user.tenantId);
 *   const { audio, mimeType } = await tts.speak({ text: "Hallo" });
 */
export async function createSpeechProviderForTenant(
  ctx: AiProviderContext,
  tenantId: string,
  handlerName = "ai-foundation:speech-factory",
): Promise<SpeechProvider> {
  const { provider, providerId, model, usesPlatformKey } = await buildSpeechTarget(
    ctx,
    tenantId,
    handlerName,
  );
  const logged = usesPlatformKey
    ? logPlatformKeyCalls(provider, "speak", ctx, { tenantId, providerId, model, handlerName })
    : provider;
  const registry = requireRegistry(ctx, handlerName);
  return registry.features.has(CAP_COUNTER_FEATURE)
    ? withSpeechMetering(
        logged,
        ctx,
        effectiveSpeechBudget(foundationOptions(registry)?.resolveSpeechBudget, {
          usesPlatformKey,
        }),
      )
    : logged;
}

// Transcribe and speech have no token cap; the log line is the only trace of
// platform-key spend. No key and no audio/text content go into it.
function logPlatformKeyCalls<
  Method extends "transcribe" | "speak",
  Provider extends Record<Method, (request: never) => Promise<unknown>>,
>(
  provider: Provider,
  method: Method,
  ctx: AiProviderContext,
  meta: {
    readonly tenantId: string;
    readonly providerId: string;
    readonly model: string;
    readonly handlerName: string;
  },
): Provider {
  // Object.create keeps prototype members that a spread would drop on class providers.
  const wrapped = Object.create(provider) as Provider;
  Object.defineProperty(wrapped, method, {
    value: async (request: Parameters<Provider[Method]>[0]) => {
      ctx.obs.log.info(`ai-foundation: ${method} call on platform key`, {
        ...meta,
        apiKeySource: "system",
      });
      return provider[method](request);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return wrapped;
}

export type CapabilityAvailability = {
  readonly available: boolean;
  /** Set only for TenantAdmin and SystemAdmin; a plain User learns yes or no. */
  readonly reason?: AiAvailabilityReason;
  /** Set with `noKey` and `euZdrBlocked` only: whether the failing connection is a platform one the operator fixes. */
  readonly isPlatform?: boolean;
  /** Set with a text `noModelSelected` when the admin can change that: false = there is no connection to pick from yet. */
  readonly hasConnection?: boolean;
};

const AVAILABILITY_HANDLER_NAME = "ai-foundation:capability-availability";

// Runs the same factory a real call runs, so the answer cannot say "available"
// where the build would fail. Building makes no network call.
async function probeModality(
  ctx: AiProviderContext,
  tenantId: string,
  modality: AiModality,
): Promise<void> {
  switch (modality) {
    case "text":
      await createLLMProviderForTenant(ctx, tenantId, AVAILABILITY_HANDLER_NAME);
      // skip: the build succeeded, nothing to report
      return;
    case "transcription":
      await createTranscribeProviderForTenant(ctx, tenantId, AVAILABILITY_HANDLER_NAME);
      // skip: the build succeeded, nothing to report
      return;
    case "speech":
      await createSpeechProviderForTenant(ctx, tenantId, AVAILABILITY_HANDLER_NAME);
      // skip: the build succeeded, nothing to report
      return;
  }
}

async function modalityAvailability(
  ctx: AiProviderContext,
  tenantId: string,
  modality: AiModality,
  includeReason: boolean,
): Promise<CapabilityAvailability> {
  const unavailable = (reason: AiAvailabilityReason): CapabilityAvailability => ({
    available: false,
    ...(includeReason && { reason }),
  });
  const registry = requireRegistry(ctx, AVAILABILITY_HANDLER_NAME);
  if (registry.getExtensionUsages(extensionOfModality(modality)).length === 0) {
    return unavailable("noProviderCapable");
  }
  // Text has the "no connection yet" gap of its own; the other jobs need a connection that can do them.
  if (modality !== "text" && (await connectionsServing(ctx, tenantId, modality)).length === 0) {
    return unavailable("noProviderCapable");
  }
  try {
    await probeModality(ctx, tenantId, modality);
    return { available: true };
  } catch (err) {
    const reason = availabilityReasonOf(err);
    // skip: not a tenant gap but a deployment fault, which must stay loud
    if (reason === undefined) throw err;
    if (includeReason && (reason === "noKey" || reason === "euZdrBlocked")) {
      const { onPlatform } = await standardChoice(
        ctx,
        tenantId,
        AVAILABILITY_HANDLER_NAME,
        modality,
      );
      return { available: false, reason, isPlatform: onPlatform };
    }
    if (
      includeReason &&
      modality === "text" &&
      reason === "noModelSelected" &&
      !isTenantConfigurationLockedFor(registry)
    ) {
      const connections = await connectionsServing(ctx, tenantId, modality);
      return { available: false, reason, hasConnection: connections.length > 0 };
    }
    return unavailable(reason);
  }
}

/** Per modality: usable for this tenant or not. `includeReason` is for admins only. */
export async function capabilityAvailability(
  ctx: AiProviderContext,
  tenantId: string,
  includeReason: boolean,
): Promise<{ readonly capabilities: Readonly<Record<AiModality, CapabilityAvailability>> }> {
  return {
    capabilities: {
      text: await modalityAvailability(ctx, tenantId, "text", includeReason),
      transcription: await modalityAvailability(ctx, tenantId, "transcription", includeReason),
      speech: await modalityAvailability(ctx, tenantId, "speech", includeReason),
    },
  };
}
