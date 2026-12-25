// A tenant's standard-model assignment per capability: which connection and which model it names.

import { foundationConfigKeyName, foundationTextKey } from "./connections/platform.ts";
import type { ProviderModelSurface } from "./connections/plugins.ts";
import { type ConnectionCtx, platformConnectionIdOf, readDbOf } from "./connections/resolver.ts";
import {
  type OperatorConfigCtx,
  operatorConfigText,
  storedTenantSetting,
} from "./connections/standard-model-lock.ts";
import type { ModelScope } from "./connections/types.ts";
import type { AiCapability } from "./web.ts";

export async function readSetting(
  ctx: Pick<ConnectionCtx, "config">,
  handlerName: string,
  shortName: string,
): Promise<string | undefined> {
  if (!ctx.config) {
    throw new Error(
      `${handlerName}: ctx.config is missing — feature requires the config-feature mounted in the registry`,
    );
  }
  const value = await ctx.config(foundationTextKey(shortName));
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

// A model without a tenant row comes from the system row or the app default.
export async function isInheritedModel(
  ctx: ConnectionCtx,
  tenantId: string,
  modelKey: string,
): Promise<boolean> {
  const own = await storedTenantSetting(readDbOf(ctx), tenantId, foundationConfigKeyName(modelKey));
  return own === undefined;
}

export type PickedModel = {
  readonly model: string | undefined;
  readonly modelInherited?: boolean;
};

// An inherited model was chosen without regard to the tenant's own connection, so one its adapter
// does not know counts as unset. A model the tenant chose is kept and rejected by the caller.
export async function modelForConnection(
  ctx: ConnectionCtx,
  plugin: Pick<ProviderModelSurface<unknown>, "capabilitiesFor" | "defaultModel">,
  scope: ModelScope,
  picked: PickedModel,
): Promise<string | undefined> {
  if (picked.model === undefined) return plugin.defaultModel;
  if (picked.modelInherited !== true) return picked.model;
  const known = await plugin.capabilitiesFor(ctx, scope, picked.model);
  return known === undefined ? plugin.defaultModel : picked.model;
}

export type StandardChoice = {
  readonly connectionKey: string;
  readonly modelKey: string;
  readonly connection: string | undefined;
  readonly model: string | undefined;
  /** Own connection only: the model is not the tenant's own choice. */
  readonly modelInherited: boolean;
  readonly onPlatform: boolean;
};

// Photos run on the image assignment; without one they fall back to the text assignment. On a
// platform connection the operator decides the model, never a tenant row.
export async function standardChoice(
  ctx: OperatorConfigCtx,
  tenantId: string,
  handlerName: string,
  capability: AiCapability,
): Promise<StandardChoice> {
  const connectionKey = `${capability}Connection`;
  const modelKey = `${capability}Model`;
  const connection = await readSetting(ctx, handlerName, connectionKey);
  if (capability === "image" && connection === undefined) {
    return standardChoice(ctx, tenantId, handlerName, "text");
  }
  const onPlatform = (await platformConnectionIdOf(ctx, tenantId, connection)) !== undefined;
  const model = onPlatform
    ? await operatorConfigText(ctx, tenantId, modelKey)
    : await readSetting(ctx, handlerName, modelKey);
  const modelInherited =
    !onPlatform && model !== undefined && (await isInheritedModel(ctx, tenantId, modelKey));
  return { connectionKey, modelKey, connection, onPlatform, model, modelInherited };
}

export type OperatorChoice = {
  readonly connection: string;
  readonly model: string | undefined;
  readonly modelKey: string;
};

// The operator's own assignment (system row, else app default), with the same image-to-text
// fallback as the tenant's: undefined when the operator assigned no connection at all.
export async function operatorChoice(
  ctx: OperatorConfigCtx,
  tenantId: string,
  capability: AiCapability,
): Promise<OperatorChoice | undefined> {
  const modelKey = `${capability}Model`;
  const connection = await operatorConfigText(ctx, tenantId, `${capability}Connection`);
  if (connection === undefined) {
    return capability === "image" ? operatorChoice(ctx, tenantId, "text") : undefined;
  }
  return { connection, modelKey, model: await operatorConfigText(ctx, tenantId, modelKey) };
}
