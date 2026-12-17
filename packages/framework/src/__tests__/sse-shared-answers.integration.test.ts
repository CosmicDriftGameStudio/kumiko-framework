// A sharedAnswer query is computed once per change and process and pushed on /api/sse to every
// connection that asked. Negative assertions wait until the handler ran again, so "no frame"
// never holds just because the stream was silent.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { buildEntityTable } from "../db/table-builder.ts";
import { defineEntityWriteHandler } from "../engine/entity-handlers.ts";
import {
  createBooleanField,
  createEntity,
  createTextField,
  defineFeature,
  type TenantId,
} from "../engine/index.ts";
import { eventsTable } from "../event-store/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const PAGE = "answers:query:page";
const IP_LIMIT = 2;

const noticeEntity = createEntity({
  name: "notice",
  table: "answers_notices",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    published: createBooleanField(),
  },
});
const noticeTable = buildEntityTable(noticeEntity);

let pageRuns = 0;
let failPage = false;

const answersFeature = defineFeature("answers", (r) => {
  r.entity(noticeEntity);
  r.writeHandler(
    defineEntityWriteHandler("notice:create", noticeEntity, { access: { roles: ["Admin"] } }),
  );
  r.queryHandler({
    name: "page",
    schema: z.object({}),
    access: { roles: ["anonymous", "Admin"] },
    rateLimit: { per: "ip", limit: IP_LIMIT, windowSeconds: 60 },
    liveEntities: ["notice"],
    sharedAnswer: true,
    handler: async (query, ctx) => {
      pageRuns += 1;
      if (failPage) throw new Error("page failed");
      const rows = await ctx.db.selectMany<{ title: string }>(noticeTable, { published: true });
      return { viewer: query.user.id, titles: rows.map((row) => row.title).sort() };
    },
  });
  r.queryHandler({
    name: "plain",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 10, windowSeconds: 60 },
    liveEntities: ["notice"],
    handler: async () => ({}),
  });
});

type SseFrame = { readonly event: string; readonly data: string };
type SseConnection = {
  readonly frames: () => readonly SseFrame[];
  readonly answerFrames: () => readonly SseFrame[];
  readonly close: () => Promise<void>;
};

const ANSWER_FRAME = `answer:${PAGE}`;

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

// Reads in the background: frames land in `received` while the test drives writes.
async function openSse(path: string, headers: Record<string, string> = {}): Promise<SseConnection> {
  const response = await stack.app.request(path, { headers });
  expect(response.status).toBe(200);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("SSE response has no body");
  const decoder = new TextDecoder();
  let received = "";
  const pump = async (): Promise<void> => {
    const { value, done } = await reader.read();
    if (done) throw new Error("SSE stream ended");
    received += decoder.decode(value, { stream: true });
  };
  while (!received.includes("event: ping")) await pump();
  void (async () => {
    try {
      for (;;) await pump();
    } catch {
      // skip: the stream ended or the test cancelled the reader
    }
  })();
  return {
    frames: () => parseFrames(received),
    answerFrames: () => parseFrames(received).filter((frame) => frame.event === ANSWER_FRAME),
    close: () => reader.cancel(),
  };
}

const openAsking = (headers: Record<string, string> = {}) =>
  openSse(`/api/sse?answers=${PAGE}`, headers);

async function createNotice(title: string, published: boolean): Promise<void> {
  await stack.http.writeOk("answers:write:notice:create", { title, published }, TestUsers.admin);
  await stack.eventDispatcher?.runOnce();
}

const answerOf = (frame: SseFrame | undefined) => JSON.parse(frame?.data ?? "{}");

beforeAll(async () => {
  stack = await setupTestStack({
    features: [answersFeature],
    anonymousAccess: { defaultTenantId: TENANT_ID },
  });
  await unsafeCreateEntityTable(stack.db, noticeEntity);
});

afterAll(() => stack.cleanup());

beforeEach(async () => {
  await resetTestTables(stack.db, [noticeTable, eventsTable]);
  await stack.redis.flushNamespace();
  pageRuns = 0;
  failPage = false;
});

describe("GET /api/sse?answers=", () => {
  test("20 anonymous connections, one change: the query ran once and all got the same answer", async () => {
    const connections = await Promise.all(Array.from({ length: 20 }, () => openAsking()));

    await createNotice("Database maintenance", true);
    await waitFor(() => connections.every((connection) => connection.answerFrames().length === 1), {
      delays: [250, 1000, 3000],
    });

    expect(pageRuns).toBe(1);
    const bodies = new Set(connections.map((connection) => connection.answerFrames()[0]?.data));
    expect(bodies.size).toBe(1);
    expect(answerOf(connections[0]?.answerFrames()[0])).toEqual({
      query: PAGE,
      data: { viewer: "anonymous", titles: ["Database maintenance"] },
    });
    await Promise.all(connections.map((connection) => connection.close()));
  });

  test("a draft the query filters out never appears in any frame, and an unchanged answer sends no frame", async () => {
    const connection = await openAsking();

    await createNotice("Visible", true);
    await waitFor(() => connection.answerFrames().length === 1);
    await createNotice("secret-draft", false);
    await waitFor(() => pageRuns === 2);
    // The next published change proves the draft run produced no frame of its own.
    await createNotice("Visible too", true);
    await waitFor(() => connection.answerFrames().length === 2);
    await connection.close();

    expect(pageRuns).toBe(3);
    expect(JSON.stringify(connection.frames())).not.toContain("secret-draft");
    expect(answerOf(connection.answerFrames()[1]).data.titles).toEqual(["Visible", "Visible too"]);
  });

  test("a connection that asked still gets the normal signal", async () => {
    const connection = await openAsking();

    await createNotice("Visible", true);
    await waitFor(() => connection.answerFrames().length === 1);

    expect(connection.frames().some((frame) => frame.event === "notice")).toBe(true);
    await connection.close();
  });

  test("a connection that did not ask gets no answer frame and the handler does not run", async () => {
    const connection = await openSse("/api/sse");

    await createNotice("Visible", true);
    await waitFor(() => connection.frames().some((frame) => frame.event === "notice"));
    await connection.close();

    expect(connection.answerFrames()).toHaveLength(0);
    expect(pageRuns).toBe(0);
  });

  test("a signed-in editor who asks gets the anonymous answer, not their own", async () => {
    const token = await stack.jwt.sign(TestUsers.admin);
    const editor = await openAsking({ Authorization: `Bearer ${token}` });

    await createNotice("Visible", true);
    await waitFor(() => editor.answerFrames().length === 1);
    await editor.close();

    expect(answerOf(editor.answerFrames()[0]).data.viewer).toBe("anonymous");
  });

  test("another tenant's connection gets nothing for a change in this tenant", async () => {
    const visitor = await openAsking();
    const token = await stack.jwt.sign(TestUsers.otherTenant);
    const otherTenant = await openAsking({ Authorization: `Bearer ${token}` });

    await createNotice("Visible", true);
    await waitFor(() => visitor.answerFrames().length === 1);
    await visitor.close();
    await otherTenant.close();

    expect(otherTenant.answerFrames()).toHaveLength(0);
    expect(otherTenant.frames().some((frame) => frame.event === "notice")).toBe(false);
  });

  test("a failing query sends the frame without data", async () => {
    const connection = await openAsking();
    failPage = true;

    await createNotice("Visible", true);
    await waitFor(() => connection.answerFrames().length === 1);
    await connection.close();

    expect(answerOf(connection.answerFrames()[0])).toEqual({ query: PAGE });
  });

  test("names without sharedAnswer, unknown names, empty entries and too many names give 400 without naming queries", async () => {
    const refused = [
      "answers:query:plain",
      "answers:query:missing",
      `${PAGE},`,
      "",
      [PAGE, "a", "b", "c", "d", "e"].join(","),
    ];
    for (const answers of refused) {
      const response = await stack.app.request(`/api/sse?answers=${answers}`);
      const body = await response.text();
      expect(response.status).toBe(400);
      expect(body).not.toContain(PAGE);
      expect(body).not.toContain("plain");
    }
  });

  test("recomputing never touches the visitor's per-IP limit, which still holds for real requests", async () => {
    const connection = await openAsking();
    const changes = IP_LIMIT + 2;

    for (let change = 1; change <= changes; change += 1) {
      await createNotice(`Notice ${change}`, true);
      await waitFor(() => connection.answerFrames().length === change, {
        delays: [250, 1000, 3000],
      });
    }
    await connection.close();

    expect(connection.answerFrames().every((frame) => "data" in answerOf(frame))).toBe(true);
    const visit = () =>
      stack.app.request("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: PAGE, payload: {} }),
      });
    for (let call = 0; call < IP_LIMIT; call += 1) expect((await visit()).status).toBe(200);
    expect((await visit()).status).toBe(429);
  });

  test("nothing stays registered after the last asking connection is gone", async () => {
    const channel = `tenant:${TENANT_ID}`;
    // The test stack listens on the channel itself.
    const before = stack.sseBroker.getClientCount(channel);
    const first = await openAsking();
    const second = await openAsking();
    // One client per connection plus a single one for the shared computation.
    expect(stack.sseBroker.getClientCount(channel)).toBe(before + 3);

    await first.close();
    await second.close();
    await waitFor(() => stack.sseBroker.getClientCount(channel) === before);
  });
});
