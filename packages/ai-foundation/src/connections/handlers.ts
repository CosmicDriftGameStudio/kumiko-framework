// Write and query handlers of AI connections. The create/update/delete verbs are the entity's
// own CRUD handlers (`ai-foundation:write:ai-connection:*`) wrapped with the connection rules; the
// API key is a write-only field, so it never enters a response, an event or a read model.

import {
  createEventStoreExecutor,
  entityTableFromRegistry,
} from "@cosmicdrift/kumiko-framework/db";
import {
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityUpdateHandler,
  definePagedQueryHandler,
  defineQueryHandler,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
  SYSTEM_ROLE,
  SYSTEM_TENANT_ID,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  NotFoundError,
  UnprocessableError,
  ValidationError,
} from "@cosmicdrift/kumiko-framework/errors";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import {
  euZdrEndpointsOf,
  isEuZdrEnforced,
  isSystemAdminUser,
  mayChangeModelSettings,
} from "../foundation-options.ts";
import { AiFoundationReasons } from "../reasons.ts";
import {
  AI_CAPABILITIES,
  AiFoundationI18nKeys,
  type ConnectionErrorDisplay,
  type ConnectionErrorReason,
  type ConnectionKind,
  connectionErrorDisplayOf,
  isConnectionKind,
  PLATFORM_CONNECTION_ID_PREFIX,
} from "../web.ts";
import { connectionOptions, modelOptions, platformLabel } from "./capability-filter.ts";
import {
  clearStoredListing,
  readCatalogRow,
  refreshConnectionModels,
  refreshLocatedConnection,
} from "./catalog.ts";
import { connectionErrorReasonOf } from "./connection-error-reason.ts";
import { assertEuZdrConnection, parseProviderRouting } from "./data-policy.ts";
import {
  assertPublicProviderEndpoint,
  assertValidProviderEndpoint,
  endpointWithoutCredentials,
} from "./endpoint.ts";
import {
  AI_CONNECTION_ENTITY,
  AI_MODEL_CATALOG_ENTITY,
  aiConnectionEntity,
  aiModelCatalogEntity,
} from "./entities.ts";
import { foundationTextKey, platformSlotById } from "./platform.ts";
import {
  type ConnectionRow,
  listConnectionSummaries,
  listInvalidPlatformSlots,
  listTenantConnections,
  locateConnection,
  platformResolutionError,
  readConnectionDataPolicy,
  rowHasApiKey,
  tenantRowById,
} from "./resolver.ts";

export const WRITE_ROLES = ["TenantAdmin", "SystemAdmin", SYSTEM_ROLE];
export const ADMIN_ROLES = ["TenantAdmin", "SystemAdmin"];
const READ_ROLES = ["TenantAdmin", "SystemAdmin", "User"];

const refreshSchema = z.object({ connectionId: z.string().min(1) });

// The dispatcher validated the payload against the CRUD schema already; these read the parts the
// connection rules need without a cast. `endpoint`/`apiKey` stay undefined when not submitted.
const submittedFields = z.looseObject({
  kind: z.string().optional(),
  endpoint: z.string().nullable().optional(),
  apiKey: z.string().nullable().optional(),
  providerRouting: z.unknown().optional(),
  requireEuZdr: z.boolean().nullable().optional(),
});
const submittedUpdate = z.object({
  id: z.string(),
  version: z.number(),
  changes: submittedFields,
});

function isSystemActor(user: SessionUser): boolean {
  return user.roles.includes(SYSTEM_ROLE);
}

function isEuZdrEnforcedOnWrite(ctx: HandlerContext, user: SessionUser): boolean {
  return isEuZdrEnforced(ctx.registry) && !isSystemActor(user);
}

function assertDataPolicyOnWrite(
  ctx: HandlerContext,
  user: SessionUser,
  next: {
    readonly kind: ConnectionKind;
    readonly endpoint: string | null;
    readonly providerRouting: unknown;
    readonly requireEuZdr: boolean | null | undefined;
    readonly storedRequireEuZdr?: boolean | null;
  },
): void {
  parseProviderRouting(next.providerRouting);
  // undefined keeps the stored mark, null clears it.
  const marked =
    (next.requireEuZdr === undefined ? next.storedRequireEuZdr : next.requireEuZdr) === true;
  if (marked || isEuZdrEnforcedOnWrite(ctx, user)) {
    assertEuZdrConnection(next.kind, next.endpoint, euZdrEndpointsOf(ctx.registry));
  }
}

function assertMayWrite(ctx: HandlerContext, user: SessionUser): void {
  if (!isSystemActor(user) && !mayChangeModelSettings(ctx.registry, user)) {
    throw new AccessDeniedError({
      message: "AI connections can only be changed by a SystemAdmin on this installation",
    });
  }
}

/**
 * The endpoint a row with this kind may carry: required for compatible servers, never for OpenAI
 * itself and for Anthropic.
 */
async function normalizedEndpoint(
  kind: ConnectionKind,
  raw: string | null | undefined,
  // An address the row already carries is not re-checked here;
  // egress blocks it at request time, and a rename must not fail on an old address.
  skipPublicCheckFor: string | null = null,
): Promise<string | null> {
  const endpoint = raw === undefined || raw === null || raw.length === 0 ? null : raw;
  // The resolver still sends an anthropic row to the address it was migrated with, and the screen
  // has no endpoint field to clear it, so an unchanged stored address must not block other edits.
  if (kind === "anthropic" && endpoint !== null && endpoint === skipPublicCheckFor) return endpoint;
  if (kind === "openai" || kind === "anthropic") {
    if (endpoint !== null) {
      throw new UnprocessableError(AiFoundationReasons.endpointNotAllowed, {
        message: `a ${kind} connection has a fixed address and takes no endpoint`,
      });
    }
    return null;
  }
  if (endpoint === null) {
    throw new UnprocessableError(AiFoundationReasons.endpointRequired, {
      message: "an openai-compatible connection needs an endpoint",
    });
  }
  assertValidProviderEndpoint(endpoint);
  if (endpoint !== skipPublicCheckFor) await assertPublicProviderEndpoint(endpoint);
  return endpoint;
}

async function tenantRow(
  ctx: HandlerContext,
  tenantId: string,
  id: string,
): Promise<ConnectionRow> {
  const row = await tenantRowById(ctx, tenantId, id);
  if (!row) throw new NotFoundError(AI_CONNECTION_ENTITY, id);
  return row;
}

// A fresh listing right after a save tells the admin at once whether key and address work. The
// System writes must not wait on a provider; the nightly job lists the models then.
async function refreshAfterSave(
  ctx: HandlerContext,
  user: SessionUser,
  row: Pick<ConnectionRow, "id" | "kind" | "apiKey">,
  keyJustSet: boolean,
): Promise<void> {
  const listable = keyJustSet || rowHasApiKey(row) || row.kind === "openai-compatible";
  // skip: a system actor must not wait on a provider, and a row without a key has nothing to list.
  if (isSystemActor(user) || !listable) return;
  await refreshConnectionModels(ctx, user, row.id);
}

const FIELDS_ONLY_THE_SYSTEM_WRITES = ["status", "modelCount", "modelsRefreshedAt"];

const crudOptions = {
  access: { roles: WRITE_ROLES },
  agent: { expose: false },
} as const;

const baseCreate = defineEntityCreateHandler(AI_CONNECTION_ENTITY, aiConnectionEntity, {
  ...crudOptions,
  excludeFields: FIELDS_ONLY_THE_SYSTEM_WRITES,
});
const baseUpdate = defineEntityUpdateHandler(AI_CONNECTION_ENTITY, aiConnectionEntity, {
  ...crudOptions,
  excludeFields: FIELDS_ONLY_THE_SYSTEM_WRITES,
});
const baseDelete = defineEntityDeleteHandler(AI_CONNECTION_ENTITY, aiConnectionEntity, {
  access: { roles: WRITE_ROLES },
  // A row delete is irreversible (no soft delete), which the framework pins to high risk.
  agent: { expose: false, risk: "high" },
});

// preSave hooks run without the acting user, so the lock and the key rule
// wrap the entity handler instead.
export const createConnectionHandler: WriteHandlerDef = {
  ...baseCreate,
  handler: async (event, ctx) => {
    assertMayWrite(ctx, event.user);
    const submitted = submittedFields.parse(event.payload);
    if (!isConnectionKind(submitted.kind)) {
      throw new UnprocessableError(AiFoundationReasons.unknownProvider, {
        message: "unknown connection kind",
      });
    }
    const endpoint = await normalizedEndpoint(
      submitted.kind,
      submitted.endpoint,
      isSystemActor(event.user) ? (submitted.endpoint ?? null) : null,
    );
    assertDataPolicyOnWrite(ctx, event.user, {
      kind: submitted.kind,
      endpoint,
      providerRouting: submitted.providerRouting,
      requireEuZdr: submitted.requireEuZdr,
    });
    const { endpoint: _submittedEndpoint, ...rest } = submittedFields.parse(event.payload);
    const result = await baseCreate.handler(
      {
        ...event,
        payload: {
          ...rest,
          ...(endpoint !== null && { endpoint }),
        },
      },
      ctx,
    );
    if (!result.isSuccess) return result;
    const id = String(submittedIdOf(result.data));
    const keyGiven = typeof submitted.apiKey === "string" && submitted.apiKey.length > 0;
    await refreshAfterSave(ctx, event.user, { id, kind: submitted.kind, apiKey: null }, keyGiven);
    return result;
  },
};

function submittedIdOf(data: unknown): unknown {
  return z.object({ id: z.unknown() }).parse(data).id;
}

// A kind change never carries the old address over; a stored one stays only on the same kind.
function endpointBeforeNormalizing(
  submitted: string | null | undefined,
  kindChanged: boolean,
  stored: string | null,
): string | null {
  if (submitted !== undefined) return submitted;
  return kindChanged ? null : stored;
}

export const updateConnectionHandler: WriteHandlerDef = {
  ...baseUpdate,
  handler: async (event, ctx) => {
    assertMayWrite(ctx, event.user);
    const { id, changes } = submittedUpdate.parse(event.payload);
    const { endpoint: _submittedEndpoint, ...changesWithoutEndpoint } = changes;
    const current = await tenantRow(ctx, event.user.tenantId, id);
    const nextKind = changes.kind === undefined ? current.kind : changes.kind;
    if (!isConnectionKind(nextKind)) {
      throw new UnprocessableError(AiFoundationReasons.unknownProvider, {
        message: "unknown connection kind",
      });
    }
    const kindChanged = nextKind !== current.kind;
    const rawEndpoint = endpointBeforeNormalizing(changes.endpoint, kindChanged, current.endpoint);
    const nextEndpoint = await normalizedEndpoint(
      nextKind,
      rawEndpoint,
      kindChanged ? null : current.endpoint,
    );
    assertDataPolicyOnWrite(ctx, event.user, {
      kind: nextKind,
      endpoint: nextEndpoint,
      providerRouting: changes.providerRouting,
      requireEuZdr: changes.requireEuZdr,
      storedRequireEuZdr: current.requireEuZdr,
    });
    const addressChanged = kindChanged || nextEndpoint !== current.endpoint;
    const keyGiven = typeof changes.apiKey === "string" && changes.apiKey.length > 0;
    // The stored key would otherwise be sent to a host or API the admin never entered it for.
    if (addressChanged && rowHasApiKey(current) && !keyGiven && changes.apiKey !== null) {
      throw new ValidationError(
        {
          fields: [
            {
              path: "apiKey",
              code: AiFoundationReasons.apiKeyRequiredOnAddressChange,
              i18nKey: AiFoundationI18nKeys.apiKeyRequiredOnAddressChange,
            },
          ],
        },
        { i18nKey: AiFoundationI18nKeys.apiKeyRequiredOnAddressChange },
      );
    }
    const result = await baseUpdate.handler(
      {
        ...event,
        payload: {
          ...z.looseObject({}).parse(event.payload),
          // An unchanged endpoint is left out; a cleared one goes through as null.
          changes: {
            ...changesWithoutEndpoint,
            kind: nextKind,
            ...(nextEndpoint !== current.endpoint && { endpoint: nextEndpoint }),
            status: "unchecked",
            ...(addressChanged && { modelCount: null, modelsRefreshedAt: null }),
          },
        },
      },
      ctx,
    );
    if (!result.isSuccess) return result;
    // The stored listing belongs to the old server; a failing refresh would keep it.
    if (addressChanged) await clearStoredListing(ctx, event.user, id);
    await refreshAfterSave(
      ctx,
      event.user,
      { id, kind: nextKind, apiKey: current.apiKey },
      keyGiven,
    );
    return result;
  },
};

async function isAssignedAsStandard(ctx: HandlerContext, connectionId: string): Promise<boolean> {
  // Fail closed like the resolver: an open guard would let a standard connection be deleted.
  if (!ctx.config) {
    throw new Error("ai-foundation: ctx.config is missing — feature requires the config-feature");
  }
  for (const capability of AI_CAPABILITIES) {
    const stored = await ctx.config(foundationTextKey(`${capability}Connection`));
    if (stored === connectionId) return true;
  }
  return false;
}

export const deleteConnectionHandler: WriteHandlerDef = {
  ...baseDelete,
  handler: async (event, ctx) => {
    assertMayWrite(ctx, event.user);
    const { id } = z.object({ id: z.string() }).parse(event.payload);
    await tenantRow(ctx, event.user.tenantId, id);
    if (await isAssignedAsStandard(ctx, id)) {
      throw new UnprocessableError(AiFoundationReasons.connectionIsStandard, {
        message: "the connection is set as a standard model connection; assign another first",
      });
    }
    const deleted = await baseDelete.handler(event, ctx);
    if (!deleted.isSuccess) return deleted;
    const catalog = await readCatalogRow(ctx, event.user.tenantId, id);
    if (catalog) {
      const removed = await createEventStoreExecutor(
        entityTableFromRegistry(ctx.registry, AI_MODEL_CATALOG_ENTITY, aiModelCatalogEntity),
        aiModelCatalogEntity,
        { entityName: AI_MODEL_CATALOG_ENTITY },
      ).delete({ id: catalog.id }, event.user, ctx.db);
      if (!removed.isSuccess) return removed;
    }
    return deleted;
  },
};

export const refreshModelsHandler = defineWriteHandler({
  name: "refresh-models",
  description:
    "Fetches the model listing of one AI connection (the tenant's own or a platform connection) from its provider and stores it; a platform listing is stored once for all tenants. The address is the connection's own, never taken from the request. A failed fetch is reported as status error without the key.",
  schema: refreshSchema,
  access: { roles: WRITE_ROLES },
  agent: { expose: false },
  handler: async (event, ctx) => {
    assertMayWrite(ctx, event.user);
    const located = await locateConnection(ctx, event.user.tenantId, event.payload.connectionId);
    // The platform listing is shared by all tenants: only the platform job or a SystemAdmin may write it.
    if (
      located.origin === "platform" &&
      !isSystemAdminUser(event.user) &&
      !(isSystemActor(event.user) && event.user.tenantId === SYSTEM_TENANT_ID)
    ) {
      throw new AccessDeniedError({
        message: "platform connections can only be refreshed by a SystemAdmin",
      });
    }
    const outcome = await refreshLocatedConnection(ctx, event.user, located);
    return { isSuccess: true, data: outcome };
  },
});

export type ConnectionListRow = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly endpoint: string | null;
  readonly status: string;
  readonly modelCount: number | null;
  readonly modelsRefreshedAt: string | null;
  readonly isPlatform: boolean;
  /** Platform rows are read-only; their name carries the translated platform prefix. */
  readonly origin: "platform" | "tenant";
  readonly hasApiKey: boolean;
  readonly requireEuZdr: boolean;
  readonly providerRouting: unknown;
  /** Why the last listing or the live resolution failed; null while the connection works. */
  readonly errorReason: ConnectionErrorReason | null;
  /** errorReason worded for the caller: a non-SystemAdmin is told the operator must fix a platform row. */
  readonly errorDisplay: ConnectionErrorDisplay | null;
  /** The caller may trigger a refresh: tenant rows if it may write connections, platform rows for a SystemAdmin. */
  readonly canRefresh: boolean;
  /** The caller may edit and delete the row: a tenant row, if the caller may write connections. */
  readonly canEdit: boolean;
  /** A SystemAdmin can open the platform screen from a platform row. */
  readonly canManagePlatform: boolean;
};

async function catalogFacts(ctx: HandlerContext, tenantId: string, connectionId: string) {
  const catalog = await readCatalogRow(ctx, tenantId, connectionId);
  return {
    status: catalog?.status ?? "unchecked",
    errorReason: catalog?.status === "error" ? (catalog.errorReason ?? null) : null,
    modelCount: catalog?.modelCount ?? null,
    modelsRefreshedAt:
      catalog?.refreshedAt === undefined || catalog.refreshedAt === null
        ? null
        : String(catalog.refreshedAt),
  };
}

// An unusable address may be unparseable, so it is shown as typed unless it could carry a secret.
function invalidEndpointForDisplay(configured: string): string | null {
  const stripped = endpointWithoutCredentials(configured);
  if (stripped !== null) return stripped;
  return /[@?#]/.test(configured) ? null : configured;
}

async function connectionListRows(
  ctx: HandlerContext,
  tenantId: string,
  isSystemAdmin: boolean,
  mayWrite: boolean,
): Promise<readonly ConnectionListRow[]> {
  const own = await listTenantConnections(ctx, tenantId);
  const ownRows = await Promise.all(
    own.map(async (row): Promise<ConnectionListRow> => {
      const errorReason =
        row.status === "error"
          ? ((await readCatalogRow(ctx, tenantId, row.id))?.errorReason ?? null)
          : null;
      return {
        id: row.id,
        name: row.name,
        kind: row.kind,
        endpoint: endpointWithoutCredentials(row.endpoint),
        status: row.status,
        modelCount: row.modelCount,
        modelsRefreshedAt: row.modelsRefreshedAt === null ? null : String(row.modelsRefreshedAt),
        isPlatform: false,
        origin: "tenant",
        hasApiKey: rowHasApiKey(row),
        requireEuZdr: row.requireEuZdr === true,
        providerRouting: row.providerRouting ?? null,
        errorReason,
        errorDisplay: errorReason,
        canRefresh: mayWrite,
        canEdit: mayWrite,
        canManagePlatform: false,
      };
    }),
  );
  const platform = (await listConnectionSummaries(ctx, tenantId)).filter((c) => c.isPlatform);
  const platformRows = await Promise.all(
    platform.map(async (summary): Promise<ConnectionListRow> => {
      const facts = await catalogFacts(ctx, tenantId, summary.id);
      const slot = platformSlotById(summary.id);
      // A resolution failure (EU/ZDR, key, address) beats the stored listing outcome: it is what
      // a call would hit right now, without any network.
      const resolutionError = slot ? await platformResolutionError(ctx, slot) : undefined;
      const failing = resolutionError !== undefined;
      const errorReason = failing ? connectionErrorReasonOf(resolutionError) : facts.errorReason;
      return {
        id: summary.id,
        name: platformLabel(ctx, summary.name),
        kind: summary.kind,
        endpoint: isSystemAdmin ? (summary.endpoint ?? null) : null,
        ...facts,
        status: failing ? "error" : facts.status,
        errorReason,
        errorDisplay: connectionErrorDisplayOf(errorReason, !isSystemAdmin),
        isPlatform: true,
        origin: "platform",
        hasApiKey: true,
        requireEuZdr: false,
        providerRouting: null,
        canRefresh: isSystemAdmin,
        canEdit: false,
        canManagePlatform: isSystemAdmin,
      };
    }),
  );
  const invalidRows = isSystemAdmin
    ? (await listInvalidPlatformSlots(ctx)).map(
        ({ slot, configuredEndpoint }): ConnectionListRow => ({
          id: slot.id,
          name: platformLabel(ctx, slot.name),
          kind: slot.family === "anthropic" ? "anthropic" : "openai-compatible",
          endpoint: invalidEndpointForDisplay(configuredEndpoint),
          status: "error",
          errorReason: "endpointInvalid",
          errorDisplay: "endpointInvalid",
          modelCount: null,
          modelsRefreshedAt: null,
          isPlatform: true,
          origin: "platform",
          hasApiKey: true,
          requireEuZdr: false,
          providerRouting: null,
          canRefresh: false,
          canEdit: false,
          canManagePlatform: true,
        }),
      )
    : [];
  return [...ownRows, ...platformRows, ...invalidRows];
}

export const listConnectionsQuery = definePagedQueryHandler({
  name: "list-connections",
  liveEntities: [AI_CONNECTION_ENTITY, AI_MODEL_CATALOG_ENTITY],
  description:
    "Lists the caller's tenant's AI connections and the platform connections it may use: name, kind, address, status of the last model refresh, model count, whether an API key is stored (never the key), the row's own EU only + ZDR mark and its OpenRouter provider routing. Platform connections report neither mark, but their status and errorReason also reflect what a call would hit right now (an app-wide enforceEuZdr, a missing key) without any network. errorReason is one fixed reason, never a raw message; canRefresh says whether the caller may refresh the row.",
  schema: z.object({}),
  access: { roles: READ_ROLES },
  agent: { expose: false },
  unfilteredResult: {
    reason:
      "connection summaries built field by field (hasApiKey is a boolean, endpoint without credentials, status, counts), never the key",
  },
  handler: async (query, ctx) => {
    const mayWrite =
      query.user.roles.some((role) => ADMIN_ROLES.includes(role)) &&
      mayChangeModelSettings(ctx.registry, query.user);
    const rows = await connectionListRows(
      ctx,
      query.user.tenantId,
      isSystemAdminUser(query.user),
      mayWrite,
    );
    return { rows: [...rows], nextCursor: null };
  },
});

export const getConnectionQuery = defineQueryHandler({
  name: "get-connection",
  description:
    "Returns one of the caller's tenant's AI connections (name, kind, address, whether an API key is stored; never the key), or null.",
  schema: z.object({ id: z.string().min(1) }),
  access: { roles: READ_ROLES },
  agent: { expose: false },
  unfilteredResult: {
    reason:
      "one connection summary built field by field: hasApiKey is a boolean, the key itself is never read",
  },
  handler: async (query, ctx) => {
    const { id } = query.payload;
    if (id.startsWith(PLATFORM_CONNECTION_ID_PREFIX)) return null;
    const row = await tenantRowById(ctx, query.user.tenantId, id);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      endpoint: endpointWithoutCredentials(row.endpoint),
      hasApiKey: rowHasApiKey(row),
      requireEuZdr: row.requireEuZdr === true,
      providerRouting: row.providerRouting ?? null,
    };
  },
});

export const connectionDataPolicyQuery = defineQueryHandler({
  name: "connection-data-policy",
  description:
    "Returns the data-handling policy of one AI connection of the caller's tenant: whether EU only + ZDR applies (from the row's mark, or for every connection including platform ones when the app sets enforceEuZdr) and the OpenRouter provider routing every request carries. For feature gates; reads no credential.",
  schema: z.object({ connectionId: z.string().min(1) }),
  access: { roles: READ_ROLES },
  agent: { expose: false },
  unfilteredResult: {
    reason:
      "data-handling policy flags (EU/ZDR mark, provider routing), no credential and no entity rows",
  },
  handler: async (query, ctx) =>
    readConnectionDataPolicy(ctx, query.user.tenantId, query.payload.connectionId),
});

const capabilitySchema = z.enum(AI_CAPABILITIES);

// emptyLabel may be an i18n key; plain text has no translation and comes back unchanged.
function translatedEmptyLabel(
  ctx: Pick<HandlerContext, "registry" | "locale">,
  emptyLabel: string | undefined,
): string | undefined {
  if (emptyLabel === undefined) return undefined;
  return createI18n(ctx.registry, { defaultLocale: "en" }).t(emptyLabel, ctx.locale);
}

export const connectionOptionsQuery = defineQueryHandler({
  name: "connection-options",
  description:
    "Lists the AI connections that can do one job (text, image, transcription, speech) as select options. Anthropic never serves transcription or speech; `selected` (default: the caller's configured value) keeps the field's current value as an option with its label; `platformOnly` (SystemAdmin only, ignored otherwise) offers only platform connections and keyless adapters; an openai-compatible connection serves them only when its model listing or a model profile says so.",
  schema: z.object({
    capability: capabilitySchema,
    emptyLabel: z.string().max(100).optional(),
    selected: z.string().max(200).optional(),
    platformOnly: z.boolean().optional(),
  }),
  access: { roles: ADMIN_ROLES },
  agent: { expose: false },
  unfilteredResult: { reason: "select options (value, label) of connections, no entity rows" },
  handler: async (query, ctx) => ({
    rows: await connectionOptions(ctx, query.user.tenantId, query.payload.capability, {
      ...query.payload,
      emptyLabel: translatedEmptyLabel(ctx, query.payload.emptyLabel),
      platformOnly: query.payload.platformOnly === true && isSystemAdminUser(query.user),
    }),
  }),
});

export const modelOptionsQuery = defineQueryHandler({
  name: "model-options",
  description:
    "Lists the models of one AI connection that can do one job (text, image, transcription, speech) as select options. Without a connectionId only the empty row is offered.",
  schema: z.object({
    capability: capabilitySchema,
    connectionId: z.string().optional(),
    emptyLabel: z.string().max(100).optional(),
    platformOnly: z.boolean().optional(),
  }),
  access: { roles: ADMIN_ROLES },
  agent: { expose: false },
  unfilteredResult: {
    reason: "select options (value, label) of one connection's models, no entity rows",
  },
  handler: async (query, ctx) => ({
    rows: await modelOptions(ctx, query.user.tenantId, query.payload.capability, {
      ...query.payload,
      emptyLabel: translatedEmptyLabel(ctx, query.payload.emptyLabel),
      // A tenant admin would otherwise skip the tenant's platform model allow-list.
      platformOnly: query.payload.platformOnly === true && isSystemAdminUser(query.user),
    }),
  }),
});
