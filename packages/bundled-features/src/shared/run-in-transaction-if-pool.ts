import {
  type DbRunner,
  runnerCanBeginTransaction,
  transaction,
} from "@cosmicdrift/kumiko-framework/db";

// A pool has begin() and gets its own transaction; a tx or savepoint handle does not and is
// already atomic.
export async function runInTransactionIfPool<T>(
  runner: DbRunner,
  work: (target: DbRunner) => Promise<T>,
): Promise<T> {
  return runnerCanBeginTransaction(runner) ? transaction(runner, work) : work(runner);
}
