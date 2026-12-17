// Budget: how many SSE frames one signed-in connection receives per change.
// Every count waits for a sentinel frame that is written after the measured
// writes, so a frame still in flight cannot be missed.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { createEntity, createTextField, defineFeature } from "../engine/index.ts";
import { eventsTable } from "../event-store/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";

const rowEntity = createEntity({
  name: "loadrow",
  table: "liveload_rows",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const rowTable = buildEntityTable(rowEntity);

const sentinelEntity = createEntity({
  name: "loadsentinel",
  table: "liveload_sentinels",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const sentinelTable = buildEntityTable(sentinelEntity);

const BULK_ROWS = 500;

const loadFeature = defineFeature("liveload", (r) => {
  r.entity(rowEntity);
  r.entity(sentinelEntity);

  const rowCrud = () => createEventStoreExecutor(rowTable, rowEntity, { entityName: "loadrow" });

  r.writeHandler({
    name: "loadrow:create",
    schema: z.object({ title: z.string() }),
    handler: async (event, ctx) =>
      rowCrud().create({ title: event.payload.title }, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });
  r.writeHandler({
    name: "loadrow:update",
    schema: z.object({
      id: z.uuid(),
      version: z.number(),
      changes: z.record(z.string(), z.unknown()),
    }),
    handler: async (event, ctx) => rowCrud().update(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });
  r.writeHandler({
    name: "loadrow:create-many",
    schema: z.object({ count: z.number() }),
    handler: async (event, ctx) =>
      rowCrud().createMany(
        Array.from({ length: event.payload.count }, (_, index) => ({ title: `bulk ${index}` })),
        event.user,
        ctx.db,
      ),
    access: { roles: ["Admin"] },
  });
  r.writeHandler({
    name: "loadsentinel:create",
    schema: z.object({ title: z.string() }),
    handler: async (event, ctx) =>
      createEventStoreExecutor(sentinelTable, sentinelEntity, {
        entityName: "loadsentinel",
      }).create({ title: event.payload.title }, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  for (const entityName of ["loadrow", "loadsentinel"]) {
    r.queryHandler({
      name: `${entityName}:list`,
      schema: z.object({}),
      handler: async () => [],
      access: { roles: ["User", "Admin"] },
    });
  }
});

type SseConnection = {
  readonly frameEvents: () => readonly string[];
  readonly readUntilFrame: (eventName: string) => Promise<void>;
  readonly close: () => Promise<void>;
};

let stack: TestStack;

function eventsOf(raw: string): string[] {
  return raw
    .split("\n\n")
    .map((block) => block.match(/^event: (.*)$/m)?.[1])
    .filter((name): name is string => name !== undefined && name !== "ping");
}

async function openMemberSse(): Promise<SseConnection> {
  const token = await stack.jwt.sign(TestUsers.user);
  const response = await stack.app.request("/api/sse", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.status).toBe(200);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("SSE response has no body");
  const decoder = new TextDecoder();
  let received = "";
  const pump = async (): Promise<void> => {
    const { value, done } = await reader.read();
    if (done) throw new Error("SSE stream ended before the awaited frame arrived");
    received += decoder.decode(value, { stream: true });
  };
  while (!received.includes("event: ping")) await pump();
  return {
    frameEvents: () => eventsOf(received),
    readUntilFrame: async (eventName) => {
      while (!eventsOf(received).includes(eventName)) await pump();
    },
    close: () => reader.cancel(),
  };
}

// Counts the frames of the row entity that arrive before the sentinel frame.
async function measureRowFrames(write: () => Promise<void>): Promise<number> {
  const connection = await openMemberSse();
  await write();
  await stack.http.writeOk("liveload:write:loadsentinel:create", { title: "end" }, TestUsers.admin);
  await drainDispatcher();
  await connection.readUntilFrame("loadsentinel");
  await connection.close();
  return connection.frameEvents().filter((name) => name === "loadrow").length;
}

// A pass reads at most one batch (200 events), so a bulk write needs several passes.
async function drainDispatcher(): Promise<number> {
  let passes = 0;
  for (;;) {
    const result = await stack.eventDispatcher?.runOnce();
    if (result === undefined || result.processed === 0) return passes;
    passes += 1;
  }
}

async function createRow(title: string): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    "liveload:write:loadrow:create",
    { title },
    TestUsers.admin,
  );
  return created.id;
}

async function updateRow(id: string, version: number, title: string): Promise<void> {
  await stack.http.writeOk(
    "liveload:write:loadrow:update",
    { id, version, changes: { title } },
    TestUsers.admin,
  );
}

beforeAll(async () => {
  stack = await setupTestStack({ features: [loadFeature] });
  await unsafeCreateEntityTable(stack.db, rowEntity);
  await unsafeCreateEntityTable(stack.db, sentinelEntity);
});

afterAll(() => stack.cleanup());

beforeEach(async () => {
  await resetTestTables(stack.db, [rowTable, sentinelTable, eventsTable]);
});

describe("SSE frames per change for one signed-in connection", () => {
  test("one update of one row", async () => {
    const id = await createRow("seed");
    await drainDispatcher();
    const frames = await measureRowFrames(async () => {
      await updateRow(id, 1, "changed");
      await drainDispatcher();
    });
    expect(frames).toBe(1);
  });

  test("three updates of the same row before one dispatcher pass", async () => {
    const id = await createRow("seed");
    await drainDispatcher();
    const frames = await measureRowFrames(async () => {
      await updateRow(id, 1, "one");
      await updateRow(id, 2, "two");
      await updateRow(id, 3, "three");
      await drainDispatcher();
    });
    expect(frames).toBe(1);
  });

  test(`${BULK_ROWS} rows created in one bulk write`, async () => {
    const frames = await measureRowFrames(async () => {
      await stack.http.writeOk(
        "liveload:write:loadrow:create-many",
        { count: BULK_ROWS },
        TestUsers.admin,
      );
      await drainDispatcher();
    });
    // A frame names at most 200 ids.
    expect(frames).toBe(3);
  });
});
