import { beforeAll } from "bun:test";
import {
  type DbConnection,
  defineUnmanagedTable,
  insertOne,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createMetricsFeature, createSystemMetricsFeature } from "../feature.ts";
import { defineMetric, type MetricDefinition, type MetricResult } from "../types.ts";
import { type MetricScope, metricQueryName } from "../web/constants.ts";

type Columns = Parameters<typeof defineUnmanagedTable>[0]["columns"];

const probeTable = (name: string, columns: Record<string, Columns[number]["pgType"]>) =>
  defineUnmanagedTable({
    tableName: `store_metrics_${name}_it`,
    columns: [
      {
        name: "id",
        pgType: "uuid",
        notNull: true,
        primaryKey: true,
        defaultSql: "gen_random_uuid()",
      },
      ...Object.entries(columns).map(([column, pgType]) => ({
        name: column,
        pgType,
        notNull: true,
      })),
    ],
  });

export const eventsTable = probeTable("events", {
  tenant_id: "uuid",
  status: "text",
  user_ref: "text",
  amount: "integer",
  created_at: "timestamptz",
});
// No tenant_id column: only usable in system scope.
export const globalTable = probeTable("global", { kind: "text" });
export const filesTable = probeTable("files", {
  tenant_id: "uuid",
  folder_id: "uuid",
  kind: "text",
  size_class: "integer",
  archived: "boolean",
});
const folderTreeTable = probeTable("folder_tree", {
  tenant_id: "uuid",
  parent_id: "uuid",
  child_id: "uuid",
});

export const TENANT_A = testTenantId(7001);
export const TENANT_B = testTenantId(7002);
export const TENANT_C = testTenantId(7003);
export const TENANT_D = testTenantId(7004);

const NOW = Temporal.Instant.from("2026-03-10T12:30:00Z");
export const fixedClock = (): Temporal.Instant => NOW;

const row = (
  tenantId: string,
  status: string,
  userRef: string,
  amount: number,
  createdAt: string,
) => ({
  tenantId,
  status,
  userRef,
  amount,
  createdAt: Temporal.Instant.from(createdAt),
});

const MANY_USERS = 55;
export const SYSTEM_ROW_COUNT = 2;

const eventRows = [
  row(TENANT_A, "ok", "u1", 10, "2026-03-10T10:15:00Z"),
  row(TENANT_A, "ok", "u1", 20, "2026-03-10T10:45:00Z"),
  row(TENANT_A, "failed", "u2", 30, "2026-03-10T11:05:00Z"),
  row(TENANT_A, "ok", "u2", 40, "2026-03-09T20:00:00Z"),
  row(TENANT_A, "failed", "u3", 50, "2026-03-09T05:00:00Z"),
  row(TENANT_A, "ok", "u3", 5, "2026-03-02T00:00:00Z"),
  row(TENANT_B, "ok", "u9", 1000, "2026-03-10T10:15:00Z"),
  // 00:30 on 10 March in Europe/Berlin, still 9 March in UTC.
  row(TENANT_C, "ok", "u1", 100, "2026-03-09T23:30:00Z"),
  row(TENANT_C, "ok", "u1", 200, "2026-03-10T10:00:00Z"),
  // SYSTEM_TENANT_ID rows inside the 24h window: tenant reads must exclude them.
  row(SYSTEM_TENANT_ID, "ok", "sys1", 7, "2026-03-10T10:20:00Z"),
  row(SYSTEM_TENANT_ID, "ok", "sys2", 7, "2026-03-10T10:40:00Z"),
  ...Array.from({ length: MANY_USERS }, (_, index) =>
    row(TENANT_D, "ok", `many-${String(index).padStart(2, "0")}`, 1, "2026-03-10T09:00:00Z"),
  ),
];

export const FOLDER_A1 = "11111111-1111-4111-8111-111111111111";
export const FOLDER_A2 = "22222222-2222-4222-8222-222222222222";
export const FOLDER_B1 = "33333333-3333-4333-8333-333333333333";

const fileRows = [
  { tenantId: TENANT_A, folderId: FOLDER_A1, kind: "pdf", sizeClass: 1, archived: false },
  { tenantId: TENANT_A, folderId: FOLDER_A1, kind: "png", sizeClass: 2, archived: false },
  { tenantId: TENANT_A, folderId: FOLDER_A2, kind: "pdf", sizeClass: 1, archived: false },
  { tenantId: TENANT_A, folderId: FOLDER_A2, kind: "pdf", sizeClass: 1, archived: true },
  { tenantId: TENANT_B, folderId: FOLDER_B1, kind: "pdf", sizeClass: 1, archived: false },
  { tenantId: TENANT_B, folderId: FOLDER_B1, kind: "pdf", sizeClass: 2, archived: false },
  { tenantId: TENANT_B, folderId: FOLDER_B1, kind: "png", sizeClass: 2, archived: false },
  { tenantId: TENANT_B, folderId: FOLDER_B1, kind: "png", sizeClass: 2, archived: false },
];

const folderTreeRows = [
  { tenantId: TENANT_A, parentId: FOLDER_A1, childId: FOLDER_A1 },
  { tenantId: TENANT_A, parentId: FOLDER_A1, childId: FOLDER_A2 },
  { tenantId: TENANT_B, parentId: FOLDER_B1, childId: FOLDER_B1 },
];

async function seedProbeTables(db: DbConnection): Promise<void> {
  await unsafePushTables(db, { eventsTable, globalTable, filesTable, folderTreeTable });
  for (const event of eventRows) await insertOne(db, eventsTable, event);
  for (const kind of ["a", "b"]) await insertOne(db, globalTable, { kind });
  for (const file of fileRows) await insertOne(db, filesTable, file);
  for (const folder of folderTreeRows) await insertOne(db, folderTreeTable, folder);
}

type Changes = Partial<Omit<MetricDefinition, "id">>;
const countOf = (source: MetricDefinition["source"], id: string, changes: Changes) =>
  defineMetric({
    id,
    description: id,
    source,
    measure: { fn: "count" },
    scopes: ["tenant", "system"],
    ...changes,
  });
const eventMetric = (id: string, changes: Changes) =>
  countOf(eventsTable, id, { timeField: "createdAt", ...changes });
const dailyMetric = (id: string, changes: Changes) =>
  eventMetric(id, { window: "7d", bucket: "day", ...changes });

export const countMetric = eventMetric("events-count", { bucket: "auto" });
export const byStatusMetric = eventMetric("events-by-status", {
  groupBy: "status",
  groupLabels: { ok: "metrics:jobStatus.completed" },
});
export const byStatusOverTimeMetric = eventMetric("events-by-status-over-time", {
  bucket: "day",
  groupBy: "status",
});
export const byUserMetric = eventMetric("events-by-user", { groupBy: "userRef" });
export const stackedMetric = eventMetric("events-by-user-stacked", {
  groupBy: "userRef",
  stackBy: "status",
});
export const amountMetric = eventMetric("events-amount", {
  measure: { fn: "sum", field: "amount" },
});
export const usersMetric = dailyMetric("events-users", {
  measure: { fn: "countDistinct", field: "userRef" },
});
export const usersWithoutComparisonMetric = defineMetric({
  ...usersMetric,
  id: "events-users-no-comparison",
  comparePrevious: false,
});
export const averageMetric = dailyMetric("events-average", {
  measure: { fn: "avg", field: "amount" },
});
export const maximumMetric = dailyMetric("events-maximum", {
  measure: { fn: "max", field: "amount" },
});
export const snapshotMetric = countOf(eventsTable, "events-snapshot", { where: { status: "ok" } });
export const globalMetric = countOf(globalTable, "global-count", { scopes: ["system"] });

export const ALL_TEST_METRICS: readonly MetricDefinition[] = [
  countMetric,
  byStatusMetric,
  byStatusOverTimeMetric,
  byUserMetric,
  stackedMetric,
  amountMetric,
  usersMetric,
  usersWithoutComparisonMetric,
  averageMetric,
  maximumMetric,
  snapshotMetric,
  globalMetric,
];

const activeFiles = (id: string, changes: Changes) =>
  countOf(filesTable, id, { where: { archived: false }, ...changes });

export const filesCountMetric = activeFiles("files-count", { filters: { folderId: "folderId" } });
export const filesByKindMetric = activeFiles("files-by-kind", {
  groupBy: "kind",
  filters: { folderId: "folderId", kind: "kind", sizeClass: "sizeClass" },
});
/** A folder and its subfolders, looked up in the assignment table. */
export const filesInFolderTreeMetric = activeFiles("files-in-folder-tree", {
  filters: {
    treeFolderId: {
      column: "folderId",
      valueKind: "uuid",
      resolve: async (folderId, ctx) => {
        const rows = await ctx.db.selectMany(folderTreeTable, { parentId: folderId });
        return rows.flatMap((row) => (typeof row["childId"] === "string" ? [row["childId"]] : []));
      },
    },
  },
  scopes: ["tenant"],
});
/** Its resolver answers with a folder of tenant B, whoever asks. */
export const filesWithForeignIdsMetric = activeFiles("files-foreign-resolver", {
  filters: {
    anyFolder: { column: "folderId", valueKind: "string", resolve: async () => [FOLDER_B1] },
  },
  scopes: ["tenant"],
});

export const userIn = (tenantId: string, role = "TenantAdmin") =>
  createTestUser({ tenantId, roles: [role] });
export const systemAdmin = userIn(TENANT_A, "SystemAdmin");

/** Both metrics features over the seeded probe tables, at 10 March 2026, 12:30 UTC. */
export function metricsSuite(
  metrics: readonly MetricDefinition[],
  features: readonly FeatureDefinition[] = [],
) {
  const stack = setupTestStackForSuite(() => ({
    features: [
      ...features,
      createMetricsFeature({ metrics, now: fixedClock }),
      createSystemMetricsFeature({ metrics, now: fixedClock }),
    ],
  }));
  beforeAll(() => seedProbeTables(stack.db));

  type Metric = { readonly id: string };
  type Payload = Record<string, unknown>;
  const read = (user: SessionUser, { id }: Metric, payload: Payload = {}, scope?: MetricScope) =>
    stack.http.queryOk<MetricResult>(metricQueryName(scope ?? "tenant", id), payload, user);

  return {
    stack,
    read,
    readAll: (metric: Metric, payload?: Payload) => read(systemAdmin, metric, payload, "system"),
    async statusOf(user: SessionUser, { id }: Metric, payload: Payload = {}, scope?: MetricScope) {
      const name = metricQueryName(scope ?? "tenant", id);
      return (await stack.http.query(name, payload, user)).status;
    },
  };
}
