// A query that reads a multi-stream projection table or a store table announces itself through
// liveSources: the frame goes out after the turn that wrote the data has committed, so a refetch
// on that frame returns the new value. Real HTTP + setupTestStack; frames recorded off the SSE
// broker's tenant channel.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore, setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../db/dialect.ts";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { insertOne, selectMany } from "../../db/query.ts";
import { tenantChannel } from "../../engine/constants.ts";
import { defineFeature } from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { append, type StoredEvent } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { createEventDispatcher, type EventConsumer } from "../event-dispatcher.ts";
import { getConsumerState } from "../index.ts";

const admin = TestUsers.admin;
const otherTenantUser = TestUsers.otherTenant;

const SUMMARY_EVENT_QN = "livesrc:event:label-set";
const SUMMARY_SOURCE = "livesrc:projection:summary";
const STORE_SOURCE = "store_livesrc_items";

const summaryTable = pgTable("read_livesrc_summary", {
  id: pgUuid("id").primaryKey(),
  label: pgText("label").notNull(),
});

const itemsStoreTable = defineUnmanagedTable({
  tableName: STORE_SOURCE,
  tenancy: "global",
  columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true }],
});

const feature = defineFeature("livesrc", (r) => {
  r.defineEvent("label-set", z.object({ id: z.uuid(), label: z.string() }), { piiFields: "none" });
  r.storeTable(itemsStoreTable, { reason: "live source fixture: signalled, never read" });

  r.multiStreamProjection({
    name: "summary",
    table: summaryTable,
    apply: {
      [SUMMARY_EVENT_QN]: async (event, db) => {
        await insertOne(db, summaryTable, {
          id: generateId(),
          label: String(event.payload["label"]),
        });
      },
    },
  });

  r.queryHandler({
    name: "summary",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    liveSources: [SUMMARY_SOURCE],
    handler: async () => {
      const rows = await selectMany<{ label: string }>(stack.db, summaryTable);
      return { labels: rows.map((row) => row.label).sort() };
    },
  });

  r.queryHandler({
    name: "items",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    liveSources: [STORE_SOURCE],
    handler: async () => ({}),
  });

  r.writeHandler({
    name: "signal-items",
    schema: z.object({ fail: z.boolean() }),
    access: { roles: ["Admin"] },
    handler: async (event, ctx) => {
      await ctx.services.liveSources?.changed(STORE_SOURCE);
      if (event.payload.fail) return writeFailure(new UnprocessableError("rolled_back"));
      return { isSuccess: true as const, data: {} };
    },
  });

  r.writeHandler({
    name: "signal-unknown",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async (_event, ctx) => {
      await ctx.services.liveSources?.changed("not-a-source");
      return { isSuccess: true as const, data: {} };
    },
  });
});

type Frame = { readonly type: string; readonly data: Record<string, unknown> };

let stack: TestStack;
let adminFrames: Frame[] = [];
let otherTenantFrames: Frame[] = [];
let refetchAtFrame: Promise<{ labels: string[] }>[] = [];

beforeAll(async () => {
  stack = await setupTestStack({ features: [feature], systemHooks: [] });
  stack.sseBroker.addClient(
    tenantChannel(admin.tenantId),
    (event) => {
      adminFrames.push({ type: event.type, data: event.data as Record<string, unknown> });
      // The refetch a client would make on this frame, started the moment the frame is delivered.
      if (event.type === "source.changed") {
        refetchAtFrame.push(stack.http.queryOk("livesrc:query:summary", {}, admin));
      }
    },
    () => {},
  );
  stack.sseBroker.addClient(
    tenantChannel(otherTenantUser.tenantId),
    (event) =>
      otherTenantFrames.push({ type: event.type, data: event.data as Record<string, unknown> }),
    () => {},
  );
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  adminFrames = [];
  otherTenantFrames = [];
  refetchAtFrame = [];
  await resetEventStore(stack, ["read_livesrc_summary"]);
});

async function appendLabel(label: string): Promise<void> {
  const aggregateId = generateId();
  await append(stack.db, {
    aggregateId,
    aggregateType: "livesrc-label",
    tenantId: admin.tenantId,
    expectedVersion: 0,
    type: SUMMARY_EVENT_QN,
    eventVersion: 1,
    payload: { id: aggregateId, label },
    metadata: { userId: admin.id },
  });
}

const sourceFrames = (frames: readonly Frame[], source: string) =>
  frames.filter((frame) => frame.data["aggregateType"] === source);

describe("multi-stream projection source", () => {
  test("the source frame arrives after the projection turn committed, so the refetch sees the new value", async () => {
    await appendLabel("first");
    await appendLabel("second");

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(sourceFrames(adminFrames, SUMMARY_SOURCE).length).toBeGreaterThan(0);
    });

    const frames = sourceFrames(adminFrames, SUMMARY_SOURCE);
    expect(frames[0]?.type).toBe("source.changed");
    expect(Object.keys(frames[0]?.data ?? {}).sort()).toEqual(["aggregateType", "createdAt"]);
    const refetched = await Promise.all(refetchAtFrame);
    expect(refetched[0]?.labels).toEqual(["first", "second"]);
  });

  test("one turn with several events gives one frame per tenant, not one per event", async () => {
    for (let index = 0; index < 5; index++) await appendLabel(`label-${index}`);

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(sourceFrames(adminFrames, SUMMARY_SOURCE).length).toBeGreaterThan(0);
    });

    expect(sourceFrames(adminFrames, SUMMARY_SOURCE)).toHaveLength(1);
  });

  test("another tenant receives nothing", async () => {
    await appendLabel("private");

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(sourceFrames(adminFrames, SUMMARY_SOURCE).length).toBeGreaterThan(0);
    });

    expect(otherTenantFrames).toEqual([]);
  });
});

describe("ctx.services.liveSources", () => {
  test("a committed write sends one source frame to the caller's tenant only", async () => {
    await stack.http.writeOk("livesrc:write:signal-items", { fail: false }, admin);

    expect(sourceFrames(adminFrames, STORE_SOURCE)).toHaveLength(1);
    expect(otherTenantFrames).toEqual([]);
  });

  test("a rolled-back write sends no frame", async () => {
    const error = await stack.http.writeErr("livesrc:write:signal-items", { fail: true }, admin);

    expect(error.httpStatus).toBe(422);
    expect(adminFrames).toEqual([]);
  });

  test("an unknown source name fails the write instead of dropping the signal", async () => {
    const error = await stack.http.writeErr("livesrc:write:signal-unknown", {}, admin);

    expect(error.httpStatus).toBeGreaterThanOrEqual(400);
    expect(adminFrames).toEqual([]);
  });
});

describe("EventConsumer.afterTurnCommit", () => {
  test("a throwing hook neither stalls the consumer nor moves the cursor back", async () => {
    const consumerName = "livesrc:throwing-hook";
    const handled: StoredEvent[] = [];
    let hookCalls = 0;
    const consumer: EventConsumer = {
      name: consumerName,
      handler: async (event) => {
        handled.push(event);
      },
      afterTurnCommit: async () => {
        hookCalls += 1;
        throw new Error("signal push failed");
      },
    };
    const dispatcher = createEventDispatcher({
      db: stack.db,
      consumers: [consumer],
      context: { db: stack.db, redis: stack.redis.redis, registry: stack.registry },
      pollIntervalMs: 60_000,
    });
    await dispatcher.ensureRegistered();

    await appendLabel("one");
    await dispatcher.runOnce();
    const afterFirst = await getConsumerState(stack.db, consumerName);
    await appendLabel("two");
    await dispatcher.runOnce();
    const afterSecond = await getConsumerState(stack.db, consumerName);

    expect(handled).toHaveLength(2);
    expect(hookCalls).toBe(2);
    expect(afterFirst?.status).toBe("idle");
    expect(afterSecond?.status).toBe("idle");
    expect(afterSecond?.lastProcessedEventId).toBe(BigInt(handled[1]?.id ?? "0"));
  });

  test("the hook does not run when the pass processed nothing", async () => {
    let hookCalls = 0;
    const consumer: EventConsumer = {
      name: "livesrc:idle-hook",
      handler: async () => {},
      afterTurnCommit: async () => {
        hookCalls += 1;
      },
    };
    const dispatcher = createEventDispatcher({
      db: stack.db,
      consumers: [consumer],
      context: { db: stack.db, redis: stack.redis.redis, registry: stack.registry },
      pollIntervalMs: 60_000,
    });
    await dispatcher.ensureRegistered();
    await dispatcher.runOnce();

    expect(hookCalls).toBe(0);
  });
});
