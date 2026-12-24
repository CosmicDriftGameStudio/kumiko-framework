// Write handlers built from pipeline steps, called over HTTP on the real stack: what the steps
// store, what they read, what they report, and that a failing step leaves nothing behind.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  clearTables,
  createRecordingProvider,
  emptyStackBeforeEachTest,
  outcomeOf,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { entityStore, requiredText } from "../../db/__tests__/db-stage.ts";
import { table, text, uniqueIndex, uuid } from "../../db/dialect.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  createEntity,
  defineFeature,
  defineWriteHandler,
  type SessionUser,
  stepsPipeline,
} from "../index.ts";

const { admin, user: member } = TestUsers;

// A read-side log, not an entity. The conflict key carries tenantId, otherwise the upsert of one
// tenant would overwrite the row of another.
const logTable = table(
  "pipeline_demo_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    correlationId: text("correlation_id").notNull(),
    message: text("message").notNull(),
  },
  (t) => ({
    key: uniqueIndex("pipeline_demo_log_tenant_correlation_idx").on(t.tenantId, t.correlationId),
  }),
);

const widgetEntity = createEntity({ name: "widget", fields: { label: requiredText } });
const widgetTable = buildEntityTable(widgetEntity);
const executor = createEventStoreExecutor(widgetTable, widgetEntity, { entityName: "widget" });
const widgetIdOf = (steps: Readonly<Record<string, unknown>>) =>
  (steps["widget"] as { id: string }).id;

function handler<TSchema extends z.ZodType>(
  name: string,
  schema: TSchema,
  perform: Parameters<typeof stepsPipeline<z.infer<TSchema>, unknown>>[0],
) {
  const access = { roles: ["Admin"] };
  return defineWriteHandler({ name, schema, access, perform: stepsPipeline(perform) });
}
const ok = (data: unknown) => ({ isSuccess: true as const, data });
const boom = () => {
  throw new Error("boom");
};

const nothing = z.object({});
const labelled = z.object({ label: z.string() });
const logEntry = z.object({ correlationId: z.string(), message: z.string() });

const demoFeature = defineFeature("demo", (feature) => {
  feature.requires.projection("pipeline_demo_log");
  feature.entity(widgetEntity);
  feature.defineEvent("annotated", z.object({ note: z.string() }), { piiFields: "none" });
  feature.metric({ name: "test_step_counter_total", type: "counter", labels: ["step_name"] });

  feature.writeHandler(
    handler("compound", z.object({ base: z.number() }), ({ event, r }) => [
      r.step.compute("offset", () => 100),
      r.step.compute("doubled", () => event.payload.base * 2),
      r.step.return(({ steps }) =>
        ok({ sum: Number(steps["offset"]) + Number(steps["doubled"]), from: event.user.id }),
      ),
    ]),
  );
  feature.writeHandler(handler("explode", nothing, ({ r }) => [r.step.return(boom)]));
  feature.writeHandler(
    handler("observed", nothing, ({ r }) => [
      r.step.compute("traced", ({ obs }) => obs.tracer.startSpan("test:step").end()),
      r.step.compute("metered", ({ obs }) =>
        obs.metrics.inc("test_step_counter_total", { step_name: "metered" }, 1),
      ),
      r.step.return(ok(null)),
    ]),
  );

  // Logs unless the message is empty.
  feature.writeHandler(
    handler("log", logEntry, ({ event, r }) => [
      r.step.branch({
        if: () => event.payload.message.length > 0,
        onTrue: [
          r.step.unsafeProjectionUpsert({
            table: logTable,
            on: ["tenantId", "correlationId"],
            row: () => ({ tenantId: event.user.tenantId, ...event.payload }),
          }),
        ],
      }),
      r.step.return(ok(null)),
    ]),
  );
  feature.writeHandler(
    handler("log-each", z.object({ ids: z.array(z.string()) }), ({ event, r }) => [
      r.step.forEach({
        over: () => event.payload.ids,
        as: "correlationId",
        do: [
          r.step.unsafeProjectionUpsert({
            table: logTable,
            on: ["tenantId", "correlationId"],
            row: ({ scope }) => ({
              tenantId: event.user.tenantId,
              correlationId: scope["correlationId"],
              message: "bulk",
            }),
          }),
        ],
      }),
      r.step.return(ok(null)),
    ]),
  );
  feature.writeHandler(
    handler("purge", z.object({ correlationId: z.string() }), ({ event, r }) => [
      r.step.unsafeProjectionDelete({ table: logTable, where: () => event.payload }),
      r.step.return(ok(null)),
    ]),
  );

  feature.writeHandler(
    handler("create", labelled, ({ event, r }) => [
      r.step.aggregate.create("widget", { executor, data: () => event.payload }),
      r.step.return(({ steps }) => ok(widgetIdOf(steps))),
    ]),
  );
  feature.writeHandler(
    handler("create-broken", nothing, ({ r }) => [
      r.step.aggregate.create("widget", { executor, data: () => ({}) }),
      r.step.return(ok(null)),
    ]),
  );
  feature.writeHandler(
    handler("create-then-throw", labelled, ({ event, r }) => [
      r.step.aggregate.create("widget", { executor, data: () => event.payload }),
      r.step.compute("explode", boom),
      r.step.return(ok(null)),
    ]),
  );
  feature.writeHandler(
    handler("create-each", z.object({ labels: z.array(z.string()) }), ({ event, r }) => [
      r.step.forEach({
        over: () => event.payload.labels,
        as: "label",
        do: [
          r.step.aggregate.create("widget", {
            executor,
            data: ({ scope }) => ({ label: scope["label"] }),
          }),
          r.step.compute("check", ({ scope }) => scope["label"] === "BOOM" && boom()),
        ],
      }),
      r.step.return(ok(null)),
    ]),
  );
  feature.writeHandler(
    handler("annotate", labelled.extend({ note: z.string() }), ({ event, r }) => [
      r.step.aggregate.create("widget", {
        executor,
        data: () => ({ label: event.payload.label }),
      }),
      r.step.aggregate.appendEvent({
        aggregateId: ({ steps }) => widgetIdOf(steps),
        blindAppendReason: "the same pipeline just created the stream; ordering is not under test",
        aggregateType: "widget",
        type: "demo:event:annotated",
        payload: () => ({ note: event.payload.note }),
      }),
      r.step.return(({ steps }) => ok(widgetIdOf(steps))),
    ]),
  );
  feature.writeHandler(
    handler("update", labelled.extend({ id: z.uuid() }), ({ event, r }) => [
      r.step.aggregate.update("widget", {
        executor,
        id: () => event.payload.id,
        changes: () => ({ label: event.payload.label }),
        // Single user, so last-write-wins is fine here; version checks are tested elsewhere.
        skipOptimisticLock: true,
      }),
      r.step.return(({ steps }) => ok(widgetIdOf(steps))),
    ]),
  );
  feature.writeHandler(
    handler("lookup", z.object({ id: z.uuid() }), ({ event, r }) => [
      r.step.read.findOne("widget", { table: widgetTable, where: () => event.payload }),
      r.step.return(({ steps }) => ok(steps["widget"])),
    ]),
  );
  feature.writeHandler(
    handler("list", nothing, ({ r }) => [
      r.step.read.findMany("all", { table: widgetTable }),
      r.step.read.findMany("one", { table: widgetTable, limit: 1 }),
      r.step.return(({ steps }) => ok(steps)),
    ]),
  );
});

const provider = createRecordingProvider();
const stack = setupTestStackForSuite(() => ({ features: [demoFeature], observability: provider }));
emptyStackBeforeEachTest(stack);
beforeAll(() => unsafePushTables(stack.db, { logTable }));
beforeEach(async () => {
  await clearTables(stack.db, [logTable]);
  provider.reset();
});

const call = <TData = unknown>(name: string, payload: Record<string, unknown> = {}) =>
  stack.http.writeOk<TData>(`demo:write:${name}`, payload, admin);
const outcome = async (
  name: string,
  payload: Record<string, unknown> = {},
  user: SessionUser = admin,
) => outcomeOf(await stack.http.write(`demo:write:${name}`, payload, user));
const widgets = entityStore(stack, widgetEntity);
const logged = async () => {
  const rows = await selectMany(stack.db, logTable);
  return rows
    .map(({ tenantId, correlationId, message }) => ({ tenantId, correlationId, message }))
    .sort((a, b) => String(a.correlationId).localeCompare(String(b.correlationId)));
};
const { tenantId } = admin;

describe("a call", () => {
  test("hands the result of each step and the user to the return step", async () => {
    expect(await call("compound", { base: 7 })).toEqual({ sum: 114, from: admin.id });
  });

  test("is refused for its payload or role before a step runs", async () => {
    expect(await outcome("create", { label: 42 })).toBe("400 validation_error");
    expect(await outcome("create", { label: "x" }, member)).toBe("403 access_denied");
    expect(await widgets.rows()).toEqual([]);
  });

  // Without the provider of the dispatcher in ctx.obs, a pipeline would be invisible in prod.
  test("records spans and metrics of a step under the span of the handler", async () => {
    await call("observed");
    const spans = provider.spansByName("test:step");
    expect(spans).toEqual([
      expect.objectContaining({ traceId: expect.any(String), parentSpanId: expect.any(String) }),
    ]);
    const parents = provider.spans.filter(
      ({ spanId, traceId }) => spanId === spans[0]?.parentSpanId && traceId === spans[0]?.traceId,
    );
    expect(parents).toEqual([expect.objectContaining({ name: expect.stringMatching(/handler/) })]);
    const name = "kumiko_demo_test_step_counter_total";
    expect(provider.metricEvents.filter((event) => event.name === name)).toEqual([
      expect.objectContaining({
        type: "counter.inc",
        value: 1,
        labels: { step_name: "metered" },
      }),
    ]);
  });
});

describe("the aggregate steps", () => {
  test("create and update write the event and the row", async () => {
    const id = await call<string>("create", { label: "before" });
    expect(id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(await widgets.rows()).toEqual([expect.objectContaining({ id, label: "before" })]);
    expect(await call<string>("update", { id, label: "after" })).toBe(id);
    expect(await widgets.rows()).toEqual([expect.objectContaining({ id, label: "after" })]);
    expect((await storedEvents(stack.db, { aggregateId: id })).map(({ type }) => type)).toEqual([
      "widget.created",
      "widget.updated",
    ]);
  });

  test("appendEvent puts the event on the same stream", async () => {
    const aggregateId = await call<string>("annotate", { label: "annotated", note: "first" });
    expect(await storedEvents(stack.db, { aggregateId })).toEqual([
      expect.objectContaining({ type: "widget.created", version: 1 }),
      expect.objectContaining({
        type: "demo:event:annotated",
        version: 2,
        payload: { note: "first" },
      }),
    ]);
  });
});

test.each([
  ["a throwing return step", "explode", {}, "500 internal_error"],
  ["a create the database refuses", "create-broken", {}, "500 internal_error"],
  ["a throw after a create", "create-then-throw", { label: "x" }, "500 internal_error"],
  // forEach has its own scope and runs its steps itself, apart from the case above.
  ["a throw within forEach", "create-each", { labels: ["a", "BOOM", "c"] }, "500 internal_error"],
])("%s fails the call and stores nothing", async (_case, name, payload, expected) => {
  expect(await outcome(name, payload)).toBe(expected);
  expect(await widgets.rows()).toEqual([]);
  expect(await storedEvents(stack.db, {})).toEqual([]);
});

test("the read steps find one row, no row, all rows and at most `limit` rows", async () => {
  const id = await call<string>("create", { label: "first" });
  const first = expect.objectContaining({ id, label: "first" });
  await call("create", { label: "second" });
  expect(await call("lookup", { id })).toEqual(first);
  expect(await call("lookup", { id: "00000000-0000-4000-8000-000000000000" })).toBeNull();
  const { all, one } = await call<Record<"all" | "one", unknown[]>>("list");
  expect(all).toHaveLength(2);
  expect(all).toContainEqual(first);
  expect(all).toContainEqual(expect.objectContaining({ label: "second" }));
  expect(one).toHaveLength(1);
});

describe("the steps on a read-side table", () => {
  test("upsert inserts, then updates by key; delete removes only what matches", async () => {
    const kept = { correlationId: "kept", message: "stays" };
    await call("log", kept);
    await call("log", { correlationId: "corr", message: "v1" });
    expect(await logged()).toEqual([
      { tenantId, correlationId: "corr", message: "v1" },
      { tenantId, ...kept },
    ]);
    await call("log", { correlationId: "corr", message: "v2" });
    expect(await logged()).toEqual([
      { tenantId, correlationId: "corr", message: "v2" },
      { tenantId, ...kept },
    ]);
    await call("purge", { correlationId: "no-match" });
    expect(await logged()).toHaveLength(2);
    await call("purge", { correlationId: "corr" });
    expect(await logged()).toEqual([{ tenantId, ...kept }]);
  });

  test("branch skips its steps when the condition does not hold", async () => {
    await call("log", { correlationId: "corr", message: "" });
    expect(await logged()).toEqual([]);
  });

  test("forEach runs its steps for every item", async () => {
    await call("log-each", { ids: ["a", "b", "c"] });
    expect(await logged()).toEqual(
      ["a", "b", "c"].map((correlationId) => ({ tenantId, correlationId, message: "bulk" })),
    );
  });
});
