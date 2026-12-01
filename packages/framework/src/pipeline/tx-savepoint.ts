import type { DbTx } from "../db/connection.ts";
import { runInSavepoint } from "../db/query.ts";

// A failed statement leaves the whole handler transaction in 25P02 even when the JS error is
// caught. Auth reads that run on the handler's tx go through a savepoint so a failure stays confined.
export function runInTxSavepoint<T>(tx: DbTx, fn: (savepointTx: DbTx) => Promise<T>): Promise<T> {
  return runInSavepoint(tx, (savepoint) => fn(savepoint as DbTx)); // @cast-boundary db-runner savepoint handle is a transaction handle
}
