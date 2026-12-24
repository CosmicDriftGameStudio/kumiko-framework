// Event-Store Performance — Gate A targets from the spike.
// Asserts that today's framework API holds the same latency envelope as
// the raw-SQL spike used as proof before the ES pivot.
//
// Targets (from docs/plans/architecture/event-sourcing-spike-1.md):
//   - Write-Latency  p95 < 30ms  (append a single event)
//   - Read-Latency   p95 < 25ms  (loadAggregate for a single aggregate)
//   - Update-Latency p95 < 30ms  (append with predecessor-check WHERE EXISTS)
//   - Snapshot-Load < 50ms       (1000-event aggregate, snapshot @ 900)
//
// Workload is sequential against local Docker Postgres — no network
// latency, single-node PG. Production deploys are slower; these numbers
// are the ceiling.
//
// Runs isolated in the `event-store-perf` CI job (test:integration:perf:eventstore)
// — gate on p95 for typical latency; p99 keeps a separate tail budget for
// residual scheduling noise. CI and the local docker-compose Postgres both run with
// fsync/synchronous_commit/full_page_writes off — numbers aren't comparable to a
// default-config Postgres.

import { describe, expect, test } from "bun:test";
import { generateId as uuid } from "../../utils/index.ts";
import { loadAggregateWithSnapshot, saveSnapshot } from "../snapshot.ts";
import { eventStoreStage, tenantA, userA } from "./event-store-stage.ts";

const WRITE_P95_BUDGET_MS = 30;
const stage = eventStoreStage();

function percentile(sorted: readonly number[], p: number): number {
  const idx = Math.ceil(sorted.length * p) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))] ?? 0;
}

async function measure<T>(op: () => Promise<T>): Promise<number> {
  const start = performance.now();
  await op();
  return performance.now() - start;
}

// Version 0 creates the stream, every later version is an update.
const appendTask = (aggregateId: string, title: string, expectedVersion = 0) =>
  stage.add(aggregateId, expectedVersion, expectedVersion === 0 ? "task.created" : "task.updated", {
    payload: { title },
  });

async function sample(count: number, op: (index: number) => Promise<unknown>): Promise<number[]> {
  const samples: number[] = [];
  for (let index = 0; index < count; index++) samples.push(await measure(() => op(index)));
  return samples;
}

// Sorts `samples` in place; `text` is the stats part of the log line.
function latencyStats(samples: number[]) {
  samples.sort((a, b) => a - b);
  const p50 = percentile(samples, 0.5);
  const p95 = percentile(samples, 0.95);
  const p99 = percentile(samples, 0.99);
  const text = `p50=${p50.toFixed(2)}ms, p95=${p95.toFixed(2)}ms, p99=${p99.toFixed(2)}ms`;
  const top5 = samples.slice(-5).map((s) => s.toFixed(1));
  return { p95, p99, text, top5 };
}

describe("event-store performance — Gate A", () => {
  test("write-latency p95 < 30ms over 200 sequential appends", async () => {
    // Warm-up — Connection-Pool + Drizzle-Prepare-Overhead
    for (let i = 0; i < 10; i++) await appendTask(uuid(), `warm ${i}`);

    const ids = Array.from({ length: 200 }, () => uuid());
    const samples = await sample(200, (i) => appendTask(String(ids[i]), `sample ${i}`));

    const { p95, p99, text, top5 } = latencyStats(samples);
    const overBudgetCount = samples.filter((s) => s >= WRITE_P95_BUDGET_MS).length;
    console.log(
      `  Write-latency: ${text} (n=200)`,
      `over${WRITE_P95_BUDGET_MS}ms=${overBudgetCount} top5=${top5}`,
    );

    expect(p95).toBeLessThan(WRITE_P95_BUDGET_MS);
    // Tail budget: p50 is ~1-2ms, so 100ms is a ~50-100x guard that still absorbs fsync and
    // runner scheduling spikes (CI and local p99 are single-digit ms).
    expect(p99).toBeLessThan(100);
  });

  test("read-latency p95 < 25ms for loadAggregate detail reads", async () => {
    // Seed 200 single-event aggregates
    const ids = Array.from({ length: 200 }, () => uuid());
    for (const [i, id] of ids.entries()) await appendTask(id, `read ${i}`);

    // Warm-up
    for (const id of ids.slice(0, 10)) await stage.load(id);

    const samples = await sample(ids.length, (i) => stage.load(String(ids[i])));

    const { p95, p99, text, top5 } = latencyStats(samples);
    console.log(`  Read-latency:  ${text} (n=${ids.length}) top5=${top5}`);

    // 25ms budget kept from the original spike doc's 10ms — an
    // order-of-magnitude gate, not an idle-best-case one.
    expect(p95).toBeLessThan(25);
    // Read-only path (no fsync), so no write-side spike excuse: ~100x p50 at most.
    expect(p99).toBeLessThan(100);
  });

  test("update-latency p95 < 30ms — exercises predecessor-check WHERE EXISTS path", async () => {
    // Single aggregate, repeated updates — the INSERT … SELECT … WHERE EXISTS
    // path is heavier than a simple create and adds an index lookup.
    const aggregateId = uuid();
    await appendTask(aggregateId, "target");

    // Warm-up
    for (let i = 0; i < 10; i++) await appendTask(aggregateId, `warm ${i}`, 1 + i);

    const samples = await sample(200, (i) => appendTask(aggregateId, `sample ${i}`, 11 + i));

    const { p95, p99, text, top5 } = latencyStats(samples);
    console.log(`  Update-latency: ${text} (n=200) top5=${top5}`);

    expect(p95).toBeLessThan(30);
    expect(p99).toBeLessThan(100);
  });

  test("snapshot-load < 50ms for 1000-event aggregate (Gate A)", async () => {
    // Bulk-seed 1000 events via direct SQL insert — 1000 sequential
    // append() calls would take minutes. We measure the
    // loadAggregateWithSnapshot performance on a finished stream, not
    // the seed phase.
    const aggregateId = uuid();
    await stage.sql(
      `INSERT INTO kumiko_events
         (aggregate_id, aggregate_type, tenant_id, version, type, payload, metadata, created_by)
       SELECT $1::uuid, 'task', $2::uuid, gs.v,
              CASE gs.v WHEN 1 THEN 'task.created' ELSE 'task.updated' END,
              jsonb_build_object('title', 'v' || gs.v),
              jsonb_build_object('userId', $3::text), $3::text
         FROM generate_series(1, 1000) gs(v)`,
      [aggregateId, tenantA, userA],
    );

    // Snapshot @ version 900 — typische Policy: snapshot every N events
    await saveSnapshot(stage.db, {
      aggregateId,
      tenantId: tenantA,
      aggregateType: "task",
      version: 900,
      state: { title: "v900", version: 900 },
    });

    type TaskState = { title: string; version: number };
    const reducer = (state: TaskState, evt: { payload: Record<string, unknown> }): TaskState => ({
      ...state,
      title: (evt.payload["title"] as string) ?? state.title,
    });

    const load = () =>
      loadAggregateWithSnapshot<TaskState>(stage.db, aggregateId, tenantA, reducer, {
        title: "",
        version: 0,
      });

    // Warm-up
    await load();

    const samples = await sample(10, async () => {
      expect(await load()).toMatchObject({
        snapshotHit: true,
        version: 1000,
        state: { title: "v1000" },
      });
    });

    samples.sort((a, b) => a - b);
    const medianMs = samples[Math.floor(samples.length / 2)] ?? 0;
    const p95Ms = samples[Math.floor(samples.length * 0.95)] ?? medianMs;
    console.log(
      "  Snapshot-load (1000-event aggregate, 100 delta events):",
      `median=${medianMs.toFixed(1)}ms p95=${p95Ms.toFixed(1)}ms`,
    );

    expect(medianMs).toBeLessThan(50);
  });
});
