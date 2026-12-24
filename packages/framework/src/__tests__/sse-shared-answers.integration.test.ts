// A sharedAnswer query runs once per change, as a visitor, and /api/sse pushes the answer to
// every connection that asked for it. "Nothing came" is only checked once a later frame has
// arrived.

import { beforeEach, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { requiredText } from "../db/__tests__/db-stage.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { createBooleanField, createEntity, defineFeature } from "../engine/index.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";
import { deliverEvents, entityOverHttp, liveStreams } from "./framework-stage.ts";

const PAGE = "answers:query:page";
const ANSWER = `answer:${PAGE}`;
const IP_LIMIT = 2;

const noticeEntity = createEntity({
  name: "notice",
  fields: { title: requiredText, published: createBooleanField() },
});
const noticeTable = buildEntityTable(noticeEntity);

let pageRuns = 0;
let failPage = false;

const answersFeature = defineFeature("answers", (r) => {
  r.crud(noticeEntity, {
    write: { access: { roles: ["Admin"] } },
    verbs: { list: false, detail: false },
  });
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

const { admin, otherTenant } = TestUsers;
const stack = setupTestStackForSuite(() => ({
  features: [answersFeature],
  anonymousAccess: { defaultTenantId: admin.tenantId },
}));
emptyStackBeforeEachTest(stack);
const openSse = liveStreams(stack);
const openAsking = (user?: SessionUser) => openSse(user, `?answers=${PAGE}`);

beforeEach(async () => {
  await stack.redis.flushNamespace();
  pageRuns = 0;
  failPage = false;
});

async function createNotice(title: string, published = true, user = admin): Promise<void> {
  await entityOverHttp(stack, "answers", "notice").create({ title, published }, user);
  await deliverEvents(stack);
}
const answerWith = (...titles: string[]) => ({
  query: PAGE,
  data: { viewer: "anonymous", titles },
});

test("20 connections, one change: one run, the same answer for all", async () => {
  const streams = await Promise.all(Array.from({ length: 20 }, () => openAsking()));
  await createNotice("Database maintenance");
  for (const stream of streams) {
    expect(await stream.until(ANSWER)).toEqual([answerWith("Database maintenance")]);
  }
  expect(pageRuns).toBe(1);
});

test("a filtered draft is in no frame, and an unchanged answer is not sent again", async () => {
  const stream = await openAsking();
  await createNotice("Visible");
  await stream.until(ANSWER);
  await createNotice("secret-draft", false);
  await waitFor(() => pageRuns === 2);
  await createNotice("Visible too");
  expect(await stream.until(ANSWER, 2)).toEqual([
    answerWith("Visible"),
    answerWith("Visible", "Visible too"),
  ]);
  expect(pageRuns).toBe(3);
  expect(stream.raw()).not.toContain("secret-draft");
});

test.each([
  ["a visitor", undefined],
  ["a signed-in editor", admin],
])("%s who asks gets the visitor's answer and still the signal", async (_who, user) => {
  const stream = await openAsking(user);
  await createNotice("Visible");
  expect(await stream.until(ANSWER)).toEqual([answerWith("Visible")]);
  expect(await stream.until("notice")).toHaveLength(1);
});

test("who did not ask gets no answer, and the query does not run for them", async () => {
  const silent = await openSse();
  await createNotice("First");
  await silent.until("notice");
  expect(pageRuns).toBe(0);
  const asking = await openAsking();
  await createNotice("Second");
  await asking.until(ANSWER);
  await createNotice("Third");
  await silent.until("notice", 3);
  expect(silent.dataOf(ANSWER)).toEqual([]);
  await asking.until(ANSWER, 2);
  expect(pageRuns).toBe(2);
});

test("a change in one tenant sends nothing to another", async () => {
  const visitor = await openAsking();
  const elsewhere = await openAsking(otherTenant);
  await createNotice("Ours");
  expect(await visitor.until(ANSWER)).toEqual([answerWith("Ours")]);
  await createNotice("Theirs", true, otherTenant);
  expect(await elsewhere.until(ANSWER)).toEqual([answerWith("Theirs")]);
  expect(await elsewhere.until("notice")).toHaveLength(1);
});

test("a failing query sends the frame without data", async () => {
  const stream = await openAsking();
  failPage = true;
  await createNotice("Visible");
  expect(await stream.until(ANSWER)).toEqual([{ query: PAGE }]);
});

test.each([
  ["a query without sharedAnswer", "answers:query:plain"],
  ["an unknown query", "answers:query:missing"],
  ["an empty entry", `${PAGE},`],
  ["no name", ""],
  ["too many names", [PAGE, "a", "b", "c", "d", "e"].join(",")],
])("asking for %s is refused without naming any query", async (_what, answers) => {
  const response = await stack.app.request(`/api/sse?answers=${answers}`);
  const body = await response.text();
  expect(response.status).toBe(400);
  expect(JSON.parse(body)).toMatchObject({ error: { code: "sse_invalid_answers" } });
  expect(body).not.toContain(PAGE);
  expect(body).not.toContain("plain");
});

test("recomputing leaves the limit per IP to real requests", async () => {
  const stream = await openAsking();
  for (let change = 1; change <= IP_LIMIT + 2; change++) {
    await createNotice(`Notice ${change}`);
    const answers = await stream.until(ANSWER, change);
    expect(answers.at(-1)).toHaveProperty("data");
  }
  const visit = async () => {
    const response = await stack.app.request("/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: PAGE, payload: {} }),
    });
    return response.status;
  };
  expect([await visit(), await visit(), await visit()]).toEqual([200, 200, 429]);
});

test("nothing stays registered once the last asking connection is gone", async () => {
  const clients = () => stack.sseBroker.getClientCount(`tenant:${admin.tenantId}`);
  // The test stack listens on the channel itself.
  const before = clients();
  const first = await openAsking();
  const second = await openAsking();
  // One client per connection plus a single one for the shared computation.
  expect(clients()).toBe(before + 3);
  await first.close();
  await second.close();
  await waitFor(() => clients() === before);
});
