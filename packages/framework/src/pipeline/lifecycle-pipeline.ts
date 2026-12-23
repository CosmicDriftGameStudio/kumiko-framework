import type {
  DeleteContext,
  HookPhase,
  PostDeleteBatchHookFn,
  PostDeleteHookFn,
  PostSaveBatchHookFn,
  PostSaveHookFn,
  PreDeleteHookFn,
  PreSaveHookFn,
  SaveContext,
} from "@cosmicdrift/kumiko-types/hooks";
import type { Tracer } from "@cosmicdrift/kumiko-types/observability";
import type { DbRow } from "../db/connection.ts";
import { HookPhases } from "../engine/hook-helpers.ts";
import type { HandlerContext, Registry } from "../engine/types/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";

import { applyCascadeDelete } from "./cascade-handler.ts";
import type { EventDedup } from "./event-dedup.ts";

// Without a wired resolver this is undefined, which the registry's hook getters read as
// "all features on".
function currentEffectiveFeatures(context: HandlerContext): ReadonlySet<string> | undefined {
  return context.services.effectiveFeatures?.(context.user.tenantId);
}

export type SystemHookDef<TFn> = {
  readonly name: string;
  readonly priority: number;
  readonly fn: TFn;
  // Default: afterCommit (same as user-registered hooks).
  // Set to "inTransaction" for DB-based side-effects (e.g. audit rows)
  // that must roll back with the transaction.
  readonly phase?: HookPhase;
};

export type SystemHooks = {
  readonly preSave?: readonly SystemHookDef<PreSaveHookFn>[];
  readonly postSave?: readonly SystemHookDef<PostSaveHookFn>[];
  // Runs once per dispatcher batch, after every per-save postSave hook and
  // after flushAfterCommit — for adapters that amortise work over the whole
  // batch (search indexBatch, bulk webhook fanout).
  readonly postSaveBatch?: readonly SystemHookDef<PostSaveBatchHookFn>[];
  readonly preDelete?: readonly SystemHookDef<PreDeleteHookFn>[];
  readonly postDelete?: readonly SystemHookDef<PostDeleteHookFn>[];
  readonly postDeleteBatch?: readonly SystemHookDef<PostDeleteBatchHookFn>[];
};

export type LifecycleHooks = {
  runPreSave(
    handlerName: string,
    changes: Record<string, unknown>,
    previous: Readonly<Record<string, unknown>>,
    isNew: boolean,
    context: HandlerContext,
  ): Promise<Record<string, unknown>>;

  // Phase-aware: pass "inTransaction" to run only in-tx hooks during a batch
  // transaction, then "afterCommit" after the transaction commits.
  // Omitting phase runs all hooks (used by legacy call sites — to be removed).
  runPostSave(
    handlerName: string,
    result: SaveContext,
    context: HandlerContext,
    phase?: HookPhase,
    source?: HookSource,
  ): Promise<void>;

  // Returns every child the onDelete cascade deleted, across all levels.
  runPreDelete(
    handlerName: string,
    payload: DeleteContext,
    context: HandlerContext,
    source?: HookSource,
  ): Promise<readonly DeleteContext[]>;

  // Entity postDelete hooks only: cascaded children have no handler of their own.
  runEntityPostDelete(
    payload: DeleteContext,
    context: HandlerContext,
    phase: HookPhase,
  ): Promise<void>;

  runPostDelete(
    handlerName: string,
    payload: DeleteContext,
    context: HandlerContext,
    phase?: HookPhase,
    source?: HookSource,
  ): Promise<void>;

  // Fire the batch-level system hooks once per dispatcher batch, after all
  // per-save hooks and the afterCommit flush. Errors are collected + logged,
  // never rethrown — the writes are already committed.
  runPostSaveBatch(results: readonly SaveContext[], context: HandlerContext): Promise<void>;
  runPostDeleteBatch(payloads: readonly DeleteContext[], context: HandlerContext): Promise<void>;
  hasBatchHooks(): boolean;
};

/** "handler": without the hooks of the entity and the system, which ran for this result already. */
export type HookSource = "all" | "handler";

export type LifecycleOptions = {
  eventDedup?: EventDedup;
};

type LifecycleScope = {
  readonly registry: Registry;
  readonly systemHooks: SystemHooks;
  readonly eventDedup: EventDedup | undefined;
};

type HookSetOptions<TPayload> = {
  handlerName: string;
  payload: TPayload;
  context: HandlerContext;
  entityName: string | undefined;
  getHandlerHooks: (name: string) => readonly ((p: TPayload, c: HandlerContext) => Promise<void>)[];
  getEntityHooks: (name: string) => readonly ((p: TPayload, c: HandlerContext) => Promise<void>)[];
  systemHookDefs:
    | readonly SystemHookDef<(p: TPayload, c: HandlerContext) => Promise<void>>[]
    | undefined;
  phaseLabel: string;
  hookPhase: HookPhase;
  source: HookSource;
};

type HookRun = {
  readonly errorName: string;
  readonly spanAttributes: Readonly<Record<string, string>>;
  readonly invoke: () => Promise<void>;
};

type HookGroup = {
  readonly tracer: Tracer;
  readonly baseAttrs: Readonly<Record<string, string>>;
  readonly throwOnError: boolean;
  readonly errors: Array<{ name: string; error: unknown }>;
};

export function createLifecycleHooks(
  registry: Registry,
  systemHooks: SystemHooks = {},
  options: LifecycleOptions = {},
): LifecycleHooks {
  const { eventDedup } = options;
  const scope: LifecycleScope = { registry, systemHooks, eventDedup };

  return {
    async runPreSave(handlerName, changes, previous, isNew, context) {
      let currentChanges = changes;
      const hookContext = { ...context, previous, isNew };
      const eff = currentEffectiveFeatures(context);

      for (const hook of registry.getPreSaveHooks(handlerName, eff)) {
        currentChanges = await hook(currentChanges, hookContext);
      }

      for (const sysHook of sortByPriority(systemHooks.preSave ?? [])) {
        currentChanges = await sysHook.fn(currentChanges, hookContext);
      }

      return currentChanges;
    },

    async runPostSave(
      handlerName,
      result,
      context,
      phase = HookPhases.afterCommit,
      source = "all",
    ) {
      const eff = currentEffectiveFeatures(context);
      await runHookSet(scope, {
        handlerName,
        payload: result,
        context,
        entityName: result.entityName,
        getHandlerHooks: (n) => registry.getPostSaveHooks(n, phase, eff),
        getEntityHooks: (n) => registry.getEntityPostSaveHooks(n, phase, eff),
        systemHookDefs: systemHooks.postSave,
        phaseLabel: `postSave:${phase}`,
        hookPhase: phase,
        source,
      });
    },

    runPreDelete(handlerName, payload, context, source = "all") {
      return runPreDeleteHooks(scope, handlerName, payload, context, source);
    },

    runEntityPostDelete(payload, context, phase) {
      return runEntityPostDeleteHooks(scope, payload, context, phase);
    },

    async runPostDelete(
      handlerName,
      payload,
      context,
      phase = HookPhases.afterCommit,
      source = "all",
    ) {
      const eff = currentEffectiveFeatures(context);
      await runHookSet(scope, {
        handlerName,
        payload,
        context,
        entityName: payload.entityName,
        getHandlerHooks: (n) => registry.getPostDeleteHooks(n, phase, eff),
        getEntityHooks: (n) => registry.getEntityPostDeleteHooks(n, phase, eff),
        systemHookDefs: systemHooks.postDelete,
        phaseLabel: `postDelete:${phase}`,
        hookPhase: phase,
        source,
      });
    },

    hasBatchHooks() {
      return (
        (systemHooks.postSaveBatch?.length ?? 0) + (systemHooks.postDeleteBatch?.length ?? 0) > 0
      );
    },

    async runPostSaveBatch(results, context) {
      await runBatchHooks({
        hooks: systemHooks.postSaveBatch,
        payload: results,
        context,
        phaseLabel: "postSaveBatch",
      });
    },

    async runPostDeleteBatch(payloads, context) {
      await runBatchHooks({
        hooks: systemHooks.postDeleteBatch,
        payload: payloads,
        context,
        phaseLabel: "postDeleteBatch",
      });
    },
  };
}

function sortByPriority<T extends { priority: number }>(hooks: readonly T[]): T[] {
  return [...hooks].sort((a, b) => a.priority - b.priority);
}

// Shared hook execution: runs handler hooks → entity hooks → system hooks.
//
// Error handling depends on hookPhase:
//   - inTransaction: errors THROW (roll back transaction)
//   - afterCommit: errors are collected + logged (best-effort)
async function runHookSet<TPayload>(
  scope: LifecycleScope,
  opts: HookSetOptions<TPayload>,
): Promise<void> {
  // skip: these hooks already ran for this write
  if (await isAlreadyProcessed(scope.eventDedup, opts)) return;

  const { handlerName, payload, context, hookPhase } = opts;
  const group: HookGroup = {
    tracer: context.obs.tracer,
    baseAttrs: {
      "kumiko.hook_type": opts.phaseLabel,
      "kumiko.hook_phase": hookPhase,
      "kumiko.handler": handlerName,
    },
    throwOnError: hookPhase === HookPhases.inTransaction,
    errors: [],
  };

  await runSequentially(
    group,
    opts.getHandlerHooks(handlerName).map((hook) => ({
      errorName: `handler:${handlerName}`,
      spanAttributes: { "kumiko.hook_source": "handler" },
      invoke: () => hook(payload, context),
    })),
  );

  if (opts.source === "all") await runEntityAndSystemHooks(group, opts);

  if (group.errors.length > 0) {
    const logError = createFallbackLogger("lifecycle", context.obs.log);
    const msg = `${opts.phaseLabel} errors for ${handlerName}`;
    logError.error(msg, { details: group.errors.map((e) => `${e.name}: ${e.error}`) });
  }
}

async function runEntityAndSystemHooks<TPayload>(
  group: HookGroup,
  opts: HookSetOptions<TPayload>,
): Promise<void> {
  const { payload, context, entityName, hookPhase } = opts;
  // afterCommit side-effects are independent of each other; in-transaction hooks share
  // ctx.db, and each write must be observable to the next hook.
  const runByPhase = hookPhase === HookPhases.afterCommit ? runInParallel : runSequentially;

  if (entityName) {
    await runByPhase(
      group,
      opts.getEntityHooks(entityName).map((hook) => ({
        errorName: `entity:${entityName}`,
        spanAttributes: { "kumiko.hook_source": "entity", "kumiko.entity": entityName },
        invoke: () => hook(payload, context),
      })),
    );
  }

  if (opts.systemHookDefs) {
    const applicable = sortByPriority(opts.systemHookDefs).filter(
      (h) => (h.phase ?? HookPhases.afterCommit) === hookPhase,
    );
    await runByPhase(
      group,
      applicable.map((h) => ({
        errorName: h.name,
        spanAttributes: { "kumiko.hook_source": "system", "kumiko.hook_name": h.name },
        invoke: () => h.fn(payload, context),
      })),
    );
  }
}

// Dedup applies to afterCommit only: the key must not be consumed if the transaction later
// rolls back, and in-tx hooks run once per commit anyway.
//
// Claiming the key before the hooks run makes them "at-most-once": after a crash mid-run the
// retry skips the rest, because a missed hook (search index, SSE, audit) is preferable to a
// duplicate notification. Features that need at-least-once use ctx.events.append +
// r.multiStreamProjection, which the event-dispatcher retries until the consumer advances.
async function isAlreadyProcessed<TPayload>(
  eventDedup: EventDedup | undefined,
  { hookPhase, handlerName, payload, context, phaseLabel }: HookSetOptions<TPayload>,
): Promise<boolean> {
  if (!eventDedup || hookPhase !== HookPhases.afterCommit) return false;
  const eventId = buildEventId(handlerName, payload, phaseLabel);
  if (!eventId) {
    // CrudExecutor always returns an id, so this exposes a handler that emits a
    // non-standard LifecycleResult and thereby bypasses dedup.
    context.obs.log.warn(
      `${phaseLabel}: ${handlerName} has no dedup id (payload missing \`id\`) — hook may run multiple times on retry`,
    );
    return false;
  }
  if (await eventDedup.tryAcquire(eventId)) return false;
  context.obs.log.debug(
    `${phaseLabel}: skipping ${handlerName} — event ${eventId} already processed (dedup)`,
  );
  return true;
}

function runInSpan(group: HookGroup, run: HookRun): Promise<void> {
  return group.tracer.withSpan(
    "kumiko.pipeline.hook",
    { attributes: { ...group.baseAttrs, ...run.spanAttributes } },
    run.invoke,
  );
}

async function runSequentially(group: HookGroup, runs: readonly HookRun[]): Promise<void> {
  for (const run of runs) {
    try {
      await runInSpan(group, run);
    } catch (e) {
      if (group.throwOnError) throw e;
      group.errors.push({ name: run.errorName, error: e });
    }
  }
}

async function runInParallel(group: HookGroup, runs: readonly HookRun[]): Promise<void> {
  const outcomes = await Promise.allSettled(runs.map((run) => runInSpan(group, run)));
  for (const [i, outcome] of outcomes.entries()) {
    const run = runs[i];
    if (outcome.status === "rejected" && run) {
      group.errors.push({ name: run.errorName, error: outcome.reason });
    }
  }
}

async function runEntityPostDeleteHooks(
  scope: LifecycleScope,
  payload: DeleteContext,
  context: HandlerContext,
  phase: HookPhase,
): Promise<void> {
  const { registry } = scope;
  const eff = currentEffectiveFeatures(context);
  await runHookSet(scope, {
    handlerName: `cascade:${payload.entityName}`,
    payload,
    context,
    entityName: payload.entityName,
    getHandlerHooks: () => [],
    getEntityHooks: (n) => registry.getEntityPostDeleteHooks(n, phase, eff),
    systemHookDefs: undefined,
    phaseLabel: `postDelete:${phase}`,
    hookPhase: phase,
    source: "all",
  });
}

async function runPreDeleteHooks(
  scope: LifecycleScope,
  handlerName: string,
  payload: DeleteContext,
  context: HandlerContext,
  source: HookSource,
): Promise<readonly DeleteContext[]> {
  const { registry, systemHooks } = scope;
  // preDelete hooks check invariants before the delete: they run in-transaction and throw.
  const eff = currentEffectiveFeatures(context);
  for (const hook of registry.getPreDeleteHooks(handlerName, HookPhases.inTransaction, eff)) {
    await hook(payload, context);
  }

  // skip: the delete ran these and cascaded already
  if (source === "handler") return [];

  const runEntityPreDelete = async (entityName: string, target: DeleteContext): Promise<void> => {
    const hooks = registry.getEntityPreDeleteHooks(entityName, HookPhases.inTransaction, eff);
    for (const hook of hooks) await hook(target, context);
  };

  const cascaded: DeleteContext[] = [];
  if (payload.entityName) {
    // The parent's own preDelete hooks run first so its veto wins before any child is touched.
    await runEntityPreDelete(payload.entityName, payload);

    const onChildDeleted = async (child: DeleteContext): Promise<void> => {
      if (child.entityName) await runEntityPreDelete(child.entityName, child);
      await applyCascadeDelete(registry, child, context, onChildDeleted);
      await runEntityPostDeleteHooks(scope, child, context, HookPhases.inTransaction);
      cascaded.push(child);
    };
    await applyCascadeDelete(registry, payload, context, onChildDeleted);
  }

  const inTransactionSystemHooks = sortByPriority(systemHooks.preDelete ?? []).filter(
    (h) => (h.phase ?? HookPhases.inTransaction) === HookPhases.inTransaction,
  );
  for (const sysHook of inTransactionSystemHooks) {
    await sysHook.fn(payload, context);
  }
  return cascaded;
}

// Runs batch hooks in parallel. Errors are logged but never rethrown —
// batch hooks fire after commit, so there's nothing to roll back.
async function runBatchHooks<TPayload>(opts: {
  hooks: readonly SystemHookDef<(p: TPayload, c: HandlerContext) => Promise<void>>[] | undefined;
  payload: TPayload;
  context: HandlerContext;
  phaseLabel: string;
}): Promise<void> {
  // skip: no batch hooks registered for this phase
  if (!opts.hooks || opts.hooks.length === 0) return;
  const tracer = opts.context.obs.tracer;
  const baseAttrs = { "kumiko.hook_type": opts.phaseLabel };

  const hooks = sortByPriority(opts.hooks);
  const outcomes = await Promise.allSettled(
    hooks.map((sysHook) =>
      tracer.withSpan(
        "kumiko.pipeline.hook",
        {
          attributes: {
            ...baseAttrs,
            "kumiko.hook_source": "system",
            "kumiko.hook_name": sysHook.name,
          },
        },
        () => sysHook.fn(opts.payload, opts.context),
      ),
    ),
  );

  const failures = outcomes.flatMap((outcome, i) =>
    outcome.status === "rejected" ? [`${hooks[i]?.name ?? "unknown"}: ${outcome.reason}`] : [],
  );
  // skip: all batch hooks succeeded, nothing to log
  if (failures.length === 0) return;

  const logError = createFallbackLogger("lifecycle", opts.context.obs.log);
  logError.error(`${opts.phaseLabel} errors`, { details: failures });
}

// Build a unique eventId from handler + entity identity + version + phase.
// version makes it unique per write (incremented on every update).
// Exported for unit tests — the warn-log path (null return) is otherwise
// unreachable through the normal LifecycleResult flow.
export function buildEventId(handlerName: string, payload: unknown, phase: string): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as DbRow;
  // Aggregate IDs are UUIDs (string) in this framework; legacy int-ids round-
  // trip cleanly through String(). Anything else (undefined, null, object)
  // means the payload doesn't carry a dedup-able identity. Also treat id=0
  // and id="" as absent: serial PKs start at 1 and an empty string is never
  // a valid aggregate id — safer to skip dedup than to collide on a sentinel.
  const rawId = p["id"];
  if (typeof rawId !== "string" && typeof rawId !== "number") return null;
  if (rawId === 0 || rawId === "") return null;
  const data = p["data"] as Record<string, unknown> | undefined; // @cast-boundary engine-payload
  const version = data?.["version"] as number | undefined; // @cast-boundary engine-payload
  return `${handlerName}:${rawId}:${version ?? 0}:${phase}`;
}
