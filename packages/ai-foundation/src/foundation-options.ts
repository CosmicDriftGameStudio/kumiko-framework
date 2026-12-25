// The options a feature instance was created with, reachable from module-level helpers that
// only see the registry, plus the platform-key model allow-list and the tenant lock.

import { access, type Registry, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { DEFAULT_EU_ZDR_ENDPOINTS } from "./connections/data-policy.ts";
import type { ConnectionCtx } from "./connections/resolver.ts";
import type { PlatformTokenBudgetResolver } from "./providers/platform-metering.ts";
import type { SpeechBudgetResolver } from "./providers/speech-metering.ts";
import type { TranscriptionBudgetResolver } from "./providers/transcription-metering.ts";
import { AiFoundationReasons } from "./reasons.ts";
import type { AiModality } from "./web.ts";

export const FEATURE_NAME = "ai-foundation";

export type PlatformModelsScope = {
  readonly tenantId: string;
  readonly modality: AiModality;
};

export type PlatformModelsResolver = (
  ctx: ConnectionCtx,
  scope: PlatformModelsScope,
) => Promise<readonly string[] | undefined> | readonly string[] | undefined;

/** "hidden": the ai-calls list and query carry no cost figures, for every caller. */
export type AiCallsCosts = "shown" | "hidden";

export type AiCallsHandlerLabels = Readonly<
  Record<string, { readonly en: string; readonly de: string; readonly es: string }>
>;

export const DEFAULT_AI_CALLS_COSTS: AiCallsCosts = "shown";

export type AiFoundationFeatureOptions = {
  /**
   * The AI calls list. `costs: "hidden"` drops the cost column, `costUsd`, `reportedCostUsd`,
   * `totalCostUsd` and `callsWithoutPrice` from screen and query for every caller, SystemAdmin
   * included; the token figures stay. Default `{ costs: "shown" }`.
   * `handlerLabels` names the handlers of the app in the "Function" column, keyed by qualified
   * handler name; an entry replaces the built-in label of the same name, and a name without a
   * label shows as is.
   */
  readonly aiCalls?: {
    readonly costs?: AiCallsCosts;
    readonly handlerLabels?: AiCallsHandlerLabels;
    /**
     * Roles besides TenantAdmin and SystemAdmin that may read the list: the screen, its nav entry
     * and the `ai-calls` query take the same roles. Connections and settings stay admin-only.
     */
    readonly readerRoles?: readonly string[];
  };
  /**
   * Tier-dependent budget for LLM calls on the platform key, resolved per call
   * for the metered tenant. Absent, or `undefined` result: the platform screen's
   * monthly token limit applies. Needs cap-counter mounted (boot fails without).
   */
  readonly resolvePlatformTokenBudget?: PlatformTokenBudgetResolver;
  /**
   * Which models a tenant may use on the platform key, per modality. `undefined` result,
   * or no resolver: every model is allowed. Enforced when a provider is built on a
   * platform connection, so it also covers a prompt that names its own connection; a
   * tenant's own connection is never restricted.
   */
  readonly resolvePlatformModels?: PlatformModelsResolver;
  /**
   * Budget for read-aloud, in characters, resolved per call for the calling tenant.
   * Absent or `undefined` result: the platform screen's monthly limit on the platform key,
   * uncapped and unbooked on a tenant's own key; `limit: null`: counted, not capped.
   * Needs cap-counter mounted.
   */
  readonly resolveSpeechBudget?: SpeechBudgetResolver;
  /**
   * Budget for transcription, in audio seconds, resolved per call for the calling tenant.
   * Absent or `undefined` result: on the platform key the platform screen's monthly limit,
   * lowered by the tenant's `monthlyTranscriptionSeconds`; on a tenant's own key that setting
   * (counted only when unset). `limit: null`: counted, not capped. Needs cap-counter mounted.
   */
  readonly resolveTranscriptionBudget?: TranscriptionBudgetResolver;
  /**
   * false: only SystemAdmin may create, change or delete AI connections and change the
   * standard models; tenants keep reading them. Default true.
   */
  readonly tenantConfigurable?: boolean;
  /**
   * Endpoints a connection under the EU/ZDR policy may use, compared by origin.
   * Default: https://eu.openrouter.ai. Any other endpoint fails closed.
   */
  readonly euZdrEndpoints?: readonly string[];
  /**
   * true: the EU/ZDR policy holds for every connection of the installation (tenant, BYOK and
   * platform): only openai-compatible connections on `euZdrEndpoints`, every chat request with
   * `provider.zdr: true` + `data_collection: "deny"`, everything else refused. Default false: only
   * connections marked "EU only + ZDR required" are bound.
   */
  readonly enforceEuZdr?: boolean;
};

// Module-level helpers only see the registry. The options ride on the feature's exports rather
// than on the feature object: the framework copies features (list defaults), and a copy keeps
// the exports but loses the object identity.
export const FOUNDATION_OPTIONS_EXPORT = "foundationOptions";

export function foundationOptions(registry: Registry): AiFoundationFeatureOptions | undefined {
  const exported = registry.features?.get(FEATURE_NAME)?.exports;
  if (!isPlainObject(exported)) return undefined;
  const options = exported[FOUNDATION_OPTIONS_EXPORT];
  // Written only by createAiFoundationFeature, always with this shape.
  return isPlainObject(options) ? (options as AiFoundationFeatureOptions) : undefined;
}

export function euZdrEndpointsOf(registry: Registry): readonly string[] {
  return foundationOptions(registry)?.euZdrEndpoints ?? DEFAULT_EU_ZDR_ENDPOINTS;
}

/** true when ai-foundation was created with `enforceEuZdr: true`. */
export function isEuZdrEnforced(registry: Registry): boolean {
  return foundationOptions(registry)?.enforceEuZdr === true;
}

/** true when ai-foundation was created with `tenantConfigurable: false`. */
export function isTenantConfigurationLocked(registry: Registry): boolean {
  return foundationOptions(registry)?.tenantConfigurable === false;
}

export function isSystemAdminUser(user: SessionUser): boolean {
  return access.systemAdmin.some((role) => user.roles.includes(role));
}

/** Connections and standard models are SystemAdmin-only while the foundation is locked. */
export function mayChangeModelSettings(registry: Registry, user: SessionUser): boolean {
  return !isTenantConfigurationLocked(registry) || isSystemAdminUser(user);
}

/** Models a tenant may use on a platform connection; `undefined` = every model. */
export async function allowedPlatformModels(
  ctx: ConnectionCtx,
  tenantId: string,
  modality: AiModality,
): Promise<readonly string[] | undefined> {
  const resolve = ctx.registry ? foundationOptions(ctx.registry)?.resolvePlatformModels : undefined;
  return resolve ? resolve(ctx, { tenantId, modality }) : undefined;
}

export async function assertModelAllowedOnPlatformKey(
  ctx: ConnectionCtx,
  tenantId: string,
  modality: AiModality,
  model: string,
): Promise<void> {
  const allowed = await allowedPlatformModels(ctx, tenantId, modality);
  // skip: no allow-list, or the model is on it
  if (allowed === undefined || allowed.includes(model)) return;
  throw new UnprocessableError(AiFoundationReasons.modelNotAllowedOnPlatformKey, {
    message: `model "${model}" is not enabled on the platform key for ${modality}`,
    details: { model, modality },
  });
}
