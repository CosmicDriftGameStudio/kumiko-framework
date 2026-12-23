/// <reference types="temporal-polyfill/global" preserve="true" />
import type { DbConnection } from "../db/connection.ts";
import { selectMany } from "../db/query.ts";
import type { Registry } from "../engine/types/index.ts";
import { getEventsHighWaterMark } from "../event-store/index.ts";
import { projectionStateTable } from "./projection-state.ts";

type ProjectionStateRow = {
  readonly name: string;
  readonly status: string;
  readonly lastProcessedEventId: bigint;
  readonly lastRebuildAt: Temporal.Instant | null;
  readonly lastError: string | null;
  readonly updatedAt: Temporal.Instant;
};

type ProjectionWithState = {
  readonly name: string;
  readonly sources: readonly string[];
  readonly status: string;
  readonly lastProcessedEventId: bigint;
  readonly lastRebuildAt: Temporal.Instant | null;
  readonly lastError: string | null;
};

// Read-only status for one projection. Returns null if the projection was
// registered but never rebuilt (no row yet).
export async function getProjectionState(
  db: DbConnection,
  projectionName: string,
): Promise<ProjectionStateRow | null> {
  const [row] = await selectMany<ProjectionStateRow>(db, projectionStateTable, {
    name: projectionName,
  });
  if (!row) return null;
  return {
    name: row.name,
    status: row.status,
    lastProcessedEventId: row.lastProcessedEventId,
    lastRebuildAt: row.lastRebuildAt,
    lastError: row.lastError,
    updatedAt: row.updatedAt,
  };
}

// List every registered single-stream projection with its current state (if any),
// implicit entity projections (`<feature>:projection:<entity>-entity`) included: an
// r.projection on an entity table rebuilds through the implicit one, so its name is the
// rebuild target an operator needs. The registry is the source of truth for which
// projections exist; the state table holds per-projection rebuild info and may be sparse.
export async function listProjectionsWithState(
  db: DbConnection,
  registry: Registry,
): Promise<readonly ProjectionWithState[]> {
  const projections = registry.getAllProjections();
  const stateRows = await selectMany<ProjectionStateRow>(db, projectionStateTable);
  const stateByName = new Map(stateRows.map((r) => [r.name, r]));

  return [...projections.values()].map((proj) => {
    const state = stateByName.get(proj.name);
    const sources = Array.isArray(proj.source) ? proj.source : [proj.source];
    return {
      name: proj.name,
      sources,
      status: state?.status ?? "never-rebuilt",
      lastProcessedEventId: state?.lastProcessedEventId ?? 0n,
      lastRebuildAt: state?.lastRebuildAt ?? null,
      lastError: state?.lastError ?? null,
    };
  });
}

export type ProjectionProgress = ProjectionWithState & {
  // Global MAX(events.id) at query time.
  readonly highWaterMark: bigint;
  // HWM - cursor. 0n when caught-up. Cannot be negative (that would mean
  // the projection is ahead of HWM = bug). Used by ops dashboards to
  // visualize projection lag.
  readonly lag: bigint;
};

// Extended variant of listProjectionsWithState that also returns HWM and lag
// per projection. One extra cheap MAX-aggregate query — no additional
// roundtrip per projection. Programmatic callers (e.g. a Prometheus gauge
// exporter) can map the result directly to a `kumiko_projection_lag{name}`
// gauge.
export async function getAllProjectionProgress(
  db: DbConnection,
  registry: Registry,
): Promise<readonly ProjectionProgress[]> {
  const [projections, highWaterMark] = await Promise.all([
    listProjectionsWithState(db, registry),
    getEventsHighWaterMark(db),
  ]);

  return projections.map((p) => ({
    ...p,
    highWaterMark,
    lag: highWaterMark - p.lastProcessedEventId,
  }));
}
