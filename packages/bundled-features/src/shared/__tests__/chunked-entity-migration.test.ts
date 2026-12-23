import { describe, expect, test } from "bun:test";
import { runChunkedMigration } from "../chunked-entity-migration.ts";

type Args<T> = Parameters<typeof runChunkedMigration<T>>[0];

// Defaults: every row migrates, no deadline, generous failure budget.
function run<T>(batches: readonly T[][], over: Partial<Args<T>> = {}) {
  let call = 0;
  return runChunkedMigration<T>({
    nextBatch: async () => batches[call++] ?? [],
    migrateRow: async () => "migrated",
    maxFailures: 10,
    deadlineAt: Number.POSITIVE_INFINITY,
    ...over,
  });
}

// A migrateRow that records every row it was handed.
function recording(outcome: "migrated" | "failed") {
  const seen: number[] = [];
  const migrateRow = async (row: number) => {
    seen.push(row);
    return outcome;
  };
  return { seen, migrateRow };
}

describe("runChunkedMigration", () => {
  test("processes all batches and stops with 'done' when nextBatch returns empty", async () => {
    const { seen, migrateRow } = recording("migrated");

    const result = await run([[1, 2], [3], []], { migrateRow });

    expect(seen).toEqual([1, 2, 3]);
    expect(result).toEqual({
      migrated: 3,
      skipped: 0,
      failed: 0,
      batchesProcessed: 2,
      stoppedReason: "done",
    });
  });

  test("counts skipped and failed outcomes separately from migrated", async () => {
    const rows = [
      { id: 1, outcome: "migrated" as const },
      { id: 2, outcome: "skipped" as const },
      { id: 3, outcome: "failed" as const },
    ];

    const result = await run([rows], { migrateRow: async (row) => row.outcome });

    expect(result).toMatchObject({ migrated: 1, skipped: 1, failed: 1, stoppedReason: "done" });
  });

  test("a thrown migrateRow counts as failed and invokes onRowError", async () => {
    const errors: unknown[] = [];
    const boom = new Error("boom");

    const result = await run([[1]], {
      migrateRow: async () => {
        throw boom;
      },
      onRowError: (row, err) => errors.push([row, err]),
    });

    expect(result.failed).toBe(1);
    expect(errors).toEqual([[1, boom]]);
  });

  test("stops with 'too_many_failures' once failed >= maxFailures, mid-batch", async () => {
    const { seen, migrateRow } = recording("failed");

    const result = await run([[1, 2, 3]], { migrateRow, maxFailures: 2 });

    // The circuit-breaker checks before each row — row 3 is never attempted.
    expect(seen).toEqual([1, 2]);
    expect(result).toMatchObject({ failed: 2, stoppedReason: "too_many_failures" });
  });

  test("stops with 'too_many_failures' checked between batches too", async () => {
    const result = await run([["a"], ["b"], ["c"]], {
      migrateRow: async () => "failed",
      maxFailures: 1,
    });

    // Batch 1 processes "a" and pushes failed to 1; the breaker is checked
    // before batchesProcessed is incremented for the next fetched batch, so
    // "b" is fetched but never touched and doesn't count as processed.
    expect(result).toMatchObject({ batchesProcessed: 1, stoppedReason: "too_many_failures" });
  });

  const aborted = new AbortController();
  aborted.abort();

  test.each<[string, Partial<Args<number>>, "timeout" | "signal"]>([
    ["the deadline has passed", { deadlineAt: Date.now() - 1 }, "timeout"],
    ["the AbortSignal is already aborted", { signal: aborted.signal }, "signal"],
  ])("stops before calling nextBatch when %s", async (_name, over, stoppedReason) => {
    let nextBatchCalls = 0;

    const result = await run<number>([], {
      nextBatch: async () => {
        nextBatchCalls++;
        return [];
      },
      ...over,
    });

    expect(nextBatchCalls).toBe(0);
    expect(result).toMatchObject({ batchesProcessed: 0, stoppedReason });
  });

  test("minBatches processes that many batches although the deadline already passed", async () => {
    const { seen, migrateRow } = recording("migrated");

    const result = await run([[1, 2], [3], []], {
      migrateRow,
      deadlineAt: Date.now() - 1,
      minBatches: 1,
    });

    expect(seen).toEqual([1, 2]);
    expect(result).toMatchObject({ stoppedReason: "timeout", batchesProcessed: 1 });
  });
});
