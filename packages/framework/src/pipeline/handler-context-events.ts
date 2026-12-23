import {
  type AggregateStreamHandle,
  type AppendEventArgs,
  type EscapeHatchDeclaration,
  escapeHatchFor,
  type FetchForWritingArgs,
} from "@cosmicdrift/kumiko-types/handlers";
import type { DbRunner, DbTx } from "../db/connection.ts";
import { runInSavepoint } from "../db/query.ts";
import { reasonProblem } from "../engine/escape-hatch-reason.ts";
import type {
  HandlerContext,
  HandlerEvents,
  Registry,
  SessionUser,
  TenantId,
} from "../engine/types/index.ts";
import { AccessDeniedError, InternalError, VersionConflictError } from "../errors/index.ts";
import { memberResolutionReadOnlyDenied } from "../errors/member-resolution.ts";

import {
  archiveStream as archiveStreamHelper,
  isStreamArchived,
  restoreStream as restoreStreamHelper,
} from "../event-store/archive.ts";
import {
  IdempotentAppendConflictError as EventStoreIdempotentAppendConflictError,
  VersionConflictError as EventStoreVersionConflictError,
} from "../event-store/errors.ts";
import {
  getStreamVersion,
  loadAggregate,
  loadAggregateAsOf,
  loadAggregateForWriting,
  loadEventsAfterVersion,
  loadEventsOfAggregatesByType,
  type StoredEvent,
} from "../event-store/event-store.ts";
import {
  effectiveSnapshotGeneration,
  type LoadAggregateWithSnapshotOptions,
  type LoadAggregateWithSnapshotResult,
  loadAggregateWithSnapshot,
  type SnapshotReducer,
  saveSnapshot,
} from "../event-store/snapshot.ts";
import { makeUpcastCtx, upcastStoredEvent, upcastStoredEvents } from "../event-store/upcaster.ts";
import { appendDomainEventCore } from "./append-event-core.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { isMemberResolutionPrincipal, requireDbSource } from "./dispatch-context-helpers.ts";
import type { HandlerContextScope } from "./handler-context-scope.ts";
import { asTypedAppendEventFn } from "./typed-append-event.ts";

async function appendDomainEvent(
  ctx: DispatchContext,
  args: AppendEventArgs,
  user: SessionUser,
  tx: DbTx | undefined,
  callerFeature: string | undefined,
): Promise<void> {
  // Sink behind every append surface, so a resolved member stays read-only even via fetchForWriting handles.
  if (isMemberResolutionPrincipal(user)) throw memberResolutionReadOnlyDenied();
  const { registry } = ctx;
  const dbSource = requireDbSource(ctx, tx, `ctx.events.append("${args.type}")`);
  await appendDomainEventCore(
    {
      registry,
      db: dbSource,
      tenantId: user.tenantId,
      userId: String(user.id),
      callSiteLabel: "ctx.events.append",
      callerFeature,
    },
    args,
  );
}

// Savepoint-scoped append: catches a losing writer's VersionConflictError
// without poisoning the rest of the handler's transaction. Postgres
// aborts the WHOLE transaction on a statement error
// (SQLSTATE 25P02 until rollback) even if the JS error is caught — runInSavepoint
// wraps the append in a real SAVEPOINT so only that nested scope rolls
// back on conflict, and subsequent statements in the outer tx (e.g. a
// dedup-anchor insert) still succeed. Use when a handler must react to
// losing a concurrent-append race instead of failing the whole write.
function buildTryAppendEvent(scope: HandlerContextScope) {
  const { type, user, tx, registry } = scope;
  return async (args: AppendEventArgs) => {
    if (!tx) {
      throw new InternalError({
        message: `ctx.events.tryAppend("${args.type}") requires an active transaction — no tx is threaded through this call.`,
      });
    }
    try {
      const event = await runInSavepoint(tx, (sp) =>
        appendDomainEventCore(
          {
            registry,
            db: sp,
            tenantId: user.tenantId,
            userId: String(user.id),
            callSiteLabel: "ctx.events.tryAppend",
            callerFeature: registry.getHandlerFeature(type),
          },
          args,
        ),
      );
      return { ok: true as const, event };
    } catch (e) {
      if (e instanceof EventStoreVersionConflictError) {
        return { ok: false as const, conflict: e };
      }
      if (e instanceof EventStoreIdempotentAppendConflictError) {
        return { ok: false as const, conflict: e };
      }
      throw e;
    }
  };
}

function buildFetchForWriting(scope: HandlerContextScope) {
  const { ctx, type, user, tx, registry } = scope;
  return async (args: FetchForWritingArgs): Promise<AggregateStreamHandle> => {
    const dbSource = requireDbSource(ctx, tx, `ctx.events.fetchForWriting("${args.aggregateId}")`);
    // Stream-version authoritative (same policy as CRUD executor + Block 0), read together
    // with the events so the pinned version covers exactly what the handler's rules saw.
    const { events: storedEvents, streamVersion: fetchedVersion } = await loadAggregateForWriting(
      dbSource,
      args.aggregateId,
      user.tenantId,
      { aggregateType: args.aggregateType },
    );
    const events = await upcastStoredEvents(storedEvents, registry.getEventUpcasters(), {
      db: dbSource,
      tenantId: user.tenantId,
    });

    // Optimistic concurrency: if the caller knows the version they
    // worked against (e.g. from a prior read-model row) and the stream
    // has moved on, fail fast before any downstream work.
    if (args.expectedVersion !== undefined && args.expectedVersion !== fetchedVersion) {
      throw new VersionConflictError({
        entityId: args.aggregateId,
        expectedVersion: args.expectedVersion,
        currentVersion: fetchedVersion,
      });
    }

    // Pinned into every append: a write landing between fetch and append
    // fails with VersionConflictError instead of stacking on a state the
    // caller's business rules never saw. Bumps per appendOne so consecutive
    // appends stay in order without re-reading the DB.
    let handleVersion = fetchedVersion;
    const appendOne = async (appendArgs: {
      readonly type: string;
      readonly payload: unknown;
    }): Promise<void> => {
      await appendDomainEvent(
        ctx,
        {
          aggregateId: args.aggregateId,
          aggregateType: args.aggregateType,
          type: appendArgs.type,
          payload: appendArgs.payload,
          expectedVersion: handleVersion,
        },
        user,
        tx,
        registry.getHandlerFeature(type),
      );
      handleVersion += 1;
    };

    return {
      events,
      get version() {
        return handleVersion;
      },
      appendOne,
      hasEvent: (type: string) => events.some((e) => e.type === type),
    };
  };
}

/** Shared by handler and job `ctx.events.load`: tenant-scoped read through the upcaster chain. */
export async function loadUpcastedAggregate(
  source: { readonly db: DbRunner; readonly registry: Registry; readonly tenantId: TenantId },
  aggregateId: string,
  loadOptions?: Parameters<HandlerContext["events"]["load"]>[1],
): Promise<readonly StoredEvent[]> {
  const { db, registry, tenantId } = source;
  const includeArchived = loadOptions?.includeArchived === true;
  const aggregateType = loadOptions?.aggregateType;
  const typeFilter = aggregateType !== undefined ? { aggregateType } : {};
  const events = loadOptions?.asOf
    ? await loadAggregateAsOf(db, aggregateId, tenantId, loadOptions.asOf, {
        includeArchived,
        ...typeFilter,
      })
    : await loadAggregate(db, aggregateId, tenantId, {
        includeArchived,
        ...typeFilter,
        ...(loadOptions?.atVersion !== undefined && { atVersion: loadOptions.atVersion }),
      });
  return upcastStoredEvents(events, registry.getEventUpcasters(), makeUpcastCtx(db, tenantId));
}

type LoadByTypesArgs = Parameters<HandlerContext["events"]["loadByTypes"]>[0];

/** Upcasters keep the event type, so the SQL type filter stays valid after upcasting. */
async function loadUpcastedEventsByTypes(
  source: { readonly db: DbRunner; readonly registry: Registry; readonly tenantId: TenantId },
  args: LoadByTypesArgs,
): Promise<readonly StoredEvent[]> {
  const { db, registry, tenantId } = source;
  const events = await loadEventsOfAggregatesByType(db, tenantId, args);
  return upcastStoredEvents(events, registry.getEventUpcasters(), makeUpcastCtx(db, tenantId));
}

function buildLoadByTypes(scope: HandlerContextScope) {
  const { ctx, user, tx, registry } = scope;
  return (args: LoadByTypesArgs): Promise<readonly StoredEvent[]> => {
    const db = requireDbSource(ctx, tx, "ctx.events.loadByTypes");
    return loadUpcastedEventsByTypes({ db, registry, tenantId: user.tenantId }, args);
  };
}

function buildLoadAggregate(scope: HandlerContextScope) {
  const { ctx, user, tx, registry } = scope;
  return (
    aggregateId: string,
    loadOptions?: Parameters<HandlerContext["events"]["load"]>[1],
  ): Promise<readonly StoredEvent[]> => {
    const db = requireDbSource(ctx, tx, `ctx.events.load("${aggregateId}")`);
    return loadUpcastedAggregate(
      { db, registry, tenantId: user.tenantId },
      aggregateId,
      loadOptions,
    );
  };
}

function buildSnapshotAggregate(scope: HandlerContextScope) {
  const { ctx, user, tx, registry } = scope;
  return async (snapshotArgs: {
    readonly aggregateId: string;
    readonly aggregateType: string;
    readonly version: number;
    readonly state: Record<string, unknown>;
    readonly snapshotVersion?: number;
  }): Promise<void> => {
    const dbSource = requireDbSource(ctx, tx, `ctx.events.snapshot("${snapshotArgs.aggregateId}")`);
    // A version beyond the stream would pin later loads to it and conflict every append; a lower
    // one would fold events twice. The event at that very version also names the stream's type.
    const [atVersion] =
      Number.isInteger(snapshotArgs.version) && snapshotArgs.version >= 1
        ? await loadEventsAfterVersion(
            dbSource,
            snapshotArgs.aggregateId,
            user.tenantId,
            snapshotArgs.version - 1,
          )
        : [];
    if (atVersion?.version !== snapshotArgs.version) {
      throw new InternalError({
        message: `ctx.events.snapshot("${snapshotArgs.aggregateId}"): version ${String(snapshotArgs.version)} is not an existing version of this stream.`,
      });
    }
    if (atVersion.aggregateType !== snapshotArgs.aggregateType) {
      throw new InternalError({
        message: `ctx.events.snapshot("${snapshotArgs.aggregateId}"): aggregateType "${snapshotArgs.aggregateType}" differs from the stream's "${atVersion.aggregateType}".`,
      });
    }
    await saveSnapshot(dbSource, {
      aggregateId: snapshotArgs.aggregateId,
      tenantId: user.tenantId,
      aggregateType: snapshotArgs.aggregateType,
      version: snapshotArgs.version,
      state: snapshotArgs.state,
      snapshotVersion: effectiveSnapshotGeneration(
        snapshotArgs.snapshotVersion ?? 1,
        registry.getEntity(snapshotArgs.aggregateType)?.eventVersion,
      ),
    });
  };
}

function buildLoadAggregateWithSnapshot(scope: HandlerContextScope) {
  const { ctx, user, tx, registry } = scope;
  return async <TState extends Record<string, unknown>>(
    aggregateId: string,
    reducer: SnapshotReducer<TState>,
    initial: TState,
    loadOptions?: Omit<LoadAggregateWithSnapshotOptions, "upcastEvent" | "entityEventVersionOf">,
  ): Promise<LoadAggregateWithSnapshotResult<TState>> => {
    const dbSource = requireDbSource(ctx, tx, `ctx.events.loadWithSnapshot("${aggregateId}")`);
    // Upcaster-aware: pass an upcastEvent callback so loadAggregateWithSnapshot
    // walks every delta through the registered chain before invoking the
    // user's (sync) reducer. Async upcasters (DB-enrichment) are awaited
    // inside loadAggregateWithSnapshot — feature authors never see legacy
    // payload shapes regardless of which load path they chose.
    const upcasters = registry.getEventUpcasters();
    const upcastCtx = { db: dbSource, tenantId: user.tenantId };
    return loadAggregateWithSnapshot<TState>(
      dbSource,
      aggregateId,
      user.tenantId,
      reducer,
      initial,
      {
        ...loadOptions,
        entityEventVersionOf: (aggregateType) => registry.getEntity(aggregateType)?.eventVersion,
        upcastEvent: (event) => upcastStoredEvent(event, upcasters, upcastCtx),
      },
    );
  };
}

// Archiving hides a stream from every reader and restoring drops the archive row, so a handler
// needs the streamArchive grant; each use lands in the escape-hatch audit, not in the stream itself.
function requireStreamArchiveGrant(
  scope: HandlerContextScope,
  verb: "archive" | "restore",
  aggregateId: string,
): EscapeHatchDeclaration {
  const hatch = escapeHatchFor(scope.handlerEscapeHatch, "streamArchive");
  if (hatch === undefined) {
    throw new AccessDeniedError({
      message:
        `ctx.events.${verb}("${aggregateId}"): rejected — declare ` +
        '`escapeHatch: { reason: "...", grants: ["streamArchive"] }` on the handler to allow archiving and restoring streams.',
    });
  }
  return hatch;
}

function requireBlindArchiveReason(aggregateId: string, reason: string | undefined): void {
  const problem =
    reason === undefined ? "state expectedVersion or blindArchiveReason" : reasonProblem(reason);
  if (problem !== undefined) {
    throw new InternalError({
      message: `ctx.events.archive("${aggregateId}") blindArchiveReason: ${problem} — pass expectedVersion (ctx.events.streamVersion read before the decision) or a blindArchiveReason when archiving is valid whatever was appended meanwhile.`,
    });
  }
}

// tryAppend keeps its inferred result: it can also report an idempotent-append conflict, which the
// public TryAppendEventResult (VersionConflict only) does not model yet; the engine-bridge cast
// in buildHandlerContext is where that gap is tolerated, as before the namespace split.
type EventsFacet = Omit<HandlerEvents, "tryAppend"> & {
  readonly tryAppend: ReturnType<typeof buildTryAppendEvent>;
};

export function buildEventStoreFacet(scope: HandlerContextScope): {
  readonly events: EventsFacet;
} {
  const { ctx, type, user, tx, registry } = scope;
  const events: EventsFacet = {
    // Strict and unsafe differ only in the payload type; both enforce the concurrency contract in
    // appendDomainEventCore.
    append: asTypedAppendEventFn(async (args: AppendEventArgs) => {
      await appendDomainEvent(ctx, args, user, tx, registry.getHandlerFeature(type));
    }),
    unsafeAppend: async (args: AppendEventArgs) => {
      await appendDomainEvent(ctx, args, user, tx, registry.getHandlerFeature(type));
    },
    tryAppend: buildTryAppendEvent(scope),
    fetchForWriting: buildFetchForWriting(scope),
    load: buildLoadAggregate(scope),
    loadByTypes: buildLoadByTypes(scope),
    archive: async (aggregateId, archiveArgs): Promise<void> => {
      const dbSource = requireDbSource(ctx, tx, `ctx.events.archive("${aggregateId}")`);
      const hatch = requireStreamArchiveGrant(scope, "archive", aggregateId);
      const currentVersion = await getStreamVersion(dbSource, aggregateId, user.tenantId);
      if (archiveArgs.expectedVersion !== undefined) {
        if (archiveArgs.expectedVersion !== currentVersion) {
          throw new VersionConflictError({
            entityId: aggregateId,
            expectedVersion: archiveArgs.expectedVersion,
            currentVersion,
          });
        }
      } else {
        requireBlindArchiveReason(aggregateId, archiveArgs.blindArchiveReason);
      }
      await archiveStreamHelper(dbSource, {
        tenantId: user.tenantId,
        aggregateId,
        aggregateType: archiveArgs.aggregateType,
        archivedBy: user.id,
        reason: archiveArgs.reason,
      });
      scope.reportEscapeHatch("stream-archive", hatch.reason, {
        id: aggregateId,
        tenantId: user.tenantId,
      });
    },
    restore: async (aggregateId: string): Promise<void> => {
      const dbSource = requireDbSource(ctx, tx, `ctx.events.restore("${aggregateId}")`);
      const hatch = requireStreamArchiveGrant(scope, "restore", aggregateId);
      await restoreStreamHelper(dbSource, user.tenantId, aggregateId);
      scope.reportEscapeHatch("stream-restore", hatch.reason, {
        id: aggregateId,
        tenantId: user.tenantId,
      });
    },
    isArchived: async (aggregateId: string): Promise<boolean> => {
      const dbSource = requireDbSource(ctx, tx, `ctx.events.isArchived("${aggregateId}")`);
      return isStreamArchived(dbSource, user.tenantId, aggregateId);
    },
    streamVersion: async (aggregateId: string): Promise<number> => {
      const dbSource = requireDbSource(ctx, tx, `ctx.events.streamVersion("${aggregateId}")`);
      return getStreamVersion(dbSource, aggregateId, user.tenantId);
    },
    snapshot: buildSnapshotAggregate(scope),
    loadWithSnapshot: buildLoadAggregateWithSnapshot(scope),
  };
  return { events };
}
