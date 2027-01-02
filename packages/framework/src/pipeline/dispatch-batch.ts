import type { WriteOrigin } from "@cosmicdrift/kumiko-types/event-store-types";
import type { WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import type { DeleteContext, SaveContext } from "@cosmicdrift/kumiko-types/hooks";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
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
import { SECRET_RESULT_TTL_SECONDS } from "./idempotency.ts";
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

// What the commands of one batch share; results, origins and afterCommitHooks fill up as they run.
type BatchRun = {
  readonly ctx: DispatchContext;
  readonly commands: readonly BatchCommand[];
  readonly user: SessionUser;
  readonly inheritedOrigin: WriteOrigin | undefined;
  readonly reservations: Extract<PreTransactionReservations, { isSuccess: true }>;
  readonly results: WriteResult[];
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
  run: BatchRun,
  cmd: BatchCommand,
  index: number,
  tx: Parameters<typeof executeNestedWrite>[5],
): Promise<WriteResult> {
  const { ctx, user, inheritedOrigin, reservations, origins, afterCommitHooks } = run;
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

// The batch did not commit: give the reserved capacity back and run the afterRollback side.
async function abandonBatch({ ctx, reservations, afterCommitHooks }: BatchRun): Promise<void> {
  await reservations.releaseAll();
  await flushAfterRollback(
    afterCommitHooks,
    createFallbackLogger("dispatcher", ctx.appContext.log),
  );
}

function failedBatch(
  error: WriteErrorInfo,
  failedIndex: number,
  results: readonly WriteResult[],
): BatchResult {
  return { isSuccess: false, error, failedIndex, results };
}

// Sequential fallback without an outer transaction. A failure result and a throw both end the
// batch and drop the afterCommit hooks, although nothing can be rolled back.
async function runCommandsWithoutTransaction(run: BatchRun): Promise<BatchResult> {
  const { commands, results } = run;
  try {
    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i];
      if (!cmd) continue;
      const res = await runReservedCommand(run, cmd, i, undefined);
      results.push(res);
      if (!res.isSuccess) {
        await abandonBatch(run);
        return failedBatch(res.error, i, results);
      }
    }
  } catch (e) {
    await abandonBatch(run);
    throw e;
  }
  return { isSuccess: true, results };
}

async function runCommandsInTransaction(
  run: BatchRun,
  db: NonNullable<ReturnType<typeof resolveAppPoolDb>>,
  reply: BatchReply,
): Promise<BatchResult> {
  const { commands, results } = run;
  let transactionCallbackCompleted = false;
  try {
    await transaction(db, async (tx) => {
      for (let i = 0; i < commands.length; i++) {
        const cmd = commands[i];
        if (!cmd) continue;
        const res = await runReservedCommand(run, cmd, i, tx);
        results.push(res);
        if (!res.isSuccess) throw new BatchRollback(i, res.error);
      }
      transactionCallbackCompleted = true;
    });
  } catch (e) {
    // Rollback or failed COMMIT: the transaction is over. The release is outcome-safe: it only
    // gives back a reservation row the handler tx did not delete.
    await abandonBatch(run);
    if (e instanceof BatchRollback) {
      // Thrown inside the callback, so the tx rolled back. A 4xx is
      // deterministic and stays cached; a 5xx may be transient.
      return reply.releaseOrFinalize(
        failedBatch(e.failureError, e.failedIndex, results),
        e.failureError.httpStatus >= 500,
      );
    }
    // A completed callback means the throw came from COMMIT (outcome unknown),
    // so cache it; otherwise COMMIT was never sent and releasing is safe.
    const error = toWriteErrorInfo(wrapToKumiko(e));
    return reply.releaseOrFinalize(
      failedBatch(error, results.length, results),
      !transactionCallbackCompleted && error.httpStatus >= 500,
    );
  }

  // Commit succeeded — fire deferred side-effects.
  await runAfterCommitHooks(run.ctx, run.afterCommitHooks);
  await runBatchLevelHooks(run);
  return reply.finalize({ isSuccess: true, results });
}

const BATCH_HOOKS_CONTEXT_TYPE = "dispatcher:batch-hooks";

// Failures are logged, not rethrown: the writes are committed and cannot be undone.
// Parallel is safe because these deferred side-effects do not depend on each other; ordered
// work already ran in-transaction, and a hook needing order must sequence its own sub-calls.
async function runAfterCommitHooks(
  ctx: DispatchContext,
  afterCommitHooks: readonly AfterCommitHook[],
): Promise<void> {
  const logError = createFallbackLogger("dispatcher", ctx.appContext.log);
  const outcomes = await Promise.allSettled(afterCommitHooks.map((hook) => hook()));
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      logError.error("afterCommit hook failed", { error: errorMessageOf(outcome.reason) });
    }
  }
}

// Fires the batch-level system hooks with every successful save/delete of the batch. Runs after
// runAfterCommitHooks so the per-save hooks have all completed first.
async function runBatchLevelHooks({
  ctx,
  user,
  results,
  origins,
}: {
  readonly ctx: DispatchContext;
  readonly user: SessionUser;
  readonly results: readonly WriteResult[];
  readonly origins: readonly WriteOrigin[];
}): Promise<void> {
  // Batch hooks see every command's saves, so they run under the strictest origin.
  const strictest = origins.find(isPersonalDataGated) ?? origins[0];
  // skip: no command ran, so batch hooks have no saves or deletes to see
  if (!strictest) return;
  const { lifecycle } = ctx;
  await runWithWriteOrigin(strictest, async () => {
    try {
      const committed = results.flatMap((result) => {
        if (!result.isSuccess) return [];
        const lifecycleResult = result.lifecycle ?? result.data;
        return isLifecycleResult(lifecycleResult) ? [lifecycleResult] : [];
      });
      const saves = committed.filter((r): r is SaveContext => r.kind === "save");
      const deletes = committed.filter((r): r is DeleteContext => r.kind === "delete");
      // skip: nothing to flush when there are no batch hooks or no successful save/delete
      if (!lifecycle?.hasBatchHooks() || (saves.length === 0 && deletes.length === 0)) return;
      // Post-commit context: batch hooks may write, but nothing is left to roll back.
      const hookContext = await buildHandlerContext(
        ctx,
        BATCH_HOOKS_CONTEXT_TYPE,
        user,
        strictest,
        { transactionScope: "postCommit" },
      );
      if (saves.length > 0) await lifecycle.runPostSaveBatch(saves, hookContext);
      if (deletes.length > 0) await lifecycle.runPostDeleteBatch(deletes, hookContext);
    } catch (e) {
      // Batch hooks must never fail the batch. Pass the raw error so the logger keeps stack
      // and cause chain, which .message would hide from ops.
      const logError = createFallbackLogger("dispatcher", ctx.appContext.log);
      logError.error("batch hook flush failed", { error: e });
    }
  });
}

type BatchRequest = {
  readonly ctx: DispatchContext;
  readonly commands: readonly BatchCommand[];
  readonly user: SessionUser;
  readonly requestId: string | undefined;
  readonly inheritedOrigin: WriteOrigin | undefined;
};

// Core batch logic extracted so write() and command() can reuse it
// (a single write = batch of one, running in its own transaction).
export async function runBatch(
  ctx: DispatchContext,
  commands: readonly BatchCommand[],
  user: SessionUser,
  requestId?: string,
  inheritedOrigin?: WriteOrigin,
): Promise<BatchResult> {
  const request: BatchRequest = { ctx, commands, user, requestId, inheritedOrigin };
  return runInDispatchScope(
    ctx.registry,
    commands.map((command) => command.type),
    user,
    () => {
      const current = requestContext.get();
      if (!current?.signal) {
        return runBatchBody(request);
      }
      // Strip the signal: a client disconnect must not roll back a write whose
      // afterCommit effects would then be lost.
      const { signal: _signal, ...withoutSignal } = current;
      return requestContext.run(withoutSignal, () => runBatchBody(request));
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
  const error = new UnprocessableError("per_command_handler_in_batch", {
    message: `handler "${command.type}" runs without a transaction (transaction: "perCommand") and cannot be part of a multi-command batch`,
  });
  return failedBatch(toWriteErrorInfo(error), index, []);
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

async function runBatchBody(request: BatchRequest): Promise<BatchResult> {
  const { ctx, commands, user, requestId } = request;
  const { idempotency } = ctx;
  if (commands.length === 0) {
    return { isSuccess: true, results: [] };
  }

  // The token is set only when this call acquired the lock; a corrupted cache entry leaves it
  // unset, so the reply never writes over an entry it does not own.
  const { cached, token } = await checkBatchIdempotency(ctx, user, requestId);
  if (cached) return cached;

  // Without renewal a retry after the lock TTL slips past a still-running handler and runs it twice.
  const stopPendingRenewal =
    requestId && idempotency && token
      ? idempotency.keepPendingAlive(user.tenantId, user.id, requestId, token)
      : undefined;
  try {
    return await runAcquiredBatch(request, createBatchReply(request, token));
  } finally {
    stopPendingRenewal?.();
  }
}

type BatchReply = ReturnType<typeof createBatchReply>;

function createBatchReply(
  { ctx, commands, user, requestId }: BatchRequest,
  idempotencyToken: string | undefined,
) {
  const { idempotency } = ctx;

  // Hooks already ran on the plaintext results; what is returned and cached
  // for retries must not carry writeOnly values.
  const maskForClient = (result: BatchResult): BatchResult =>
    maskBatchResultForClient(ctx.registry, commands, result, user);

  // Cache the result under requestId so retries get the same answer. Only a
  // provably rolled-back 5xx releases the lock instead (releaseOrFinalize).
  const finalize = async (result: BatchResult): Promise<BatchResult> => {
    const masked = maskForClient(result);
    if (requestId && idempotency && idempotencyToken) {
      const holdsSecret = commands.some(
        ({ type }) => ctx.registry.getWriteHandler(type)?.returnsSecret,
      );
      await idempotency.store(
        user.tenantId,
        user.id,
        requestId,
        idempotencyToken,
        masked,
        holdsSecret ? SECRET_RESULT_TTL_SECONDS : undefined,
      );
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

  return { finalize, releaseOrFinalize };
}

async function runAcquiredBatch(
  { ctx, commands, user, inheritedOrigin }: BatchRequest,
  reply: BatchReply,
): Promise<BatchResult> {
  const perCommandRejection = perCommandBatchRejection(ctx, commands);
  if (perCommandRejection) return reply.releaseOrFinalize(perCommandRejection, false);
  const runsWithoutTransaction = commands.some((cmd) => isPerCommandHandler(ctx, cmd.type));

  // Reserve before the transaction opens so no extra connection is held while the handler tx is
  // open; the release runs only after that tx has ended without committing.
  const reservations = await reserveBeforeTransaction(ctx, commands, user, inheritedOrigin);
  if (!reservations.isSuccess) {
    return reply.releaseOrFinalize(
      failedBatch(reservations.error, reservations.failedIndex, []),
      reservations.error.httpStatus >= 500,
    );
  }
  const run: BatchRun = {
    ctx,
    commands,
    user,
    inheritedOrigin,
    reservations,
    results: [],
    origins: [],
    afterCommitHooks: [],
  };

  // A transaction needs the top-level connection's `.begin()`; a transaction handle cannot
  // begin another one. Without a DB (unit tests), or for a perCommand handler whose writes
  // open their own transactions, the commands run one by one and a failure stops the batch.
  const db = resolveAppPoolDb(ctx);
  if (db && !runsWithoutTransaction) return runCommandsInTransaction(run, db, reply);

  const result = await runCommandsWithoutTransaction(run);
  if (!result.isSuccess) return reply.finalize(result);
  await runAfterCommitHooks(ctx, run.afterCommitHooks);
  // The inner commands of a perCommand handler already fired their own batch hooks.
  if (!runsWithoutTransaction) await runBatchLevelHooks(run);
  return reply.finalize(result);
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
