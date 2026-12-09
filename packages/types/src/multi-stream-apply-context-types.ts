/// <reference types="temporal-polyfill/global" preserve="true" />
import type { DerivativesContext } from "./derivatives-types.ts";
import type { StoredEvent } from "./event-store-types.ts";
import type { KumikoEventTypeMap } from "./event-type-map.ts";
import type { Registry } from "./feature.ts";
import type { FileContext } from "./file-handle-types.ts";
import type { AppendEventFn, UnsafeAppendEventFn } from "./handlers.ts";
import type { SearchAdapter } from "./search-adapter.ts";
import type { SecretsContext } from "./secrets-types.ts";

// Minimal, read+write surface handed to a MultiStreamProjection's apply()
// when it needs to produce follow-up events (saga / process-manager
// pattern). Keeps the MSP feature-decoupled: applies don't reach into
// handler-bridge (no query/write/writeAs), they just read the aggregate
// stream and append new events — Marten's session scope for projections.
//
// TMap propagates the strict event-type-map (see HandlerContext). Default
// matches the global KumikoEventTypeMap; runtime-pluggable callers route
// through unsafeAppendEvent.
export type MultiStreamApplyContext<TMap extends object = KumikoEventTypeMap> = {
  // Append a domain event onto an aggregate stream in the CURRENT tx.
  // Schema-validated, archive-guarded, stream-version derived. Metadata
  // inherits from the triggering event (correlationId) + requestContext
  // (causationId is already set to the triggering event.id by the
  // dispatcher wrap). Strict against KumikoEventTypeMap — same contract
  // as HandlerContext.appendEvent (compile-time-validated payload).
  readonly appendEvent: AppendEventFn<TMap>;
  // Runtime-pluggable events without compile-time augmentation: same checks, untyped payload
  // (`payload: unknown`). The concurrency expectation (expectedVersion or blindAppendReason)
  // comes from AppendConcurrency; a concurrent append then throws VersionConflictError.
  readonly unsafeAppendEvent: (args: Parameters<UnsafeAppendEventFn>[0]) => Promise<void>;
  // Read an aggregate stream — useful when a saga needs to inspect the
  // current state of a different aggregate before deciding what to emit.
  readonly loadAggregate: (
    aggregateId: string,
    options?: { readonly asOf?: Temporal.Instant },
  ) => Promise<readonly StoredEvent[]>;
  // The app registry — same instance HandlerContext/JobContext expose. Lets
  // an apply resolve extension-point usages (registry.getExtensionUsages),
  // e.g. a provider-routed MSP picking a handler by payload discriminant.
  readonly registry: Registry;
  // Binary storage handle factory, mirrors AppContext.files. Present when
  // the app booted with `files.storageProvider`; undefined otherwise.
  // Post-processing MSPs (resize, EXIF-strip, virus-scan) read bytes via
  // `ctx.services.files.ref(payload.storageKey).read()` and write derivates via
  // `.derive(variantSuffix("thumb", spec)).write(...)` — binaries never ride through events.
  readonly files?: FileContext;
  // Derive-on-first-use variants, mirrors AppContext.derivatives. Present
  // exactly when `files` is — same file-foundation-provider precondition.
  readonly derivatives?: DerivativesContext;
  // Tenant-scoped secret reads for side-effect MSPs, audited via the read's own auditCtx.
  // Present when the app booted with the secrets feature; undefined otherwise.
  readonly secrets?: SecretsContext;
  // The search index adapter of the app; undefined without one. Lets an apply remove documents
  // that outlive their source rows (erased subjects).
  readonly searchAdapter?: SearchAdapter;
  // Enqueue a job. Present when the app has a job runner; undefined otherwise.
  // Enqueue only, and an MSP apply is redelivered at-least-once: pass a stable
  // `jobId` so a redelivery does not enqueue a second run.
  readonly jobs?: {
    dispatch(
      jobName: string,
      payload: Record<string, unknown>,
      options?: { readonly jobId?: string },
    ): Promise<void>;
  };
};
