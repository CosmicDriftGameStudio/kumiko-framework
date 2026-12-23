// The history verbs (history/listAsOf) of the event-store-executor. They read the event
// stream instead of the projected table, so past values come back upcast, decrypted and
// filtered by the caller's field rights.

import type {
  EntityHistoryEntry,
  EventStoreExecutor,
} from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { maskWriteOnlyFields } from "../engine/field-access.ts";
import { normalizeAccessEntry } from "../engine/ownership.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { AccessDeniedError, InternalError } from "../errors/index.ts";
import { loadAggregate, loadAggregateTypeAsOf } from "../event-store/event-store.ts";
import type { StoredEvent } from "../event-store/index.ts";
import { makeUpcastCtx, upcastStoredEvents } from "../event-store/upcaster.ts";
import { type AutoVerb, parseAutoVerb } from "./apply-entity-event.ts";
import { rehydrateCompoundTypes } from "./compound-types.ts";
import type { DbRunner } from "./connection.ts";
import type { ExecutorContext } from "./event-store-executor-context.ts";
import { isFrameworkSystemUser } from "./lock-guard.ts";
import { projectionRegistryOf } from "./projection-registry-binding.ts";
import { resolveReadOwnership } from "./read-ownership.ts";
import { schemaTableName } from "./table-introspection.ts";
import { tenantDbRunnerForTable } from "./tenant-db-runner.ts";

function eventValues(event: StoredEvent, verb: AutoVerb): Record<string, unknown> {
  if (verb === "created") return event.payload;
  if (verb !== "updated") return {};
  const changes = event.payload["changes"];
  return isPlainObject(changes) ? changes : {};
}

function mayReadUnconditionally(
  access: Parameters<typeof normalizeAccessEntry>[0],
  user: SessionUser,
): boolean {
  const accessMap = normalizeAccessEntry(access);
  return accessMap === undefined || user.roles.some((role) => accessMap[role] === "all");
}

// Ownership rules (from/where) cannot be checked against a past event, so a field behind one counts as restricted (audit rule 2026-11-17).
function mayReadPastField(entity: EntityDefinition, fieldName: string, user: SessionUser): boolean {
  if (isFrameworkSystemUser(user)) return true;
  const field = entity.fields[fieldName];
  if (field === undefined) return true;
  const hasRestrictedSubField =
    field.type === "embedded" &&
    Object.values(field.schema).some((sub) => !mayReadUnconditionally(sub.access?.read, user));
  return !hasRestrictedSubField && mayReadUnconditionally(field.access?.read, user);
}

// Mirrors applyEntityEvent.
function foldRowsAsOf(
  events: readonly StoredEvent[],
  entity: EntityDefinition,
): Map<string, Record<string, unknown>> {
  const rows = new Map<string, Record<string, unknown>>();
  for (const event of events) {
    const id = event.aggregateId;
    const row = rows.get(id);
    const verb = parseAutoVerb(event, entity);
    switch (verb) {
      case null:
        // Domain events move row.version too (decisions.md 2026-11-17).
        if (row !== undefined) rows.set(id, { ...row, version: event.version });
        break;
      case "created":
        rows.set(id, {
          ...event.payload,
          id,
          version: event.version,
          isDeleted: false,
        });
        break;
      case "updated":
        if (row !== undefined) {
          rows.set(id, { ...row, ...eventValues(event, "updated"), version: event.version });
        }
        break;
      case "deleted":
        if (entity.softDelete === true) {
          if (row !== undefined) rows.set(id, { ...row, isDeleted: true, version: event.version });
        } else {
          rows.delete(id);
        }
        break;
      case "restored":
        if (row !== undefined) rows.set(id, { ...row, isDeleted: false, version: event.version });
        break;
      case "forgotten":
        rows.delete(id);
        break;
    }
  }
  return rows;
}

export function createHistoryVerbs(
  ctx: ExecutorContext,
): Pick<EventStoreExecutor, "history" | "listAsOf"> {
  const { entity, entityName, table } = ctx;

  async function upcastEntityEvents(
    events: readonly StoredEvent[],
    db: TenantDb,
    runner: DbRunner,
    tenantId: TenantId,
  ): Promise<readonly StoredEvent[]> {
    const registry = projectionRegistryOf(db);
    if (registry === undefined) {
      if ((entity.eventVersion ?? 1) > 1) {
        throw new InternalError({
          message: `history/listAsOf of "${entityName}" needs a TenantDb bound to the app registry to upcast eventVersion ${entity.eventVersion} events`,
        });
      }
      return events;
    }
    return upcastStoredEvents(
      events,
      registry.getEventUpcasters(),
      makeUpcastCtx(runner, tenantId),
    );
  }

  // The fold reads a whole tenant's streams, so another tenant needs the same db binding writes require.
  function assertStreamTenantBinding(
    db: TenantDb,
    requested: TenantId | undefined,
    verbName: string,
  ): void {
    if (requested !== undefined && db.mode !== "system" && db.tenantId !== requested) {
      throw new AccessDeniedError({
        message: `${verbName} of "${entityName}": streamTenantId requires a system-mode db or a db bound to that tenant`,
      });
    }
  }

  async function readableValues(
    values: Record<string, unknown>,
    user: SessionUser,
  ): Promise<Record<string, unknown>> {
    const decrypted = await ctx.decryptForRead(rehydrateCompoundTypes(values, entity), {
      degradeUndecryptable: () => {},
    });
    const kept = Object.fromEntries(
      Object.entries(ctx.stripSensitive(decrypted)).filter(([key]) =>
        mayReadPastField(entity, key, user),
      ),
    );
    return maskWriteOnlyFields(entity, kept);
  }

  // A past row cannot be checked against parentRef, readGate or SQL ownership, so each refuses.
  function assertCheckableAsOf(user: SessionUser, db: TenantDb): void {
    const refusal = (guard: string) =>
      new AccessDeniedError({
        message: `listAsOf of "${entityName}": rows behind ${guard} cannot be checked as of a past instant`,
      });
    if (entity.parentRef !== undefined || entity.readGate !== undefined) {
      throw refusal("parentRef or readGate");
    }
    const ownership = resolveReadOwnership(
      ctx,
      String(schemaTableName(table)),
      user,
      db,
      undefined,
      { includeDeleted: false, narrowTypes: undefined },
    );
    if (ownership.kind !== "pass") throw refusal("a row read ownership");
  }

  return {
    async history(payload, user, db, options) {
      assertStreamTenantBinding(db, options?.streamTenantId, "history");
      if (!(await ctx.isRowReadable(payload.id, user, db, options?.parentVisibility))) return null;
      const streamTenant = ctx.streamTenantFor(user, options?.streamTenantId);
      const runner = tenantDbRunnerForTable(db, table);
      const events = await upcastEntityEvents(
        await loadAggregate(runner, String(payload.id), streamTenant, {
          aggregateType: entityName,
        }),
        db,
        runner,
        streamTenant,
      );
      if (events.length === 0) return null;
      const entries: EntityHistoryEntry[] = [];
      for (const event of events) {
        const verb = parseAutoVerb(event, entity);
        // Domain events do not belong in the entity history.
        if (verb === null) continue;
        entries.push({
          version: event.version,
          at: event.createdAt,
          by: event.createdBy,
          verb: event.type.slice(entityName.length + 1),
          changes: await readableValues(eventValues(event, verb), user),
        });
      }
      return entries;
    },

    async listAsOf(payload, user, db, options) {
      assertCheckableAsOf(user, db);
      const requestedStreamTenant = options?.streamTenantId;
      assertStreamTenantBinding(db, requestedStreamTenant, "listAsOf");
      const streamTenant = ctx.streamTenantFor(user, requestedStreamTenant);
      const runner = tenantDbRunnerForTable(db, table);
      const events = await upcastEntityEvents(
        await loadAggregateTypeAsOf(runner, entityName, streamTenant, payload.asOf, {
          aggregateIds: payload.ids?.map(String),
        }),
        db,
        runner,
        streamTenant,
      );
      const rows: Record<string, unknown>[] = [];
      for (const row of foldRowsAsOf(events, entity).values()) {
        if (row["isDeleted"] === true) continue;
        const { isDeleted: _isDeleted, ...visible } = row;
        rows.push(await readableValues(visible, user));
      }
      return rows;
    },
  };
}
