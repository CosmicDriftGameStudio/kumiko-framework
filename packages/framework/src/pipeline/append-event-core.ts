import type { AppendEventArgs } from "@cosmicdrift/kumiko-types/handlers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { requestContext } from "../api/request-context.ts";
import { SYSTEM_EVENT_PREFIX } from "../crypto/system-event-pii.ts";
import type { DbRunner } from "../db/connection.ts";
import { reasonProblem } from "../engine/escape-hatch-reason.ts";
import { qnScope, toKebab } from "../engine/qualified-name.ts";
import type { Registry, TenantId } from "../engine/types/index.ts";

import { InternalError, validationErrorFromZod } from "../errors/index.ts";
import { isStreamArchived } from "../event-store/archive.ts";
import { ArchivedStreamError } from "../event-store/errors.ts";
import { append, getStreamVersion, type StoredEvent } from "../event-store/event-store.ts";
import { inEventStreamScope } from "../event-store/stream-scope.ts";
import { runProjectionsForEvent } from "./projections-runner.ts";

// Shared append-pipeline: Schema-validate → archive-guard → stream-version →
// append → inline-projections. One implementation for both
// `dispatcher.appendDomainEvent` (write-handler `ctx.events.append`) and
// `multi-stream-apply-context.appendEvent` (MSP-apply-side). Both call-sites
// differ only in where `userId` comes from (SessionUser vs. triggering event
// metadata) — everything after that is identical.
export type AppendDomainEventCoreDeps = {
  readonly registry: Registry;
  readonly db: DbRunner;
  readonly tenantId: TenantId;
  // stringified user id — executor and dispatcher differ in their SessionUser
  // typing, so we normalise at the boundary.
  readonly userId: string;
  // Label for the "event not registered" error message so the failure points
  // at the caller (e.g. "ctx.events.append" vs. "MSP-apply ctx.appendEvent").
  readonly callSiteLabel: string;
  // Feature that issued the append — used to enforce cross-feature ownership:
  // events are owned by the feature that r.defineEvent'd them. When provided,
  // appendDomainEventCore rejects any args.type whose feature-prefix does not
  // match this caller. Omit for internal framework calls that legitimately
  // cross features.
  readonly callerFeature?: string;
};

function requirePayloadObject(payload: unknown, eventType: string): Record<string, unknown> {
  if (!isPlainObject(payload)) {
    throw new InternalError({
      message: `appendEvent("${eventType}"): payload must be an object, got ${Array.isArray(payload) ? "array" : typeof payload}`,
    });
  }
  return payload;
}

// The archive row carries the stream's tenant_id, so it is only visible in that tenant's scope; the caller's
// scope differs for cross-tenant projections, which write in their target tenant's scope.
function isArchivedInStreamScope(
  db: DbRunner,
  tenantId: TenantId,
  aggregateId: string,
): Promise<boolean> {
  return inEventStreamScope(tenantId, () => isStreamArchived(db, tenantId, aggregateId));
}

async function resolveExpectedVersion(
  deps: AppendDomainEventCoreDeps,
  args: AppendEventArgs,
): Promise<number> {
  const label = `${deps.callSiteLabel}("${args.type}")`;
  if (args.expectedVersion !== undefined) {
    if (!Number.isInteger(args.expectedVersion) || args.expectedVersion < 0) {
      throw new InternalError({
        message: `${label} — expectedVersion must be a non-negative integer, got ${args.expectedVersion}.`,
      });
    }
    return args.expectedVersion;
  }
  if (args.blindAppendReason !== undefined) {
    const problem = reasonProblem(args.blindAppendReason);
    if (problem !== undefined) {
      throw new InternalError({ message: `${label} blindAppendReason: ${problem}` });
    }
    return getStreamVersion(deps.db, args.aggregateId, deps.tenantId);
  }
  throw new InternalError({
    message: `${label} — state the concurrency expectation: pass expectedVersion (read ctx.events.streamVersion before reading state, 0 for a new stream) or blindAppendReason when the event is valid whatever was appended meanwhile.`,
  });
}

export async function appendDomainEventCore(
  deps: AppendDomainEventCoreDeps,
  args: AppendEventArgs,
): Promise<StoredEvent> {
  const isSystemEvent = args.type.startsWith(SYSTEM_EVENT_PREFIX);
  // System events skip the registration, ownership and schema checks below, so a feature caller
  // could forge e.g. aggregate.transferred; framework paths append them without a callerFeature.
  if (isSystemEvent && deps.callerFeature) {
    throw new InternalError({
      message: `${deps.callSiteLabel}("${args.type}") — the "${SYSTEM_EVENT_PREFIX}" namespace is framework-internal; feature "${toKebab(deps.callerFeature)}" cannot append it.`,
    });
  }
  const eventDef = deps.registry.getEvent(args.type);
  if (!eventDef && !isSystemEvent) {
    throw new InternalError({
      message: `${deps.callSiteLabel}("${args.type}") — event not registered. Call r.defineEvent(shortName, schema) in a feature; appendEvent expects the qualified name returned by defineEvent (e.g. "<feature>:event:<short>").`,
    });
  }
  // Cross-feature ownership: features don't get to emit each other's events.
  // Silent cross-feature writes would make event-store semantics fragile —
  // a rename or schema-evolution in feature A could break an unrelated
  // handler in feature B. The contract is: if you want feature A's state to
  // react to feature B, wire an r.multiStreamProjection in A against B's
  // events and let A emit its OWN follow-up on A's stream.
  //
  // Feature names are registered case-preserving (pubsubOrders) but qualified
  // into kebab-case for the event/handler names (pubsub-orders:event:…) — so
  // we compare the kebab form on both sides.
  if (deps.callerFeature && !isSystemEvent) {
    const owner = qnScope(args.type);
    const callerKebab = toKebab(deps.callerFeature);
    if (owner && owner !== callerKebab) {
      throw new InternalError({
        message: `${deps.callSiteLabel}("${args.type}") — event belongs to feature "${owner}" but the caller runs in feature "${callerKebab}". Events are owned by the feature that defines them. Either move r.defineEvent into "${callerKebab}", or react via r.multiStreamProjection and emit a follow-up event you own.`,
      });
    }
  }
  // System events skip schema validation even when registered (workflow
  // events are, so projections can apply them): payload shape is owned by the
  // framework step that emits + the bundled MSP that consumes, and stored
  // streams keep legacy shapes. Parsing would also strip unknown keys.
  let validatedPayload: Record<string, unknown>;
  if (eventDef && !isSystemEvent) {
    const parsed = eventDef.schema.safeParse(args.payload ?? {});
    if (!parsed.success) throw validationErrorFromZod(parsed.error);
    validatedPayload = requirePayloadObject(parsed.data, args.type);
  } else {
    validatedPayload = requirePayloadObject(args.payload ?? {}, args.type);
  }

  // Archive guard: block writes on archived streams. Without this an append
  // would produce an "invisible" row that loadAggregate filters out by default
  // — silent data loss from the caller's POV.
  if (await isArchivedInStreamScope(deps.db, deps.tenantId, args.aggregateId)) {
    throw new ArchivedStreamError(deps.tenantId, args.aggregateId);
  }

  // A caller-pinned version must reach append() so a write landing between the caller's read and
  // this append conflicts instead of being re-read; a blind append reads the stream version here.
  const expectedVersion = await resolveExpectedVersion(deps, args);

  const reqCtx = requestContext.get();
  // metadata.requestId is a plain trace marker — no uniqueness constraint,
  // every event of the request carries it. HTTP-level idempotency runs in
  // pipeline/idempotency.ts (Redis-backed cached-response replay) BEFORE
  // the command executes, so retries never reach this code path twice for
  // the same request.
  const stored = await append(deps.db, {
    aggregateId: args.aggregateId,
    aggregateType: args.aggregateType,
    tenantId: deps.tenantId,
    expectedVersion,
    type: args.type,
    eventVersion: eventDef?.version ?? 1,
    payload: validatedPayload,
    metadata: {
      userId: deps.userId,
      ...(reqCtx?.requestId ? { requestId: reqCtx.requestId } : {}),
      ...(reqCtx?.correlationId ? { correlationId: reqCtx.correlationId } : {}),
      ...(reqCtx?.causationId ? { causationId: reqCtx.causationId } : {}),
      ...(args.headers ? { headers: args.headers } : {}),
    },
  });

  // An archive committing after this probe still hides the event: archiving takes no per-stream lock by design.
  if (await isArchivedInStreamScope(deps.db, deps.tenantId, args.aggregateId)) {
    throw new ArchivedStreamError(deps.tenantId, args.aggregateId);
  }

  // Inline projections fire in the same tx — a throw rolls everything back
  // together. Same semantics regardless of which call-site triggered the
  // append (write-handler ctx.events.append vs. MSP-apply ctx.appendEvent).
  await runProjectionsForEvent(stored, deps.registry, deps.db);

  return stored;
}
