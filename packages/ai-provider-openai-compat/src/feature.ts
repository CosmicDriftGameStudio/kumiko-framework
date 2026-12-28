// kumiko-feature-version: 1
//
// ai-provider-openai-compat — concrete OpenAI-Chat-Completions-API
// implementation for the ai-foundation plugin-API.
//
// Registers the adapters for connections of kind "openai" and "openai-compatible" at ai-foundation's
// text, transcription and read-aloud extension points. Keys, endpoints and the choice of model live
// in ai-foundation (AI connections, standard models); `build` receives the finished route. This
// package reads the model listing a connection reports and the tenant-declared model profiles.

import type {
  CatalogModelRecord,
  LLMProviderPlugin,
  ModelScope,
  ProviderRoute,
  SpeechProviderPlugin,
  TranscribeProviderPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  AI_EFFORTS,
  type AiEffort,
  AiFoundationReasons,
  refuseUnroutableEuZdrRequest,
  SPEECH_AUDIO_FORMATS,
  warnIfTenantDestroyIsUncovered,
} from "@cosmicdrift/kumiko-ai-foundation";
import { requireNonEmpty } from "@cosmicdrift/kumiko-bundled-features/foundation-shared";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import {
  isJsonBodyTranscriber,
  OPENROUTER_TRANSCRIBE_CAPABILITIES,
  producesAudio,
  producesText,
  textProfileOfRecord,
} from "./capabilities.ts";
import { listOpenAiStyleModels } from "./catalog.ts";
import {
  MODEL_PROFILE_ENTITY_NAME,
  modelProfileEntity,
  PROFILE_INPUT_MIME_TYPES,
  readModelProfiles,
  readSpeechProfiles,
  readTranscribeProfiles,
  TRANSCRIBE_AUDIO_MIME_TYPES,
  UNPROFILED_MODEL_PROFILE,
  UNPROFILED_SPEECH_CAPABILITIES,
  UNPROFILED_TRANSCRIBE_CAPABILITIES,
} from "./model-profile.ts";
import { createOpenAICompatProvider } from "./openai-compat.ts";
import { createOpenAICompatSpeechProvider } from "./openai-compat-speech.ts";
import { createOpenAICompatTranscribeProvider } from "./openai-compat-transcribe.ts";
import { createOpenRouterTranscribeProvider } from "./openrouter-transcribe.ts";
import {
  assertListingAllowedUnderEuZdr,
  chatProviderRoutingFor,
  isOpenRouterEndpoint,
  transcriptionProviderRoutingFor,
} from "./provider-routing.ts";
import { AI_PROVIDER_OPENAI_COMPAT_TENANT_DATA_FEATURE_NAME } from "./tenant-data-feature.ts";

const FEATURE_NAME = "ai-provider-openai-compat";
const OPENAI_BASE_URL = "https://api.openai.com/v1";

const EFFORT_LABELS: Record<AiEffort, { en: string; de: string; es: string }> = {
  low: { en: "Low", de: "Niedrig", es: "Bajo" },
  medium: { en: "Medium", de: "Mittel", es: "Medio" },
  high: { en: "High", de: "Hoch", es: "Alto" },
  xhigh: { en: "Very high", de: "Sehr hoch", es: "Muy alto" },
  max: { en: "Maximum", de: "Maximal", es: "Máximo" },
};

/** The two connection kinds this package serves: OpenAI itself (fixed address) and any compatible server. */
const ADAPTER_KINDS = ["openai", "openai-compatible"] as const;
type AdapterKind = (typeof ADAPTER_KINDS)[number];

// OpenAI's listing carries ids only, so what each id is good for comes from these.
const OPENAI_FALLBACK_TEXT_MODELS = ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"];
const OPENAI_TRANSCRIBE_MODELS = ["whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe"];
const OPENAI_SPEECH_MODELS = ["tts-1", "tts-1-hd", "gpt-4o-mini-tts"];
const NON_CHAT_MODEL_ID =
  /embedding|whisper|tts|transcribe|dall-e|moderation|image|realtime|audio|search/i;

const tenantProfileAccess = { roles: ["TenantAdmin", "SystemAdmin"] } as const;
const systemAdminProfileAccess = { roles: ["SystemAdmin"] } as const;

function modelProfileFieldTranslations() {
  const entityKey = `${FEATURE_NAME}:entity:${MODEL_PROFILE_ENTITY_NAME}:field`;
  return {
    [`${entityKey}:modality`]: { en: "Capability", de: "Fähigkeit", es: "Capacidad" },
    [`${entityKey}:model`]: { en: "Model", de: "Modell", es: "Modelo" },
    [`${entityKey}:connectionId`]: {
      en: "Connection (empty: all OpenAI-compatible connections)",
      de: "Verbindung (leer: alle OpenAI-kompatiblen Verbindungen)",
      es: "Conexión (vacío: todas las conexiones compatibles con OpenAI)",
    },
    [`${entityKey}:audioInputMimeTypes`]: {
      en: "Accepted audio formats (transcription)",
      de: "Akzeptierte Audioformate (Transkription)",
      es: "Formatos de audio aceptados (transcripción)",
    },
    [`${entityKey}:streaming`]: {
      en: "Streaming (transcription)",
      de: "Streaming (Transkription)",
      es: "Streaming (transcripción)",
    },
    [`${entityKey}:voices`]: {
      en: "Voices, comma separated (speech)",
      de: "Stimmen, kommagetrennt (Sprachausgabe)",
      es: "Voces, separadas por comas (voz)",
    },
    [`${entityKey}:outputFormats`]: {
      en: "Output formats (speech)",
      de: "Ausgabeformate (Sprachausgabe)",
      es: "Formatos de salida (voz)",
    },
    [`${entityKey}:efforts`]: {
      en: "Supported effort levels",
      de: "Unterstützte Aufwandsstufen",
      es: "Niveles de esfuerzo admitidos",
    },
    [`${entityKey}:maxOutputTokens`]: {
      en: "Max output tokens",
      de: "Max. Ausgabe-Tokens",
      es: "Máximo de tokens de salida",
    },
    [`${entityKey}:inputMimeTypes`]: {
      en: "Accepted attachment types",
      de: "Akzeptierte Anhangstypen",
      es: "Tipos de adjunto aceptados",
    },
    [`${entityKey}:toolUse`]: { en: "Tool use", de: "Tool-Aufrufe", es: "Uso de herramientas" },
    [`${entityKey}:forcedToolChoice`]: {
      en: "Forced tool choice",
      de: "Erzwungene Tool-Wahl",
      es: "Elección forzada de herramienta",
    },
    [`${entityKey}:reasoningApi`]: {
      en: "Reasoning API",
      de: "Reasoning-API",
      es: "API de razonamiento",
    },
    [`${entityKey}:modality:option:text`]: { en: "Text", de: "Text", es: "Texto" },
    [`${entityKey}:modality:option:transcription`]: {
      en: "Speech input",
      de: "Spracheingabe",
      es: "Entrada de voz",
    },
    [`${entityKey}:modality:option:speech`]: {
      en: "Read aloud",
      de: "Vorlesen",
      es: "Leer en voz alta",
    },
    ...Object.fromEntries(
      AI_EFFORTS.map((effort) => [`${entityKey}:efforts:option:${effort}`, EFFORT_LABELS[effort]]),
    ),
    ...technicalOptionLabels(`${entityKey}:inputMimeTypes`, PROFILE_INPUT_MIME_TYPES),
    ...technicalOptionLabels(`${entityKey}:audioInputMimeTypes`, TRANSCRIBE_AUDIO_MIME_TYPES),
    ...technicalOptionLabels(`${entityKey}:outputFormats`, SPEECH_AUDIO_FORMATS),
  };
}

// MIME types and audio formats read the same in every language.
function technicalOptionLabels(fieldKey: string, options: readonly string[]) {
  return Object.fromEntries(
    options.map((option) => [
      `${fieldKey}:option:${option}`,
      { en: option, de: option, es: option },
    ]),
  );
}

// =============================================================================
// Adapters
// =============================================================================

function profiledIds(profiled: ReadonlyMap<string, unknown>): ReadonlySet<string> {
  return new Set(profiled.keys());
}

function entryOf(scope: ModelScope, model: string): CatalogModelRecord | undefined {
  return scope.catalog?.find((entry) => entry.id === model);
}

function uniqueModels(...groups: readonly (readonly string[])[]): readonly string[] {
  return [...new Set(groups.flat())];
}

function textModelsFromListing(kind: AdapterKind, scope: ModelScope): readonly string[] {
  if (scope.catalog === undefined) return kind === "openai" ? OPENAI_FALLBACK_TEXT_MODELS : [];
  const listed = scope.catalog.filter(producesText).map((entry) => entry.id);
  return kind === "openai" ? listed.filter((id) => !NON_CHAT_MODEL_ID.test(id)) : listed;
}

function audioModelsFromListing(
  kind: AdapterKind,
  scope: ModelScope,
  modality: "transcription" | "speech",
): readonly string[] {
  const listed = (scope.catalog ?? []).filter((entry) => producesAudio(entry, modality));
  const fixed =
    kind === "openai"
      ? modality === "transcription"
        ? OPENAI_TRANSCRIBE_MODELS
        : OPENAI_SPEECH_MODELS
      : [];
  return uniqueModels(
    fixed,
    listed.map((entry) => entry.id),
  );
}

function routeOf(kind: AdapterKind, route: ProviderRoute) {
  return {
    apiKey: route.apiKey ?? "",
    // OpenAI's address is fixed; only a compatible connection names its own.
    ...(kind === "openai-compatible" && route.endpoint && { endpoint: route.endpoint }),
  };
}

function textPluginFor(kind: AdapterKind): LLMProviderPlugin {
  return {
    build: async (ctx, tenantId, overrides, route) => {
      const scope: ModelScope = {
        tenantId,
        connectionId: overrides.connectionId,
        catalog: undefined,
      };
      const profile =
        (await readModelProfiles(ctx, scope)).get(overrides.model) ??
        (overrides.catalogModel ? textProfileOfRecord(overrides.catalogModel) : undefined) ??
        UNPROFILED_MODEL_PROFILE;
      const transport = routeOf(kind, route);
      const providerRouting = chatProviderRoutingFor(kind, route, transport.endpoint);
      return createOpenAICompatProvider({
        ...transport,
        ...(providerRouting !== undefined && { providerRouting }),
        model: overrides.model,
        reasoningApi: profile.reasoningApi,
        capabilities: profile.capabilities,
      });
    },
    // A profile of the tenant wins, then what the listing reports. Before the first listing nothing
    // is known, so a configured model keeps the cautious defaults instead of becoming unusable.
    capabilitiesFor: async (ctx, scope, model) => {
      const profile = (await readModelProfiles(ctx, scope)).get(model);
      if (profile) return profile.capabilities;
      if (scope.catalog === undefined) return UNPROFILED_MODEL_PROFILE.capabilities;
      const entry = entryOf(scope, model);
      return entry ? textProfileOfRecord(entry).capabilities : undefined;
    },
    modelsFor: async (ctx, scope) =>
      uniqueModels(
        [...profiledIds(await readModelProfiles(ctx, scope))],
        textModelsFromListing(kind, scope),
      ),
    ...(kind === "openai" && { defaultEndpoint: OPENAI_BASE_URL }),
    listModels: async (route, fetchImpl) => {
      assertListingAllowedUnderEuZdr(kind, route);
      return listOpenAiStyleModels(route.endpoint ?? OPENAI_BASE_URL, route, fetchImpl);
    },
  };
}

function transcribePluginFor(kind: AdapterKind): TranscribeProviderPlugin {
  return {
    build: async (_ctx, _tenantId, overrides, route) => {
      // Only OpenRouter's JSON transcription endpoint takes `provider` (zdr, data_collection), so
      // under EU/ZDR it is the only path that can guarantee the policy: no multipart, no realtime.
      const providerRouting = transcriptionProviderRoutingFor(kind, route, route.endpoint);
      const transport = routeOf(kind, route);
      // JSON path: required under EU/ZDR (the only one carrying `provider`), used for models the
      // listing reports as transcription models, and for any OpenRouter endpoint so pinned
      // zdr/data_collection are not lost on multipart.
      const usesJsonBody =
        route.euZdrRequired === true ||
        isJsonBodyTranscriber(overrides.catalogModel) ||
        (route.endpoint !== undefined && isOpenRouterEndpoint(route.endpoint));
      if (usesJsonBody) {
        return createOpenRouterTranscribeProvider({
          apiKey: requireNonEmpty(
            route.apiKey,
            FEATURE_NAME,
            "apiKey",
            "Add the API key to the connection.",
          ),
          model: overrides.model,
          ...(route.endpoint && { endpoint: route.endpoint }),
          ...(providerRouting !== undefined && { providerRouting }),
        });
      }
      return createOpenAICompatTranscribeProvider({ ...transport, model: overrides.model });
    },
    capabilitiesFor: async (ctx, scope, model) => {
      const profiled = (await readTranscribeProfiles(ctx, scope)).get(model);
      if (profiled) return profiled;
      const entry = entryOf(scope, model);
      if (entry && isJsonBodyTranscriber(entry)) return OPENROUTER_TRANSCRIBE_CAPABILITIES;
      const fixed = kind === "openai" && OPENAI_TRANSCRIBE_MODELS.includes(model);
      return fixed || entry || scope.catalog === undefined
        ? UNPROFILED_TRANSCRIBE_CAPABILITIES
        : undefined;
    },
    modelsFor: async (ctx, scope) =>
      uniqueModels(
        [...profiledIds(await readTranscribeProfiles(ctx, scope))],
        audioModelsFromListing(kind, scope, "transcription"),
      ),
  };
}

function speechPluginFor(kind: AdapterKind): SpeechProviderPlugin {
  return {
    build: async (_ctx, _tenantId, overrides, route) => {
      refuseUnroutableEuZdrRequest(route, "speech");
      // The speech request has no field for OpenRouter's privacy settings, so it cannot honor them.
      const routing = transcriptionProviderRoutingFor(kind, route, route.endpoint);
      if (routing?.zdr === true || routing?.data_collection === "deny") {
        throw new UnprocessableError(AiFoundationReasons.euZdrRequestNotRoutable, {
          message:
            "read-aloud cannot honor this connection's privacy settings (zero data retention / no data collection)",
        });
      }
      return createOpenAICompatSpeechProvider({
        ...routeOf(kind, route),
        model: overrides.model,
        voice: requireNonEmpty(
          overrides.voice,
          FEATURE_NAME,
          "speechVoice",
          "Choose a voice in the standard models before using read-aloud.",
        ),
      });
    },
    capabilitiesFor: async (ctx, scope, model) => {
      const profiled = (await readSpeechProfiles(ctx, scope)).get(model);
      if (profiled) return profiled;
      const fixed = kind === "openai" && OPENAI_SPEECH_MODELS.includes(model);
      const entry = entryOf(scope, model);
      // The listing carries no voice list, so none is offered (the tenant sets the voice).
      return fixed || entry || scope.catalog === undefined
        ? UNPROFILED_SPEECH_CAPABILITIES
        : undefined;
    },
    modelsFor: async (ctx, scope) =>
      uniqueModels(
        [...profiledIds(await readSpeechProfiles(ctx, scope))],
        audioModelsFromListing(kind, scope, "speech"),
      ),
  };
}

// =============================================================================
// Feature-definition
// =============================================================================

export type AiProviderOpenAICompatFeatureOptions = {
  /** false: only SystemAdmin may declare model profiles. Default true. */
  readonly tenantConfigurable?: boolean;
};

export function createAiProviderOpenAICompatFeature(
  options: AiProviderOpenAICompatFeatureOptions = {},
) {
  const tenantConfigurable = options.tenantConfigurable ?? true;
  const profileAccess = tenantConfigurable ? tenantProfileAccess : systemAdminProfileAccess;
  return defineFeature(FEATURE_NAME, (r) => {
    r.describe(
      'Registers the adapters for connections of kind `"openai"` (api.openai.com) and `"openai-compatible"` (any server that speaks the OpenAI API: OpenRouter, Groq, Ollama, vLLM, llama.cpp, faster-whisper-server, Kokoro-FastAPI) for text (`/chat/completions`), transcription (`/audio/transcriptions`) and read-aloud (`/audio/speech`) in ai-foundation. Keys, endpoints and the choice of model live in ai-foundation (AI connections, standard models); this package reads the model listing a connection reports and the tenant-declared model profiles. No OpenAI SDK dependency; direct fetch.',
    );
    r.requires({ features: ["ai-foundation"] });
    r.bootCheck(({ features }) =>
      warnIfTenantDestroyIsUncovered(features, {
        featureName: FEATURE_NAME,
        tenantDataFeatureName: AI_PROVIDER_OPENAI_COMPAT_TENANT_DATA_FEATURE_NAME,
        tenantDataExport: "aiProviderOpenAICompatTenantDataFeature",
        leftBehind: "model profiles",
      }),
    );
    r.translations({
      keys: {
        "ai-provider-openai-compat:nav.modelProfiles": {
          en: "Model profiles",
          de: "Modell-Profile",
          es: "Perfiles de modelo",
        },
        "ai-provider-openai-compat:section.modelProfile": {
          en: "Model profile",
          de: "Modell-Profil",
          es: "Perfil de modelo",
        },
        "ai-provider-openai-compat:section.modelProfile.description": {
          en: "Reasoning API: for reasoning models, the request sends max_completion_tokens instead of max_tokens and adds reasoning_effort. Leave off for other models.",
          de: "Reasoning-API: Bei Reasoning-Modellen sendet die Anfrage max_completion_tokens statt max_tokens und ergänzt reasoning_effort. Bei anderen Modellen aus lassen.",
          es: "API de razonamiento: para modelos de razonamiento, la solicitud envía max_completion_tokens en lugar de max_tokens y añade reasoning_effort. Déjalo desactivado para otros modelos.",
        },
        "ai-provider-openai-compat:actions.edit": { en: "Edit", de: "Bearbeiten", es: "Editar" },
        "screen:model-profile-list.title": {
          en: "Model profiles",
          de: "Modell-Profile",
          es: "Perfiles de modelo",
        },
        "screen:model-profile-edit.title": {
          en: "Model profile",
          de: "Modell-Profil",
          es: "Perfil de modelo",
        },
        "screen:model-profile-edit.create.title": {
          en: "New model profile",
          de: "Neues Modell-Profil",
          es: "Nuevo perfil de modelo",
        },
        "screen:model-profile-edit.edit.title": {
          en: "Edit model profile",
          de: "Modell-Profil bearbeiten",
          es: "Editar perfil de modelo",
        },
        ...modelProfileFieldTranslations(),
      },
    });

    for (const kind of ADAPTER_KINDS) {
      r.applyExtension({ name: "llmProvider", entity: kind, ...textPluginFor(kind) });
      r.applyExtension({ name: "transcribeProvider", entity: kind, ...transcribePluginFor(kind) });
      r.applyExtension({ name: "speechProvider", entity: kind, ...speechPluginFor(kind) });
    }

    r.crud(modelProfileEntity, {
      write: { access: profileAccess },
      read: { access: profileAccess },
      descriptions: {
        create: "Declare the limits and features of one model behind a connection's endpoint.",
        update: "Change the declared limits and features of a model profile.",
        delete: "Remove a model profile.",
        list: "List the tenant's model profiles.",
        detail: "Read one model profile by id.",
      },
    });
    r.screen({
      id: "model-profile-list",
      type: "entityList",
      entity: MODEL_PROFILE_ENTITY_NAME,
      columns: [
        "modality",
        "model",
        "connectionId",
        "maxOutputTokens",
        { field: "reasoningApi", hideOnNarrow: true },
      ],
      defaultSort: { field: "model", dir: "asc" },
      rowActions: [
        {
          kind: "navigate",
          id: "edit",
          label: "ai-provider-openai-compat:actions.edit",
          screen: "model-profile-edit",
          rowClick: true,
        },
      ],
      access: profileAccess,
    });
    r.screen({
      id: "model-profile-edit",
      type: "entityEdit",
      dormant: true,
      entity: MODEL_PROFILE_ENTITY_NAME,
      layout: {
        sections: [
          {
            title: "ai-provider-openai-compat:section.modelProfile",
            description: "ai-provider-openai-compat:section.modelProfile.description",
            columns: 2,
            fields: [
              "modality",
              { field: "model", span: 2 },
              { field: "connectionId", span: 2 },
              "maxOutputTokens",
              "reasoningApi",
              "efforts",
              "inputMimeTypes",
              "toolUse",
              "forcedToolChoice",
              "audioInputMimeTypes",
              "streaming",
              { field: "voices", span: 2 },
              "outputFormats",
            ],
          },
        ],
      },
      access: profileAccess,
    });
    r.nav({
      id: "model-profiles",
      label: "ai-provider-openai-compat:nav.modelProfiles",
      icon: "layers",
      screen: `${FEATURE_NAME}:screen:model-profile-list`,
      order: 60,
      access: profileAccess,
    });
  });
}

export const aiProviderOpenAICompatFeature = createAiProviderOpenAICompatFeature();
