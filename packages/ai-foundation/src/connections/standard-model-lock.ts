import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigValidateFn,
  ConfigValueSource,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import { AiFoundationReasons } from "../reasons.ts";
import {
  AiFoundationI18nKeys,
  PLATFORM_CONNECTION_ID_PREFIX,
  PLATFORM_CONNECTION_IDS,
} from "../web.ts";
import { FOUNDATION_FEATURE_NAME, foundationConfigKeyName } from "./platform.ts";
import { type ConnectionCtx, readDbOf, UUID_PATTERN } from "./resolver.ts";

// Arbitrary ('aism'), only has to differ from other pg_advisory_xact_lock namespaces in the database.
export const STANDARD_MODEL_LOCK_NAMESPACE = 0x61_69_73_6d;

/** Connection values under which the model and effort of a standard model are fixed by the operator. */
export const PLATFORM_LOCKED_CONNECTION_VALUES: readonly string[] = [
  ...Object.values(PLATFORM_CONNECTION_IDS),
  "",
];

function isPlatformConnectionRef(reference: string | undefined): boolean {
  return reference?.startsWith(PLATFORM_CONNECTION_ID_PREFIX) === true;
}

export function isLockedConnectionValue(stored: string | undefined): boolean {
  return stored === undefined || stored === "" || isPlatformConnectionRef(stored);
}

/** A connection context that also names the acting user: the handler's user or the job's system user. */
export type OperatorConfigCtx = ConnectionCtx &
  ({ readonly user: Pick<SessionUser, "id"> } | { readonly systemUser: Pick<SessionUser, "id"> });

const TENANT_OR_USER_SOURCES: ReadonlySet<ConfigValueSource> = new Set(["user-row", "tenant-row"]);

/**
 * The value the operator sets for a config key: the cascade without the tenant and user rows
 * (system row, else app override/env, else computed/default). Resolve-time counterpart of the
 * write lock: on a platform connection no tenant or user value may decide model or effort.
 */
export async function operatorConfigValue(
  ctx: OperatorConfigCtx,
  tenantId: string,
  qualifiedKey: string,
): Promise<string | number | boolean | undefined> {
  if (!ctx.services.configResolver || !ctx.db) {
    throw new Error(
      `${FOUNDATION_FEATURE_NAME}: ctx.services.configResolver is missing — feature requires the config-feature mounted in the registry`,
    );
  }
  const keyDef = ctx.registry?.getAllConfigKeys().get(qualifiedKey);
  if (!keyDef) {
    throw new Error(`${FOUNDATION_FEATURE_NAME}: config key "${qualifiedKey}" is not registered`);
  }
  const userId = "user" in ctx ? ctx.user.id : ctx.systemUser.id;
  const cascade = await ctx.services.configResolver.getCascade(
    qualifiedKey,
    keyDef,
    tenantId as TenantId, // @cast-boundary engine-payload
    userId,
    readDbOf(ctx),
    ctx.services.secrets,
  );
  return cascade.levels.find((level) => level.hasValue && !TENANT_OR_USER_SOURCES.has(level.source))
    ?.value;
}

/** Trimmed non-empty string of an operator value, else undefined. */
export async function operatorConfigText(
  ctx: OperatorConfigCtx,
  tenantId: string,
  shortName: string,
): Promise<string | undefined> {
  const value = await operatorConfigValue(ctx, tenantId, foundationConfigKeyName(shortName));
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** The tenant-level row of a standard-model setting, as the string it holds (undefined: no row or not a string). */
export async function storedTenantSetting(
  db: Parameters<typeof fetchOne>[0],
  tenantId: string,
  settingKey: string,
): Promise<string | undefined> {
  const row = await fetchOne<{ value: string | null }>(db, configValuesTable, {
    tenantId,
    key: settingKey,
    userId: null,
  });
  const parsed =
    row?.value === null || row?.value === undefined
      ? undefined
      : parseJsonOrThrow<unknown>(row.value, `config value ${settingKey}`);
  return typeof parsed === "string" ? parsed : undefined;
}

/**
 * The system row is the default every tenant inherits, so it can only name what every tenant
 * resolves: a platform reference, a keyless adapter id or empty. A UUID is always a tenant's own
 * connection row (`locateConnection` looks UUIDs up as tenant rows only).
 */
export function systemDefaultConnectionValidator(): ConfigValidateFn {
  return async (value, ctx) => {
    // skip: tenant scope may point at the tenant's own connection
    if (ctx.scope !== "system") return;
    if (typeof value === "string" && UUID_PATTERN.test(value)) {
      throw new UnprocessableError(AiFoundationReasons.systemDefaultNotPlatformConnection, {
        i18nKey: AiFoundationI18nKeys.systemDefaultNotPlatformConnection,
      });
    }
  };
}

/**
 * Model and effort of a standard model can only be changed on an own connection. Locked is an
 * effective connection value (tenant row, else operator or app default) that is empty or a platform reference.
 */
export function standardModelLockValidator(connectionShortName: string): ConfigValidateFn {
  const connectionKey = foundationConfigKeyName(connectionShortName);
  return async (_value, ctx) => {
    // skip: only the operator writes on system scope
    if (ctx.scope === "system") return;
    // Serializes with the platform-switch reset, so it cannot run between this read and the update.
    await ctx.db.advisoryXactLock(STANDARD_MODEL_LOCK_NAMESPACE, connectionKey);
    const effective = (await ctx.readCascade(connectionKey)).value;
    if (isLockedConnectionValue(typeof effective === "string" ? effective : undefined)) {
      throw new UnprocessableError(AiFoundationReasons.standardModelLockedOnPlatform, {
        i18nKey: AiFoundationI18nKeys.standardModelLockedOnPlatform,
      });
    }
  };
}
