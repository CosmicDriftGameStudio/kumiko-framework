/// <reference types="temporal-polyfill/global" preserve="true" />
import type { TenantId } from "./identifiers.ts";

// Structural shape of kumiko-framework's VersionConflictError. The class
// itself cannot live here — this package must stay free of
// identity-sensitive runtime values so it can be a plain dependency.
export interface VersionConflict extends Error {
  readonly aggregateId: string;
  readonly expectedVersion: number;
}

export type EventChannel = "ui" | "api" | "mcp" | "agent";

export type EventMetadata = {
  readonly userId: string;
  readonly requestId?: string;
  // End-to-end business-operation id. Root HTTP requests get it from the
  // x-correlation-id header (default: requestId). MSP-applies inherit it
  // from the triggering event. Lets you trace "which user click caused
  // this email 3 streams later?".
  readonly correlationId?: string;
  // Stored event id that triggered this write. Null for root commands;
  // set to event.id when an MSP-apply runs ctx.appendEvent. Together with
  // correlationId forms a causation DAG across aggregate streams.
  readonly causationId?: string;
  // Opt-in second line of defense against duplicate appends when the
  // Redis-backed HTTP idempotency guard (pipeline/idempotency.ts) misses a
  // retry window (Redis unreachable, TTL race). Callers that want a hard
  // per-event uniqueness guarantee set a stable key derived from the
  // triggering request; the event-store enforces it via a tenant-scoped
  // partial unique index and throws IdempotentAppendConflictError on a
  // repeat. Unset by default — no uniqueness constraint applies.
  readonly idempotencyKey?: string;
  // Marten-conform free key/value space for app-specific metadata that
  // doesn't deserve its own EventMetadata field. Examples: A/B-test bucket,
  // feature-flag snapshot, geo-region, client SDK version. Persisted into
  // events.metadata jsonb (no schema change — it's already a free-form
  // jsonb column), survives upcasters untouched, available on every
  // StoredEvent.metadata.headers. Framework does not interpret values; the
  // app reads them when filtering/auditing. Keep values JSON-primitive
  // (string|number|boolean) so JSON serialization stays bulletproof.
  readonly headers?: Readonly<Record<string, string | number | boolean>>;
  // Feature that owned the execution scope which wrote this event, and the
  // qualified name of the handler/consumer/job inside it. Derived in
  // event-store.append() from the ambient request scope, never passed in by
  // the writer — attribution handed over can lie, attribution derived cannot.
  // Optional so rows written earlier stay readable without a backfill;
  // every new row carries both, falling back to UNATTRIBUTED_ORIGIN.
  readonly feature?: string;
  readonly handler?: string;
  // How the write entered the system, and for a personal access token the token id. Derived in
  // event-store.append() from the request scope like feature/handler; a caller-supplied value is
  // dropped. Absent means a system run (job, seed, boot write) or an older row.
  readonly channel?: EventChannel;
  readonly patId?: string;
  // Only set under an anonymous root without public-intake, so event-triggered
  // jobs keep the personal-data gate.
  readonly writeOrigin?: WriteOrigin;
};

export type WriteOrigin = {
  readonly rootHandler: string;
  readonly anonymousRoot: boolean;
  // A write or query root can declare public-intake; a stream root never does.
  readonly publicIntake: boolean;
  readonly viaJob?: string;
};

export function isPersonalDataGated(origin: WriteOrigin): boolean {
  return origin.anonymousRoot && !origin.publicIntake;
}

// Stamped when an append runs outside any attributed scope (seed scripts,
// tests, direct event-store use). A distinct value, not an omission —
// omitted would be indistinguishable from an earlier row.
export const UNATTRIBUTED_ORIGIN = "unknown";

// Generic over the payload shape. Default = Record<string, unknown> keeps
// all existing consumers backwards-compatible; annotate `StoredEvent<MyEventPayload>`
// where a typed payload read is needed.
export type StoredEvent<TPayload = Record<string, unknown>> = {
  readonly id: string;
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly tenantId: TenantId;
  readonly version: number;
  readonly type: string;
  readonly eventVersion: number;
  readonly payload: TPayload;
  readonly metadata: EventMetadata;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: string;
};
