import {
  ConfigHandlers,
  configValueEntity,
  configValuesTable,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { entityEventName, fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type JobContext,
  SYSTEM_ROLE,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { AI_CAPABILITIES, type AiCapability } from "../web.ts";
import { foundationConfigKeyName } from "./platform.ts";
import { platformConnectionIdOf, readDbOf } from "./resolver.ts";
import {
  isLockedConnectionValue,
  operatorConfigText,
  STANDARD_MODEL_LOCK_NAMESPACE,
  storedTenantSetting,
} from "./standard-model-lock.ts";

// Model (and for text the default effort) of a capability are fixed by the operator on a platform
// connection; rows the tenant stored for an own connection would otherwise stay in the config
// screens as if they applied.
const STALE_KEYS_OF_CAPABILITY = {
  text: ["textModel", "defaultEffort"],
  image: ["imageModel"],
  transcription: ["transcriptionModel"],
  speech: ["speechModel"],
} as const;

export const RESET_MODELS_ON_PLATFORM_SWITCH_QN =
  "ai-foundation:write:reset-models-on-platform-switch";

/** Key of the connection setting whose change to a platform connection triggers the reset. */
export const connectionKeyOf = (capability: AiCapability): string =>
  foundationConfigKeyName(`${capability}Connection`);

/**
 * Removes the tenant's model (and effort) rows of a capability through `config:write:reset` when
 * its connection resolves to a platform connection. Runs under the lock the model validator takes,
 * so a model write is either fully before the read here or waits for the reset.
 */
export const resetModelsOnPlatformSwitchHandler = defineWriteHandler({
  name: "reset-models-on-platform-switch",
  description:
    "Removes the tenant's stored model and effort rows of one AI capability when its connection resolves to a platform connection. System only; triggered by a connection change.",
  schema: z.object({ capability: z.enum(AI_CAPABILITIES) }),
  access: { roles: [SYSTEM_ROLE] },
  agent: { expose: false, risk: "high" },
  handler: async (event, ctx) => {
    const { capability } = event.payload;
    const tenantId = event.user.tenantId;
    await ctx.db.advisoryXactLock(STANDARD_MODEL_LOCK_NAMESPACE, connectionKeyOf(capability));
    // Read under the lock: a switch back to an own connection plus a new model is not undone.
    const stored = await storedTenantSetting(readDbOf(ctx), tenantId, connectionKeyOf(capability));
    // Without a tenant row (set to "" or removed by reset) the operator's connection applies.
    const current = stored ?? (await operatorConfigText(ctx, tenantId, `${capability}Connection`));
    if (
      !isLockedConnectionValue(current) &&
      (await platformConnectionIdOf(ctx, tenantId, current)) === undefined
    ) {
      // skip: an own connection keeps the tenant's model
      return { isSuccess: true as const, data: {} };
    }
    for (const shortName of STALE_KEYS_OF_CAPABILITY[capability]) {
      const result = await ctx.dispatch.write(ConfigHandlers.reset, {
        key: foundationConfigKeyName(shortName),
        scope: "tenant",
      });
      // fail the whole reset (the job logs it) instead of leaving some stale rows silently
      if (!result.isSuccess) return result;
    }
    return { isSuccess: true as const, data: {} };
  },
});

export const CONFIG_VALUE_CREATED = entityEventName(configValueEntity.name, "created");
export const CONFIG_VALUE_UPDATED = entityEventName(configValueEntity.name, "updated");
export const CONFIG_VALUE_DELETED = entityEventName(configValueEntity.name, "deleted");

type ChangedConfigRow = { readonly key: string; readonly userId: string | null };

function configRowFromPayload(
  payload: Readonly<Record<string, unknown>>,
): ChangedConfigRow | undefined {
  // created carries the row's columns, deleted the plaintext columns under `previous`; an update
  // only carries the changed values, so it has neither.
  const previous = payload["previous"];
  const source = isPlainObject(previous) ? previous : payload;
  const key = source["key"];
  const userId = source["userId"];
  if (typeof key !== "string") return undefined;
  return { key, userId: typeof userId === "string" ? userId : null };
}

async function changedConfigRow(
  payload: Readonly<Record<string, unknown>>,
  ctx: JobContext,
): Promise<ChangedConfigRow | undefined> {
  const fromPayload = configRowFromPayload(payload);
  if (fromPayload !== undefined || ctx.triggerEvent === undefined) return fromPayload;
  const row = await fetchOne<{ key: string; userId: string | null }>(
    readDbOf(ctx),
    configValuesTable,
    { id: ctx.triggerEvent.aggregateId },
  );
  return row === undefined ? undefined : { key: row.key, userId: row.userId };
}

/**
 * After a tenant sets or resets a `<capability>Connection`, asks the reset handler to clean up.
 * Triggered by every `config-value` write, so it first returns for any other key.
 */
export async function resetModelRowsOnPlatformSwitch(
  capability: AiCapability,
  payload: Readonly<Record<string, unknown>>,
  ctx: JobContext,
): Promise<void> {
  const changed = await changedConfigRow(payload, ctx);
  // skip: another config key
  if (changed?.key !== connectionKeyOf(capability)) return;
  // skip: user scope does not exist for these keys; system scope is the operator's own value
  if (changed.userId !== null || ctx.systemUser.tenantId === SYSTEM_TENANT_ID) return;
  const result = await ctx.dispatch.write(RESET_MODELS_ON_PLATFORM_SWITCH_QN, { capability });
  if (!result.isSuccess) {
    ctx.obs.log.warn("ai-foundation: model reset on platform switch failed", {
      tenantId: ctx.systemUser.tenantId,
      capability,
    });
  }
}
