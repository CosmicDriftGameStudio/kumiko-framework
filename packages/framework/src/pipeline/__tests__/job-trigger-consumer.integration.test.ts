import { beforeEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { entityEventName } from "../../db/index.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type JobContext,
  type JobTrigger,
} from "../../engine/index.ts";
import { append, loadAggregate } from "../../event-store/index.ts";
import { createInMemoryFileProvider } from "../../files/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { getConsumerState } from "../event-dispatcher-admin.ts";
import { createJobTriggerEventConsumer } from "../job-trigger-consumer.ts";

const admin = TestUsers.admin;
const byAdmin = { access: { roles: ["Admin"] } };
const FILE_REQUESTED = "jobfix:event:file-requested";
const NOTED = "jobfix:event:noted";
const CATCH_UP_JOB = "jobfix:job:note-catch-up";

type Run = {
  readonly payload: Record<string, unknown>;
  readonly ctx: Pick<JobContext, "triggerName" | "triggerEvent">;
};
const runs = new Map<string, Run[]>();
const runsOf = (job: string) => runs.get(job) ?? [];
const payloadsOf = (job: string, field: string) =>
  runsOf(job).map(({ payload }) => String(payload[field]));

const itemEntity = createEntity({
  name: "item",
  table: "read_job_trigger_consumer_items",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
  },
});

const jobFeature = defineFeature("jobfix", (r) => {
  const job = (name: string, trigger: JobTrigger) =>
    r.job({
      name,
      trigger,
      runIn: "worker",
      handler: async (payload, ctx) => {
        runs.set(name, [...runsOf(name), { payload, ctx }]);
      },
    });

  r.crud(itemEntity, { write: byAdmin, read: byAdmin });
  job("item", { on: "item.created" });

  // The upload route appends fileRef.created without a write handler; so does this projection.
  const fileRequest = z.object({ fileRefId: z.string().min(1), kind: z.enum(["alpha", "beta"]) });
  r.defineEvent("file-requested", fileRequest, { piiFields: "none" });
  r.multiStreamProjection({
    name: "request-file",
    apply: {
      [entityEventName("fileRef", "created")]: async (event, _tx, ctx) => {
        const kind = String(event.payload["fileName"]).startsWith("alpha-") ? "alpha" : "beta";
        await ctx.unsafeAppendEvent({
          aggregateId: event.aggregateId,
          blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
          aggregateType: "file-request",
          type: FILE_REQUESTED,
          payload: { fileRefId: event.aggregateId, kind },
          headers: { providerEventId: "provider-evt-42" },
        });
      },
    },
  });
  job("file-any", { on: FILE_REQUESTED });
  job("file-alpha", { on: FILE_REQUESTED, where: { kind: "alpha" } });
  job("file-beta", { on: FILE_REQUESTED, where: { kind: "beta" } });

  const note = z.object({ note: z.string(), source: z.string() });
  const noted = r.defineEvent("noted", note, {
    piiFields: "none",
    version: 2,
    migrations: [{ fromVersion: 1, toVersion: 2, transform: { default: { source: "v1" } } }],
  });
  job("note-plain", { on: noted.name });
  job("note-catch-up", { on: noted.name, catchUp: true });
  r.writeHandler({
    name: "take-note",
    schema: note,
    handler: async ({ payload }, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: generateId(),
        blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        aggregateType: "note",
        type: noted.name,
        payload,
      });
      return { isSuccess: true, data: {} };
    },
    ...byAdmin,
  });

  // No job listens to it: only a consumer that decodes it anyway would fail.
  const transform = () => {
    throw new Error("the poison upcaster must not run for a job consumer");
  };
  r.defineEvent("poison", z.object({}), {
    piiFields: "none",
    version: 2,
    migrations: [{ fromVersion: 1, toVersion: 2, transform }],
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [jobFeature],
  files: { storageProvider: createInMemoryFileProvider() },
  jobs: { consumerLane: "worker", queueNamePrefix: testRunQueueNamePrefix("jobfix") },
}));

// The event store is not emptied: job ids derive from event ids, which would then start over.
beforeEach(() => runs.clear());

function jobRunner() {
  if (!stack.jobRunner) throw new Error("the stack has no job runner");
  return stack.jobRunner;
}

async function upload(fileName: string): Promise<string> {
  const body = new FormData();
  body.append("file", new File([Buffer.from("hello")], fileName, { type: "text/plain" }));
  const response = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${await stack.jwt.sign(admin)}` },
    body,
  });
  expect(response.status).toBe(201);
  return z.object({ id: z.string() }).parse(await response.json()).id;
}

const appendV1 = (name: string, payload: Record<string, unknown>) =>
  append(stack.db, {
    aggregateId: generateId(),
    aggregateType: name,
    tenantId: admin.tenantId,
    expectedVersion: 0,
    type: `jobfix:event:${name}`,
    eventVersion: 1,
    payload,
    metadata: { userId: admin.id },
  });

test("a job on an entity event runs once with its row id, also when redelivered", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "jobfix:write:item:create",
    { title: "a" },
    admin,
  );
  await stack.drainJobs();
  const once = [{ ctx: { triggerName: "item.created", triggerEvent: { aggregateId: id } } }];
  expect(runsOf("item")).toMatchObject(once);

  const [created] = await loadAggregate(stack.db, id, admin.tenantId);
  if (created?.type !== "item.created") throw new Error("item.created was not stored");
  const consumer = createJobTriggerEventConsumer(jobRunner(), stack.registry, {
    db: stack.db,
    upcasters: stack.registry.getEventUpcasters(),
  });
  await consumer.handler(created, stack.context);
  await stack.drainJobs();
  expect(runsOf("item")).toMatchObject(once);
});

describe("a job with catchUp", () => {
  const takeNote = (note: string) =>
    stack.http.writeOk("jobfix:write:take-note", { note, source: "v2" }, admin);

  test("runs once per stored event, like a plain job, although both consumers see it", async () => {
    for (const note of ["early-1", "early-2", "early-3"]) await takeNote(note);
    await stack.drainJobs();
    await takeNote("late");
    await stack.drainJobs();

    const notes = ["early-1", "early-2", "early-3", "late"];
    expect(payloadsOf("note-catch-up", "note").sort()).toEqual(notes);
    expect(payloadsOf("note-plain", "note").sort()).toEqual(notes);
  });

  test("has a consumer of its own, which enqueues a redelivered event once", async () => {
    expect(await getConsumerState(stack.db, `job:${CATCH_UP_JOB}`)).not.toBeNull();

    const user = { id: admin.id, tenantId: admin.tenantId, roles: [] };
    const event = { id: generateId(), aggregateId: generateId(), headers: {} };
    const payload = { note: "again", source: "v2" };
    for (let delivery = 0; delivery < 2; delivery++) {
      await jobRunner().handleCatchUpEvent(CATCH_UP_JOB, NOTED, payload, user, event);
    }
    await stack.drainJobs();
    expect(payloadsOf("note-catch-up", "note")).toEqual(["again"]);
  });
});

describe("a job on an event a projection appended", () => {
  test("gets the stored event's id and headers beside the payload", async () => {
    const fileRefId = await upload("note.txt");
    await stack.drainJobs();

    const stored = await loadAggregate(stack.db, fileRefId, admin.tenantId);
    const requested = stored.find(({ type }) => type === FILE_REQUESTED);
    const [run, ...others] = runsOf("file-any");
    expect(others).toEqual([]);
    expect(run?.payload["fileRefId"]).toBe(fileRefId);
    expect(run?.payload).not.toHaveProperty("_triggerEvent");
    expect(requested?.id).toBeDefined();
    expect(run?.ctx.triggerEvent).toMatchObject({
      id: requested?.id,
      aggregateId: fileRefId,
      headers: { providerEventId: "provider-evt-42" },
    });
  });

  test("runs only for payloads its `where` matches", async () => {
    const alphaId = await upload("alpha-note.txt");
    const betaId = await upload("beta-note.txt");
    await stack.drainJobs();

    expect(payloadsOf("file-alpha", "fileRefId")).toEqual([alphaId]);
    expect(payloadsOf("file-beta", "fileRefId")).toEqual([betaId]);
  });
});

test("a stored v1 event reaches jobs upcast; a foreign broken upcaster stalls none", async () => {
  await appendV1("poison", {});
  await appendV1("noted", { note: "old" });
  await stack.drainJobs();

  const upcast = [{ payload: { note: "old", source: "v1" } }];
  expect(runsOf("note-plain")).toMatchObject(upcast);
  expect(runsOf("note-catch-up")).toMatchObject(upcast);
});

test("a job cannot be triggered by a write handler", async () => {
  const broken = defineFeature("catch-up-broken", (r) => {
    r.writeHandler({
      name: "do-it",
      schema: z.object({}),
      handler: async () => ({ isSuccess: true, data: {} }),
      ...byAdmin,
    });
    const trigger = { on: "catch-up-broken:write:do-it", catchUp: true };
    r.job({ name: "replay-handler", trigger, handler: async () => {} });
  });
  await expect(setupTestStack({ features: [broken] })).rejects.toThrow(
    /Jobs trigger on events only/,
  );
});
