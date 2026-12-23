import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { WriteHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type { ZodType } from "zod";
import * as z from "zod";
import type { DbRow } from "../db/connection.ts";
import type { createEventStoreExecutor } from "../db/event-store-executor.ts";
import type { buildEntityTable } from "../db/table-builder.ts";
import { reportConventionCrossTenantUse, type TenantDb } from "../db/tenant-db.ts";
import { InternalError } from "../errors/index.ts";
import { isSystemIdentity } from "../pipeline/system-identity-switch.ts";
import { assertUnreachable } from "../utils/index.ts";
import { conventionHandlerDb } from "./entity-cross-tenant.ts";
import type { WriteVerb } from "./entity-handler-checks.ts";
import { parentVisibilityFor } from "./entity-list-runtime-options.ts";
import { dropEmptyWriteOnlyValues } from "./field-access.ts";
import { buildInsertSchema, buildUpdateSchema } from "./schema-builder.ts";
import { parseTenantId, type TenantId } from "./types/identifiers.ts";
import type { HandlerContext, SessionUser } from "./types/index.ts";

// The dispatcher hands the parsed payload over as `unknown`; each verb's schema enforces
// these shapes, so the casts below re-declare them rather than narrow.
type UpdatePayload = { id: string; version: number; changes: Record<string, unknown> };
export type IdPayload = { id: string };
export const idSchema = z.object({ id: z.uuid() });

export function entityWriteCommand(
  verb: WriteVerb,
  target: {
    readonly name: string;
    readonly entity: EntityDefinition;
    readonly table: ReturnType<typeof buildEntityTable>;
    readonly executor: ReturnType<typeof createEventStoreExecutor>;
    readonly excludedFields: readonly string[];
    readonly crossTenantReason: string | undefined;
  },
): { readonly schema: ZodType; readonly handler: WriteHandlerDef["handler"] } {
  const { name, entity, table, executor, excludedFields, crossTenantReason } = target;

  // foreignRowTenantFor reads the row it is about to touch anyway, so for these calls it reports the
  // cross-tenant use per row (with that row as target) instead of dbFor reporting once up front.
  const reportsPerTouchedRow = (ctx: HandlerContext): boolean =>
    ctx.systemDb === undefined && crossTenantReason !== undefined && !entity.systemStream;

  // create always writes into the acting user's own tenant, so its FK,
  // unique and preSave lookups must stay tenant-filtered even when the
  // handler declares cross-tenant access for the row-addressing verbs.
  const dbFor = (ctx: HandlerContext): TenantDb =>
    conventionHandlerDb(ctx, name, verb === "create" ? undefined : crossTenantReason, {
      deferReport: reportsPerTouchedRow(ctx),
    });

  // The event stream defaults to the acting user's tenant (streamTenantFor in
  // event-store-executor-context.ts), not the db's — an unfiltered "system"-mode db alone
  // reads the foreign row but appends to an empty stream in the operator's own tenant,
  // surfacing as a bogus version_conflict. The row's tenant goes to the executor as
  // streamTenantId so stream and PII keys follow the row while the actor stays the operator.
  const foreignRowTenantFor = async (
    user: SessionUser,
    id: unknown,
    db: TenantDb,
    ctx: HandlerContext,
  ): Promise<TenantId | undefined> => {
    if (crossTenantReason === undefined || entity.systemStream) return undefined;
    const row = await db.fetchOne<Record<string, unknown>>(table, { id });
    const rowTenantId = row?.["tenantId"];
    if (reportsPerTouchedRow(ctx)) {
      const targetTenantId = parseTenantId(rowTenantId);
      reportConventionCrossTenantUse(
        db,
        targetTenantId !== null && typeof id === "string"
          ? { id, tenantId: targetTenantId }
          : undefined,
      );
    }
    if (typeof rowTenantId !== "string" || rowTenantId === user.tenantId) return undefined;
    const streamTenantId = parseTenantId(rowTenantId);
    if (streamTenantId === null) {
      throw new InternalError({
        message: `"${name}": row ${String(id)} has tenantId "${rowTenantId}" which is not a TenantId; refusing to append to the wrong stream.`,
      });
    }
    return streamTenantId;
  };

  const existingRowAccess = async (user: SessionUser, id: string, ctx: HandlerContext) => {
    const db = dbFor(ctx);
    const streamTenantId = await foreignRowTenantFor(user, id, db, ctx);
    return {
      db,
      options: { streamTenantId, parentVisibility: parentVisibilityFor(ctx, user) },
    };
  };

  const createCommand = () => ({
    schema: buildInsertSchema(entity, undefined, excludedFields, { allowCallerId: true }),
    handler: (async (event, ctx) => {
      // A caller-chosen id (deterministic-id idempotent creates) is only
      // honored for a system-identity caller (jobs/hooks via
      // createSystemUser) — an HTTP-authenticated end user can never
      // present that identity, so their payload.id is dropped exactly as
      // before this field became part of the schema.
      const { id: _callerId, ...payloadWithoutId } = event.payload as DbRow;
      const payload = dropEmptyWriteOnlyValues(
        entity,
        isSystemIdentity(event.user) ? (event.payload as DbRow) : payloadWithoutId,
      );
      return executor.create(payload, event.user, dbFor(ctx), {
        parentVisibility: parentVisibilityFor(ctx, event.user),
        preSave: ctx.lifecycle.runPreSave?.bind(null, event.type),
      });
    }) satisfies WriteHandlerDef["handler"],
  });

  const updateCommand = () => ({
    schema: z.object({
      id: z.uuid(),
      version: z.number(),
      changes: buildUpdateSchema(entity, undefined, excludedFields),
    }),
    handler: (async (event, ctx) => {
      const submitted = event.payload as UpdatePayload; // @cast-boundary engine-payload
      const payload = {
        ...submitted,
        changes: dropEmptyWriteOnlyValues(entity, submitted.changes),
      };
      const { db, options } = await existingRowAccess(event.user, payload.id, ctx);
      // skipUnchanged: API-driven updates diff against the stored
      // row so a resubmitted-but-identical field doesn't force a fresh
      // pii/encrypted ciphertext. Direct executor.update() callers (e.g.
      // KEK-rotation, the user-data-rights backfill) don't go through
      // this handler and keep today's always-re-encrypt behavior, which
      // they rely on to intentionally force a fresh event/ciphertext.
      return executor.update(payload, event.user, db, {
        ...options,
        skipUnchanged: true,
        preSave: ctx.lifecycle.runPreSave?.bind(null, event.type),
      });
    }) satisfies WriteHandlerDef["handler"],
  });

  const rowCommand = (rowVerb: "delete" | "restore") => ({
    schema: idSchema,
    handler: (async (event, ctx) => {
      const payload = event.payload as IdPayload; // @cast-boundary engine-payload
      const { db, options } = await existingRowAccess(event.user, payload.id, ctx);
      return executor[rowVerb](payload, event.user, db, options);
    }) satisfies WriteHandlerDef["handler"],
  });

  switch (verb) {
    case "create":
      return createCommand();
    case "update":
      return updateCommand();
    case "delete":
    case "restore":
      return rowCommand(verb);
    default:
      return assertUnreachable(verb, "write verb");
  }
}
