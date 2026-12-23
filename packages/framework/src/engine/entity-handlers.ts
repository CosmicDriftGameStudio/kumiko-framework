import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type {
  AccessRule,
  EscapeHatchDeclaration,
  QueryHandlerDef,
  WriteHandlerDef,
} from "@cosmicdrift/kumiko-types/handlers";
import {
  ENTITY_CONVENTION_CROSS_TENANT_BRAND,
  ENTITY_CONVENTION_QUERY_BRAND,
  ENTITY_CONVENTION_WRITE_BRAND,
} from "@cosmicdrift/kumiko-types/handlers";
import { listAggregatePayloadSchema } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import * as z from "zod";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { buildEntityTable, type EntityExecutorOf, type EntityTable } from "../db/table-builder.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_HANDLER_RULES } from "./boot-validator/definition-handlers-rules.ts";
import { markGeneratedEntityListFn, PAGED_QUERY_HANDLER_BRAND } from "./define-handler.ts";
import { resolveCrossTenantReason } from "./entity-cross-tenant.ts";
import {
  assertExcludableFields,
  assertListExcludableFields,
  parseHandlerName,
  QUERY_VERBS,
  resolveEntityWriteAgentHints,
  WRITE_VERBS,
} from "./entity-handler-checks.ts";
import { entityQueryHandlerFn } from "./entity-query-commands.ts";
import { entityWriteCommand, idSchema } from "./entity-write-commands.ts";
import { assertReason } from "./escape-hatch-reason.ts";
import type {
  EntityCrudHandlerDefaults,
  EntityCrudRegistrar,
  EntityCrudVerb,
  EntityHandlerOptions,
  EntityListHandlerOptions,
  EntityQueryHandlerOptions,
  EntityWriteHandlerOptions,
  RegisterEntityCrudOptions,
} from "./types/entity-handlers.ts";

export type {
  EntityCrudHandlerDefaults,
  EntityCrudRegistrar,
  EntityCrudVerb,
  EntityHandlerOptions,
  EntityListHandlerOptions,
  EntityQueryHandlerOptions,
  EntityWriteHandlerOptions,
  RegisterEntityCrudOptions,
} from "./types/entity-handlers.ts";

// Convention-based handler factories for event-sourced aggregates: schema and executor
// body are inferred from entity + verb. Two API shapes: `r.crud("note", noteEntity, { write:
// { access }, read: { access } })` for the full set, or one factory per verb
// (`r.writeHandler(defineEntityCreateHandler("note", noteEntity, { access }))`, likewise
// Update/Delete/Restore and `r.queryHandler(defineEntityListHandler(...))`/Detail).
// Custom logic gets a hand-written r.writeHandler / r.queryHandler.

// Upper bound on entity-list `limit`: unbounded/fractional values ran
// straight into the raw `LIMIT ${limit}` SQL string (event-store-executor-
// read.ts), letting a client demand a full-table materialisation or trip a
// Postgres syntax error on a non-integer literal.
export const MAX_LIST_LIMIT = 200;

export const entityListSchema = z
  .object({
    cursor: z.string().optional(),
    limit: z.number().int().nonnegative().max(MAX_LIST_LIMIT).optional(),
    search: z.string().optional(),
    sort: z.string().optional(),
    sortDirection: z.enum(["asc", "desc"]).optional(),
    offset: z.number().int().nonnegative().optional(),
    totalCount: z.boolean().optional(),
    fields: z.array(z.string().min(1)).min(1).max(100).optional(),
    // Trash query: include soft-deleted rows. Honoured only for softDelete
    // entities; the dispatcher mirrors it onto ctx.includeDeleted. Tenant +
    // ownership filters still apply.
    includeDeleted: z.boolean().optional(),
    // Trash list: only soft-deleted rows (restore candidates). Rejected together with
    // includeDeleted and on entities without softDelete.
    onlyDeleted: z.boolean().optional(),
    filter: z
      .object({
        field: z.string(),
        op: z.enum(["eq", "ne", "lt", "gt", "lte", "gte", "in", "containsIgnoreCase"]),
        // `unknown` at compile time; the server checks while building the WHERE
        // clause that the value's type matches the field. z.unknown() accepts
        // everything, so the type check occurs in executor.list.
        value: z.unknown(),
      })
      .optional(),
    // Rows created or changed at or after this instant: COALESCE(modified_at, inserted_at), because
    // modified_at stays null until the first update.
    changedSince: z.iso
      .datetime({ offset: true })
      .describe(
        "ISO timestamp with a UTC offset. Returns only rows created or changed at or after it, oldest change first; page with `cursor` until `nextCursor` is null.",
      )
      .optional(),
    // User-selected faceted filters are dynamic and additive to the static
    // `filter`; executor.list combines all of them with AND.
    filters: z
      .array(
        z.object({
          field: z.string(),
          op: z.enum(["eq", "ne", "lt", "gt", "lte", "gte", "in", "containsIgnoreCase"]),
          value: z.unknown(),
        }),
      )
      .optional(),
    // Entity-defined work-queue rule (EntityDefinition.namedFilters); its conditions are appended to `filters`.
    namedFilter: z.string().min(1).max(100).optional(),
    aggregate: listAggregatePayloadSchema.optional(),
  })
  .refine((payload) => payload.changedSince === undefined || payload.sort === undefined, {
    message: "changedSince orders by the change time and cannot be combined with sort",
    path: ["sort"],
  });

/** The phase slots are always unset on entity handlers, so a consumer can spread one into its own
 *  handler and add typed phases without inheriting the slot types. */
export type EntityWriteHandlerDef = WriteHandlerDef & {
  readonly reserveBeforeTransaction?: undefined;
  readonly beforeTransaction?: undefined;
  readonly beforeTransactionWhenNested?: undefined;
};

// Module-internal: parses "<entity>:<verb>"; the public surface is the verb factories below.
export function defineEntityWriteHandler(
  name: string,
  entity: EntityDefinition,
  options: EntityWriteHandlerOptions,
): EntityWriteHandlerDef {
  const { entityName, verb } = parseHandlerName(name, WRITE_VERBS);
  if (verb === "restore" && !entity.softDelete) {
    throw bootRuleError(DEFINITION_HANDLER_RULES.restoreWithoutSoftDelete, {
      message: `"${name}": restore is only valid for entities declared with softDelete: true.`,
    });
  }
  const excludedFields = options.excludeFields ?? [];
  assertExcludableFields(name, verb, entity, excludedFields);
  const agentHints = resolveEntityWriteAgentHints(
    name,
    verb,
    entity,
    options.agent,
    excludedFields,
  );

  const table = buildEntityTable(entity);
  const executor = createEventStoreExecutor(table, entity, { entityName });
  const crossTenantReason = resolveCrossTenantReason(name, options, "write");
  const { schema, handler } = entityWriteCommand(verb, {
    name,
    entity,
    table,
    executor,
    excludedFields,
    crossTenantReason,
  });

  // escapeHatch stays off the def: WriteHandlerDef.escapeHatch also grants unsafeRaw, global writes, identity switches.
  return {
    name,
    schema,
    handler,
    [ENTITY_CONVENTION_WRITE_BRAND]: true,
    ...(crossTenantReason !== undefined &&
      verb !== "create" && { [ENTITY_CONVENTION_CROSS_TENANT_BRAND]: true as const }),
    access: options.access,
    ...(options.description !== undefined && { description: options.description }),
    ...(agentHints !== undefined && { agent: agentHints }),
    ...(excludedFields.length > 0 && { excludedFields }),
  };
}

// Module-internal: parses "<entity>:<verb>"; the public surface is the verb factories below.
export function defineEntityQueryHandler(
  name: string,
  entity: EntityDefinition,
  options: EntityListHandlerOptions,
): QueryHandlerDef {
  const { entityName, verb } = parseHandlerName(name, QUERY_VERBS);
  const excludedFields = options.excludeFields ?? [];
  assertListExcludableFields(name, verb, entity, excludedFields);

  const table = buildEntityTable(entity);
  const executor = createEventStoreExecutor(table, entity, { entityName });
  const crossTenantReason = resolveCrossTenantReason(name, options, "query");
  const handler = entityQueryHandlerFn(verb, {
    name,
    entityName,
    entity,
    table,
    executor,
    excludedFields,
    crossTenantReason,
  });
  if (verb === "list") markGeneratedEntityListFn(handler);

  // escapeHatch stays off the def: QueryHandlerDef.escapeHatch also grants unsafeRaw and identity switches.
  return {
    name,
    schema: verb === "list" ? entityListSchema : idSchema,
    handler,
    access: options.access,
    ...(options.description !== undefined && { description: options.description }),
    ...(options.agent !== undefined && { agent: options.agent }),
    // The "list" verb's executor.list() always returns { rows, nextCursor,
    // total? } (see entity-query-commands.ts) — brand it so the definition
    // site documents the PagedRows contract without needing
    // definePagedQueryHandler on top. The "detail" verb returns a single
    // row/null, never this shape.
    ...(verb === "list" && { [PAGED_QUERY_HANDLER_BRAND]: true }),
    [ENTITY_CONVENTION_QUERY_BRAND]: true,
    ...(crossTenantReason !== undefined && {
      [ENTITY_CONVENTION_CROSS_TENANT_BRAND]: true as const,
    }),
  };
}

// ─── Verb factories ───────────────────────────────────────────────────
//
// The verb is the function name, each delegates to defineEntityWriteHandler/
// defineEntityQueryHandler with a fixed suffix. defineEntityRestoreHandler still
// checks entity.softDelete at runtime.

export function defineEntityCreateHandler(
  entityName: string,
  entity: EntityDefinition,
  options: EntityWriteHandlerOptions,
): EntityWriteHandlerDef {
  return defineEntityWriteHandler(`${entityName}:create`, entity, options);
}

export function defineEntityUpdateHandler(
  entityName: string,
  entity: EntityDefinition,
  options: EntityWriteHandlerOptions,
): EntityWriteHandlerDef {
  return defineEntityWriteHandler(`${entityName}:update`, entity, options);
}

export function defineEntityDeleteHandler(
  entityName: string,
  entity: EntityDefinition,
  options: EntityHandlerOptions,
): EntityWriteHandlerDef {
  return defineEntityWriteHandler(`${entityName}:delete`, entity, options);
}

export function defineEntityRestoreHandler(
  entityName: string,
  entity: EntityDefinition,
  options: EntityHandlerOptions,
): EntityWriteHandlerDef {
  return defineEntityWriteHandler(`${entityName}:restore`, entity, options);
}

export function defineEntityListHandler(
  entityName: string,
  entity: EntityDefinition,
  options: EntityListHandlerOptions,
): QueryHandlerDef {
  return defineEntityQueryHandler(`${entityName}:list`, entity, options);
}

export function defineEntityDetailHandler(
  entityName: string,
  entity: EntityDefinition,
  options: EntityQueryHandlerOptions,
): QueryHandlerDef {
  return defineEntityQueryHandler(`${entityName}:detail`, entity, options);
}

// Bundle the two calls every custom write-handler opens with: build the
// entity table, then wire an event-store executor onto it.
// The pair is identical in every sample that hand-writes handlers, so the
// helper collapses 3-4 lines + the { entityName } bookkeeping into one.
//
// Use buildEntityTable + createEventStoreExecutor directly when the executor needs a
// searchAdapter. This helper covers the zero-config case.
export function createEntityExecutor<E extends EntityDefinition>(
  entity: E,
): { readonly table: EntityTable<E>; readonly executor: EntityExecutorOf<E> } {
  const entityName = entity.name;
  const table = buildEntityTable<E>(entity);
  const executor = createEventStoreExecutor(table, entity, { entityName });
  return { table, executor };
}

// Wrap a projection read into a zero-argument query handler. Use when the
// read is "give me all rows from projection X, tenant-scoped" — the common
// shape for list-views backed by an MSP/projection table.
//
//   r.queryHandler(
//     defineProjectionQueryHandler("revenue:list", "showcase:projection:customer-revenue", {
//       access: { openToAll: { reason: "any signed-in user reviews aggregate revenue" } },
//     }),
//   );
//
// For anything more involved (filters, joins, custom shaping), write the
// query-handler explicitly with ctx.dispatch.queryProjection or a raw select.
export function defineProjectionQueryHandler(
  name: string,
  projectionQualifiedName: string,
  options: {
    access: AccessRule;
    // The object form doubles as the handler's escapeHatch declaration (grant + audit reason);
    // an explicit `escapeHatch` option wins when both are given.
    unsafeAllTenants?: boolean | { readonly reason: string };
    escapeHatch?: EscapeHatchDeclaration;
  },
): QueryHandlerDef {
  if (typeof options.unsafeAllTenants === "object") {
    assertReason(`"${name}": unsafeAllTenants`, options.unsafeAllTenants.reason);
  }
  const escapeHatch: EscapeHatchDeclaration | undefined =
    options.escapeHatch ??
    (typeof options.unsafeAllTenants === "object"
      ? { reason: options.unsafeAllTenants.reason, grants: ["systemIdentity"] }
      : undefined);
  return {
    name,
    schema: z.object({}),
    // Returns the raw row array — matches ctx.dispatch.queryProjection's shape so the
    // helper is a drop-in for the inline `async (_q, ctx) => ctx.dispatch.queryProjection(...)`
    // handler. Wrap the result in the caller's handler when you need
    // pagination envelopes or added metadata.
    handler: async (_query, ctx) =>
      ctx.dispatch.queryProjection(
        projectionQualifiedName,
        options.unsafeAllTenants ? { unsafeAllTenants: true } : undefined,
      ),
    access: options.access,
    ...(escapeHatch && { escapeHatch }),
  };
}

function defaultCrudVerbs(entity: EntityDefinition): Record<EntityCrudVerb, boolean> {
  return {
    create: true,
    update: true,
    delete: true,
    restore: entity.softDelete === true,
    list: true,
    detail: true,
  };
}

/** Backs `r.crud`: registers the standard entity CRUD handlers. Access stays explicit — no openToAll default. */
export function registerCrudHandlers(
  r: EntityCrudRegistrar,
  entity: EntityDefinition,
  options?: RegisterEntityCrudOptions,
): void {
  const entityName = entity.name;
  const verbs = { ...defaultCrudVerbs(entity), ...options?.verbs };
  if (verbs.restore && entity.softDelete !== true) {
    throw bootRuleError(DEFINITION_HANDLER_RULES.restoreWithoutSoftDelete, {
      message: `restore requested but entity "${entityName}" has no softDelete: true`,
    });
  }

  if (options?.registerEntity !== false) {
    r.entity(entity);
  }
  const writeOpts = options?.write;
  const readOpts = options?.read;
  const resolveVerbOpts = (
    verb: EntityCrudVerb,
    defaults: EntityCrudHandlerDefaults | undefined,
  ) => {
    const access = options?.verbAccess?.[verb] ?? defaults?.access;
    if (!access) {
      throw bootRuleError(DEFINITION_HANDLER_RULES.crudAccessUnresolved, {
        message:
          `r.crud("${entityName}", …): no access rule resolved for verb "${verb}". ` +
          `Set write.access/read.access in r.crud's options, or verbAccess.${verb}.`,
      });
    }
    const verbAgent = options?.agents?.[verb];
    return {
      ...defaults,
      access,
      description: options?.descriptions?.[verb] ?? defaults?.description,
      ...(verbAgent !== undefined && { agent: { ...defaults?.agent, ...verbAgent } }),
    };
  };

  for (const verb of WRITE_VERBS) {
    if (!verbs[verb]) continue;
    const excludeFields =
      verb === "create" || verb === "update" ? options?.excludeFields?.[verb] : undefined;
    const handlerOptions = {
      ...resolveVerbOpts(verb, writeOpts),
      ...(excludeFields !== undefined && { excludeFields }),
    };
    r.writeHandler(defineEntityWriteHandler(`${entityName}:${verb}`, entity, handlerOptions));
  }
  for (const verb of QUERY_VERBS) {
    if (!verbs[verb]) continue;
    const handlerOptions = resolveVerbOpts(verb, readOpts);
    r.queryHandler(defineEntityQueryHandler(`${entityName}:${verb}`, entity, handlerOptions));
  }
}
