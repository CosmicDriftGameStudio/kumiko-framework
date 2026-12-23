import type { CacheSyncBus } from "@cosmicdrift/kumiko-types/cache-sync-types";
import type { WriteOrigin } from "@cosmicdrift/kumiko-types/event-store-types";
import type { QueryContract, WriteContract } from "@cosmicdrift/kumiko-types/handler-contract";
import type {
  ActiveMembershipResult,
  DispatchWriteRef,
  JobRunnerRef,
  MemberReader,
  WriteResult,
} from "@cosmicdrift/kumiko-types/handlers";
import { runWithWriteOrigin } from "../api/request-context-scopes.ts";

import type { SseBroker } from "../api/sse-broker.ts";
import type { DbConnection } from "../db/connection.ts";
import type { buildEntityTable } from "../db/table-builder.ts";
import { TENANT_MEMBERSHIPS_QUERY } from "../engine/extension-names.ts";
import type { defineTransitions } from "../engine/state-machine.ts";
import type { EffectiveFeaturesResolver } from "../engine/tier-resolver-extension.ts";
import type { TenantId } from "../engine/types/identifiers.ts";
import type { AppContext, Registry, SessionUser } from "../engine/types/index.ts";

import { InternalError, reraiseAsKumikoError } from "../errors/index.ts";
import {
  createEscapeHatchReportWindow,
  withEscapeHatchAuditScope,
  withEscapeHatchAuditScopeStream,
} from "../observability/escape-hatch-report.ts";
import { getFallbackMeter, getFallbackTracer } from "../observability/fallback.ts";
import { registerStandardMetrics } from "../observability/standard-metrics.ts";

import { CACHE_SYNC_TOPICS, isTenantConfigSyncMessage } from "../redis/cache-sync-topics.ts";
import { INTERACTIVE_SIGN_IN_POLICY, resolveActiveMembershipFn } from "./active-membership.ts";
import { resolveAuthClaimsFn } from "./auth-claims-context.ts";
import { runBatch, unwrapSingle } from "./dispatch-batch.ts";
import type { BatchCommand, BatchResult, DispatchContext } from "./dispatch-context.ts";
import { executeQuery } from "./dispatch-query.ts";
import { executeStream, type StreamOptions } from "./dispatch-stream.ts";
import { type HandlerType, resolveType } from "./dispatcher-utils.ts";
import type { IdempotencyGuard } from "./idempotency.ts";
import type { LifecycleHooks } from "./lifecycle-pipeline.ts";
import { DEFAULT_MEMBER_READ_TIMEOUT_MS } from "./member-read-only-transaction.ts";
import { createMemberReaderFn } from "./member-reader.ts";
import { createTenantTimezoneCache } from "./tenant-timezone-cache.ts";
import { TENANT_TIMEZONE_CONFIG_KEY } from "./tenant-timezone-config-key.ts";
import { effectiveWriteOrigin, isPersonalDataGated, rootWriteOrigin } from "./write-origin.ts";

// Re-export for callers that reach for dispatcher-adjacent types (tests,
// HTTP-layer stubs) — dispatch consumes these, grouping the type-surface
// here keeps imports single-source.
export type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";

export type { BatchCommand, BatchResult } from "./dispatch-context.ts";

export type DispatcherOptions = {
  idempotency?: IdempotencyGuard;
  lifecycle?: LifecycleHooks;
  jobRunner?: JobRunnerRef;
  // Qualified name of the membership-list query handler consulted by
  // dispatcher.resolveActiveMembership. Defaults to TENANT_MEMBERSHIPS_QUERY.
  membershipQuery?: string;
  // Statement timeout (and, on the pool path, idle-in-transaction timeout) for ctx.dispatch.queryAsMember
  // reads, in whole milliseconds. Defaults to 10000.
  memberReadTimeoutMs?: number;
  // Own small pool for ctx.db.outsideTransaction / ctx.outsideTransaction. Sharing the write pool
  // deadlocks when pool-max concurrent writes each hold a tx and then wait for a second connection.
  outsideTransactionDb?: DbConnection;
  // Resolves the effective-feature set per tenant — the dispatcher uses
  // it to gate calls to handlers of disabled features (403 feature_disabled)
  // and to populate ctx.hasFeature. Absent = all features treated as
  // always-on (no feature-toggles or tier-engine feature loaded). The
  // resolver must be fast and synchronous per call; implementations cache
  // tenant-keyed sets and refresh on tier-assignment / toggle events.
  //
  // **System-context convention:** when called with SYSTEM_TENANT_ID, the
  // resolver should return the union/superset of all tier-features. Two
  // contexts call with this sentinel:
  //   1. event-dispatcher async-pass (consumers tagged with feature X
  //      should not silently skip events from a tenant where X is off —
  //      events are immutable, async work runs through).
  //   2. operator-tooling queries (e.g. feature-toggles:registered) where
  //      a SystemAdmin needs to see platform-truth, not their own
  //      tier-cut.
  // Returning a non-superset for SYSTEM_TENANT_ID will cause silent
  // event-skips and a confusing operator-UI — the framework cannot
  // enforce this contract, but the recipe-test pins the convention.
  effectiveFeatures?: EffectiveFeaturesResolver;
  // In-memory SSE broker — dispatch-stream.ts subscribes to a stream's
  // user-scoped access-invalidation channel on it. Absent in setups without
  // SSE wired up (dispatch-stream then just skips the subscription).
  sseBroker?: SseBroker;
  // Cross-process cache invalidation (tenant timezone, config-derived caches).
  // Absent/null = invalidation stays local to this process.
  cacheSync?: CacheSyncBus | null;
};

export type Dispatcher = {
  write<TPayload, TData>(
    contract: WriteContract<TPayload, TData>,
    payload: NoInfer<TPayload>,
    user: SessionUser,
    requestId?: string,
  ): Promise<WriteResult<TData>>;
  write(
    type: HandlerType,
    payload: unknown,
    user: SessionUser,
    requestId?: string,
  ): Promise<WriteResult>;
  query<TPayload, TResult>(
    contract: QueryContract<TPayload, TResult>,
    payload: NoInfer<TPayload>,
    user: SessionUser,
  ): Promise<TResult>;
  query(type: HandlerType, payload: unknown, user: SessionUser): Promise<unknown>;
  // AsyncGenerator, not Promise — gates (feature/rate-limit/access/
  // validation) fire on the consumer's first `.next()` pull, not on this
  // call, since they live inside the underlying async function*.
  stream(
    type: HandlerType,
    payload: unknown,
    user: SessionUser,
    options?: StreamOptions,
  ): AsyncGenerator<unknown>;
  command(type: HandlerType, payload: unknown, user: SessionUser): Promise<void>;
  // Atomic multi-command write: all commands run in a single DB transaction.
  // On any failure, the transaction rolls back and afterCommit hooks do NOT fire.
  // On success, afterCommit hooks of every command are fired sequentially after commit.
  //
  // requestId enables idempotent retries (for the Savable-Dispatcher): a repeated
  // batch with the same requestId returns the cached result without re-executing.
  batch(
    commands: readonly BatchCommand[],
    user: SessionUser,
    requestId?: string,
  ): Promise<BatchResult>;
  // Run every registered r.authClaims() hook against `user` and merge their
  // returns under the "<featureName>:<key>" auto-prefix. Used at login and
  // switch-tenant to populate SessionUser.claims before signing the JWT, and
  // live on every personal-access-token request (no JWT carries them there).
  // This is the single resolve implementation — ctx.resolveAuthClaims is a
  // thin pass-through so both entry points can't drift.
  // `strict` makes a failing hook throw instead of dropping its claim (token requests).
  resolveAuthClaims(
    user: SessionUser,
    options?: { readonly strict?: boolean },
  ): Promise<Record<string, unknown>>;
  // Membership check for interactive sign-in paths (login, MFA completion,
  // tenant switch) — single resolve implementation so callers can't independently drift.
  resolveActiveMembership(userId: string, tenantId: TenantId): Promise<ActiveMembershipResult>;
  // Trusted server surface, ungated like resolveActiveMembership.
  // Handler/hook ctx.dispatch.queryAsMember uses buildHandlerContext's own gated reader instead.
  createMemberReader(tenantId: TenantId): MemberReader;
};

// Kept off the public Dispatcher type: only a job may pass an inherited origin.
type DispatcherInternals = {
  writeWithOrigin: (
    type: string,
    payload: unknown,
    user: SessionUser,
    inheritedOrigin: WriteOrigin,
  ) => Promise<WriteResult>;
  queryWithOrigin: (
    type: string,
    payload: unknown,
    user: SessionUser,
    inheritedOrigin: WriteOrigin,
  ) => Promise<unknown>;
};

const dispatcherInternals = new WeakMap<Dispatcher, DispatcherInternals>();

function originAwareInternalsOrThrow(
  internals: DispatcherInternals | undefined,
  method: "write" | "queryAs",
  qn: string,
): DispatcherInternals {
  if (!internals) {
    throw new InternalError({
      message:
        `JobContext.${method}("${qn}") carries a gated origin but this dispatcher has no ` +
        "registered origin-aware internals — refusing to fall open to the ungated path.",
    });
  }
  return internals;
}

// Adapts Dispatcher's (type, payload, user) call shape to DispatchWriteRef's
// (user, qn, payload) — JobRunner.attachDispatcher needs the latter.
export function dispatcherToWriteRef(dispatcher: Dispatcher): DispatchWriteRef {
  const internals = dispatcherInternals.get(dispatcher);
  return {
    write: (user, qn, payload, inheritedOrigin) => {
      if (inheritedOrigin && isPersonalDataGated(inheritedOrigin)) {
        return originAwareInternalsOrThrow(internals, "write", qn).writeWithOrigin(
          qn,
          payload,
          user,
          inheritedOrigin,
        );
      }
      return dispatcher.write(qn, payload, user);
    },
    // guard:dup-ok query twin of write; the gate is shared via originAwareInternalsOrThrow, the return types differ
    queryAs: (user, qn, payload, inheritedOrigin) => {
      if (inheritedOrigin && isPersonalDataGated(inheritedOrigin)) {
        return originAwareInternalsOrThrow(internals, "queryAs", qn).queryWithOrigin(
          qn,
          payload,
          user,
          inheritedOrigin,
        );
      }
      return dispatcher.query(qn, payload, user);
    },
    createMemberReader: (tenantId) => dispatcher.createMemberReader(tenantId),
  };
}

export function createDispatcher(
  registry: Registry,
  context: AppContext,
  options: DispatcherOptions = {},
): Dispatcher {
  const { idempotency, lifecycle, jobRunner, effectiveFeatures, sseBroker } = options;
  const membershipQuery = options.membershipQuery ?? TENANT_MEMBERSHIPS_QUERY;
  const memberReadTimeoutMs = options.memberReadTimeoutMs ?? DEFAULT_MEMBER_READ_TIMEOUT_MS;
  if (!Number.isSafeInteger(memberReadTimeoutMs) || memberReadTimeoutMs <= 0) {
    throw new InternalError({
      message: `DispatcherOptions.memberReadTimeoutMs must be a positive integer, got ${memberReadTimeoutMs}`,
    });
  }

  // Pre-build tables and transition maps for auto-guard (avoid per-request allocation)
  const tableCache = new Map<string, ReturnType<typeof buildEntityTable>>();
  const transitionCache = new Map<string, ReturnType<typeof defineTransitions>>();
  // One per dispatcher instance (not a module-level singleton) so caches
  // never leak across separately-booted apps or test stacks.
  const tenantTimezoneCache = createTenantTimezoneCache();
  const cacheSync = options.cacheSync ?? undefined;
  cacheSync?.subscribe(CACHE_SYNC_TOPICS.tenantConfig, (message) => {
    // skip: malformed message from another process
    if (!isTenantConfigSyncMessage(message)) return;
    // skip: a different config key, the timezone cache is unaffected
    if (message.key !== undefined && message.key !== TENANT_TIMEZONE_CONFIG_KEY) return;
    if ("scope" in message) tenantTimezoneCache.clear();
    else tenantTimezoneCache.invalidate(message.tenantId);
  });
  cacheSync?.onResync(() => tenantTimezoneCache.clear());
  const escapeHatchReportWindow = createEscapeHatchReportWindow();

  const dispatcherTracer = context.tracer ?? getFallbackTracer();
  const dispatcherMeter = context.meter ?? getFallbackMeter();
  // Ensure standard metrics exist on whatever meter we ended up with.
  // Idempotent: buildServer may have registered them already.
  registerStandardMetrics(dispatcherMeter);

  const ctx: DispatchContext = {
    registry,
    appContext: context,
    idempotency,
    lifecycle,
    jobRunner,
    effectiveFeatures,
    sseBroker,
    tableCache,
    transitionCache,
    tenantTimezoneCache,
    cacheSync,
    escapeHatchReportWindow,
    tracer: dispatcherTracer,
    meter: dispatcherMeter,
    membershipQuery,
    memberReadTimeoutMs,
    outsideTransactionDb: options.outsideTransactionDb,
  };

  function write<TPayload, TData>(
    contract: WriteContract<TPayload, TData>,
    payload: NoInfer<TPayload>,
    user: SessionUser,
    requestId?: string,
  ): Promise<WriteResult<TData>>;
  function write(
    type: HandlerType,
    payload: unknown,
    user: SessionUser,
    requestId?: string,
  ): Promise<WriteResult>;
  async function write(
    typeOrRef: HandlerType,
    payload: unknown,
    user: SessionUser,
    requestId?: string,
  ): Promise<WriteResult> {
    const type = resolveType(typeOrRef);
    // Idempotency handled inside runBatch (caches BatchResult under requestId).
    const batchResult = await withEscapeHatchAuditScope(() =>
      runBatch(ctx, [{ type, payload }], user, requestId),
    );
    return unwrapSingle(batchResult);
  }

  function query<TPayload, TResult>(
    contract: QueryContract<TPayload, TResult>,
    payload: NoInfer<TPayload>,
    user: SessionUser,
  ): Promise<TResult>;
  function query(type: HandlerType, payload: unknown, user: SessionUser): Promise<unknown>;
  function query(typeOrRef: HandlerType, payload: unknown, user: SessionUser): Promise<unknown> {
    const type = resolveType(typeOrRef);
    const origin = rootWriteOrigin(registry, type, user);
    return withEscapeHatchAuditScope(() =>
      runWithWriteOrigin(origin, () => executeQuery(ctx, type, payload, user, origin)),
    );
  }

  const dispatcher: Dispatcher = {
    write,

    batch: (commands, user, requestId?) =>
      withEscapeHatchAuditScope(() => runBatch(ctx, commands, user, requestId)),

    query,

    stream: (typeOrRef, payload, user, options) => {
      const type = resolveType(typeOrRef);
      const origin = rootWriteOrigin(registry, type, user);
      return withEscapeHatchAuditScopeStream(() =>
        executeStream(ctx, type, payload, user, origin, options),
      );
    },

    async command(typeOrRef, payload, user) {
      const type = resolveType(typeOrRef);
      const batchResult = await withEscapeHatchAuditScope(() =>
        runBatch(ctx, [{ type, payload }], user),
      );
      const result = unwrapSingle(batchResult);

      if (!result.isSuccess) {
        throw reraiseAsKumikoError(result.error);
      }
    },

    resolveAuthClaims: (user, options) =>
      resolveAuthClaimsFn(ctx, user, undefined, options?.strict),

    resolveActiveMembership: (userId, tenantId) =>
      resolveActiveMembershipFn(ctx, userId, tenantId, INTERACTIVE_SIGN_IN_POLICY),

    createMemberReader: (tenantId) => createMemberReaderFn(ctx, tenantId),
  };

  dispatcherInternals.set(dispatcher, {
    writeWithOrigin: async (type, payload, user, inheritedOrigin) => {
      const batchResult = await withEscapeHatchAuditScope(() =>
        runBatch(ctx, [{ type, payload }], user, undefined, inheritedOrigin),
      );
      return unwrapSingle(batchResult);
    },
    queryWithOrigin: (type, payload, user, inheritedOrigin) => {
      const origin = effectiveWriteOrigin(rootWriteOrigin(registry, type, user), inheritedOrigin);
      return withEscapeHatchAuditScope(() =>
        runWithWriteOrigin(origin, () => executeQuery(ctx, type, payload, user, origin)),
      );
    },
  });

  return dispatcher;
}
