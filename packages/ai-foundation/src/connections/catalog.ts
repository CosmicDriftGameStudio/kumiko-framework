// The persisted model listing per connection (`ai-model-catalog`), and the live refresh that
// fills it. The listing is fetched with the key and endpoint the resolver returns, over a fetch
// that only reaches what the endpoint egress policy allows; the caller never names an address.

import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  fetchOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type HandlerContext,
  type JobContext,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantWriteTarget,
} from "@cosmicdrift/kumiko-framework/engine";
import { AccessDeniedError } from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import * as z from "zod";
import { egressFetchFor } from "../providers/provider-credentials.ts";
import { MODEL_LISTING_TIMEOUT_MS } from "../providers/types.ts";
import type { ConnectionErrorReason, ConnectionStatus } from "../web.ts";
import { connectionErrorReasonOf } from "./connection-error-reason.ts";
import {
  AI_CONNECTION_ENTITY,
  AI_MODEL_CATALOG_ENTITY,
  aiConnectionEntity,
  aiModelCatalogEntity,
} from "./entities.ts";
import { PLATFORM_SLOTS, platformSlotById } from "./platform.ts";
import { llmPlugins } from "./plugins.ts";
import {
  type ConnectionCtx,
  connectionIdOfLocated,
  type LocatedConnection,
  locateConnection,
  readDbOf,
  resolveConnection,
} from "./resolver.ts";
import type { CatalogModelRecord, ModelScope } from "./types.ts";

const catalogModelSchema = z.object({
  id: z.string().min(1),
  inputModalities: z.array(z.string()).optional(),
  outputModalities: z.array(z.string()).optional(),
  supportedParameters: z.array(z.string()).optional(),
  maxCompletionTokens: z.number().optional(),
  contextLength: z.number().optional(),
});

const catalogModelsSchema = z.array(catalogModelSchema);

type CatalogRow = {
  readonly id: string;
  readonly connectionId: string;
  readonly models: unknown;
  readonly refreshedAt: unknown;
  readonly modelCount: number | null;
  readonly status: ConnectionStatus;
  readonly errorReason: ConnectionErrorReason | null;
};

function catalogTable(ctx: Pick<ConnectionCtx, "registry">) {
  return entityTableFromRegistry(ctx.registry, AI_MODEL_CATALOG_ENTITY, aiModelCatalogEntity);
}

/** Platform listings are stored once under the system tenant; tenant connections under their tenant. */
export function catalogTenantFor(tenantId: string, connectionId: string): string {
  return platformSlotById(connectionId) ? SYSTEM_TENANT_ID : tenantId;
}

export async function readCatalogRow(
  ctx: ConnectionCtx,
  tenantId: string,
  connectionId: string,
): Promise<CatalogRow | undefined> {
  return fetchOne<CatalogRow>(readDbOf(ctx), catalogTable(ctx), {
    tenantId: catalogTenantFor(tenantId, connectionId),
    connectionId,
  });
}

function parseModels(raw: unknown): readonly CatalogModelRecord[] | undefined {
  const parsed = catalogModelsSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** The stored listing of a connection; undefined until it was fetched once. */
export async function readStoredModels(
  ctx: ConnectionCtx,
  tenantId: string,
  connectionId: string,
): Promise<readonly CatalogModelRecord[] | undefined> {
  const row = await readCatalogRow(ctx, tenantId, connectionId);
  return row ? parseModels(row.models) : undefined;
}

export async function modelScopeFor(
  ctx: ConnectionCtx,
  tenantId: string,
  connectionId: string,
): Promise<ModelScope> {
  return { tenantId, connectionId, catalog: await readStoredModels(ctx, tenantId, connectionId) };
}

export type RefreshOutcome = {
  readonly connectionId: string;
  readonly status: ConnectionStatus;
  readonly modelCount: number | undefined;
  /** Why the listing could not be fetched; never contains the key. */
  readonly error?: string;
  readonly errorReason?: ConnectionErrorReason;
};

function withoutKey(message: string, apiKey: string | undefined): string {
  return apiKey !== undefined && apiKey.length > 0 ? message.split(apiKey).join("[key]") : message;
}

export type FetchedListing =
  | { readonly status: "connected"; readonly models: readonly CatalogModelRecord[] }
  | {
      readonly status: "error";
      readonly error: string;
      readonly errorReason: ConnectionErrorReason;
    }
  | { readonly status: "unchecked" };

export async function fetchListing(
  ctx: ConnectionCtx,
  tenantId: string,
  connectionId: string,
): Promise<FetchedListing> {
  let apiKey: string | undefined;
  try {
    const resolved = await resolveConnection(ctx, tenantId, connectionId);
    apiKey = resolved.route.apiKey;
    const plugin = llmPlugins(ctx.registry).get(resolved.adapter);
    const listModels = plugin?.listModels;
    const endpoint = resolved.route.endpoint ?? plugin?.defaultEndpoint;
    // skip: an adapter without a live listing (the mock) has nothing to refresh
    if (listModels === undefined || endpoint === undefined) return { status: "unchecked" };
    const models = await listModels(
      resolved.route,
      egressFetchFor(endpoint, { timeoutMs: MODEL_LISTING_TIMEOUT_MS }),
    );
    return { status: "connected", models };
  } catch (err) {
    const message = err instanceof Error ? err.message : "model listing failed";
    return {
      status: "error",
      error: withoutKey(message, apiKey),
      errorReason: connectionErrorReasonOf(err),
    };
  }
}

function nowIso(): string {
  return getTemporal().Now.instant().toString();
}

function platformCatalogWriteTarget(ctx: HandlerContext, user: SessionUser): TenantWriteTarget {
  if (user.tenantId === SYSTEM_TENANT_ID) return { db: ctx.db, streamTenantId: undefined };
  const target = ctx.tenants.writeTarget?.(SYSTEM_TENANT_ID);
  if (target === undefined) {
    throw new AccessDeniedError({
      message: "platform catalogs are written under the system tenant",
    });
  }
  return target;
}

// Both sides go through the same schema and are ordered by id, so a field added to
// CatalogModelRecord is compared without touching this code and a reordered listing is no change.
function normalizedModels(models: readonly CatalogModelRecord[]): string {
  const sorted = [...catalogModelsSchema.parse(models)].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  return JSON.stringify(sorted);
}

// Every refresh would otherwise append an update event carrying both full model lists; the stored
// refreshedAt is not worth that, so an identical listing writes nothing.
function catalogUnchanged(
  existing: CatalogRow,
  fields: {
    readonly status: ConnectionStatus;
    readonly errorReason: ConnectionErrorReason | null | undefined;
    readonly models?: readonly CatalogModelRecord[];
  },
): boolean {
  if (existing.status !== fields.status) return false;
  if ((existing.errorReason ?? null) !== (fields.errorReason ?? null)) return false;
  if (fields.models === undefined) return true;
  const stored = parseModels(existing.models);
  return stored !== undefined && normalizedModels(stored) === normalizedModels(fields.models);
}

async function storeCatalog(
  ctx: HandlerContext,
  user: SessionUser,
  located: LocatedConnection,
  listing: Exclude<FetchedListing, { readonly status: "unchecked" }>,
): Promise<void> {
  const connectionId = connectionIdOfLocated(located);
  const { db, streamTenantId } =
    located.origin === "platform"
      ? platformCatalogWriteTarget(ctx, user)
      : { db: ctx.db, streamTenantId: undefined };
  const exec = createEventStoreExecutor(catalogTable(ctx), aiModelCatalogEntity, {
    entityName: AI_MODEL_CATALOG_ENTITY,
  });
  const existing = await readCatalogRow(ctx, user.tenantId, connectionId);
  // An error keeps the last good listing: the screens keep working while the provider is down.
  const fields =
    listing.status === "connected"
      ? {
          models: listing.models,
          modelCount: listing.models.length,
          refreshedAt: nowIso(),
          status: listing.status,
          errorReason: null,
        }
      : { status: listing.status, errorReason: listing.errorReason };
  if (existing && catalogUnchanged(existing, fields)) return;
  const result = existing
    ? await exec.update({ id: existing.id, changes: fields }, user, db, {
        skipOptimisticLock: true,
        streamTenantId,
      })
    : await exec.create({ connectionId, ...fields }, user, db, { streamTenantId });
  if (!result.isSuccess) throw new Error(`ai-model-catalog write failed: ${result.error.code}`);
}

/** Empties a tenant connection's listing to the never-fetched state. An update, not a delete: a row
 *  delete is irreversible and would raise the calling handler to high risk. */
export async function clearStoredListing(
  ctx: HandlerContext,
  user: SessionUser,
  connectionId: string,
): Promise<void> {
  const existing = await readCatalogRow(ctx, user.tenantId, connectionId);
  // skip: nothing was fetched yet
  if (!existing) return;
  const exec = createEventStoreExecutor(catalogTable(ctx), aiModelCatalogEntity, {
    entityName: AI_MODEL_CATALOG_ENTITY,
  });
  // The column is NOT NULL; its empty default reads back as "never fetched", an empty array would not.
  const changes = {
    models: {},
    modelCount: null,
    refreshedAt: null,
    status: "unchecked",
    errorReason: null,
  };
  const result = await exec.update({ id: existing.id, changes }, user, ctx.db, {
    skipOptimisticLock: true,
  });
  if (!result.isSuccess) throw new Error(`ai-model-catalog reset failed: ${result.error.code}`);
}

async function storeConnectionStatus(
  ctx: HandlerContext,
  user: SessionUser,
  located: LocatedConnection,
  listing: FetchedListing,
): Promise<void> {
  // skip: platform and adapter connections have no row to carry a status
  if (located.origin !== "tenant") return;
  const exec = createEventStoreExecutor(
    entityTableFromRegistry(ctx.registry, AI_CONNECTION_ENTITY, aiConnectionEntity),
    aiConnectionEntity,
    { entityName: AI_CONNECTION_ENTITY },
  );
  const changes =
    listing.status === "connected"
      ? { status: listing.status, modelCount: listing.models.length, modelsRefreshedAt: nowIso() }
      : { status: listing.status };
  const result = await exec.update({ id: located.row.id, changes }, user, ctx.db, {
    skipOptimisticLock: true,
  });
  if (!result.isSuccess) throw new Error(`ai-connection status write failed: ${result.error.code}`);
}

/** Fetches a located connection's models live and stores the result; a failed fetch is reported, not thrown. */
export async function refreshLocatedConnection(
  ctx: HandlerContext,
  user: SessionUser,
  located: LocatedConnection,
): Promise<RefreshOutcome> {
  const connectionId = connectionIdOfLocated(located);
  const listing = await fetchListing(
    ctx,
    located.origin === "platform" ? SYSTEM_TENANT_ID : user.tenantId,
    connectionId,
  );
  // skip: nothing was fetched, so there is nothing to record
  if (listing.status === "unchecked") {
    return { connectionId, status: "unchecked", modelCount: undefined };
  }
  await storeCatalog(ctx, user, located, listing);
  await storeConnectionStatus(ctx, user, located, listing);
  return listing.status === "connected"
    ? { connectionId, status: "connected", modelCount: listing.models.length }
    : {
        connectionId,
        status: "error",
        modelCount: undefined,
        error: listing.error,
        errorReason: listing.errorReason,
      };
}

export async function refreshConnectionModels(
  ctx: HandlerContext,
  user: SessionUser,
  connectionId: string,
): Promise<RefreshOutcome> {
  const located = await locateConnection(ctx, user.tenantId, connectionId);
  return refreshLocatedConnection(ctx, user, located);
}

// Per-tenant platform listings predate the system-tenant catalog; readers no longer see them.
export async function removeTenantPlatformCatalogs(ctx: JobContext): Promise<void> {
  const tenantId = ctx.systemUser.tenantId;
  // skip: the system tenant owns the live platform listings
  if (tenantId === SYSTEM_TENANT_ID) return;
  const platformIds = PLATFORM_SLOTS.map((slot) => slot.id);
  const rows = await selectMany<CatalogRow>(ctx.db, catalogTable(ctx), {
    tenantId,
    connectionId: platformIds,
  });
  const exec = createEventStoreExecutor(catalogTable(ctx), aiModelCatalogEntity, {
    entityName: AI_MODEL_CATALOG_ENTITY,
  });
  for (const row of rows) {
    const removed = await exec.delete({ id: row.id }, createSystemUser(tenantId), ctx.db);
    if (!removed.isSuccess) {
      throw new Error(`platform catalog cleanup failed: ${removed.error.code}`);
    }
  }
}
