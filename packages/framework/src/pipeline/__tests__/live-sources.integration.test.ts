import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestRedis, resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createRedisSseBroker } from "../../api/redis-sse-broker.ts";
import type { SseEvent } from "../../api/sse-broker.ts";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../db/dialect.ts";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { insertOne, selectMany } from "../../db/query.ts";
import { tenantChannel } from "../../engine/constants.ts";
import { defineFeature, type HandlerContext } from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { SSE_BROADCAST_CONSUMER_NAME } from "../index.ts";
import { createSseBroadcastEventConsumer } from "../live-signal-consumer.ts";
import { observer, pipelineStage } from "./pipeline-stage.ts";

const admin = TestUsers.admin;
const addressee = createTestUser({ id: 2, roles: ["User"] });
const access = { roles: ["Admin"] };

const LABEL_SET = "livesrc:event:label-set";
const SUMMARY_SOURCE = "livesrc:projection:summary";
const STORE_SOURCE = "store_livesrc_items";
const USER_SIGNAL = "livesrc:event:changed";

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
  r.defineEvent("label-set", z.object({ label: z.string() }), { piiFields: "none" });
  r.storeTable(itemsStoreTable, { reason: "live source fixture: signalled, never read" });
  r.multiStreamProjection({
    name: "summary",
    table: summaryTable,
    apply: {
      [LABEL_SET]: async (event, db) => {
        const label = String(event.payload["label"]);
        await insertOne(db, summaryTable, { id: generateId(), label });
      },
    },
  });

  const query = { schema: z.object({}), access };
  r.queryHandler({
    ...query,
    name: "summary",
    liveSources: [SUMMARY_SOURCE],
    handler: async () => {
      const rows = await selectMany<{ label: string }>(stage.db, summaryTable);
      return { labels: rows.map((row) => row.label).sort() };
    },
  });
  r.queryHandler({
    ...query,
    name: "items",
    liveSources: [STORE_SOURCE],
    handler: async () => ({}),
  });

  const signals = {
    items: (ctx) => ctx.services.liveSources?.changed(STORE_SOURCE),
    unknown: (ctx) => ctx.services.liveSources?.changed("not-a-source"),
    user: (ctx) => ctx.services.userLiveSignals?.push([addressee.id], { type: USER_SIGNAL }),
  } satisfies Record<string, (ctx: HandlerContext) => Promise<unknown> | undefined>;
  for (const [name, signal] of Object.entries(signals)) {
    r.writeHandler({
      name: `signal-${name}`,
      schema: z.object({ fail: z.boolean() }),
      access,
      handler: async (event, ctx) => {
        await signal(ctx);
        if (event.payload.fail) return writeFailure(new UnprocessableError("rolled_back"));
        return { isSuccess: true as const, data: {} };
      },
    });
  }
});

const stage = pipelineStage({ features: [feature] });

type Frame = { readonly type: string; readonly data: Record<string, unknown> };
const adminFrames: Frame[] = [];
const otherTenantFrames: Frame[] = [];
const refetchAtFrame: Promise<{ labels: string[] }>[] = [];

function recordFrames(tenantId: string, frames: Frame[], onFrame?: () => void): void {
  const record = ({ type, data }: SseEvent) => {
    frames.push({ type, data: z.record(z.string(), z.unknown()).parse(data) });
    if (type === "source.changed") onFrame?.();
  };
  stage.stack.sseBroker.addClient(tenantChannel(tenantId), record, () => {});
}

beforeAll(() => {
  // The refetch a client would make, started the moment the frame is delivered.
  recordFrames(admin.tenantId, adminFrames, () => {
    refetchAtFrame.push(stage.stack.http.queryOk("livesrc:query:summary", {}, admin));
  });
  recordFrames(TestUsers.otherTenant.tenantId, otherTenantFrames);
});

beforeEach(async () => {
  await resetEventStore(stage.stack, ["read_livesrc_summary"]);
  for (const recorded of [adminFrames, otherTenantFrames, refetchAtFrame]) recorded.length = 0;
});

const appendLabel = (label: string) => stage.append(LABEL_SET, { payload: { label } });
const framesOf = (source: string) =>
  adminFrames.filter(({ data }) => data["aggregateType"] === source);

describe("a projection announces its table as a live source", () => {
  const summaryFrames = async () => {
    await waitFor(async () => {
      await stage.dispatcher.runOnce();
      expect(framesOf(SUMMARY_SOURCE).length).toBeGreaterThan(0);
    });
    return framesOf(SUMMARY_SOURCE);
  };

  test("after its turn is committed, so a refetch on the frame sees the rows", async () => {
    await appendLabel("first");
    await appendLabel("second");

    const [frame] = await summaryFrames();
    expect(frame?.type).toBe("source.changed");
    expect(Object.keys(frame?.data ?? {}).sort()).toEqual(["aggregateType", "createdAt"]);
    expect((await refetchAtFrame[0])?.labels).toEqual(["first", "second"]);
  });

  test("once per turn, not once per event, and to its own tenant only", async () => {
    for (let index = 0; index < 5; index++) await appendLabel(`label-${index}`);
    expect(await summaryFrames()).toHaveLength(1);
    expect(otherTenantFrames).toEqual([]);
  });
});

describe("a signal from a write handler", () => {
  const refused = (signal: string, fail: boolean) =>
    stage.stack.http.writeErr(`livesrc:write:signal-${signal}`, { fail }, admin);
  const committed = (signal: string) =>
    stage.stack.http.writeOk(`livesrc:write:signal-${signal}`, { fail: false }, admin);

  test("goes to the caller's tenant only, once, when a source changed", async () => {
    await committed("items");
    expect(framesOf(STORE_SOURCE)).toHaveLength(1);
    expect(otherTenantFrames).toEqual([]);
  });

  test("goes to the addressed user, once", async () => {
    await committed("user");
    expect(adminFrames).toMatchObject([{ type: USER_SIGNAL, data: { userId: addressee.id } }]);
  });

  test.each([["items"], ["user"]])("is not sent when the write rolls back: %s", async (signal) => {
    expect((await refused(signal, true)).httpStatus).toBe(422);
    expect(adminFrames).toEqual([]);
  });

  test("fails the write when it names an unknown source", async () => {
    expect((await refused("unknown", false)).httpStatus).toBeGreaterThanOrEqual(400);
    expect(adminFrames).toEqual([]);
  });
});

test("afterTurnCommit runs per turn with events, its failure holds no cursor", async () => {
  let hookCalls = 0;
  const consumer = observer("livesrc:throwing-hook", {
    afterTurnCommit: async () => {
      hookCalls += 1;
      throw new Error("signal push failed");
    },
  });
  const dispatcher = await stage.dispatcherFor([consumer]);
  await dispatcher.runOnce();
  expect(hookCalls).toBe(0);

  for (const [index, label] of ["one", "two"].entries()) {
    const { id } = await appendLabel(label);
    await dispatcher.runOnce();
    expect(consumer.events).toHaveLength(index + 1);
    expect(hookCalls).toBe(index + 1);
    const lastProcessedEventId = BigInt(id);
    expect(await stage.stateOf(consumer)).toMatchObject({ status: "idle", lastProcessedEventId });
  }
});

test("a broadcast without Redis keeps the cursor, the event is redelivered", async () => {
  const redis = await createTestRedis();
  try {
    const broker = createRedisSseBroker({ redisUrl: redis.redisUrl });
    const dispatcher = await stage.dispatcherFor([createSseBroadcastEventConsumer(broker)]);
    await broker.close();
    await stage.append("widget.created", { payload: { name: "lost-push" } });
    await dispatcher.runOnce();

    const state = await stage.stateOf({ name: SSE_BROADCAST_CONSUMER_NAME });
    expect(state?.lastProcessedEventId).toBe(0n);
    expect(state?.lastError).not.toBeNull();
  } finally {
    await redis.cleanup();
  }
});
