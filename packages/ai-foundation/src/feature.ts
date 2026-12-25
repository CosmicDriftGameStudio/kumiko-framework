// kumiko-feature-version: 1
//
// ai-foundation as a Kumiko bundled feature (plugin host and connection store).
//
// **What this foundation provides:**
//   1. **AI connections** (`ai-connection`): a tenant's credentials for an AI provider (anthropic,
//      openai, openai-compatible), plus the platform connections a SystemAdmin provides.
//      The API key is a write-only field of the connection: ciphertext at rest, true/null in reads.
//   2. **Plugin API** for adapters via `r.extendsRegistrar("llmProvider" | "transcribeProvider" |
//      "speechProvider", ...)`. Provider features register one adapter per connection kind.
//   3. **Standard models** (config keys `textConnection`/`textModel`, image, transcription,
//      speech) that decide at runtime which connection and model a call uses.
//   4. **createLLMProviderForTenant(ctx, tenantId)** and its siblings: resolve the connection
//      (`connections/resolver.ts`), look up the adapter and build the provider.
//   5. **Platform-key limits** at the same chokepoint: calls on the platform key are metered per
//      tenant (needs cap-counter). A SystemAdmin sets the monthly limits for tokens, dictation and
//      read-aloud on the platform screen; the resolvers passed to `createAiFoundationFeature`
//      (`resolvePlatformTokenBudget`, ...) override them per tier.
//
// **What this foundation does NOT do:**
//   - No direct import of `@anthropic-ai/sdk` or other provider SDKs. The foundation only knows
//     the LLMProvider interface.
//
// **Pattern model:** mail-foundation + file-foundation. Identical foundation <-> provider separation.

import { CAP_COUNTER_FEATURE } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  access,
  type ConfigValidateFn,
  createSystemConfig,
  createTenantConfig,
  defineFeature,
  type FeatureDefinition,
  MAX_LIST_LIMIT,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  aiCallsAccess,
  aiCallsHandlerLabelTranslations,
  aiCallsTranslations,
  createAiCallsNav,
  createAiCallsScreen,
} from "./connections/ai-calls-screen.ts";
import { removeTenantPlatformCatalogs } from "./connections/catalog.ts";
import {
  assertPublicProviderEndpoint,
  assertValidProviderEndpoint,
} from "./connections/endpoint.ts";
import { aiConnectionEntity, aiModelCatalogEntity } from "./connections/entities.ts";
import {
  ADMIN_ROLES,
  connectionDataPolicyQuery,
  connectionOptionsQuery,
  createConnectionHandler,
  deleteConnectionHandler,
  getConnectionQuery,
  listConnectionsQuery,
  modelOptionsQuery,
  refreshModelsHandler,
  updateConnectionHandler,
} from "./connections/handlers.ts";
import {
  PLATFORM_ANTHROPIC_API_KEY_ENV,
  PLATFORM_ANTHROPIC_ENDPOINT_ENV,
} from "./connections/platform.ts";
import {
  CONFIG_VALUE_CREATED,
  CONFIG_VALUE_DELETED,
  CONFIG_VALUE_UPDATED,
  resetModelRowsOnPlatformSwitch,
  resetModelsOnPlatformSwitchHandler,
} from "./connections/reset-model-on-platform.ts";
import {
  CREDENTIALED_ADAPTERS,
  listPlatformConnectionSummaries,
  listTenantConnections,
  PROVIDER_EXTENSIONS,
} from "./connections/resolver.ts";
import {
  connectionNavs,
  connectionScreens,
  connectionTranslations,
} from "./connections/screens.ts";
import {
  standardModelLockValidator,
  systemDefaultConnectionValidator,
} from "./connections/standard-model-lock.ts";
import { requireCrossTenantReads } from "./cross-tenant-reads.ts";
import { capabilityAvailability, connectionModelCapabilities, providerCatalog } from "./factory.ts";
import {
  type AiFoundationFeatureOptions,
  DEFAULT_AI_CALLS_COSTS,
  FEATURE_NAME,
  FOUNDATION_OPTIONS_EXPORT,
  isSystemAdminUser,
  isTenantConfigurationLocked,
} from "./foundation-options.ts";
import { aiProbeTranslations, registerAiProbes } from "./probes/index.ts";
import { aiCallsReadTable, projectAiCallRecorded } from "./providers/ai-calls-read-model.ts";
import {
  PLATFORM_BUDGET_BLOCKED_METRIC,
  PLATFORM_BUDGET_CROSSED_METRIC,
} from "./providers/platform-budget-metrics.ts";
import {
  DEFAULT_PLATFORM_MONTHLY_SPEECH_CHARACTERS,
  DEFAULT_PLATFORM_MONTHLY_TOKENS,
  DEFAULT_PLATFORM_MONTHLY_TRANSCRIPTION_SECONDS,
} from "./providers/platform-limits.ts";
import {
  ALLOWED_PRIVATE_ENDPOINTS_ENV,
  parseAllowedPrivateEndpoints,
} from "./providers/private-endpoints.ts";
import { AI_CALL_RECORDED_EVENT_TYPE } from "./providers/provenance.ts";
import { parseAiCallsCursor, queryAiCalls, withoutCosts } from "./providers/query-ai-calls.ts";
import { AI_EFFORTS, MIN_OUTPUT_TOKENS } from "./providers/types.ts";
import { AI_CAPABILITIES, AI_MODALITIES, AiFoundationI18nKeys } from "./web.ts";

const AI_CALLS_PROJECTION_NAME = "ai-calls";
const AI_CALLS_PROJECTION_SOURCE = `${FEATURE_NAME}:projection:${AI_CALLS_PROJECTION_NAME}`;

// Cap the ai-calls cost-ledger window so a TenantAdmin cannot aggregate over the whole
// read_ai_calls table with from=0001 / to=9999 (index: ai_calls_tenant_created_idx).
const AI_CALLS_MAX_WINDOW_MS = 92 * 24 * 60 * 60 * 1000;

const AI_CALLS_DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

// Without `to` the window stays open-ended: an app-clock "now" as upper bound would hide
// calls whose DB-assigned created_at runs slightly ahead of the app server's clock.
function resolveAiCallsWindow(window: { readonly from?: string; readonly to?: string }): {
  readonly from: string;
  readonly to?: string;
} {
  const upperBoundForDefault = window.to ?? Temporal.Now.instant().toString();
  const from =
    window.from ??
    Temporal.Instant.from(upperBoundForDefault)
      .subtract({ milliseconds: AI_CALLS_DEFAULT_WINDOW_MS })
      .toString();
  return window.to === undefined ? { from } : { from, to: window.to };
}

const aiCallsQuerySchema = z
  .object({
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    handlerName: z.string().min(1).optional(),
    promptVersion: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    runId: z.string().min(1).optional(),
    stopReason: z.string().min(1).optional(),
    cursor: z
      .string()
      .min(1)
      .refine((cursor) => parseAiCallsCursor(cursor) !== undefined, "invalid cursor")
      .optional(),
    limit: z.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
    /** Cross-tenant read: the dispatcher refuses it for every caller but a SystemAdmin. */
    tenantIdOverride: z.string().min(1).optional(),
  })
  .superRefine((val, ctx) => {
    const window = resolveAiCallsWindow(val);
    const fromMs = Date.parse(window.from);
    const toMs = window.to === undefined ? Date.now() : Date.parse(window.to);
    if (!(fromMs <= toMs)) {
      ctx.addIssue({ code: "custom", message: "from must be <= to", path: ["from"] });
      // skip: issue already added — exit refine early
      return;
    }
    if (toMs - fromMs > AI_CALLS_MAX_WINDOW_MS) {
      ctx.addIssue({
        code: "custom",
        message: "from/to window must be at most 92 days",
        path: ["to"],
      });
    }
  });

/**
 * Env-vars contract for `ai-foundation`.
 *
 * `KUMIKO_AI_ALLOW_LOOPBACK_ENDPOINTS=true` and `KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS` are the
 * operator opt-ins for self-hosted endpoints (see `endpointEgressPolicy`); without them every
 * provider address must be public.
 *
 * Schema-first boot-validation surfaces a typo or unset-where-needed at
 * boot instead of at the first AI call.
 */
export const aiFoundationEnvSchema = z.object({
  KUMIKO_AI_ALLOW_LOOPBACK_ENDPOINTS: z
    .enum(["true", "false"])
    .optional()
    .describe(
      "Set to true to let AI connections call a literal loopback address (localhost, 127.x, ::1), " +
        "e.g. Ollama / vLLM / faster-whisper on the same host. Default off; other private network " +
        "addresses need KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS. Read at request time.",
    ),
  [ALLOWED_PRIVATE_ENDPOINTS_ENV]: z
    .string()
    .optional()
    .superRefine((raw, ctx) => {
      for (const position of parseAllowedPrivateEndpoints(raw).invalidPositions) {
        ctx.addIssue({
          code: "custom",
          message: `entry ${position} must look like http(s)://host:port (port required, no path, query or credentials; an IP address must be private or loopback)`,
        });
      }
    })
    .describe(
      "Comma-separated exact origins of private-network AI endpoints, e.g. " +
        "http://127.0.0.1:11434,https://llm.lan:8443. Only these origins (same scheme, host and port) " +
        "may be called, everything else private stays blocked. IP addresses must be private or " +
        "loopback, never link-local; names are not resolved, so list only names whose DNS you " +
        "control. Applies to every tenant of the app. An invalid entry stops the boot. Read at " +
        "request time.",
    ),
});

const REFRESH_MODELS_QN = "ai-foundation:write:refresh-models";

export function createAiFoundationFeature(options: AiFoundationFeatureOptions = {}) {
  const aiCallsCosts = options.aiCalls?.costs ?? DEFAULT_AI_CALLS_COSTS;
  const aiCallsReaderRoles = options.aiCalls?.readerRoles ?? [];
  const feature = defineFeature(FEATURE_NAME, (r) => {
    r.describe(
      "Plugin host and connection store that wires an LLM (and optionally a transcription and a speech) provider to your app without coupling it to a specific vendor SDK. A tenant keeps its AI connections here (anthropic, openai, openai-compatible; the API key is a write-only, encrypted field) and assigns them to jobs in the standard models (text, images, dictation, read-aloud). Add it when you want AI features such as ai-agent or the ones in ai-tasks (triage, extract); each of those calls `createLLMProviderForTenant(ctx, tenantId)` from this package to resolve the provider at request time; transcription uses `createTranscribeProviderForTenant`, read-aloud `createSpeechProviderForTenant`. A SystemAdmin can provide platform connections (one key per vendor) that every tenant may pick, and sets the monthly limits (text and images, dictation, read-aloud) a tenant gets on them; an app's budget resolvers override those per tier, and a tenant can only lower its dictation limit. Calls on the platform key are metered, so cap-counter must be mounted. Adapters (ai-provider-anthropic, ai-provider-openai-compat) only build the provider; credentials and endpoints are resolved here. The AI calls screen (`ai-foundation:screen:ai-calls`, TenantAdmin, SystemAdmin and the roles in `aiCalls.readerRoles`) lists every model call of the tenant with tokens and cost; `aiCalls.costs: \"hidden\"` drops the costs and `aiCalls.handlerLabels` names the app's handlers. The readiness system check gets the probes `ai-connections`, `ai-standard-models`, `ai-platform-connections` and the paid `ai-extract-test-invoice`.",
    );
    r.requires({ features: ["config"] });
    // Names the tenants in the lock review; the review falls back to the tenant id without it.
    r.optionalRequires({ features: ["tenant"] });
    r.envSchema(aiFoundationEnvSchema);
    r.bootCheck(({ features }) => {
      // skip: cap-counter is mounted, so the budgets are enforced
      if (features.some((f) => f.name === CAP_COUNTER_FEATURE)) return;
      // skip: no resolver and no adapter that can run on the platform key, so nothing is metered
      if (!hasBudgetResolver(options) && !mountsCredentialedAdapter(features)) return;
      // fail closed: the platform key would be open for every tenant without cap-counter
      throw new Error(
        `[kumiko:boot] ai-foundation needs "${CAP_COUNTER_FEATURE}" mounted: ` +
          "a budget resolver is wired or a credentialed provider adapter is mounted, and without cap-counter calls on the platform key would run unmetered. " +
          "Mount capCounterFeature to enforce and book the platform limits and budgets.",
      );
    });
    r.translations({
      keys: {
        ...connectionTranslations,
        ...aiProbeTranslations,
        ...aiCallsTranslations,
        ...aiCallsHandlerLabelTranslations(options.aiCalls?.handlerLabels ?? {}),
        [AiFoundationI18nKeys.platformBudgetExceeded]: {
          en: "The AI budget on the platform key is used up. Add your own API key or try again after the budget resets.",
          de: "Das KI-Budget auf dem Plattform-Schlüssel ist aufgebraucht. Bitte einen eigenen API-Schlüssel hinterlegen oder nach dem Zurücksetzen erneut versuchen.",
          es: "El presupuesto de IA de la clave de la plataforma se ha agotado. Añade tu propia clave de API o inténtalo de nuevo cuando se restablezca el presupuesto.",
        },
        [AiFoundationI18nKeys.platformBudgetExceededNoReset]: {
          en: "The AI budget on the platform key is used up. Add your own API key or try again later.",
          de: "Das KI-Budget auf dem Plattform-Schlüssel ist aufgebraucht. Bitte einen eigenen API-Schlüssel hinterlegen oder später erneut versuchen.",
          es: "El presupuesto de IA de la clave de la plataforma se ha agotado. Añade tu propia clave de API o inténtalo de nuevo más tarde.",
        },
        [AiFoundationI18nKeys.platformKeyNotInTier]: {
          en: "The platform API key is not included in your plan. Add your own API key.",
          de: "Der Plattform-Schlüssel ist im aktuellen Tarif nicht enthalten. Bitte einen eigenen API-Schlüssel hinterlegen.",
          es: "La clave de API de la plataforma no está incluida en tu plan. Añade tu propia clave de API.",
        },
        [AiFoundationI18nKeys.platformBudgetExceededLocked]: {
          en: "The AI budget is used up. Try again after the budget resets.",
          de: "Das KI-Budget ist aufgebraucht. Bitte nach dem Zurücksetzen erneut versuchen.",
          es: "El presupuesto de IA se ha agotado. Inténtalo de nuevo cuando se restablezca el presupuesto.",
        },
        [AiFoundationI18nKeys.platformBudgetExceededNoResetLocked]: {
          en: "The AI budget is used up. Try again later.",
          de: "Das KI-Budget ist aufgebraucht. Bitte später erneut versuchen.",
          es: "El presupuesto de IA se ha agotado. Inténtalo de nuevo más tarde.",
        },
        [AiFoundationI18nKeys.platformKeyNotInTierLocked]: {
          en: "AI features are not included in your plan.",
          de: "KI-Funktionen sind im aktuellen Tarif nicht enthalten.",
          es: "Las funciones de IA no están incluidas en tu plan.",
        },
        [AiFoundationI18nKeys.speechBudgetExceeded]: {
          en: "The read-aloud budget is used up. Try again after the budget resets.",
          de: "Das Vorlese-Budget ist aufgebraucht. Bitte nach dem Zurücksetzen erneut versuchen.",
          es: "El presupuesto de lectura en voz alta se ha agotado. Inténtalo de nuevo cuando se restablezca el presupuesto.",
        },
        [AiFoundationI18nKeys.transcriptionBudgetExceeded]: {
          en: "The transcription budget is used up. Try again after the budget resets.",
          de: "Das Transkriptions-Budget ist aufgebraucht. Bitte nach dem Zurücksetzen erneut versuchen.",
          es: "El presupuesto de transcripción se ha agotado. Inténtalo de nuevo cuando se restablezca el presupuesto.",
        },
        "ai-foundation.defaultEffort": {
          en: "Default effort",
          de: "Standard-Denkaufwand",
          es: "Esfuerzo predeterminado",
        },
        "ai-foundation.monthlyTranscriptionSeconds": {
          en: "Monthly transcription limit (audio seconds)",
          de: "Monatliches Transkriptionslimit (Audiosekunden)",
          es: "Límite mensual de transcripción (segundos de audio)",
        },
        "ai-foundation.defaultMaxTokens": {
          en: "Default max output tokens",
          de: "Standard-Maximum Ausgabe-Tokens",
          es: "Máximo predeterminado de tokens de salida",
        },
      },
    });

    // Incremented when an ai-call provenance event fails to persist (see
    // withProvenance's catch in providers/provenance.ts) — the chat call still
    // succeeds, so this counter is the only signal that provenance is silently
    // dropping events. Only exists when this feature is mounted: withProvenance
    // is also called directly by provider packages without aiFoundationFeature
    // registered, where an unregistered metric name no-ops instead of
    // incrementing — that drop path has no signal beyond the `ctx.obs.log.warn`
    // next to it in the same catch.
    r.metric({ name: "provenance_drop_total", type: "counter" });

    // Emitted by platform metering: the tier limit only exists at runtime (app resolver),
    // so no static alert rule can derive "80 % used" from the cap-counter row.
    r.metric({
      name: PLATFORM_BUDGET_CROSSED_METRIC,
      type: "counter",
      labels: ["tenant_id", "threshold"],
    });
    r.metric({ name: PLATFORM_BUDGET_BLOCKED_METRIC, type: "counter", labels: ["tenant_id"] });

    // Plugin extension points. Provider features register an adapter per connection kind
    // ("anthropic", "openai", "openai-compatible", "mock"); the kind a connection has is the
    // adapter that serves it.
    r.extendsRegistrar("llmProvider", { onRegister: () => {} });
    r.extendsRegistrar("transcribeProvider", { onRegister: () => {} });
    r.extendsRegistrar("speechProvider", { onRegister: () => {} });

    // The system actor must be able to write the standard models of a tenant.
    const tenantWrite = access.withSystem(
      options.tenantConfigurable === false
        ? access.systemAdmin
        : access.roles("TenantAdmin", "SystemAdmin"),
    );
    const standardRead = access.roles("TenantAdmin", "SystemAdmin", "User");
    // Connection and model selectors are text keys: the connection ids exist only at runtime, so
    // the screens render them as selects over the options queries instead of a static list.
    const standardText = (
      extra: {
        readonly required?: boolean;
        readonly env?: string;
        readonly validate?: ConfigValidateFn<"text">;
      } = {},
    ) =>
      createTenantConfig("text", {
        default: "",
        write: tenantWrite,
        read: standardRead,
        ...extra,
      });
    // Tenant-configurable only: in locked mode just the SystemAdmin writes, on system scope.
    const lockedOnPlatform = (connectionShortName: string) =>
      options.tenantConfigurable === false
        ? {}
        : { validate: standardModelLockValidator(connectionShortName) };
    const configKeys = r.config({
      keys: {
        // Required unless the app sets AI_TEXT_CONNECTION as its default: a tenant that uses AI
        // features has to choose a text connection. Empty fails at call time with the "no model
        // selected" gap, not with a silent fallback.
        textConnection: standardText({
          required: true,
          env: "AI_TEXT_CONNECTION",
          validate: systemDefaultConnectionValidator(),
        }),
        textModel: standardText({ env: "AI_TEXT_MODEL", ...lockedOnPlatform("textConnection") }),
        imageConnection: standardText({
          env: "AI_IMAGE_CONNECTION",
          validate: systemDefaultConnectionValidator(),
        }),
        imageModel: standardText({ env: "AI_IMAGE_MODEL", ...lockedOnPlatform("imageConnection") }),
        transcriptionConnection: standardText({
          env: "AI_TRANSCRIPTION_CONNECTION",
          validate: systemDefaultConnectionValidator(),
        }),
        transcriptionModel: standardText({
          env: "AI_TRANSCRIPTION_MODEL",
          ...lockedOnPlatform("transcriptionConnection"),
        }),
        speechConnection: standardText({ validate: systemDefaultConnectionValidator() }),
        speechModel: standardText(lockedOnPlatform("speechConnection")),
        speechVoice: standardText(),
        // Tenant-wide fallbacks for prompts/steps that set neither value. Clamped per model at
        // call time, so one value serves every model.
        defaultEffort: createTenantConfig("select", {
          default: "high",
          options: [...AI_EFFORTS],
          write: tenantWrite,
          ...lockedOnPlatform("textConnection"),
        }),
        // No default on purpose: unset means transcription on a tenant's own key is only counted,
        // not capped. On the platform key this can only lower the platform limit, never raise it.
        // The value is in audio seconds per calendar month.
        monthlyTranscriptionSeconds: createTenantConfig("number", {
          bounds: { min: 1 },
          write: tenantWrite,
        }),
        defaultMaxTokens: createTenantConfig("number", {
          default: 16000,
          bounds: { min: MIN_OUTPUT_TOKENS, max: 200000 },
          write: tenantWrite,
        }),
        // Platform connections: one key (and optionally one endpoint) per vendor, SystemAdmin-only
        // for read AND write so a TenantAdmin never sees them. backing:"secrets" stores the key
        // envelope-encrypted under SYSTEM_TENANT_ID. A platform connection exists for tenants only
        // while its key is set.
        platformAnthropicApiKey: platformKey(PLATFORM_ANTHROPIC_API_KEY_ENV),
        platformAnthropicEndpoint: platformEndpoint(PLATFORM_ANTHROPIC_ENDPOINT_ENV),
        platformOpenaiCompatApiKey: platformKey(),
        platformOpenaiCompatEndpoint: platformEndpoint(),
        platformOpenrouterApiKey: platformKey(),
        platformOpenrouterEndpoint: platformEndpoint(),
        // Monthly limits per tenant on the platform key. SystemAdmin-only for read AND write: a
        // tenant must not see or change the ceiling that bounds its own settings.
        platformMonthlyTokens: platformLimit(DEFAULT_PLATFORM_MONTHLY_TOKENS),
        platformMonthlyTranscriptionSeconds: platformLimit(
          DEFAULT_PLATFORM_MONTHLY_TRANSCRIPTION_SECONDS,
        ),
        platformMonthlySpeechCharacters: platformLimit(DEFAULT_PLATFORM_MONTHLY_SPEECH_CHARACTERS),
      },
    });

    r.entity(aiModelCatalogEntity);
    r.multiStreamProjection({
      name: AI_CALLS_PROJECTION_NAME,
      table: aiCallsReadTable,
      apply: { [AI_CALL_RECORDED_EVENT_TYPE]: projectAiCallRecorded },
    });
    // Other features reference connections by id (a model profile's connection) and the entityEdit
    // loads its row: the reference picker, the boot validator and the form need the entity's
    // standard list and detail queries. The write verbs are registered below, wrapped with the
    // connection rules, under the same `ai-connection:<verb>` names r.crud would use.
    r.crud(aiConnectionEntity, {
      verbs: { create: false, update: false, delete: false, restore: false },
      read: { access: { roles: ADMIN_ROLES }, agent: { expose: false } },
    });
    r.writeHandler(createConnectionHandler);
    r.writeHandler(updateConnectionHandler);
    r.writeHandler(deleteConnectionHandler);
    r.writeHandler(refreshModelsHandler);
    r.writeHandler(resetModelsOnPlatformSwitchHandler);
    for (const screen of connectionScreens) r.screen(screen);
    for (const nav of connectionNavs) r.nav(nav);
    r.screen(createAiCallsScreen(aiCallsCosts, aiCallsReaderRoles));
    registerAiProbes(r);
    r.nav(createAiCallsNav(aiCallsReaderRoles));
    r.queryHandler(listConnectionsQuery);
    r.queryHandler(getConnectionQuery);
    const connectionDataPolicy = r.queryHandler(connectionDataPolicyQuery);
    const connectionOptions = r.queryHandler(connectionOptionsQuery);
    const modelOptions = r.queryHandler(modelOptionsQuery);

    // Keeps each tenant's own connection listings fresh so the pickers show what the provider
    // offers today without a click; platform listings are refreshed once by the job below.
    r.job({
      name: "refresh-model-catalogs",
      trigger: { maintenance: true },
      perTenant: true,
      handler: async (_payload, ctx) => {
        const tenantId = ctx.systemUser.tenantId;
        for (const connection of await listTenantConnections(ctx, tenantId)) {
          const result = await ctx.dispatch.write(REFRESH_MODELS_QN, {
            connectionId: connection.id,
          });
          if (!result.isSuccess) {
            ctx.obs.log.warn("ai-foundation: model refresh failed", {
              tenantId,
              connectionId: connection.id,
            });
          }
        }
      },
    });
    // runOnBoot: readers see only the system-tenant listing, so it must exist right after a deploy.
    r.job({
      name: "refresh-platform-model-catalogs",
      trigger: { maintenance: true },
      runOnBoot: true,
      handler: async (_payload, ctx) => {
        // skip: an app without the secrets feature has no platform key, so no platform connection
        if (!ctx.services.secrets) return;
        for (const connection of await listPlatformConnectionSummaries(ctx)) {
          const result = await ctx.dispatch.write(REFRESH_MODELS_QN, {
            connectionId: connection.id,
          });
          if (!result.isSuccess) {
            ctx.obs.log.warn("ai-foundation: platform model refresh failed", {
              connectionId: connection.id,
            });
          }
        }
      },
    });
    // A tenant that switches a capability to a platform connection keeps no model rows that no
    // longer apply. Every config-value write fires these; the job returns unless the key is its own.
    for (const capability of AI_CAPABILITIES) {
      r.job({
        name: `reset-${capability}-model-on-platform-switch`,
        trigger: { on: [CONFIG_VALUE_CREATED, CONFIG_VALUE_UPDATED] },
        handler: async (payload, ctx) => resetModelRowsOnPlatformSwitch(capability, payload, ctx),
      });
      // Removing the own connection falls back to the operator's, which may be a platform one.
      r.job({
        name: `reset-${capability}-model-on-connection-reset`,
        trigger: { on: CONFIG_VALUE_DELETED },
        handler: async (payload, ctx) => resetModelRowsOnPlatformSwitch(capability, payload, ctx),
      });
    }
    r.job({
      name: "remove-tenant-platform-catalogs",
      irreversibleWithoutEntryHandler: "rebuildable-derived-data",
      trigger: { manual: true },
      perTenant: true,
      runOnBoot: true,
      handler: async (_payload, ctx) => removeTenantPlatformCatalogs(ctx),
    });

    return {
      [FOUNDATION_OPTIONS_EXPORT]: options,
      /** Config-key handles of the standard models and the platform connections. */
      configKeys,
      connectionOptionsQuery: connectionOptions,
      connectionDataPolicyQuery: connectionDataPolicy,
      modelOptionsQuery: modelOptions,
      providerCatalogQuery: r.queryHandler({
        name: "provider-catalog",
        schema: z.object({ modality: z.enum(AI_MODALITIES).default("text") }),
        access: { roles: ["TenantAdmin", "SystemAdmin"] },
        agent: { expose: false },
        unfilteredResult: {
          reason: "provider catalog (providers, models, write scope), no entity rows",
        },
        handler: async (query, ctx) => ({
          modality: query.payload.modality,
          // Locked: the model settings are the platform default, written at system scope.
          writeScope: isTenantConfigurationLocked(ctx.registry) ? "system" : "tenant",
          providers: await providerCatalog(ctx, query.user.tenantId, query.payload.modality),
        }),
      }),
      capabilityAvailabilityQuery: r.queryHandler({
        name: "capability-availability",
        // No tenantId: the tenant is always the caller's own session tenant.
        schema: z.object({}),
        access: {
          openToAll: {
            reason:
              "any signed-in user may ask whether AI features are set up; the answer is booleans, " +
              "and the reason text is only included for TenantAdmin and SystemAdmin",
          },
        },
        agent: { expose: false },
        unfilteredResult: {
          reason: "availability booleans and an optional reason text, no entity rows",
        },
        handler: async (query, ctx) =>
          capabilityAvailability(ctx, query.user.tenantId, mayReadAvailabilityReason(query.user)),
      }),
      modelCapabilitiesQuery: r.queryHandler({
        name: "model-capabilities",
        schema: z.object({
          providerId: z.string().min(1),
          model: z.string().min(1).optional(),
          capability: z.enum(["text", "image"]).optional(),
        }),
        access: { roles: ["TenantAdmin", "SystemAdmin"] },
        agent: { expose: false },
        unfilteredResult: { reason: "capability flags and limits of one model, no entity rows" },
        handler: async (query, ctx) => {
          const { providerId, model: requestedModel, capability } = query.payload;
          const found = await connectionModelCapabilities(
            ctx,
            query.user.tenantId,
            providerId,
            requestedModel,
            capability,
          );
          return found === null ? null : { providerId, ...found };
        },
      }),
      aiCallsQuery: r.queryHandler({
        name: "ai-calls",
        liveSources: [AI_CALLS_PROJECTION_SOURCE],
        schema: aiCallsQuerySchema,
        access: aiCallsAccess(aiCallsReaderRoles),
        agent: { expose: false },
        unfilteredResult: {
          reason:
            "usage rows of the ai-calls read table (tokens, cost, model), not rows of a registered entity",
        },
        escapeHatch: {
          grants: ["crossTenantReads"],
          reason:
            "ai-calls reads read_ai_calls of an explicitly chosen tenant when a SystemAdmin " +
            "overrides tenantId (the dispatcher denies the override to everyone else); " +
            "without an override it reads through the caller's tenant-scoped ctx.db",
        },
        handler: async (query, ctx) => {
          const { tenantIdOverride, from, to, ...filters } = query.payload;
          const tenantId = tenantIdOverride ?? query.user.tenantId;
          const reads = tenantIdOverride === undefined ? ctx.db : requireCrossTenantReads(ctx);
          const result = await queryAiCalls(reads, {
            tenantId,
            ...filters,
            ...resolveAiCallsWindow({ from, to }),
          });
          return aiCallsCosts === "hidden" ? withoutCosts(result) : result;
        },
      }),
    };
  });
  return feature;
}

function platformKey(env?: string) {
  return createSystemConfig("text", {
    backing: "secrets",
    ...(env !== undefined && { env }),
    write: access.withSystem(access.systemAdmin),
    read: access.systemAdmin,
    required: false,
  });
}

function platformLimit(defaultLimit: number) {
  return createSystemConfig("number", {
    default: defaultLimit,
    bounds: { min: 1 },
    write: access.withSystem(access.systemAdmin),
    read: access.systemAdmin,
  });
}

function hasBudgetResolver(options: AiFoundationFeatureOptions): boolean {
  return (
    options.resolvePlatformTokenBudget !== undefined ||
    options.resolveSpeechBudget !== undefined ||
    options.resolveTranscriptionBudget !== undefined
  );
}

const CREDENTIALED_ADAPTER_IDS: ReadonlySet<string> = new Set(CREDENTIALED_ADAPTERS);
const PROVIDER_EXTENSION_NAMES: ReadonlySet<string> = new Set(PROVIDER_EXTENSIONS);

function mountsCredentialedAdapter(features: readonly FeatureDefinition[]): boolean {
  return features.some((feature) =>
    feature.extensionUsages.some(
      (usage) =>
        PROVIDER_EXTENSION_NAMES.has(usage.extensionName) &&
        CREDENTIALED_ADAPTER_IDS.has(usage.entityName),
    ),
  );
}

// Same checks as the tenant connection write, so a platform endpoint is refused on save with the
// same 422 instead of making its platform connection unavailable later. The empty default means
// "not set". Boot seeds skip validators; the provider call re-checks at runtime.
const validatePlatformEndpoint: ConfigValidateFn<"text"> = async (value) => {
  // skip: an empty value clears the platform endpoint override
  if (value === "") return;
  assertValidProviderEndpoint(value);
  await assertPublicProviderEndpoint(value);
};

function platformEndpoint(env?: string) {
  return createSystemConfig("text", {
    default: "",
    ...(env !== undefined && { env }),
    validate: validatePlatformEndpoint,
    write: access.withSystem(access.systemAdmin),
    read: access.systemAdmin,
  });
}

function mayReadAvailabilityReason(user: SessionUser): boolean {
  return user.roles.includes("TenantAdmin") || isSystemAdminUser(user);
}

export const aiFoundationFeature = createAiFoundationFeature();

export type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
export {
  type LLMProviderBuildOverrides,
  type LLMProviderOverrides,
  type LLMProviderPlugin,
  type ModalityProviderBuildOverrides,
  type ProviderModelSurface,
  type SpeechProviderBuildOverrides,
  type SpeechProviderPlugin,
  singleModelPlugin,
  singleModelSpeechPlugin,
  singleModelTranscribePlugin,
  type TranscribeProviderPlugin,
} from "./connections/plugins.ts";
export {
  assertKnownModelSettings,
  type CapabilityAvailability,
  capabilityAvailability,
  createLLMProviderForTenant,
  createSpeechProviderForTenant,
  createStreamingTranscribeProviderForTenant,
  createTranscribeProviderForTenant,
  type LLMProviderCatalogEntry,
  llmProviderCatalog,
  type ProviderCatalogEntry,
  providerCatalog,
  resolveProviderForModelSettings,
  transcriptionBudgetFromConfig,
} from "./factory.ts";
export {
  type AiCallsCosts,
  type AiFoundationFeatureOptions,
  isSystemAdminUser,
  isTenantConfigurationLocked,
  mayChangeModelSettings,
  type PlatformModelsResolver,
  type PlatformModelsScope,
} from "./foundation-options.ts";
