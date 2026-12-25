// The platform connections: virtual connections a SystemAdmin provides with one key (and
// optionally one endpoint) per slot. They have no row; a tenant references them by their
// fixed id, and one exists for a tenant only while its system key is set.

import {
  type ConfigKeyHandle,
  qn,
  SYSTEM_TENANT_ID,
  toKebab,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import type { AiProviderContext } from "../ai-provider-context.ts";
import { PLATFORM_CONNECTION_IDS, type PlatformConnectionId } from "../web.ts";

export const FOUNDATION_FEATURE_NAME = "ai-foundation";

export const PLATFORM_ANTHROPIC_API_KEY_ENV = "AI_PLATFORM_ANTHROPIC_API_KEY";
export const PLATFORM_ANTHROPIC_ENDPOINT_ENV = "AI_PLATFORM_ANTHROPIC_ENDPOINT";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_EU_BASE_URL = "https://eu.openrouter.ai/api/v1";

/** The qualified name of one of ai-foundation's own config keys, given its short (camelCase) name. */
export function foundationConfigKeyName(shortName: string): string {
  return qn(toKebab(FOUNDATION_FEATURE_NAME), "config", toKebab(shortName));
}

export function foundationTextKey(shortName: string): ConfigKeyHandle<"text"> {
  return { name: foundationConfigKeyName(shortName), type: "text" };
}

export function foundationKey<Type extends "text" | "select" | "number">(
  shortName: string,
  type: Type,
): ConfigKeyHandle<Type> {
  return { name: foundationConfigKeyName(shortName), type };
}

export type PlatformSlot = {
  readonly id: PlatformConnectionId;
  readonly name: string;
  readonly apiKeyConfig: string;
  readonly endpointConfig: string;
  /** Endpoint used when the SystemAdmin set none; undefined = the adapter's own default. */
  readonly defaultEndpoint: string | undefined;
  /** Endpoint used instead of `defaultEndpoint` while the app enforces EU/ZDR and none is set. */
  readonly euZdrDefaultEndpoint?: string;
  /** anthropic keeps its adapter; the others are OpenAI-compatible, plain OpenAI while no endpoint is set. */
  readonly family: "anthropic" | "openai-compatible";
};

export const PLATFORM_SLOTS: readonly PlatformSlot[] = [
  {
    id: PLATFORM_CONNECTION_IDS.anthropic,
    name: "Anthropic",
    apiKeyConfig: "platformAnthropicApiKey",
    endpointConfig: "platformAnthropicEndpoint",
    defaultEndpoint: undefined,
    family: "anthropic",
  },
  {
    id: PLATFORM_CONNECTION_IDS.openaiCompat,
    name: "OpenAI",
    apiKeyConfig: "platformOpenaiCompatApiKey",
    endpointConfig: "platformOpenaiCompatEndpoint",
    defaultEndpoint: undefined,
    family: "openai-compatible",
  },
  {
    id: PLATFORM_CONNECTION_IDS.openrouter,
    name: "OpenRouter",
    apiKeyConfig: "platformOpenrouterApiKey",
    endpointConfig: "platformOpenrouterEndpoint",
    defaultEndpoint: OPENROUTER_BASE_URL,
    euZdrDefaultEndpoint: OPENROUTER_EU_BASE_URL,
    family: "openai-compatible",
  },
];

export function platformSlotById(id: string): PlatformSlot | undefined {
  return PLATFORM_SLOTS.find((slot) => slot.id === id);
}

// config:write:set JSON.stringifies a backing:"secrets" value before it reaches the secrets
// store, so a raw read has to decode it again.
function decodeStoredSecret(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = parseJsonOrThrow<unknown>(raw, "ai platform API key (backing:secrets)");
  } catch {
    // JSON.parse messages quote a fragment of the input, which here is the key.
    throw new InternalError({ message: "ai platform API key is not valid stored JSON" });
  }
  return typeof parsed === "string" && parsed.length > 0 ? parsed : undefined;
}

function requireSecrets(secrets: SecretsContext | undefined): SecretsContext {
  if (!secrets) throw new InternalError({ message: "ai-foundation: ctx.secrets missing" });
  return secrets;
}

export type PlatformKeyCtx = Pick<AiProviderContext, "config"> & {
  readonly services: { readonly secrets?: SecretsContext | undefined };
};

/**
 * Un-audited read of a platform-wide key: it is a shared credential with no tenant caller to
 * attribute. A stored secret wins; only without one does the app's env override apply.
 */
export async function readPlatformKey(
  ctx: PlatformKeyCtx,
  slot: PlatformSlot,
): Promise<string | undefined> {
  const got = await requireSecrets(ctx.services.secrets).get(
    SYSTEM_TENANT_ID,
    foundationConfigKeyName(slot.apiKeyConfig),
  );
  const stored = decodeStoredSecret(got?.reveal());
  if (stored !== undefined || !ctx.config) return stored;
  const fromEnv = await ctx.config(foundationTextKey(slot.apiKeyConfig));
  return typeof fromEnv === "string" && fromEnv.trim().length > 0 ? fromEnv.trim() : undefined;
}
