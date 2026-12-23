// Real-stack gate (Postgres + JWT + HTTP) for perform-as-pipeline;
// pipeline-vertical-slice.test.ts covers the same surface against an empty ctx mock.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { table, text, timestamp, uniqueIndex, uuid } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { defineFeature } from "../define-feature.ts";
import { defineWriteHandler } from "../define-handler.ts";
import { createEntity, createTextField } from "../factories.ts";
import { stepsPipeline } from "../pipeline.ts";

// The registry prepends "<feature>:write:", so `name` is the short form only. Resolvers capture
// `event` from the build closure because PipelineCtx does not carry the pipeline's TPayload.
function adminHandler<TSchema extends z.ZodType, TData>(
  name: string,
  schema: TSchema,
  build: Parameters<typeof stepsPipeline<z.infer<TSchema>, TData>>[0],
) {
  return defineWriteHandler({
    name,
    schema,
    access: { roles: ["Admin"] },
    perform: stepsPipeline<z.infer<TSchema>, TData>(build),
  });
}

const ok = <TData>(data: TData) => ({ isSuccess: true as const, data });
const noPayload = z.object({});

// Read-side log, not an aggregate (so no r.entity). The conflict key carries tenantId, otherwise
// one tenant's upsert would overwrite another tenant's row.
const pipelineDemoLogTable = table(
  "pipeline_demo_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    correlationId: text("correlation_id").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tenantCorrelationIdx: uniqueIndex("pipeline_demo_log_tenant_correlation_idx").on(
      t.tenantId,
      t.correlationId,
    ),
  }),
);

// Registered via r.entity, so the boot validator rejects unsafeProjection.* targeting it.
const widgetEntity = createEntity({
  name: "widget",
  table: "pipeline_widget",
  fields: { label: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const widgetTable = buildEntityTable(widgetEntity);
const executor = createEventStoreExecutor(widgetTable, widgetEntity, { entityName: "widget" });
const createdId = (steps: Readonly<Record<string, unknown>>) =>
  (steps["widget"] as { id: string }).id;

const echoHandler = adminHandler<
  z.ZodObject<{ greeting: z.ZodString }>,
  { echoed: string; from: string }
>("echo", z.object({ greeting: z.string() }), ({ event, r }) => [
  r.step.return(() => ok({ echoed: event.payload.greeting, from: event.user.id })),
]);

const explodeHandler = adminHandler<typeof noPayload, never>("explode", noPayload, ({ r }) => [
  r.step.return(() => {
    throw new Error("boom");
  }),
]);

const compoundSchema = z.object({ base: z.number() });
const compoundHandler = adminHandler<typeof compoundSchema, { sum: number; userId: string }>(
  "compound",
  compoundSchema,
  ({ event, r }) => [
    r.step.compute("offset", () => 100),
    r.step.compute("doubledBase", () => event.payload.base * 2),
    r.step.return(({ steps }) =>
      ok({
        sum: (steps["offset"] as number) + (steps["doubledBase"] as number),
        userId: event.user.id,
      }),
    ),
  ],
);

const logSchema = z.object({ correlationId: z.string(), message: z.string() });
const logHandler = adminHandler<typeof logSchema, { correlationId: string }>(
  "log",
  logSchema,
  ({ event, r }) => [
    r.step.unsafeProjectionUpsert({
      table: pipelineDemoLogTable,
      on: ["tenantId", "correlationId"],
      row: () => ({
        tenantId: event.user.tenantId,
        correlationId: event.payload.correlationId,
        message: event.payload.message,
      }),
    }),
    r.step.return(() => ok({ correlationId: event.payload.correlationId })),
  ],
);

const labelSchema = z.object({ label: z.string() });
const widgetCreateHandler = adminHandler<typeof labelSchema, { id: string }>(
  "widget:create",
  labelSchema,
  ({ event, r }) => [
    r.step.aggregate.create("widget", { executor, data: () => ({ label: event.payload.label }) }),
    r.step.return(({ steps }) => ok({ id: createdId(steps) })),
  ],
);

// Creates a widget and appends a custom event to the same stream (several events per call).
const annotateSchema = z.object({ label: z.string(), note: z.string() });
const annotateHandler = adminHandler<typeof annotateSchema, { id: string }>(
  "widget:annotate",
  annotateSchema,
  ({ event, r }) => [
    r.step.aggregate.create("widget", { executor, data: () => ({ label: event.payload.label }) }),
    r.step.aggregate.appendEvent({
      aggregateId: ({ steps }) => createdId(steps),
      blindAppendReason:
        "the step appends an annotation to a stream the same pipeline just created; ordering is not under test",
      aggregateType: "widget",
      type: "demo-pipeline:event:annotated",
      payload: () => ({ note: event.payload.note }),
    }),
    r.step.return(({ steps }) => ok({ id: createdId(steps) })),
  ],
);

const widgetUpdateSchema = z.object({ id: z.uuid(), label: z.string() });
const widgetUpdateHandler = adminHandler<typeof widgetUpdateSchema, { id: string }>(
  "widget:update",
  widgetUpdateSchema,
  ({ event, r }) => [
    r.step.aggregate.update("widget", {
      executor,
      id: () => event.payload.id,
      changes: () => ({ label: event.payload.label }),
      // Single user, so last-write-wins is fine here; version checks are tested elsewhere.
      skipOptimisticLock: true,
    }),
    r.step.return(({ steps }) => ok({ id: createdId(steps) })),
  ],
);

// Omits the required `label`: executor.create returns a WriteFailure which the step re-raises.
const widgetBrokenHandler = adminHandler<z.ZodType<Record<string, never>>, { id: string }>(
  "widget:create-broken",
  z.object({}),
  ({ r }) => [
    r.step.aggregate.create("widget", { executor, data: () => ({}) }),
    r.step.return(({ steps }) => ok({ id: createdId(steps) })),
  ],
);

const widgetCreateThenThrowHandler = adminHandler<typeof labelSchema, never>(
  "widget:create-then-throw",
  labelSchema,
  ({ event, r }) => [
    r.step.aggregate.create("widget", { executor, data: () => ({ label: event.payload.label }) }),
    r.step.compute("explode", () => {
      throw new Error("rollback-test: throwing AFTER aggregate.create");
    }),
    r.step.return(ok(undefined as never)),
  ],
);

const forEachThenThrowSchema = z.object({ labels: z.array(z.string()).min(2) });
const forEachThenThrowHandler = adminHandler<typeof forEachThenThrowSchema, never>(
  "widget:foreach-then-throw",
  forEachThenThrowSchema,
  ({ event, r }) => [
    r.step.forEach({
      over: () => event.payload.labels,
      as: "label",
      do: [
        r.step.aggregate.create("widget", {
          executor,
          data: ({ scope }) => ({ label: scope["label"] as string }),
        }),
        r.step.compute("checkBoom", ({ scope }) => {
          if (scope["label"] === "BOOM") {
            throw new Error("rollback-test: forEach iteration threw mid-loop");
          }
          return null;
        }),
      ],
    }),
    r.step.return(ok(undefined as never)),
  ],
);

// `label: string | null` instead of a narrowing union, which TData would not infer cleanly.
const idSchema = z.object({ id: z.uuid() });
const lookupHandler = adminHandler<typeof idSchema, { found: boolean; label: string | null }>(
  "widget:lookup",
  idSchema,
  ({ event, r }) => [
    r.step.read.findOne("widget", {
      table: widgetTable,
      where: () => ({ id: event.payload.id }),
    }),
    r.step.return(({ steps }) => {
      const row = steps["widget"] as { label?: string } | null;
      return ok({ found: row !== null, label: row?.label ?? null });
    }),
  ],
);

function countHandler(name: string, limit?: number) {
  return adminHandler<z.ZodType<Record<string, never>>, { count: number }>(
    name,
    z.object({}),
    ({ r }) => [
      r.step.read.findMany("widgets", {
        table: widgetTable,
        ...(limit !== undefined && { limit }),
      }),
      r.step.return(({ steps }) => ok({ count: (steps["widgets"] as readonly unknown[]).length })),
    ],
  );
}

const purgeLogSchema = z.object({ correlationId: z.string() });
const purgeLogHandler = adminHandler<typeof purgeLogSchema, { ok: true }>(
  "log:purge",
  purgeLogSchema,
  ({ event, r }) => [
    r.step.unsafeProjectionDelete({
      table: pipelineDemoLogTable,
      where: () => ({ correlationId: event.payload.correlationId }),
    }),
    r.step.return(ok({ ok: true })),
  ],
);

// branch: log only when the message is non-empty.
const conditionalLogHandler = adminHandler<typeof logSchema, { ok: true }>(
  "log:conditional",
  logSchema,
  ({ event, r }) => [
    r.step.branch({
      if: () => event.payload.message.length > 0,
      onTrue: [
        r.step.unsafeProjectionUpsert({
          table: pipelineDemoLogTable,
          on: ["tenantId", "correlationId"],
          row: () => ({
            tenantId: event.user.tenantId,
            correlationId: event.payload.correlationId,
            message: event.payload.message,
          }),
        }),
      ],
    }),
    r.step.return(ok({ ok: true })),
  ],
);

const bulkLogSchema = z.object({ correlationIds: z.array(z.string()) });
const bulkLogHandler = adminHandler<typeof bulkLogSchema, { count: number }>(
  "log:bulk",
  bulkLogSchema,
  ({ event, r }) => [
    r.step.forEach({
      over: () => event.payload.correlationIds,
      as: "correlationId",
      do: [
        r.step.unsafeProjectionUpsert({
          table: pipelineDemoLogTable,
          on: ["tenantId", "correlationId"],
          row: ({ scope }) => ({
            tenantId: event.user.tenantId,
            correlationId: scope["correlationId"] as string,
            message: "bulk",
          }),
        }),
      ],
    }),
    r.step.return(() => ok({ count: event.payload.correlationIds.length })),
  ],
);

const demoPipelineFeature = defineFeature("demoPipeline", (r) => {
  r.requires.projection("pipeline_demo_log");
  r.entity(widgetEntity);
  r.defineEvent("annotated", z.object({ note: z.string() }), { piiFields: "none" });
  r.writeHandler(echoHandler);
  r.writeHandler(explodeHandler);
  r.writeHandler(compoundHandler);
  r.writeHandler(logHandler);
  r.writeHandler(widgetCreateHandler);
  r.writeHandler(widgetBrokenHandler);
  r.writeHandler(widgetCreateThenThrowHandler);
  r.writeHandler(forEachThenThrowHandler);
  r.writeHandler(widgetUpdateHandler);
  r.writeHandler(annotateHandler);
  r.writeHandler(lookupHandler);
  r.writeHandler(countHandler("widget:list"));
  r.writeHandler(countHandler("widget:list-one", 1));
  r.writeHandler(purgeLogHandler);
  r.writeHandler(conditionalLogHandler);
  r.writeHandler(bulkLogHandler);
});

let stack: TestStack;
const admin = TestUsers.admin;

async function post<TData>(
  handler: string,
  payload: unknown,
  user: typeof admin | typeof TestUsers.user = admin,
) {
  const res = await stack.http.write(`demo-pipeline:write:${handler}`, payload, user);
  const body = (await res.json()) as { isSuccess: boolean; data: TData; error: { code: string } };
  return { status: res.status, body };
}

async function createWidget(label: string): Promise<string> {
  return (await post<{ id: string }>("widget:create", { label })).body.data.id;
}

const widgets = () => selectMany(stack.db, widgetTable);
const events = () => selectMany(stack.db, eventsTable);
const logRows = (correlationId?: string) =>
  selectMany(
    stack.db,
    pipelineDemoLogTable,
    correlationId === undefined ? undefined : { correlationId },
  );

describe("defineWriteHandler({ perform: stepsPipeline(...) }) — real dispatcher path", () => {
  beforeAll(async () => {
    stack = await setupTestStack({ features: [demoPipelineFeature] });
    // Not an entity, so the entity projection tables push does not pick it up.
    await unsafePushTables(stack.db, { pipeline_demo_log: pipelineDemoLogTable });
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  beforeEach(async () => {
    // biome-ignore lint/suspicious/noExplicitAny: test cast
    await asRawClient(stack.db).unsafe(`DELETE FROM "${(pipelineDemoLogTable as any).tableName}"`);
    await resetTestTables(stack.db, [widgetTable, eventsTable]);
  });

  test("HTTP write call goes through dispatcher → pipeline-runner → r.step.return", async () => {
    const { status, body } = await post("echo", { greeting: "hallo welt" });
    expect(status).toBe(200);
    expect(body.isSuccess).toBe(true);
    expect(body.data).toEqual({ echoed: "hallo welt", from: admin.id });
  });

  test.each<[string, unknown, typeof admin | typeof TestUsers.user, number, string]>([
    ["Zod validation (before pipeline)", { greeting: 42 }, admin, 400, "validation_error"],
    [
      "the role check (access before pipeline)",
      { greeting: "should not pass" },
      TestUsers.user,
      403,
      "access_denied",
    ],
  ])("dispatcher rejects the call on %s", async (_case, payload, user, expectedStatus, code) => {
    const { status, body } = await post("echo", payload, user);
    expect(status).toBe(expectedStatus);
    expect(body.isSuccess).toBe(false);
    expect(body.error.code).toBe(code);
  });

  test("compute steps thread results into the return resolver via the real ctx", async () => {
    const { status, body } = await post<{ sum: number; userId: string }>("compound", { base: 7 });
    expect(status).toBe(200);
    expect(body.isSuccess).toBe(true);
    // 100 (offset) + 14 (base * 2) = 114
    expect(body.data.sum).toBe(114);
    expect(body.data.userId).toBe(admin.id);
  });

  test("unsafeProjectionUpsert writes a row to a declared read-side table", async () => {
    const { status } = await post("log", { correlationId: "corr-1", message: "first write" });
    expect(status).toBe(200);

    const rows = await logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      correlationId: "corr-1",
      message: "first write",
      tenantId: admin.tenantId,
    });
  });

  test("unsafeProjectionUpsert: second write with the same key updates, not inserts", async () => {
    await post("log", { correlationId: "corr-2", message: "v1" });
    await post("log", { correlationId: "corr-2", message: "v2 — overwritten" });

    const rows = await logRows("corr-2");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["message"]).toBe("v2 — overwritten");
  });

  test("aggregate.create opens a stream and lands the SaveContext under steps.<name>", async () => {
    const { status, body } = await post<{ id: string }>("widget:create", { label: "first widget" });
    expect(status).toBe(200);
    expect(body.isSuccess).toBe(true);
    expect(body.data.id).toMatch(/^[0-9a-f-]{36}$/i);

    // The executor's inline projection writes the widget row in the same TX.
    const rows = await widgets();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: "first widget", id: body.data.id });
  });

  test("aggregate.update writes a delta event + projection row on an existing stream", async () => {
    const widgetId = await createWidget("before");

    const updated = await post<{ id: string }>("widget:update", { id: widgetId, label: "after" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.id).toBe(widgetId);

    const rows = await selectMany(stack.db, widgetTable, { id: widgetId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: widgetId, label: "after" });
  });

  test("aggregate.appendEvent writes a domain event onto the same stream", async () => {
    const payload = { label: "annotated widget", note: "first note" };
    const { status, body } = await post<{ id: string }>("widget:annotate", payload);
    expect(status).toBe(200);

    const stream = await selectMany(stack.db, eventsTable, { aggregateId: body.data.id });
    const types = stream.map((e) => e["type"]);
    expect(types).toContain("demo-pipeline:event:annotated");
    expect(types.length).toBeGreaterThanOrEqual(2); // created + annotated
  });

  test("aggregate.create executor failure surfaces as a write failure without a row", async () => {
    const before = await widgets();
    const { status, body } = await post("widget:create-broken", {});
    // The exact status is not pinned: schema validation is 4xx, a DB constraint may be 5xx.
    expect(status).not.toBe(200);
    expect(body.isSuccess).toBe(false);
    expect(body.error.code).toBeDefined();
    expect(await widgets()).toHaveLength(before.length);
  });

  test("read.findOne returns the row when present and null when not", async () => {
    const widgetId = await createWidget("lookup-target");

    const hit = await post("widget:lookup", { id: widgetId });
    expect(hit.body.data).toEqual({ found: true, label: "lookup-target" });

    const miss = await post("widget:lookup", { id: "00000000-0000-4000-8000-000000000000" });
    expect(miss.body.data).toEqual({ found: false, label: null });
  });

  test("read.findMany returns the row array (count matches table state)", async () => {
    await createWidget("list-1");
    await createWidget("list-2");
    const { status, body } = await post<{ count: number }>("widget:list", {});
    expect(status).toBe(200);
    expect(body.data.count).toBe(2);
  });

  test("read.findMany honours the limit argument", async () => {
    await createWidget("limit-test-1");
    await createWidget("limit-test-2");
    expect((await widgets()).length).toBeGreaterThanOrEqual(2);

    const { status, body } = await post<{ count: number }>("widget:list-one", {});
    expect(status).toBe(200);
    expect(body.data.count).toBe(1);
  });

  test("unsafeProjectionDelete is a silent no-op when the where clause matches nothing", async () => {
    expect(await logRows("no-match-id")).toHaveLength(0);

    const { status, body } = await post("log:purge", { correlationId: "no-match-id" });
    expect(status).toBe(200);
    expect(body.isSuccess).toBe(true);
  });

  test("unsafeProjectionDelete removes matching rows from the read-side table", async () => {
    await post("log", { correlationId: "to-purge", message: "delete-me" });
    expect(await logRows("to-purge")).toHaveLength(1);

    const { status } = await post("log:purge", { correlationId: "to-purge" });
    expect(status).toBe(200);
    expect(await logRows("to-purge")).toHaveLength(0);
  });

  test("branch.onTrue runs the side effect when the condition is truthy", async () => {
    const payload = { correlationId: "branch-truthy", message: "real" };
    expect((await post("log:conditional", payload)).status).toBe(200);
    const rows = await logRows("branch-truthy");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["message"]).toBe("real");
  });

  test("branch.onTrue is skipped when the condition is falsy (no row written)", async () => {
    const payload = { correlationId: "branch-falsy", message: "" };
    expect((await post("log:conditional", payload)).status).toBe(200);
    expect(await logRows("branch-falsy")).toHaveLength(0);
  });

  test("forEach.do iterates side effects per item", async () => {
    const ids = ["bulk-a", "bulk-b", "bulk-c"];
    const { status, body } = await post<{ count: number }>("log:bulk", { correlationIds: ids });
    expect(status).toBe(200);
    expect(body.data.count).toBe(3);

    const rows = await logRows();
    expect(rows.map((r) => r["correlationId"]).sort()).toEqual(ids.slice().sort());
  });

  test("a step that throws maps to a standard write failure (dispatcher catch)", async () => {
    const { status, body } = await post("explode", {});
    expect(status).toBe(500);
    expect(body.isSuccess).toBe(false);
    expect(body.error.code).toBe("internal_error");
  });

  test("aggregate.create rolls back when a later step throws (no event, no row)", async () => {
    const beforeWidgets = await widgets();
    const beforeEvents = await events();

    const { status } = await post("widget:create-then-throw", { label: "should-not-persist" });
    expect(status).toBe(500);
    expect((await widgets()).length).toBe(beforeWidgets.length);
    expect((await events()).length).toBe(beforeEvents.length);
  });

  // forEach has its own scope save/restore and sub-step runner, a path separate from the above.
  test("forEach mid-iteration throw rolls back ALL prior iterations", async () => {
    const beforeWidgets = await widgets();

    const labels = ["first-ok", "BOOM", "third-never-runs"];
    const { status } = await post("widget:foreach-then-throw", { labels });
    expect(status).toBe(500);
    expect((await widgets()).length).toBe(beforeWidgets.length);
  });
});
