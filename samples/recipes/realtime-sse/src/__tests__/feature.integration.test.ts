// Realtime SSE Sample — Integration Test
// Proves: SSE events fire on create, update, delete through the async event-dispatcher. Shape
// mirrors the StoredEvent: `type` is the event type ("message.created"), `data` carries id/version
// only: the frame is a change signal, clients refetch the record through a query. Visitors of a
// public number get the finished answer on the stream and never ask.

import { describe, expect, test } from "bun:test";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { chatActivityFeature, chatFeature, presenceFeature } from "../feature";

const { admin } = TestUsers;
const user = createTestUser({ id: 2, roles: ["User"] });
const authorOnPublicSite = userOfNewTenant(["Admin"]);

const stack = setupTestStackForSuite(() => ({
  features: [chatFeature, presenceFeature, chatActivityFeature],
  anonymousAccess: { defaultTenantId: authorOnPublicSite.tenantId },
}));

const post = (text: string, author = user) =>
  stack.http.writeOk<{ id: string }>(
    "chat:write:message:create",
    { channel: "general", text },
    author,
  );

// SSE is delivered asynchronously by the event-dispatcher: one drain makes it deterministic.
const deliverEvents = () => stack.eventDispatcher?.runOnce();

/** The signals `write` sends, without those of earlier writes. */
async function signalsOf(write: () => Promise<unknown>) {
  await deliverEvents();
  stack.events.reset();
  await write();
  await deliverEvents();
  return stack.events.sse;
}

describe("SSE broadcast", () => {
  test("a create emits one message.created", async () => {
    const signals = await signalsOf(() => post("Hello world"));
    // The second signal says that the projection behind the public number has moved.
    const types = signals.map(({ type }) => type).toSorted();
    expect(types).toEqual(["message.created", "source.changed"]);
    expect(signals.find(({ type }) => type === "message.created")?.data["id"]).toBeString();
  });

  test("an update emits a message.updated signal without field values", async () => {
    const { id } = await post("Original");
    const update = { id, changes: { text: "Edited" }, version: 1 };
    const signals = await signalsOf(() =>
      stack.http.writeOk("chat:write:message:update", update, user),
    );
    const updated = signals.find(({ type }) => type === "message.updated");
    expect(updated?.data).toMatchObject({ id, version: 2 });
    expect(updated?.data).not.toHaveProperty("payload");
  });

  test("a delete emits message.deleted", async () => {
    const { id } = await post("Delete me");
    const signals = await signalsOf(() =>
      stack.http.writeOk("chat:write:message:delete", { id }, admin),
    );
    expect(signals.find(({ type }) => type === "message.deleted")?.data["id"]).toBe(id);
  });
});

test("counters as one batch: a write sends the live signal, the next batch carries the new count", async () => {
  async function totals(): Promise<number[]> {
    const count = { type: "chat:query:message:list", payload: { limit: 1, totalCount: true } };
    const response = await stack.http.queryBatch([count, count], user);
    expect(response.status).toBe(200);
    const { results }: { results: { data: { total: number } }[] } = await response.json();
    return results.map(({ data }) => data.total);
  }
  const before = await totals();
  const signals = await signalsOf(() => post("One more"));
  expect(signals.map(({ type }) => type)).toContain("message.created");
  expect(before).toHaveLength(2);
  expect(await totals()).toEqual(before.map((total) => total + 1));
});

test("presence: a user opening a message they share signals the others on it, by user id", async () => {
  const { id } = await post("Shared");
  const open = { entity: "message", id, activity: "viewing" };
  const heartbeat = (viewer: typeof user) =>
    stack.http.writeOk<{ others: { userId: string }[] }>("presence:write:heartbeat", open, viewer);

  const signals = await signalsOf(async () => {
    await heartbeat(user);
    const { others } = await heartbeat(admin);
    expect(others.map(({ userId }) => userId)).toEqual([user.id]);
  });
  const frames = signals.filter(({ type }) => type === "presence:event:changed");
  expect(frames.map(({ data }) => data["userId"])).toEqual([user.id]);
  expect(frames[0]?.data).not.toHaveProperty("displayName");
});

test("a visitor receives the new number once the projection has it", async () => {
  const query = "chat-activity:query:posted-count";
  const response = await stack.app.request(`/api/sse?answers=${query}`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("SSE response has no body");
  const decoder = new TextDecoder();
  let received = "";
  const readUntil = async (text: string): Promise<void> => {
    while (!received.includes(text)) {
      const { value, done } = await reader.read();
      if (done) throw new Error("SSE stream ended");
      received += decoder.decode(value, { stream: true });
    }
  };
  await readUntil("event: ping");

  await post("not for visitors", authorOnPublicSite);
  await deliverEvents();
  await readUntil(`event: answer:${query}`);
  await readUntil(JSON.stringify({ query, data: { posted: 1 } }));
  await reader.cancel();
  expect(received).not.toContain("not for visitors");
});
