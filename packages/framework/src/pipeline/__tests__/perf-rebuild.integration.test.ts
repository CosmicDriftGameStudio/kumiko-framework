// 10,000 events through the real rebuildProjection(), checked by exact counts instead of a time
// limit: a rebuild that drops, repeats or re-batches events fails here on any host.
import { expect, test } from "bun:test";
import { integer, table as pgTable, uuid as pgUuid } from "../../db/dialect.ts";
import { asRawClient } from "../../db/query.ts";
import { defineFeature } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { REBUILD_BATCH_SIZE } from "../projection-rebuild.ts";
import { pipelineStage } from "./pipeline-stage.ts";

const countTable = pgTable("read_perf_rebuild_count", {
  tenantId: pgUuid("tenant_id").primaryKey(),
  count: integer("count").notNull().default(0),
});
const applied = { created: 0, updated: 0 };
const countFeature = defineFeature("perfrebuild", (r) => {
  r.projection({
    name: "count",
    source: "widget",
    table: countTable,
    apply: {
      "widget.created": async (event, tx) => {
        applied.created++;
        await asRawClient(tx).unsafe(
          `INSERT INTO read_perf_rebuild_count (tenant_id, count) VALUES ($1, 1)
           ON CONFLICT (tenant_id) DO UPDATE SET count = read_perf_rebuild_count.count + 1`,
          [event.tenantId],
        );
      },
      "widget.updated": async () => {
        applied.updated++;
      },
    },
  });
});
const stage = pipelineStage({ features: [countFeature] });

// Bun.SQL has no statement hook: the rebuild runs on a proxy that notes the LIMIT of each batch
// SELECT, issued directly or through a begin/reserve/savepoint handle.
const batchLimits: unknown[] = [];
const isBatchRead = (query: string) =>
  query.includes('FROM "kumiko_events" e') && query.includes("LIMIT $4");
function observed<T extends object>(handle: T): T {
  return new Proxy(handle, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (prop === "unsafe") {
        return (query: string, parameters?: readonly unknown[]) => {
          if (isBatchRead(query)) batchLimits.push(parameters?.[3]);
          return value.call(target, query, parameters);
        };
      }
      if (prop === "reserve") return async () => observed(await value.call(target));
      if (prop === "begin" || prop === "savepoint") {
        return (callback: (inner: object) => unknown) =>
          value.call(target, (inner: object) => callback(observed(inner)));
      }
      return value.bind(target);
    },
  });
}

test("a rebuild replays 10,000 events exactly once and reads them in batches", async () => {
  // In one statement per version: append() one by one would take minutes.
  const { id, tenantId } = TestUsers.admin;
  await asRawClient(stage.db).unsafe(
    `WITH widgets AS (SELECT gen_random_uuid() AS id FROM generate_series(1, 2000))
     INSERT INTO kumiko_events
       (aggregate_id, aggregate_type, tenant_id, version, type, payload, metadata, created_by)
     SELECT id, 'widget', $1::uuid, version,
            CASE version WHEN 1 THEN 'widget.created' ELSE 'widget.updated' END,
            jsonb_build_object('name', 'v' || version),
            jsonb_build_object('userId', $2::text), $2::text
     FROM widgets, generate_series(1, 5) AS version ORDER BY version`,
    [tenantId, id],
  );
  let shadowBuilds = 0;
  const result = await stage.rebuild("perfrebuild:projection:count", {
    db: observed(stage.db),
    __test_onBuildShadowTable: () => {
      shadowBuilds++;
    },
  });

  expect(result).toMatchObject({ eventsProcessed: 10_000, eventsSkipped: 0 });
  expect(applied).toEqual({ created: 2000, updated: 8000 });
  expect(shadowBuilds).toBe(1);
  expect(await stage.rows(countTable)).toEqual([{ tenantId, count: 2000 }]);
  // One read per full batch, a short one that ends the unlocked drain, and a last one behind the
  // cutover fence.
  const reads = Math.ceil(10_000 / REBUILD_BATCH_SIZE) + 2;
  expect(batchLimits).toEqual(Array.from({ length: reads }, () => REBUILD_BATCH_SIZE));
});
