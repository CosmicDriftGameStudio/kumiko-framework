// A test stack boots with row-level security on: every request, job and system-scoped handler
// runs as the non-bypass application role, and only a declared way out sees another tenant.
import { beforeEach, describe, expect, test } from "bun:test";
import { runJob } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { integer, table, text, uuid } from "../../db/dialect.ts";
import { extractPgError } from "../../db/pg-error.ts";
import { readRowLevelSecurityState } from "../../db/queries/rls-catalog.ts";
import { type AnyDb, asRawClient, insertOne, selectMany } from "../../db/query.ts";
import { rowLevelSecurityModeOf } from "../../db/row-level-security-connection.ts";
import {
  assertNoActiveRowLevelSecurityScope,
  runInRowLevelSecurityScope,
  runInSystemRowLevelSecurityScope,
  systemScopedRunner,
  tenantRowLevelSecurityScope,
} from "../../db/row-level-security-scope.ts";
import { createTenantDb, type TenantDb } from "../../db/tenant-db.ts";
import { tenantDbRunner } from "../../db/tenant-db-runner.ts";
import {
  createEntity,
  createEntityExecutor,
  defineApply,
  defineFeature,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
  type TenantId,
} from "../../engine/index.ts";
import { stepsPipeline } from "../../engine/pipeline.ts";
import { createSystemUser } from "../../engine/system-user.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { pipelineStage, plainText, saveWidget, widgetExecutor } from "./pipeline-stage.ts";

const { admin, otherTenant: other } = TestUsers;
const REASON = "row-level security test reads and writes across tenants";
const access = { roles: ["Admin"] };

const itemsTable = table("rls_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label").notNull(),
});
const countsTable = table("rls_counts", {
  widgetName: text("widget_name").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  widgetCount: integer("widget_count").notNull().default(0),
});
const globalNoteEntity = createEntity({
  name: "global-note",
  table: "read_rls_global_notes",
  tenancy: "global",
  systemStream: true,
  fields: { label: plainText },
});
const globalNote = createEntityExecutor(globalNoteEntity);

const sortedLabels = (rows: readonly { label: string }[]) =>
  rows.map(({ label }) => label).toSorted();
const labelsIn = async (db: AnyDb | TenantDb) =>
  sortedLabels(await selectMany<{ label: string }>(db, itemsTable));

function systemDbOf({ systemDb }: HandlerContext) {
  if (!systemDb) throw new Error("expected ctx.systemDb on a systemScope() handler");
  return systemDb;
}
const readAllSchema = z.object({});
const escapeHatch = { reason: REASON, grants: ["unsafeRaw"] } as const;

const rlsFeature = defineFeature("rls", (r) => {
  r.requires.projection("rls_items");
  r.entity(globalNoteEntity);
  r.projection({
    name: "per-name",
    source: "widget",
    table: countsTable,
    apply: {
      "widget.created": defineApply<{ name: string }>(async (event, tx) => {
        await asRawClient(tx).unsafe(
          `INSERT INTO rls_counts (widget_name, tenant_id, widget_count) VALUES ($1, $2::uuid, 1)
           ON CONFLICT (widget_name) DO UPDATE SET widget_count = rls_counts.widget_count + 1`,
          [event.payload.name, event.tenantId],
        );
      }),
    },
  });
  r.writeHandler({
    name: "raw",
    schema: readAllSchema,
    access,
    escapeHatch,
    handler: async (_event, ctx) => ({
      isSuccess: true,
      data: await labelsIn(ctx.db.unsafeRawAllTenants()),
    }),
  });
  r.writeHandler(
    defineWriteHandler({
      name: "read-step",
      schema: readAllSchema,
      access,
      escapeHatch,
      perform: stepsPipeline<z.infer<typeof readAllSchema>, string[]>(({ r: step }) => [
        step.step.read.findMany("items", {
          table: itemsTable,
          unsafeAllTenants: { reason: REASON },
        }),
        step.step.return(({ steps }) => ({
          isSuccess: true as const,
          data: sortedLabels(steps["items"] as readonly { label: string }[]),
        })),
      ]),
    }),
  );
  r.job({
    name: "copy-count",
    trigger: { manual: true },
    handler: async (_payload, ctx) => {
      const seen = await labelsIn(ctx.db);
      await ctx.db.insertOne(itemsTable, { label: `job-saw-${seen.join("+")}` });
    },
  });
});
const rlsSystemFeature = defineFeature("rls-system", (r) => {
  r.systemScope();
  r.writeHandler({
    name: "raw",
    schema: readAllSchema,
    access,
    escapeHatch,
    handler: async (_event, ctx) => ({
      isSuccess: true,
      data: await labelsIn(systemDbOf(ctx).unsafeRaw(REASON)),
    }),
  });
});

const stage = pipelineStage({
  features: [rlsFeature, rlsSystemFeature],
  extraTables: [itemsTable],
  jobs: { consumerLane: "worker" },
});
const { stack } = stage;

beforeEach(async () => {
  await insertOne(stack.db, itemsTable, { tenantId: admin.tenantId, label: "own" });
  await insertOne(stack.db, itemsTable, { tenantId: other.tenantId, label: "foreign" });
});

const inTenantScope = <T>(run: () => Promise<T>) =>
  runInRowLevelSecurityScope(tenantRowLevelSecurityScope(admin.tenantId), run);
const listedBy = (user: SessionUser) => stage.inQuery<string[]>(({ db }) => labelsIn(db), user);

describe("enforcement", () => {
  test("the services' pool shows a row only to a scope it belongs to", async () => {
    const labels = () => labelsIn(stack.unscopedDb);
    expect(rowLevelSecurityModeOf(stack.unscopedDb)).toBe("on");
    expect(await labels()).toEqual([]);
    expect(await inTenantScope(labels)).toEqual(["own"]);
    expect(
      await runInSystemRowLevelSecurityScope("test reads items of all tenants", labels),
    ).toEqual(["foreign", "own"]);
    expect(await labelsIn(stack.db)).toEqual(["foreign", "own"]);
  });

  test("an INSERT for a foreign tenant under a tenant scope lacks the privilege", async () => {
    const refusal = await inTenantScope(() =>
      insertOne(stack.unscopedDb, itemsTable, { tenantId: other.tenantId, label: "x" }).catch(
        (error: unknown) => extractPgError(error)?.code,
      ),
    );
    expect(refusal).toBe("42501");
  });

  test("assertNoActiveRowLevelSecurityScope throws inside a scope and passes outside", async () => {
    const probe = () => assertNoActiveRowLevelSecurityScope("probe");
    expect(probe).not.toThrow();
    await runInSystemRowLevelSecurityScope(
      "test probes the leak assertion from inside a system scope",
      async () => expect(probe).toThrow(/probe.*active/),
    );
  });

  test("every framework table with a tenant_id is forced under the isolation policy", async () => {
    const tables = await asRawClient(stack.db).unsafe<{ name: string }>(
      `SELECT table_name AS name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'tenant_id' AND table_name LIKE 'kumiko\\_%'
       ORDER BY table_name`,
    );
    const states = tables.map(async ({ name }) => {
      const state = await readRowLevelSecurityState(stack.unscopedDb, "public", name);
      const policies = state?.policies.map((policy) => policy.name);
      return { name, enabled: state?.enabled, forced: state?.forced, policies };
    });
    const isolated = { enabled: true, forced: true, policies: ["kumiko_tenant_isolation"] };
    expect(await Promise.all(states)).toEqual([
      { name: "kumiko_archived_streams", ...isolated },
      { name: "kumiko_events", ...isolated },
      { name: "kumiko_snapshots", ...isolated },
    ]);
  });
});

test("a tenant TenantDb does not inherit the system scope pinned onto its runner", async () => {
  const db = systemScopedRunner(
    stack.unscopedDb,
    "test pins a system-scoped runner over the unscoped db",
  );
  const { tenantId } = admin;
  const tenantDb = createTenantDb({ db, tenantId });
  const systemDb = createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "test builds a system-mode handle over a pinned runner",
  });

  expect(await inTenantScope(() => labelsIn(tenantDbRunner(tenantDb)))).toEqual(["own"]);
  expect(await labelsIn(tenantDb)).toEqual(["own"]);
  expect(await inTenantScope(() => labelsIn(tenantDbRunner(systemDb)))).toEqual(["foreign", "own"]);
});

describe("over HTTP", () => {
  test("a write lands in the caller's tenant and the other tenant sees nothing of it", async () => {
    await stage.inHandler(({ db }) => db.insertOne(itemsTable, { label: "via-http" }));
    expect(await listedBy(admin)).toEqual(["own", "via-http"]);
    expect(await listedBy(other)).toEqual(["foreign"]);
  });

  test.each([
    ["ctx.db.unsafeRawAllTenants()", "rls:write:raw"],
    ["an unsafeAllTenants read step", "rls:write:read-step"],
    ["ctx.systemDb.unsafeRaw()", "rls-system:write:raw"],
  ])("%s with an escapeHatch sees the foreign rows", async (_way, type) => {
    expect(await stack.http.writeOk<string[]>(type, {}, admin)).toEqual(["foreign", "own"]);
  });

  test("a system-scoped handler writes for another tenant through systemDb", async () => {
    await stage.system.inHandler((ctx) =>
      insertOne(systemDbOf(ctx).acknowledgeCrossTenant(REASON), itemsTable, {
        tenantId: other.tenantId,
        label: "by-system",
      }),
    );
    expect(await listedBy(other)).toEqual(["by-system", "foreign"]);
    expect(await listedBy(admin)).toEqual(["own"]);
  });

  test("a system request leaves no scope behind on the pool", async () => {
    const seen = await stage.system.inHandler<string[]>((ctx) =>
      labelsIn(systemDbOf(ctx).acknowledgeCrossTenant(REASON)),
    );
    expect(seen).toEqual(["foreign", "own"]);
    expect(await inTenantScope(() => labelsIn(stack.unscopedDb))).toEqual(["own"]);
    expect(await labelsIn(stack.unscopedDb)).toEqual([]);
  });

  test("a job reads and writes the rows of its own tenant only", async () => {
    await runJob(stack, "rls:job:copy-count", { tenantId: admin.tenantId });
    expect(await listedBy(admin)).toEqual(["job-saw-own", "own"]);
    expect(await listedBy(other)).toEqual(["foreign"]);
  });

  const peek = () => labelsIn(stack.unscopedDb);
  const tenantPeek = () => stage.commandOf(peek);
  const systemPeek = () => stage.system.commandOf(peek);
  const all = ["foreign", "own"];
  test.each([
    ["system, tenant", () => [systemPeek(), tenantPeek()], [all, ["own"]]],
    ["tenant, system", () => [tenantPeek(), systemPeek()], [["own"], all]],
    ["tenant, tenant", () => [tenantPeek(), tenantPeek()], [["own"], ["own"]]],
  ])("each command of a batch keeps its own scope: %s", async (_order, commands, labels) => {
    const body = await (await stack.http.batch(commands(), admin)).json();
    expect(body).toMatchObject({ isSuccess: true, results: labels.map((data) => ({ data })) });
  });
});

describe("the event write path", () => {
  // The row's tenant comes from the payload, the stream stays in the tenant of `user`.
  async function createIn(tenantId: TenantId, user: SessionUser, db: TenantDb) {
    const created = await widgetExecutor.create({ name: "leak", tenantId }, user, db);
    return created.isSuccess ? { id: created.data.id } : created;
  }

  test("the executor refuses a projection row for another tenant", async () => {
    const response = await stage.attempt(({ db }, user) => createIn(other.tenantId, user, db));
    expect((await response.json()).error.code).toBe("access_denied");
    expect(await stage.widgetNames()).toEqual([]);
  });

  // The framework system user passes the executor's guard, so only the policy can stop the row.
  test("Postgres rejects it where the executor lets it through", async () => {
    const response = await stage.attempt(({ db }, { tenantId }) =>
      createIn(other.tenantId, createSystemUser(tenantId), db),
    );
    const { error } = await response.json();
    expect(error.code).toBe("internal_error");
    expect(JSON.stringify(error.details)).toMatch(/row-level security/);
    expect(await stage.widgetNames()).toEqual([]);
  });

  test("a system scope may write it, and a rebuild keeps every tenant's row", async () => {
    await stage.inHandler(({ db }, user) => saveWidget("own", user, db));
    await stage.system.inHandler((ctx, user) =>
      createIn(other.tenantId, user, systemDbOf(ctx).acknowledgeCrossTenant(REASON)),
    );
    const expectBoth = async () => {
      expect(await stage.widgetNames({ tenantId: admin.tenantId })).toEqual(["own"]);
      expect(await stage.widgetNames({ tenantId: other.tenantId })).toEqual(["leak"]);
    };
    await expectBoth();
    await stage.rebuild("stage:projection:widget-entity", { db: stack.unscopedDb });
    await expectBoth();
  });

  test("a global entity written under a tenant scope projects as system", async () => {
    await stage.inHandler(({ db }, user) => globalNote.executor.create({ label: "all" }, user, db));
    expect(await stage.rows(globalNote.table)).toMatchObject([{ label: "all" }]);
  });

  test("a rebuild keeps flags, policies and the rows of both tenants", async () => {
    for (const user of [admin, other]) {
      await stage.inHandler(({ db }) => saveWidget(user.tenantId, user, db), user);
    }
    const rebuilt = async () => {
      await stage.rebuild("rls:projection:per-name", { db: stack.unscopedDb });
      return {
        rows: await stage.rows(countsTable),
        state: await readRowLevelSecurityState(stack.unscopedDb, "public", "rls_counts"),
      };
    };
    const before = await rebuilt();
    expect(before.rows).toHaveLength(2);
    expect(before.state).toMatchObject({ enabled: true, forced: true });
    expect(await rebuilt()).toEqual(before);
  });
});
