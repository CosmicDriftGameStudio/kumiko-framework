// The perTenant job that writes the search index of an entity anew. Its fan-out over the tenants
// needs getActiveTenantIds, so the handler is called directly with the context of one tenant.

import { expect, test } from "bun:test";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  createTenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type JobContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { reindexEntityJob } from "../handlers/reindex-entity.job.ts";
import { jobContext, jobsStage, onCappedPool } from "./jobs-stage.ts";

// Operators trigger the job by this name through jobs:write:trigger.
const REINDEX_ENTITY_JOB = "jobs:job:reindex-entity";
const admin = TestUsers.admin;

function searchableEntity(name: string, table: string) {
  const field = { required: true, searchable: true, personal: false } as const;
  const fields = { name: createTextField({ ...field, reason: "technical_reference" }) };
  const entity = createEntity({ name, table, fields });
  return {
    entity,
    executor: createEventStoreExecutor(buildEntityTable(entity), entity, { entityName: name }),
  };
}
const widget = searchableEntity("widget", "read_reindex_job_widgets");
const slowWidget = searchableEntity("slow-widget", "read_reindex_job_slow_widgets");

const stack = jobsStage([
  defineFeature("reindex-job-test", (r) => {
    r.entity(slowWidget.entity);
    r.entity(widget.entity);
  }),
]);

/** A row that was never indexed live, because no test runs the event dispatcher. */
async function unindexedRow({ executor }: typeof widget, name: string): Promise<string> {
  const tenantDb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
  const created = await executor.create({ name }, admin, tenantDb);
  if (!created.isSuccess) throw new Error("seed failed");
  return String(created.data.id);
}
const found = async (term: string, filterType: string) =>
  (await stack.search.search(admin.tenantId, term, { filterType })).map((hit) => hit.entityId);

test("the job is registered under the name operators trigger it by", () => {
  expect(stack.registry.getJob(REINDEX_ENTITY_JOB)).toMatchObject({
    handler: reindexEntityJob,
    perTenant: true,
    trigger: { manual: true },
  });
});

test.each([
  ["called directly", "backfillable", () => reindexEntityJob],
  ["from the registry", "resolved", () => stack.registry.getJob(REINDEX_ENTITY_JOB)?.handler],
])("the handler %s indexes the rows of its tenant", async (_how, term, handler) => {
  const id = await unindexedRow(widget, `${term} widget`);
  expect(await found(term, "widget")).toEqual([]);
  await handler()?.({ entity: "widget" }, jobContext(stack));
  expect(await found(term, "widget")).toContain(id);
});

test("the batch scan outlasts the statement_timeout of its pool", async () => {
  const id = await unindexedRow(slowWidget, "Slow Scan Widget");
  // The scan reads this view, so every row takes longer than the timeout.
  await asRawClient(stack.db).unsafe(
    `ALTER TABLE "read_reindex_job_slow_widgets" RENAME TO "read_reindex_job_slow_widgets_base"`,
  );
  await asRawClient(stack.db).unsafe(
    `CREATE VIEW "read_reindex_job_slow_widgets" WITH (security_invoker = true) AS
       SELECT *, pg_sleep(0.5)::text AS scan_delay FROM "read_reindex_job_slow_widgets_base"`,
  );
  await onCappedPool(stack, (db) =>
    reindexEntityJob({ entity: "slow-widget" }, jobContext(stack, { db })),
  );
  expect(await found("slow scan", "slow-widget")).toContain(id);
});

test("without a tenant, as after a fan-out misfire, the job does nothing", async () => {
  const { db, registry, search } = stack;
  const services = { searchAdapter: search, extensions: {} };
  // @cast-boundary test-seam — deliberately no systemUser: proves the no-tenant fan-out-misfire path
  const context = { db, registry, services } as unknown as JobContext;
  await expect(reindexEntityJob({ entity: "widget" }, context)).resolves.toBeUndefined();
});
test("a missing search adapter is an error", async () => {
  const { db, registry } = stack;
  const services = { extensions: {} };
  // @cast-boundary test-seam — deliberately no searchAdapter: proves the missing-adapter throw
  const context = { db, registry, services, systemUser: admin } as unknown as JobContext;
  await expect(reindexEntityJob({ entity: "widget" }, context)).rejects.toThrow(/searchAdapter/);
});
test("a missing system db is an error", async () => {
  const { db, registry, search } = stack;
  const services = { searchAdapter: search, extensions: {} };
  // @cast-boundary test-seam — deliberately no systemDb: proves the missing-systemDb throw
  const context = { db, registry, services, systemUser: admin } as unknown as JobContext;
  await expect(reindexEntityJob({ entity: "widget" }, context)).rejects.toThrow(/systemDb/);
});
// The runner derives both from one value, so this only proves that the self-check is wired.
test("a system db of another tenant than the system user's is refused", async () => {
  const context = jobContext(stack, { systemTenantId: TestUsers.otherTenant.tenantId });
  await expect(reindexEntityJob({ entity: "widget" }, context)).rejects.toThrow(
    /tenant self-check failed/,
  );
});
