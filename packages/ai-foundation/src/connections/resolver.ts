// The ONE place a connection reference becomes {adapter, key, endpoint, key source}.
//
// Invariants the callers rely on:
//  - `source: "system"` exists only in the platform branch. Everything that triggers the
//    platform tier allow-list and platform metering follows from it.
//  - A tenant connection never falls back to a platform key, and a platform key is never
//    paired with a tenant-writable endpoint: the endpoint of a platform connection comes from
//    SystemAdmin-only config, the endpoint of a tenant connection only ever travels with
//    the tenant's own key.

import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  fetchOne,
  type SchemaTable,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import type { AiProviderContext } from "../ai-provider-context.ts";
import { euZdrEndpointsOf, isEuZdrEnforced } from "../foundation-options.ts";
import { ProviderKeyMissingError } from "../providers/availability.ts";
import type { ProviderRoute } from "../providers/provider-credentials.ts";
import { recordKeySource } from "../providers/resolve-provider-api-key.ts";
import { AiFoundationReasons } from "../reasons.ts";
import type { ConnectionKind } from "../web.ts";
import {
  assertEuZdrConnection,
  type ConnectionDataPolicy,
  effectiveProviderRouting,
  type ProviderRouting,
  parseProviderRouting,
} from "./data-policy.ts";
import { isValidProviderEndpoint } from "./endpoint.ts";
import { AI_CONNECTION_ENTITY, aiConnectionEntity } from "./entities.ts";
import {
  FOUNDATION_FEATURE_NAME,
  foundationTextKey,
  PLATFORM_SLOTS,
  type PlatformSlot,
  platformSlotById,
  readPlatformKey,
} from "./platform.ts";
import type { ConnectionSummary, ResolvedConnection } from "./types.ts";

/** What the resolver and the connection reads need from a handler or a job context. */
export type ConnectionCtx = Pick<
  AiProviderContext,
  "db" | "registry" | "config" | "services" | "systemDb" | "obs"
>;

/**
 * r.systemScope() handlers and jobs have no usable ctx.db, and the tenant they build a provider
 * for need not be the caller's; every read below filters by the tenant id explicitly.
 */
export function readDbOf(ctx: ConnectionCtx) {
  return ctx.systemDb
    ? ctx.systemDb.acknowledgeCrossTenant(
        "ai-foundation resolves the connection of the tenant a call is made for",
      )
    : ctx.db;
}

export type ConnectionRow = {
  readonly id: string;
  readonly version: number;
  /** Ciphertext as stored (ctx.db never decrypts); only its presence is meaningful here. */
  readonly apiKey: string | null;
  readonly name: string;
  readonly kind: ConnectionKind;
  readonly endpoint: string | null;
  readonly status: string;
  readonly modelCount: number | null;
  readonly modelsRefreshedAt: unknown;
  /** jsonb as stored; parsed (and rejected when malformed) on every resolve. */
  readonly providerRouting: unknown;
  readonly requireEuZdr: boolean | null;
};

/** Kinds that need credentials; any other mounted adapter (the mock) is used by its id as is. */
export const CREDENTIALED_ADAPTERS: readonly string[] = [
  "anthropic",
  "openai",
  "openai-compatible",
];

/** The extension points a provider plugin can register at. */
export const PROVIDER_EXTENSIONS = ["llmProvider", "transcribeProvider", "speechProvider"] as const;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rowHasApiKey(row: Pick<ConnectionRow, "apiKey">): boolean {
  return typeof row.apiKey === "string" && row.apiKey.length > 0;
}

export function connectionTable(ctx: Pick<ConnectionCtx, "registry">): SchemaTable {
  return entityTableFromRegistry(ctx.registry, AI_CONNECTION_ENTITY, aiConnectionEntity);
}

export async function listTenantConnections(
  ctx: ConnectionCtx,
  tenantId: string,
): Promise<readonly ConnectionRow[]> {
  return selectMany<ConnectionRow>(
    readDbOf(ctx),
    connectionTable(ctx),
    { tenantId },
    { orderBy: { col: "name", direction: "asc" } },
  );
}

/**
 * The plaintext key, read through the executor as the system user: the dispatcher and ctx.query
 * only ever see true/null for a write-only field, ctx.db sees ciphertext. Anything but a
 * non-empty string counts as no key.
 */
async function readStoredApiKey(
  ctx: ConnectionCtx,
  tenantId: string,
  connectionId: string,
): Promise<string | undefined> {
  const row = await createEventStoreExecutor(connectionTable(ctx), aiConnectionEntity, {
    entityName: AI_CONNECTION_ENTITY,
  }).detail({ id: connectionId }, createSystemUser(tenantId), readDbOf(ctx));
  // readDbOf may be the cross-tenant handle, so the row's tenant is checked before its key is used.
  if (row?.["tenantId"] !== tenantId) return undefined;
  const key = row["apiKey"];
  return typeof key === "string" && key.length > 0 ? key : undefined;
}

export async function tenantRowById(
  ctx: ConnectionCtx,
  tenantId: string,
  id: string,
): Promise<ConnectionRow | undefined> {
  if (!UUID_PATTERN.test(id)) return undefined;
  return fetchOne<ConnectionRow>(readDbOf(ctx), connectionTable(ctx), { id, tenantId });
}

function mountedAdapterIds(ctx: Pick<ConnectionCtx, "registry">): ReadonlySet<string> {
  return new Set(
    PROVIDER_EXTENSIONS.flatMap((extension) =>
      ctx.registry.getExtensionUsages(extension).map((usage) => usage.entityName),
    ),
  );
}

function isCredentiallessAdapter(ctx: Pick<ConnectionCtx, "registry">, id: string): boolean {
  return !CREDENTIALED_ADAPTERS.includes(id) && mountedAdapterIds(ctx).has(id);
}

function unknownConnection(ref: string): UnprocessableError {
  return new UnprocessableError(AiFoundationReasons.unknownProvider, {
    message: `unknown ai connection "${ref}"`,
    details: { providerId: ref },
  });
}

async function readConfigText(ctx: ConnectionCtx, key: string): Promise<string> {
  if (!ctx.config) {
    throw new Error("ai-foundation: ctx.config is missing — feature requires the config-feature");
  }
  const value = await ctx.config(foundationTextKey(key));
  return typeof value === "string" ? value.trim() : "";
}

/** What a reference points at, before any credential is read. */
export type LocatedConnection =
  | { readonly origin: "tenant"; readonly row: ConnectionRow }
  | { readonly origin: "platform"; readonly slot: PlatformSlot }
  | { readonly origin: "adapter"; readonly adapter: string };

export async function locateConnection(
  ctx: ConnectionCtx,
  tenantId: string,
  ref: string,
): Promise<LocatedConnection> {
  const slot = platformSlotById(ref);
  if (slot) return { origin: "platform", slot };
  if (ref.startsWith("platform:")) throw unknownConnection(ref);

  const row = await tenantRowById(ctx, tenantId, ref);
  if (row) return { origin: "tenant", row };

  if (isCredentiallessAdapter(ctx, ref)) return { origin: "adapter", adapter: ref };
  throw unknownConnection(ref);
}

type PlatformShape = {
  readonly kind: ConnectionKind;
  readonly endpoint: string | undefined;
};

function defaultEndpointOf(ctx: ConnectionCtx, slot: PlatformSlot): string | undefined {
  return isEuZdrEnforced(ctx.registry) && slot.euZdrDefaultEndpoint !== undefined
    ? slot.euZdrDefaultEndpoint
    : slot.defaultEndpoint;
}

/** Undefined = the configured address is unusable, so the slot counts as not configured. */
async function platformShape(
  ctx: ConnectionCtx,
  slot: PlatformSlot,
): Promise<PlatformShape | undefined> {
  const configured = await readConfigText(ctx, slot.endpointConfig);
  if (configured.length > 0 && !isValidProviderEndpoint(configured)) {
    ctx.obs.log.error("ai-foundation: platform endpoint is not a valid address, slot ignored", {
      slot: slot.id,
    });
    return undefined;
  }
  const endpoint = configured.length > 0 ? configured : defaultEndpointOf(ctx, slot);
  if (slot.family === "anthropic") return { kind: "anthropic", endpoint };
  // OpenAI itself needs no endpoint; any other base URL means a compatible server.
  return { kind: endpoint === undefined ? "openai" : "openai-compatible", endpoint };
}

async function requirePlatformShape(ctx: ConnectionCtx, slot: PlatformSlot) {
  const shape = await platformShape(ctx, slot);
  if (shape === undefined) {
    throw new UnprocessableError(AiFoundationReasons.endpointInvalid, {
      message: `the address of ai connection "${slot.id}" is not valid`,
      details: { providerId: slot.id },
    });
  }
  return shape;
}

/** The adapter (connection kind) a reference is served by; reads no credential. */
export async function adapterOfLocated(
  ctx: ConnectionCtx,
  located: LocatedConnection,
): Promise<string> {
  switch (located.origin) {
    case "tenant":
      return located.row.kind;
    case "platform":
      return (await requirePlatformShape(ctx, located.slot)).kind;
    case "adapter":
      return located.adapter;
  }
}

/** The id under which a located connection owns its model listing. */
export function connectionIdOfLocated(located: LocatedConnection): string {
  switch (located.origin) {
    case "tenant":
      return located.row.id;
    case "platform":
      return located.slot.id;
    case "adapter":
      return located.adapter;
  }
}

export async function platformConnectionIdOf(
  ctx: ConnectionCtx,
  tenantId: string,
  reference: string | undefined,
): Promise<string | undefined> {
  if (reference === undefined) return undefined;
  // An unknown reference is no platform connection; prepareTarget reports it with its own error.
  const located = await locateConnection(ctx, tenantId, reference).catch((err: unknown) => {
    if (err instanceof UnprocessableError) return undefined;
    throw err;
  });
  return located?.origin === "platform" ? connectionIdOfLocated(located) : undefined;
}

function keyMissing(what: string, hint: string) {
  return new ProviderKeyMissingError({ feature: FOUNDATION_FEATURE_NAME, key: what, hint });
}

function dataPolicyRouteFields(
  ctx: ConnectionCtx,
  euZdrRequired: boolean,
  providerRouting: ProviderRouting | undefined,
): Pick<ProviderRoute, "providerRouting" | "euZdrRequired" | "euZdrEndpoints"> {
  return {
    ...(providerRouting !== undefined && { providerRouting }),
    ...(euZdrRequired && { euZdrRequired, euZdrEndpoints: euZdrEndpointsOf(ctx.registry) }),
  };
}

async function resolveTenantRow(
  ctx: ConnectionCtx,
  tenantId: string,
  row: ConnectionRow,
): Promise<ResolvedConnection> {
  const endpoint = row.kind === "openai" ? undefined : (row.endpoint ?? undefined);
  const euZdrRequired = row.requireEuZdr === true || isEuZdrEnforced(ctx.registry);
  // Checked on every resolve, not only on save: a shrunk allow-list must close old rows too.
  if (euZdrRequired) assertEuZdrConnection(row.kind, endpoint, euZdrEndpointsOf(ctx.registry));
  const providerRouting = effectiveProviderRouting(
    parseProviderRouting(row.providerRouting),
    euZdrRequired,
  );
  const apiKey = rowHasApiKey(row) ? await readStoredApiKey(ctx, tenantId, row.id) : undefined;
  const hasKey = apiKey !== undefined;
  // Only a compatible server may run keyless (local Ollama, vLLM).
  if (!hasKey && row.kind !== "openai-compatible") {
    throw keyMissing(
      `connection "${row.name}"`,
      `The connection "${row.name}" has no API key. Open the AI connections screen and enter one.`,
    );
  }
  if (row.kind === "openai-compatible" && endpoint === undefined) {
    throw unknownConnection(`${row.id} (endpoint missing)`);
  }
  if (hasKey) recordKeySource("tenant");
  return {
    connectionId: row.id,
    kind: row.kind,
    adapter: row.kind,
    route: {
      apiKey: hasKey ? apiKey : undefined,
      endpoint,
      source: "tenant",
      ...dataPolicyRouteFields(ctx, euZdrRequired, providerRouting),
    },
  };
}

async function checkedPlatformSlot(ctx: ConnectionCtx, slot: PlatformSlot) {
  const apiKey = await readPlatformKey(ctx, slot);
  if (apiKey === undefined) {
    throw unknownConnection(slot.id);
  }
  const { kind, endpoint } = await requirePlatformShape(ctx, slot);
  const euZdrRequired = isEuZdrEnforced(ctx.registry);
  if (euZdrRequired) assertEuZdrConnection(kind, endpoint, euZdrEndpointsOf(ctx.registry));
  return { apiKey, kind, endpoint, euZdrRequired };
}

/** What would stop a platform slot from resolving right now (key, address, EU/ZDR); reads no network. */
export async function platformResolutionError(
  ctx: ConnectionCtx,
  slot: PlatformSlot,
): Promise<unknown> {
  try {
    await checkedPlatformSlot(ctx, slot);
    return undefined;
  } catch (err) {
    return err;
  }
}

async function resolvePlatformSlot(
  ctx: ConnectionCtx,
  slot: PlatformSlot,
): Promise<ResolvedConnection> {
  const { apiKey, kind, endpoint, euZdrRequired } = await checkedPlatformSlot(ctx, slot);
  recordKeySource("system");
  const providerRouting = effectiveProviderRouting(undefined, euZdrRequired);
  return {
    connectionId: slot.id,
    kind,
    adapter: kind,
    route: {
      apiKey,
      endpoint,
      source: "system",
      ...dataPolicyRouteFields(ctx, euZdrRequired, providerRouting),
    },
  };
}

/** Resolves a connection reference to its adapter and route, reading the key it needs. */
export async function resolveConnection(
  ctx: ConnectionCtx,
  tenantId: string,
  ref: string,
): Promise<ResolvedConnection> {
  const located = await locateConnection(ctx, tenantId, ref);
  switch (located.origin) {
    case "tenant":
      return resolveTenantRow(ctx, tenantId, located.row);
    case "platform":
      return resolvePlatformSlot(ctx, located.slot);
    case "adapter":
      // A credentialless adapter has no endpoint the policy could check, so it is refused.
      if (isEuZdrEnforced(ctx.registry)) {
        assertEuZdrConnection(located.adapter, undefined, euZdrEndpointsOf(ctx.registry));
      }
      return {
        connectionId: located.adapter,
        kind: located.adapter,
        adapter: located.adapter,
        route: { apiKey: undefined, endpoint: undefined, source: "none" },
      };
  }
}

/**
 * The data-handling policy a reference resolves to, without reading any credential. Platform
 * connections and adapters carry no own mark: `euZdrRequired` is true for them only when the app
 * enforces EU/ZDR.
 */
export async function readConnectionDataPolicy(
  ctx: ConnectionCtx,
  tenantId: string,
  ref: string,
): Promise<ConnectionDataPolicy> {
  const located = await locateConnection(ctx, tenantId, ref);
  const connectionId = connectionIdOfLocated(located);
  const enforced = isEuZdrEnforced(ctx.registry);
  if (located.origin !== "tenant") {
    return {
      connectionId,
      origin: located.origin,
      euZdrRequired: enforced,
      providerRouting: effectiveProviderRouting(undefined, enforced),
    };
  }
  const euZdrRequired = located.row.requireEuZdr === true || enforced;
  return {
    connectionId,
    origin: "tenant",
    euZdrRequired,
    providerRouting: effectiveProviderRouting(
      parseProviderRouting(located.row.providerRouting),
      euZdrRequired,
    ),
  };
}

export async function listPlatformConnectionSummaries(
  ctx: ConnectionCtx,
): Promise<readonly ConnectionSummary[]> {
  const summaries: ConnectionSummary[] = [];
  for (const slot of PLATFORM_SLOTS) {
    if ((await readPlatformKey(ctx, slot)) === undefined) continue;
    const shape = await platformShape(ctx, slot);
    // skip: an unusable address makes the slot unavailable
    if (shape === undefined) continue;
    const { kind, endpoint } = shape;
    summaries.push({
      id: slot.id,
      name:
        slot.id === "platform:openai-compat" && kind === "openai-compatible"
          ? "OpenAI-compatible"
          : slot.name,
      kind,
      endpoint,
      isPlatform: true,
    });
  }
  return summaries;
}

export type InvalidPlatformSlot = {
  readonly slot: PlatformSlot;
  readonly configuredEndpoint: string;
};

/** Platform slots that have a key but whose configured address is unusable, so they are not listed as connections. */
export async function listInvalidPlatformSlots(
  ctx: ConnectionCtx,
): Promise<readonly InvalidPlatformSlot[]> {
  const invalid: InvalidPlatformSlot[] = [];
  for (const slot of PLATFORM_SLOTS) {
    if ((await readPlatformKey(ctx, slot)) === undefined) continue;
    if ((await platformShape(ctx, slot)) !== undefined) continue;
    invalid.push({ slot, configuredEndpoint: await readConfigText(ctx, slot.endpointConfig) });
  }
  return invalid;
}

/** The tenant's own connections and the platform connections its tenant may use, no credentials. */
export async function listConnectionSummaries(
  ctx: ConnectionCtx,
  tenantId: string,
): Promise<readonly ConnectionSummary[]> {
  const rows = await listTenantConnections(ctx, tenantId);
  const own: readonly ConnectionSummary[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    endpoint: row.endpoint ?? undefined,
    isPlatform: false,
  }));
  return [...own, ...(await listPlatformConnectionSummaries(ctx))];
}

/** Mounted adapters that run without credentials, as pseudo connections addressed by adapter id. */
export function credentiallessSummaries(
  ctx: Pick<ConnectionCtx, "registry">,
): readonly ConnectionSummary[] {
  return [...mountedAdapterIds(ctx)]
    .filter((id) => !CREDENTIALED_ADAPTERS.includes(id))
    .map((id) => ({ id, name: id, kind: id, endpoint: undefined, isPlatform: false }));
}
