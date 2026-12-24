// The operator's hand on event consumers over HTTP. Every test drives a consumer of its own to
// "dead" with an event its projection throws on, so all of them act on real state.

import { expect, test } from "bun:test";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { getConsumerState } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigFeature } from "../../config/feature.ts";
import { consumerRowId } from "../handlers/consumers.query.ts";
import {
  CONSUMER_STATE_CHANGED_EVENT_NAME,
  JobErrors,
  JobHandlers,
  JobQueries,
} from "../web/constants.ts";
import { jobsStage } from "./jobs-stage.ts";

const FAILURE = "secret-handler-failure-text";
const MAX_PASSES_TO_DEAD = 12;
const instanceId = "__shared__";
const systemAdmin = TestUsers.systemAdmin;

const noteEntity = createEntity({
  name: "note",
  table: "read_consumerdrill_notes",
  fields: { name: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});

const DRILLS = ["listed", "stuck", "fixed", "skipped", "paused", "audited", "rejected"] as const;
type Drill = (typeof DRILLS)[number];
/** The notes each consumer got delivered; it only looks at notes named after it. */
const delivered = new Map<Drill, string[]>(DRILLS.map((drill) => [drill, []]));
const repaired = new Set<Drill>();

const drillFeature = defineFeature("consumerdrill", (r) => {
  r.entity(noteEntity);
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, { access: { roles: ["Admin"] } }));
  for (const drill of DRILLS) {
    r.multiStreamProjection({
      name: drill,
      apply: {
        "note.created": async (event) => {
          const [owner, note = ""] = String(event.payload["name"]).split(" ");
          if (owner !== drill) return;
          if (note === "poison" && !repaired.has(drill)) throw new Error(FAILURE);
          delivered.get(drill)?.push(note);
        },
      },
    });
  }
});

const stack = jobsStage([createConfigFeature(), drillFeature], { systemHooks: [] });

type ConsumerRow = {
  readonly id: string;
  readonly status: string;
  readonly lastError: string | null;
};
const listedConsumers = async () =>
  (
    await stack.http.queryOk<{ rows: readonly ConsumerRow[] }>(
      JobQueries.consumers,
      {},
      systemAdmin,
    )
  ).rows;

async function runPasses(count: number): Promise<void> {
  for (let pass = 0; pass < count; pass++) await stack.eventDispatcher?.runOnce();
}

/** The consumer of one drill, dead at its second note. */
async function deadConsumer(drill: Drill) {
  const name = `consumerdrill:projection:${drill}`;
  const target = { name, instanceId };
  const consumer = {
    id: consumerRowId(name, instanceId),
    target,
    delivered: () => delivered.get(drill),
    status: async () => (await listedConsumers()).find((row) => row.id === consumer.id)?.status,
    cursor: async () => (await getConsumerState(stack.db, name))?.lastProcessedEventId ?? 0n,
    note: (note: string) =>
      stack.http.writeOk(
        "consumerdrill:write:note:create",
        { name: `${drill} ${note}` },
        TestUsers.admin,
      ),
    change: (handler: string) =>
      stack.http.writeOk<{ status: string; skippedEventId?: string | null }>(
        handler,
        target,
        systemAdmin,
      ),
    refused: async (handler: string, at = target) =>
      JSON.stringify(await stack.http.writeErr(handler, at, systemAdmin)),
    audit: () =>
      storedEvents(stack.db, { type: CONSUMER_STATE_CHANGED_EVENT_NAME }).then((events) =>
        events.map((event) => event.payload).filter((payload) => payload["name"] === name),
      ),
  };
  for (const note of ["first", "poison", "after"]) await consumer.note(note);
  await runPasses(MAX_PASSES_TO_DEAD);
  expect(await consumer.status()).toBe("dead");
  expect(consumer.delivered()).toEqual(["first"]);
  return consumer;
}

test("a throwing projection leaves its consumer dead, listed first with the error", async () => {
  const { id } = await deadConsumer("listed");
  const rows = await listedConsumers();
  const dead = rows.filter((row) => row.status === "dead");
  expect(rows.length).toBeGreaterThan(dead.length);
  expect(rows.slice(0, dead.length)).toEqual(dead);
  expect(dead.find((row) => row.id === id)?.lastError).toContain(FAILURE);

  const detail = await stack.http.queryOk<ConsumerRow>(
    JobQueries.consumerDetails,
    { consumerId: id },
    systemAdmin,
  );
  expect(detail.status).toBe("dead");
  expect(detail.lastError).toContain(FAILURE);
});

test("a restart without a fix retries the same event and dies again", async () => {
  const consumer = await deadConsumer("stuck");
  expect((await consumer.change(JobHandlers.consumerRestart)).status).toBe("idle");
  await runPasses(MAX_PASSES_TO_DEAD);
  expect(await consumer.status()).toBe("dead");
  expect(consumer.delivered()).toEqual(["first"]);
});

test("a restart after the fix delivers the stuck event", async () => {
  const consumer = await deadConsumer("fixed");
  repaired.add("fixed");
  await consumer.change(JobHandlers.consumerRestart);
  await runPasses(3);
  expect(await consumer.status()).toBe("idle");
  expect(consumer.delivered()).toEqual(["first", "poison", "after"]);
});

test("a skip moves past the failing event, and later events flow again", async () => {
  const consumer = await deadConsumer("skipped");
  const cursorBefore = await consumer.cursor();
  const skipped = await consumer.change(JobHandlers.consumerSkip);
  expect(skipped.status).toBe("idle");
  expect(BigInt(skipped.skippedEventId ?? "0")).toBeGreaterThan(cursorBefore);
  await runPasses(3);
  expect(await consumer.status()).toBe("idle");
  expect(consumer.delivered()).toEqual(["first", "after"]);
});

test("disable pauses the delivery, enable resumes it", async () => {
  const consumer = await deadConsumer("paused");
  await consumer.change(JobHandlers.consumerSkip);
  await runPasses(3);
  expect((await consumer.change(JobHandlers.consumerDisable)).status).toBe("disabled");
  await consumer.note("while-paused");
  await runPasses(3);
  expect(await consumer.status()).toBe("disabled");
  expect(consumer.delivered()).toEqual(["first", "after"]);

  expect((await consumer.change(JobHandlers.consumerEnable)).status).toBe("idle");
  await runPasses(3);
  expect(consumer.delivered()).toEqual(["first", "after", "while-paused"]);
});

test("every change leaves one audit event with its actor, a refused one leaves none", async () => {
  const consumer = await deadConsumer("audited");
  await consumer.change(JobHandlers.consumerSkip);
  const before = await consumer.audit();
  await consumer.change(JobHandlers.consumerDisable);
  const disabled = { ...consumer.target, action: "disabled", actor: systemAdmin.id };
  const afterDisable = await consumer.audit();
  expect(afterDisable.slice(before.length)).toMatchObject([disabled]);
  await consumer.change(JobHandlers.consumerEnable);
  expect(await consumer.audit()).toHaveLength(afterDisable.length + 1);
  await consumer.refused(JobHandlers.consumerSkip);
  expect(await consumer.audit()).toHaveLength(afterDisable.length + 1);
});

test("refusals carry fixed codes, never the internal text, and change nothing", async () => {
  const consumer = await deadConsumer("rejected");
  await consumer.change(JobHandlers.consumerSkip);
  await runPasses(3);
  const cursorBefore = await consumer.cursor();

  const restartOfIdle = await consumer.refused(JobHandlers.consumerRestart);
  expect(restartOfIdle).toContain(JobErrors.consumerWrongStatus);
  expect(restartOfIdle).not.toContain("status=");
  const missing = { name: "consumerdrill:projection:missing", instanceId };
  const unknown = await consumer.refused(JobHandlers.consumerRestart, missing);
  expect(unknown).toContain(JobErrors.consumerUnknown);
  expect(unknown).not.toContain("state row");
  expect(await consumer.refused(JobHandlers.consumerSkip)).toContain(JobErrors.consumerWrongStatus);

  expect(await consumer.cursor()).toBe(cursorBefore);
  expect(await consumer.status()).toBe("idle");
});

test("only a SystemAdmin reads or changes consumers", async () => {
  const tenantAdmin = createTestUser({ id: 3, roles: ["TenantAdmin"] });
  const target = { name: "consumerdrill:projection:listed", instanceId };
  const consumerId = consumerRowId(target.name, instanceId);
  const { consumerRestart, consumerSkip, consumerDisable, consumerEnable } = JobHandlers;
  const responses = [
    await stack.http.query(JobQueries.consumers, {}, tenantAdmin),
    await stack.http.query(JobQueries.consumerDetails, { consumerId }, tenantAdmin),
  ];
  for (const handler of [consumerRestart, consumerSkip, consumerDisable, consumerEnable]) {
    responses.push(await stack.http.write(handler, target, tenantAdmin));
  }
  expect(responses.map(({ status }) => status)).toEqual(Array(6).fill(403));
});
