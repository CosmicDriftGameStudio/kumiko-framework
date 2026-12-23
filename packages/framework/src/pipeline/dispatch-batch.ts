import type { WriteOrigin } from "@cosmicdrift/kumiko-types/event-store-types";
import type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import type { DeleteContext, SaveContext } from "@cosmicdrift/kumiko-types/hooks";
import { requestContext } from "../api/request-context.ts";
import { runWithWriteOrigin } from "../api/request-context-scopes.ts";

import { transaction } from "../db/query.ts";
import type { SessionUser } from "../engine/types/index.ts";

import {
  InternalError,
  UnprocessableError,
  type WriteErrorInfo,
  writeFailure,
} from "../errors/index.ts";
import { toWriteErrorInfo } from "../errors/write-error-info.ts";

import { createFallbackLogger } from "../logging/utils.ts";
import { parseJsonSafe } from "../utils/safe-json.ts";
import { flushAfterRollback } from "./after-rollback-sink.ts";
import type { BatchCommand, BatchResult, DispatchContext } from "./dispatch-context.ts";
import { resolveAppPoolDb } from "./dispatch-context-helpers.ts";
import { executeNestedWrite } from "./dispatch-nested-write.ts";
import { runInDispatchScope } from "./dispatch-scope.ts";
import { executeWrite } from "./dispatch-write.ts";
import {
  type AfterCommitHook,
  BatchRollback,
  isLifecycleResult,
  wrapToKumiko,
} from "./dispatcher-utils.ts";
import { buildHandlerContext } from "./handler-context.ts";
import {
  type PreTransactionReservations,
  reserveBeforeTransaction,
  runAsCommand,
} from "./pre-transaction-reservations.ts";
import { effectiveWriteOrigin, isPersonalDataGated, rootWriteOrigin } from "./write-origin.ts";
import { maskBatchResultForClient } from "./write-result-masking.ts";

// afterCommit hooks fire in flushAfterCommit, outside the command's scope.
function rewrapHooksWithOrigin(
  afterCommitHooks: AfterCommitHook[],
  fromIndex: number,
  origin: WriteOrigin,
): void {
  for (let i = fromIndex; i < afterCommitHooks.length; i++) {
    const original = afterCommitHooks[i];
    if (!original) continue;
    afterCommitHooks[i] = () => runWithWriteOrigin(origin, original);
  }
}

type ReservedCommandScope = {
  readonly ctx: DispatchContext;
  readonly user: SessionUser;
  readonly inheritedOrigin: WriteOrigin | undefined;
  readonly reservations: Extract<PreTransactionReservations, { isSuccess: true }>;
  readonly origins: WriteOrigin[];
  readonly afterCommitHooks: AfterCommitHook[];
};

function toReservedScope(
  reservations: Extract<PreTransactionReservations, { isSuccess: true }>,
  index: number,
  cmd: BatchCommand,
) {
  const reservation = reservations.reservedCommands.get(index);
  return reservation && { type: cmd.type, reservation };
}

function isPerCommandHandler(ctx: DispatchContext, type: string): boolean {
  return ctx.registry.getWriteHandler(type)?.transaction === "perCommand";
}

async function runReservedCommand(
  scope: ReservedCommandScope,
  cmd: BatchCommand,
  index: number,
  tx: Parameters<typeof executeNestedWrite>[5],
): Promise<WriteResult> {
  const { ctx, user, inheritedOrigin, reservations, origins, afterCommitHooks } = scope;
  const origin = effectiveWriteOrigin(
    rootWriteOrigin(ctx.registry, cmd.type, user),
    inheritedOrigin,
  );
  origins.push(origin);
  const hookStart = afterCommitHooks.length;
  // Nested-write children would run inline with the in-transaction scope, so a perCommand command skips the expansion.
  const execute = isPerCommandHandler(ctx, cmd.type) ? executeWrite : executeNestedWrite;
  const res = await runAsCommand(toReservedScope(reservations, index, cmd), () =>
    runWithWriteOrigin(origin, () =>
      runInDispatchScope(ctx.registry, [cmd.type], user, () =>
        execute(ctx, cmd.type, cmd.payload, user, origin, tx, afterCommitHooks),
      ),
    ),
  );
  rewrapHooksWithOrigin(afterCommitHooks, hookStart, origin);
  return res;
}

function rollbackLogger(scope: ReservedCommandScope) {
  return createFallbackLogger("dispatcher", scope.ctx.appContext.log);
}

// Sequential fallback without an outer transaction. A failure result and a throw both end the
// batch, so both give the reserved capacity back.
async function runCommandsWithoutTransaction(
  scope: ReservedCommandScope,
  commands: readonly BatchCommand[],
  results: WriteResult[],
): Promise<{ readonly index: number; readonly error: WriteErrorInfo } | undefined> {
  try {
    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i];
      if (!cmd) continue;
      const res = await runReservedCommand(scope, cmd, i, undefined);
      results.push(res);
      if (!res.isSuccess) {
        // No tx means no rollback — but we still drop afterCommit hooks,
        // matching the semantic "failure = side-effects don't fire".
        await scope.reservations.releaseAll();
        await flushAfterRollback(scope.afterCommitHooks, rollbackLogger(scope));
        return { index: i, error: res.error };
      }
    }
  } catch (e) {
    await scope.reservations.releaseAll();
    await flushAfterRollback(scope.afterCommitHooks, rollbackLogger(scope));
    throw e;
  }
  return undefined;
}

// Core batch logic extracted so write() and command() can reuse it
// (a single write = batch of one, running in its own transaction).
export async function runBatch(
  ctx: DispatchContext,
  commands: readonly BatchCommand[],
  user: SessionUser,
  requestId?: string,
  inheritedOrigin?: WriteOrigin,
): Promise<BatchResult> {
  return runInDispatchScope(
    ctx.registry,
    commands.map((command) => command.type),
    user,
    () => {
      const current = requestContext.get();
      if (!current?.signal) {
        return runBatchBody(ctx, commands, user, requestId, inheritedOrigin);
      }
      // Strip the signal: a client disconnect must not roll back a write whose
      // afterCommit effects would then be lost.
      const { signal: _signal, ...withoutSignal } = current;
      return requestContext.run(withoutSignal, () =>
        runBatchBody(ctx, commands, user, requestId, inheritedOrigin),
      );
    },
  );
}

function perCommandBatchRejection(
  ctx: DispatchContext,
  commands: readonly BatchCommand[],
): BatchResult | undefined {
  const index = commands.findIndex((cmd) => isPerCommandHandler(ctx, cmd.type));
  const command = commands[index];
  if (!command || commands.length < 2) return undefined;
  return {
    isSuccess: false,
    error: toWriteErrorInfo(
      new UnprocessableError("per_command_handler_in_batch", {
        message: `handler "${command.type}" runs without a transaction (transaction: "perCommand") and cannot be part of a multi-command batch`,
      }),
    ),
    failedIndex: index,
    results: [],
  };
}

async function checkBatchIdempotency(
  ctx: DispatchContext,
  user: SessionUser,
  requestId: string | undefined,
): Promise<{ cached?: BatchResult; token?: string }> {
  if (!requestId || !ctx.idempotency) return {};
  const checked = await ctx.idempotency.check(user.tenantId, user.id, requestId);
  if (checked.status !== "cached") return { token: checked.token };
  const parsed = parseJsonSafe<BatchResult | null>(checked.result, null);
  // corrupted cache entry — treat as miss, let the request re-run
  return parsed ? { cached: parsed } : {};
}

const BATCH_HOOKS_CONTEXT_TYPE = "dispatcher:batch-hooks";

async function runBatchBody(
  ctx: DispatchContext,
  commands: readonly BatchCommand[],
  user: SessionUser,
  requestId?: string,
  inheritedOrigin?: WriteOrigin,
): Promise<BatchResult> {
  const { idempotency } = ctx;
  if (commands.length === 0) {
    return { isSuccess: true, results: [] };
  }

  // Idempotency: if the same requestId has already been processed, return the
  // cached result without re-executing. The cache holds the full BatchResult.
  // idempotencyToken is only set when we actually acquired the lock — the
  // corrupted-cache fallthrough below leaves it unset, so finalize() skips
  // store() rather than writing over an entry it never owned.
  const idempotencyCheck = await checkBatchIdempotency(ctx, user, requestId);
  if (idempotencyCheck.cached) return idempotencyCheck.cached;
  const idempotencyToken = idempotencyCheck.token;

  // Without renewal a retry after the lock TTL slips past a still-running handler and runs it twice.
  const stopPendingRenewal =
    requestId && idempotency && idempotencyToken
      ? idempotency.keepPendingAlive(user.tenantId, user.id, requestId, idempotencyToken)
      : undefined;
  try {
    return await runAcquiredBatch(
      ctx,
      commands,
      user,
      requestId,
      inheritedOrigin,
      idempotencyToken,
    );
  } finally {
    stopPendingRenewal?.();
  }
}

async function runAcquiredBatch(
  ctx: DispatchContext,
  commands: readonly BatchCommand[],
  user: SessionUser,
  requestId: string | undefined,
  inheritedOrigin: WriteOrigin | undefined,
  idempotencyToken: string | undefined,
): Promise<BatchResult> {
  const { idempotency, lifecycle, appContext: context } = ctx;

  // Hooks already ran on the plaintext results; what is returned and cached
  // for retries must not carry writeOnly values.
  const maskForClient = (result: BatchResult): BatchResult =>
    maskBatchResultForClient(ctx.registry, commands, result, user);

  // Cache the result under requestId so retries get the same answer. Only a
  // provably rolled-back 5xx releases the lock instead (releaseOrFinalize).
  const finalize = async (result: BatchResult): Promise<BatchResult> => {
    const masked = maskForClient(result);
    if (requestId && idempotency && idempotencyToken) {
      await idempotency.store(user.tenantId, user.id, requestId, idempotencyToken, masked);
    }
    return masked;
  };

  // Never for the no-tx fallback: without a rollback, a re-run would repeat
  // the side effects of the commands that already ran.
  const releaseOrFinalize = async (
    result: BatchResult,
    isRetryableRollback: boolean,
  ): Promise<BatchResult> => {
    if (isRetryableRollback && requestId && idempotency && idempotencyToken) {
      await idempotency.release(user.tenantId, user.id, requestId, idempotencyToken);
      return maskForClient(result);
    }
    return finalize(result);
  };

  const afterCommitHooks: AfterCommitHook[] = [];
  const results: WriteResult[] = [];

  // Flush afterCommit hooks in parallel. Errors are logged, not rethrown:
  // the writes are already committed, we can't undo them.
  //
  // Parallelisation is safe because afterCommit hooks are deferred side-
  // effects (e.g. feature-level postSave hooks in afterCommit phase)
  // that don't depend on each other — the in-transaction work already ran
  // sequentially inside the lifecycle pipeline where ordering matters. If a
  // future hook ever needs ordering, it should do its sequencing internally
  // (one hook pushing multiple sub-calls) rather than relying on the
  // flush-loop order.
  const flushAfterCommit = async () => {
    const logError = createFallbackLogger("dispatcher", context.log);
    const outcomes = await Promise.allSettled(afterCommitHooks.map((hook) => hook()));
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        const detail =
          outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        logError.error("afterCommit hook failed", { error: detail });
      }
    }
  };

  const origins: WriteOrigin[] = [];

  // Fires the batch-level system hooks with every successful save/delete
  // context from this run. Called after flushAfterCommit so per-save hooks
  // have all completed first; errors are isolated inside lifecycleHooks.
  const flushBatchHooksInner = async (origin: WriteOrigin) => {
    try {
      const saves: SaveContext[] = [];
      const deletes: DeleteContext[] = [];
      for (const r of results) {
        if (!r.isSuccess) continue;
        const lifecycleResult = r.lifecycle ?? r.data;
        if (!isLifecycleResult(lifecycleResult)) continue;
        if (lifecycleResult.kind === "save") saves.push(lifecycleResult);
        else if (lifecycleResult.kind === "delete") deletes.push(lifecycleResult);
      }
      // skip: nothing to flush when there are no batch hooks or no successful save/delete
      if (!lifecycle?.hasBatchHooks() || (saves.length === 0 && deletes.length === 0)) return;
      // Post-commit context: batch hooks may write, but nothing is left to roll back.
      const hookContext = await buildHandlerContext(ctx, BATCH_HOOKS_CONTEXT_TYPE, user, origin, {
        transactionScope: "postCommit",
      });
      if (saves.length > 0) await lifecycle.runPostSaveBatch(saves, hookContext);
      if (deletes.length > 0) await lifecycle.runPostDeleteBatch(deletes, hookContext);
    } catch (e) {
      // Batch hooks must never fail the batch — the commit already happened.
      // Pass the raw error so the logger preserves stack + cause chain;
      // collapsing to .message hides exactly what ops needs to debug.
      const logError = createFallbackLogger("dispatcher", context.log);
      logError.error("batch hook flush failed", { error: e });
    }
  };

  // Batch hooks see every command's saves, so they run under the strictest origin.
  const flushBatchHooks = async () => {
    const strictest = origins.find(isPersonalDataGated) ?? origins[0];
    // skip: no command ran, so batch hooks have no saves or deletes to see
    if (!strictest) return;
    await runWithWriteOrigin(strictest, () => flushBatchHooksInner(strictest));
  };

  const perCommandRejection = perCommandBatchRejection(ctx, commands);
  if (perCommandRejection) return releaseOrFinalize(perCommandRejection, false);
  const runsWithoutTransaction = commands.some((cmd) => isPerCommandHandler(ctx, cmd.type));

  // Reserve before the transaction opens so no extra connection is held while the handler tx is
  // open; the release below runs only after that tx has ended without committing.
  const reservations = await reserveBeforeTransaction(ctx, commands, user, inheritedOrigin);
  if (!reservations.isSuccess) {
    return releaseOrFinalize(
      {
        isSuccess: false,
        error: reservations.error,
        failedIndex: reservations.failedIndex,
        results,
      },
      reservations.error.httpStatus >= 500,
    );
  }

  // batch() opens its own outer transaction — needs the top-level
  // connection's `.begin()` (a transaction handle cannot begin another one).
  const db = resolveAppPoolDb(ctx);
  if (!db || runsWithoutTransaction) {
    // Without a DB connection (or for a perCommand handler, whose writes open their own transactions)
    // there is no transaction to open. Fall back to
    // sequential execution — useful for unit tests that don't touch the DB.
    // Each command runs independently; a failure stops the batch.
    const failed = await runCommandsWithoutTransaction(
      { ctx, user, inheritedOrigin, reservations, origins, afterCommitHooks },
      commands,
      results,
    );
    if (failed) {
      return finalize({
        isSuccess: false,
        error: failed.error,
        failedIndex: failed.index,
        results,
      });
    }
    await flushAfterCommit();
    // The inner commands of a perCommand handler already fired their own batch hooks.
    if (!runsWithoutTransaction) await flushBatchHooks();
    return finalize({ isSuccess: true, results });
  }

  let transactionCallbackCompleted = false;
  try {
    await transaction(db, async (tx) => {
      for (let i = 0; i < commands.length; i++) {
        const cmd = commands[i];
        if (!cmd) continue;
        const res = await runReservedCommand(
          { ctx, user, inheritedOrigin, reservations, origins, afterCommitHooks },
          cmd,
          i,
          tx,
        );
        results.push(res);
        if (!res.isSuccess) {
          throw new BatchRollback(i, res.error);
        }
      }
      transactionCallbackCompleted = true;
    });
  } catch (e) {
    // Rollback or failed COMMIT: the transaction is over, so the reserved capacity goes back.
    // The release is outcome-safe: it only gives back a reservation row the handler tx did not delete.
    await reservations.releaseAll();
    await flushAfterRollback(afterCommitHooks, createFallbackLogger("dispatcher", context.log));
    if (e instanceof BatchRollback) {
      // Thrown inside the callback, so the tx rolled back. A 4xx is
      // deterministic and stays cached; a 5xx may be transient.
      return releaseOrFinalize(
        {
          isSuccess: false,
          error: e.failureError,
          failedIndex: e.failedIndex,
          results,
        },
        e.failureError.httpStatus >= 500,
      );
    }
    // A completed callback means the throw came from COMMIT (outcome unknown),
    // so cache it; otherwise COMMIT was never sent and releasing is safe.
    const error = toWriteErrorInfo(wrapToKumiko(e));
    return releaseOrFinalize(
      {
        isSuccess: false,
        error,
        failedIndex: results.length,
        results,
      },
      !transactionCallbackCompleted && error.httpStatus >= 500,
    );
  }

  // Commit succeeded — fire deferred side-effects.
  await flushAfterCommit();
  await flushBatchHooks();
  return finalize({ isSuccess: true, results });
}

// Unwrap a BatchResult into a single WriteResult for write()/command().
// Picks the first result on success (the only one for a single write), the
// failing one on failure. Falls back to a synthetic error if the batch
// didn't produce any results (unexpected).
export function unwrapSingle(batchResult: BatchResult): WriteResult {
  if (batchResult.isSuccess) {
    return (
      batchResult.results[0] ?? writeFailure(new InternalError({ message: "empty_batch_result" }))
    );
  }
  return (
    batchResult.results[batchResult.failedIndex] ?? {
      isSuccess: false,
      error: batchResult.error,
    }
  );
}
