// /api/sse sends the changed row along for connections that read every row of an entity like
// everyone else with their roles. Every negative assertion waits for a sentinel frame that must
// arrive first, otherwise "no row" would hold trivially on a silent stream.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { requestContext } from "../api/request-context.ts";
import { SSE_ROW_MAX_BYTES, SSE_ROW_MAX_IDS_PER_LOAD } from "../api/sse-row-source.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { markGeneratedEntityListFn } from "../engine/define-handler.ts";
import { defineEntityQueryHandler, defineEntityWriteHandler } from "../engine/entity-handlers.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  from,
  type TenantId,
} from "../engine/index.ts";
import { eventsTable } from "../event-store/index.ts";
import { createTestUser, TestUsers } from "../seeding/seed-users.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const SECRET = "secret-only-admins-read";
const READERS = { roles: ["Admin", "User"] };

const textOptions = { personal: false, reason: "test_fixture", required: true } as const;

const taskEntity = createEntity({
  name: "task",
  table: "rowframes_tasks",
  fields: {
    title: createTextField(textOptions),
    secret: createTextField({ ...textOptions, access: { read: { Admin: "all" } } }),
  },
});
const parcelEntity = createEntity({
  name: "parcel",
  table: "rowframes_parcels",
  access: { read: { Admin: "all", Driver: from("user:id", "driverId") } },
  fields: { title: createTextField(textOptions), driverId: createTextField(textOptions) },
});
const memoEntity = createEntity({
  name: "memo",
  table: "rowframes_memos",
  fields: { title: createTextField(textOptions) },
});
const hookedEntity = createEntity({
  name: "hooked",
  table: "rowframes_hooked",
  fields: { title: createTextField(textOptions) },
});
const claimedEntity = createEntity({
  name: "claimed",
  table: "rowframes_claimed",
  fields: {
    title: createTextField(textOptions),
    ownerId: createTextField({
      ...textOptions,
      access: { read: { Admin: "all", User: from("claim:rowframes:team", "ownerId") } },
    }),
  },
});
const bannerEntity = createEntity({
  name: "banner",
  table: "rowframes_banners",
  fields: { title: createTextField(textOptions) },
});

const wrappedEntity = createEntity({
  name: "wrapped",
  table: "rowframes_wrapped",
  fields: { title: createTextField(textOptions) },
});

const entities = [
  taskEntity,
  parcelEntity,
  memoEntity,
  hookedEntity,
  claimedEntity,
  bannerEntity,
  wrappedEntity,
];
const tables = entities.map((entity) => buildEntityTable(entity));

const listRuns = new Map<string, number>();
let failTaskList = false;
let extraTaskRowFields: Readonly<Record<string, unknown>> | undefined;
let taskListScope: ReturnType<typeof requestContext.get>;

const rowFeature = defineFeature("rowframes", (r) => {
  for (const entity of entities) {
    r.entity(entity);
    r.writeHandler(
      defineEntityWriteHandler(`${entity.name}:create`, entity, { access: { roles: ["Admin"] } }),
    );
    const access =
      entity.name === "memo"
        ? { openToAll: { reason: "test query callable by any signed-in test user" } }
        : entity.name === "banner"
          ? { roles: ["anonymous", "User", "Admin", "Driver"] }
          : entity.name === "parcel"
            ? { roles: ["Admin", "Driver"] }
            : READERS;
    const generated = defineEntityQueryHandler(`${entity.name}:list`, entity, { access });
    const observed: typeof generated.handler = async (query, ctx) => {
      listRuns.set(entity.name, (listRuns.get(entity.name) ?? 0) + 1);
      if (entity.name === "task" && failTaskList) throw new Error("list failed");
      if (entity.name === "task") taskListScope = requestContext.get();
      const page = await generated.handler(query, ctx);
      if (entity.name === "task" && extraTaskRowFields !== undefined && isPlainObject(page)) {
        const rows = Array.isArray(page["rows"]) ? page["rows"] : [];
        return { ...page, rows: rows.map((row) => ({ ...row, ...extraTaskRowFields })) };
      }
      return page;
    };
    // The observer passes for the generated function; "wrapped" stays what an app's own wrapper is.
    if (entity.name !== "wrapped") markGeneratedEntityListFn(observed);
    r.queryHandler({
      ...generated,
      // Anonymous connections get signals only for entities a query names itself.
      ...(entity.name === "banner" && { liveEntities: ["banner"] }),
      handler: observed,
    });
  }
  r.hook({
    type: "postQuery",
    target: { allOf: "hooked" },
    handler: async ({ rows }) => ({ rows }),
  });
});

type SseFrame = { readonly event: string; readonly data: string };
type SseConnection = {
  readonly rawBytes: () => string;
  readonly frames: () => readonly SseFrame[];
  readonly readUntilFrames: (eventName: string, count: number) => Promise<readonly SseFrame[]>;
  readonly close: () => Promise<void>;
};

function parseFrames(raw: string): SseFrame[] {
  return raw
    .split("\n\n")
    .map((block) => ({
      event: block.match(/^event: (.*)$/m)?.[1],
      data: block.match(/^data: (.*)$/m)?.[1] ?? "",
    }))
    .filter((frame): frame is SseFrame => frame.event !== undefined && frame.event !== "ping");
}

let stack: TestStack;

async function openSse(headers: Record<string, string>): Promise<SseConnection> {
  const response = await stack.app.request("/api/sse", { headers });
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
    rawBytes: () => received,
    frames: () => parseFrames(received),
    readUntilFrames: async (eventName, count) => {
      const named = () => parseFrames(received).filter((frame) => frame.event === eventName);
      while (named().length < count) await pump();
      return named();
    },
    close: () => reader.cancel(),
  };
}

async function openAs(user: ReturnType<typeof createTestUser>): Promise<SseConnection> {
  const token = await stack.jwt.sign(user);
  return openSse({ Authorization: `Bearer ${token}` });
}

type WireSignal = {
  readonly id?: string;
  readonly ids?: readonly string[];
  readonly row?: Record<string, unknown>;
};
const signalOf = (frame: SseFrame | undefined): WireSignal => JSON.parse(frame?.data ?? "{}");

async function create(entity: string, payload: Record<string, unknown>, user = TestUsers.admin) {
  await stack.http.writeOk(`rowframes:write:${entity}:create`, payload, user);
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [rowFeature],
    anonymousAccess: { defaultTenantId: TENANT_ID },
  });
  for (const entity of entities) await unsafeCreateEntityTable(stack.db, entity);
});

afterAll(() => stack.cleanup());

beforeEach(async () => {
  await resetTestTables(stack.db, [...tables, eventsTable]);
  listRuns.clear();
  failTaskList = false;
  extraTaskRowFields = undefined;
  taskListScope = undefined;
});

describe("GET /api/sse row frames", () => {
  test("two users with the same role get the row from one list query", async () => {
    const first = await openAs(TestUsers.user);
    const second = await openAs(createTestUser({ id: 5, roles: ["User"] }));

    await create("task", { title: "shared", secret: SECRET });
    await stack.eventDispatcher?.runOnce();

    const [firstFrame] = await first.readUntilFrames("task", 1);
    const [secondFrame] = await second.readUntilFrames("task", 1);
    await first.close();
    await second.close();

    expect(signalOf(firstFrame).row?.["title"]).toBe("shared");
    expect(signalOf(secondFrame).row?.["title"]).toBe("shared");
    expect(listRuns.get("task")).toBe(1);
  });

  test("a role that may not read a field never receives it, the role that may does", async () => {
    const member = await openAs(TestUsers.user);
    const admin = await openAs(TestUsers.admin);

    await create("task", { title: "visible", secret: SECRET });
    await stack.eventDispatcher?.runOnce();

    const [memberFrame] = await member.readUntilFrames("task", 1);
    const [adminFrame] = await admin.readUntilFrames("task", 1);
    await member.close();
    await admin.close();

    expect(signalOf(memberFrame).row?.["title"]).toBe("visible");
    expect(signalOf(memberFrame).row).not.toHaveProperty("secret");
    expect(member.rawBytes()).not.toContain(SECRET);
    expect(signalOf(adminFrame).row?.["secret"]).toBe(SECRET);
  });

  test("a role limited to its own rows gets a bare signal without id or row", async () => {
    const driver = await openAs(createTestUser({ id: 7, roles: ["Driver"] }));

    await create("parcel", { title: "p", driverId: "someone" });
    await create("banner", { title: "sentinel" });
    await stack.eventDispatcher?.runOnce();
    await driver.readUntilFrames("banner", 1);
    await driver.close();

    const parcelFrame = driver.frames().find((frame) => frame.event === "parcel");
    expect(parcelFrame).toBeDefined();
    expect(signalOf(parcelFrame).id).toBeUndefined();
    expect(signalOf(parcelFrame).row).toBeUndefined();
  });

  test("an openToAll list never carries rows", async () => {
    const member = await openAs(TestUsers.user);

    await create("memo", { title: "memo-title" });
    await create("task", { title: "sentinel", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    await member.readUntilFrames("task", 1);
    await member.close();

    const memoFrame = member.frames().find((frame) => frame.event === "memo");
    expect(memoFrame).toBeDefined();
    expect(signalOf(memoFrame).row).toBeUndefined();
    expect(member.rawBytes()).not.toContain("memo-title");
  });

  test("an anonymous connection gets a bare signal while a member gets the row", async () => {
    const anonymous = await openSse({});
    const member = await openAs(TestUsers.user);

    await create("banner", { title: "public-banner" });
    await stack.eventDispatcher?.runOnce();

    const [anonymousFrame] = await anonymous.readUntilFrames("banner", 1);
    const [memberFrame] = await member.readUntilFrames("banner", 1);
    await anonymous.close();
    await member.close();

    expect(signalOf(anonymousFrame).row).toBeUndefined();
    expect(anonymous.rawBytes()).not.toContain("public-banner");
    expect(signalOf(memberFrame).row?.["title"]).toBe("public-banner");
  });

  test("an entity with a postQuery hook keeps the signal alone", async () => {
    const member = await openAs(TestUsers.user);

    await create("hooked", { title: "hooked-title" });
    await create("task", { title: "sentinel", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    await member.readUntilFrames("task", 1);
    await member.close();

    const hookedFrame = member.frames().find((frame) => frame.event === "hooked");
    expect(signalOf(hookedFrame).id).toBeDefined();
    expect(signalOf(hookedFrame).row).toBeUndefined();
    expect(member.rawBytes()).not.toContain("hooked-title");
  });

  test("a list whose generated handler is wrapped by the app keeps the signal alone", async () => {
    const member = await openAs(TestUsers.user);

    await create("wrapped", { title: "wrapped-title" });
    await create("task", { title: "sentinel", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    await member.readUntilFrames("task", 1);
    await member.close();

    const wrappedFrame = member.frames().find((frame) => frame.event === "wrapped");
    expect(signalOf(wrappedFrame).id).toBeDefined();
    expect(signalOf(wrappedFrame).row).toBeUndefined();
    expect(listRuns.get("wrapped") ?? 0).toBe(0);
    expect(member.rawBytes()).not.toContain("wrapped-title");
  });

  test("a field readable through a claim rule keeps the signal alone for that role", async () => {
    const member = await openAs(TestUsers.user);

    await create("claimed", { title: "claimed-title", ownerId: "someone" });
    await create("task", { title: "sentinel", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    await member.readUntilFrames("task", 1);
    await member.close();

    const claimedFrame = member.frames().find((frame) => frame.event === "claimed");
    expect(signalOf(claimedFrame).row).toBeUndefined();
    expect(member.rawBytes()).not.toContain("claimed-title");
  });

  test("another tenant's connection gets nothing of this tenant's rows", async () => {
    const otherTenant = await openAs(TestUsers.otherTenant);

    await create("task", { title: "tenant-a-only", secret: SECRET });
    await create("task", { title: "tenant-b", secret: "b-secret" }, TestUsers.otherTenant);
    await stack.eventDispatcher?.runOnce();
    await otherTenant.readUntilFrames("task", 1);
    await otherTenant.close();

    expect(otherTenant.frames().filter((frame) => frame.event === "task")).toHaveLength(1);
    expect(otherTenant.rawBytes()).not.toContain("tenant-a-only");
    expect(otherTenant.rawBytes()).not.toContain(SECRET);
  });

  test("a bulk change goes out as one signal naming the ids, without rows and without a list query", async () => {
    const member = await openAs(TestUsers.user);
    const count = SSE_ROW_MAX_IDS_PER_LOAD + 1;

    for (let index = 0; index < count; index++) {
      await create("task", { title: `bulk-${index}`, secret: SECRET });
    }
    await stack.eventDispatcher?.runOnce();
    const [frame] = await member.readUntilFrames("task", 1);
    await member.close();

    expect(signalOf(frame).ids).toHaveLength(count);
    expect(signalOf(frame).row).toBeUndefined();
    expect(member.rawBytes()).not.toContain("bulk-");
    expect(listRuns.get("task") ?? 0).toBe(0);
  });

  test("a failing list query still delivers the plain signal", async () => {
    const member = await openAs(TestUsers.user);
    failTaskList = true;

    await create("task", { title: "unloadable", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    const [frame] = await member.readUntilFrames("task", 1);
    await member.close();

    expect(signalOf(frame).id).toBeDefined();
    expect(signalOf(frame).row).toBeUndefined();
    expect(member.rawBytes()).not.toContain("unloadable");
  });

  test("a bigint in a row is sent as a number or string and the stream stays open", async () => {
    const member = await openAs(TestUsers.user);
    extraTaskRowFields = { big: 12345678901234567890n };

    await create("task", { title: "with-bigint", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    const [frame] = await member.readUntilFrames("task", 1);
    await member.close();

    expect(signalOf(frame).row?.["big"]).toBe("12345678901234567890");
  });

  test("a row above the size cap goes out as a signal without its row", async () => {
    const member = await openAs(TestUsers.user);

    extraTaskRowFields = { big: "x".repeat(SSE_ROW_MAX_BYTES) };
    await create("task", { title: "oversized", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    const [frame] = await member.readUntilFrames("task", 1);
    await member.close();

    expect(signalOf(frame).id).toBeDefined();
    expect(signalOf(frame).row).toBeUndefined();
  });

  test("the size cap counts UTF-8 bytes, not characters", async () => {
    const member = await openAs(TestUsers.user);

    extraTaskRowFields = { big: "日".repeat(SSE_ROW_MAX_BYTES / 2) };
    await create("task", { title: "multibyte", secret: SECRET });
    await stack.eventDispatcher?.runOnce();
    const [frame] = await member.readUntilFrames("task", 1);
    await member.close();

    expect(signalOf(frame).id).toBeDefined();
    expect(signalOf(frame).row).toBeUndefined();
  });

  test("the row load runs in its own scope, without markers of the writing request", async () => {
    const member = await openAs(TestUsers.user);

    await create("task", { title: "scoped", secret: SECRET });
    const writerSignal = new AbortController().signal;
    await requestContext.run(
      {
        requestId: "writer-request",
        correlationId: "writer-request",
        ip: "203.0.113.7",
        patId: "writer-token",
        signal: writerSignal,
      },
      async () => {
        await stack.eventDispatcher?.runOnce();
      },
    );
    await member.readUntilFrames("task", 1);
    await member.close();

    expect(taskListScope).toBeDefined();
    expect(taskListScope?.requestId).not.toBe("writer-request");
    expect(taskListScope?.signal).not.toBe(writerSignal);
    expect(taskListScope?.patId).toBeUndefined();
    expect(taskListScope?.agentToolCall).toBeUndefined();
    expect(taskListScope?.entryHandler?.qn).toBe("rowframes:query:task:list");
    expect(taskListScope?.ip).toBeUndefined();
  });
});
