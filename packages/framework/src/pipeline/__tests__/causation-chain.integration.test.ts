// correlationId and causationId: from the request to every event it writes, and through the event
// dispatcher into the projections those events trigger.
import { beforeEach, expect, test } from "bun:test";
import * as z from "zod";
import { requestContext } from "../../api/request-context.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { pipelineStage, projectionObserver, saveWidget } from "./pipeline-stage.ts";

const observed = projectionObserver("observed");
const stage = pipelineStage({
  observers: [observed],
  events: { placed: z.object({ widgetId: z.uuid() }) },
});

const requestsAtApply: unknown[] = [];
beforeEach(() => {
  requestsAtApply.length = 0;
  observed.before = async (event) => {
    const { correlationId, causationId } = requestContext.get() ?? {};
    requestsAtApply.push({ eventId: String(event.id), correlationId, causationId });
  };
});

/** One request that writes a CRUD event and a domain event. */
async function place(headers: Record<string, string> = {}) {
  const { type, payload } = stage.commandOf(async ({ db, events }, user) => {
    const widgetId = await saveWidget("widget", user, db);
    await events.unsafeAppend({
      aggregateId: widgetId,
      aggregateType: "widget",
      type: "stage:event:placed",
      payload: { widgetId },
      expectedVersion: 1,
    });
  });
  const { http } = stage.stack;
  const response = await http.writeWithHeaders(type, payload, TestUsers.admin, headers);
  expect(response.status).toBe(200);
  type Row = { id: bigint; type: string; metadata: Record<string, string> };
  const written = await stage.rows<Row>(eventsTable);
  expect(written.map(({ type }) => type).toSorted()).toEqual([
    "stage:event:placed",
    "widget.created",
  ]);
  return { response, written };
}

test("without a header the request id correlates the events and nothing caused them", async () => {
  for (const { metadata } of (await place()).written) {
    expect(metadata["requestId"]).toEqual(expect.any(String));
    expect(metadata["correlationId"]).toBe(metadata["requestId"]);
    expect(metadata["causationId"]).toBeUndefined();
  }
});

test("the header's correlationId is on every event, the response and the projection", async () => {
  const correlationId = "test-chain-abc123";
  const { response, written } = await place({ "X-Correlation-ID": correlationId });

  expect(written).toMatchObject([{ metadata: { correlationId } }, { metadata: { correlationId } }]);
  expect(response.headers.get("x-correlation-id")).toBe(correlationId);

  await stage.dispatcher.runOnce();
  const eventId = String(written.find(({ type }) => type === "widget.created")?.id);
  expect(requestsAtApply).toEqual([{ eventId, correlationId, causationId: eventId }]);
});
