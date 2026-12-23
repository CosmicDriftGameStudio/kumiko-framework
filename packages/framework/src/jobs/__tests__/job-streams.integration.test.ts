// ctx.events of a job: it appends its own feature's events and reads its own tenant's streams.

import { describe, expect, test } from "bun:test";
import { runJob, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { UnsafeAppendEventFn } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { table, text, uuid } from "../../db/dialect.ts";
import { insertOne, selectMany } from "../../db/query.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type JobContext,
} from "../../engine/index.ts";
import { append, loadAggregate } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { manual } from "./job-runner-stage.ts";

const { id: userId, tenantId } = TestUsers.admin;
const NOTED = "streams:event:noted";
const noteSchema = z.object({ text: z.string(), length: z.number().int() });
const appendSchema = z.object({ noteId: z.string(), type: z.string(), event: z.unknown() });

const noteEntity = createEntity({
  name: "note",
  table: "read_job_streams_notes",
  fields: { text: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const noteLogTable = table("read_job_streams_note_log", {
  noteId: uuid("note_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  text: text("text").notNull(),
});

// The fixture event map in this package types ctx.events.append to one probe event; the runtime
// takes any event.
function untypedAppend(ctx: JobContext): UnsafeAppendEventFn {
  return ctx.events.append as unknown as UnsafeAppendEventFn;
}

const loaded: unknown[] = [];

const streamsFeature = defineFeature("streams", (r) => {
  r.entity(noteEntity);
  const noted = r.defineEvent("noted", noteSchema, {
    piiFields: "none",
    version: 2,
    migrations: [
      {
        fromVersion: 1,
        toVersion: 2,
        transform: (payload) => {
          const { text } = noteSchema.pick({ text: true }).parse(payload);
          return { text, length: text.length };
        },
      },
    ],
  });
  r.projection({
    name: "note-log",
    source: "note",
    table: noteLogTable,
    apply: {
      [noted.name]: async (event, tx) => {
        const { text } = noteSchema.parse(event.payload);
        const { aggregateId, tenantId } = event;
        await insertOne(tx, noteLogTable, { noteId: aggregateId, tenantId, text });
      },
    },
  });
  r.job({
    name: "append",
    trigger: manual,
    handler: async (payload, ctx) => {
      const { noteId, type, event } = appendSchema.parse(payload);
      await untypedAppend(ctx)({
        aggregateId: noteId,
        blindAppendReason: "the job appends one independent note; ordering is not under test",
        aggregateType: "note",
        type,
        payload: event,
      });
    },
  });
  r.job({
    name: "load",
    trigger: manual,
    handler: async (payload, ctx) => {
      const events = await ctx.events.load(String(payload["noteId"]));
      loaded.push(events.map(({ type, version, payload: event }) => ({ type, version, event })));
    },
  });
});

const otherFeature = defineFeature("streams-other", (r) => {
  r.defineEvent("foreign", noteSchema, { piiFields: "none" });
});

const stack = setupTestStackForSuite(() => ({
  features: [streamsFeature, otherFeature],
  jobs: { consumerLane: "worker" },
}));

async function stateOf(noteId: string) {
  const events = await loadAggregate(stack.db, noteId, tenantId);
  const rows = await selectMany<{ text: string }>(stack.db, noteLogTable, { noteId });
  return { events: events.map(({ type }) => type), log: rows.map((row) => row.text) };
}

describe("ctx.events.append", () => {
  const appendNote = (noteId: string, type: string, event: unknown) =>
    runJob(stack, "streams:job:append", { tenantId, noteId, type, event });

  test("stores one event of the job's feature and runs its inline projection", async () => {
    const noteId = crypto.randomUUID();
    await appendNote(noteId, NOTED, { text: "hello", length: 5 });
    expect(await stateOf(noteId)).toEqual({ events: [NOTED], log: ["hello"] });
  });

  test.each([
    ["another feature's event", "streams-other:event:foreign", "hello", "belongs to feature"],
    ["an invalid payload", NOTED, 42, "Validation failed"],
  ])("refuses %s and stores nothing", async (_title, type, noteText, error) => {
    const noteId = crypto.randomUUID();
    const run = appendNote(noteId, type, { text: noteText, length: 5 });
    await expect(run).rejects.toThrow(error);
    expect(await stateOf(noteId)).toEqual({ events: [], log: [] });
  });
});

describe("ctx.events.load", () => {
  // Stored as version 1, so a reader without the upcaster would see no length.
  const upcasted = { type: NOTED, version: 1, event: { text: "hello", length: 5 } };

  test.each([
    ["an own stream comes through the upcaster", tenantId, [upcasted]],
    ["another tenant's stream is empty", crypto.randomUUID(), []],
  ])("%s", async (_title, streamTenantId, events) => {
    const noteId = crypto.randomUUID();
    await stack.db.begin((tx) =>
      append(tx, {
        aggregateId: noteId,
        aggregateType: "note",
        tenantId: streamTenantId,
        expectedVersion: 0,
        type: NOTED,
        eventVersion: 1,
        payload: { text: "hello" },
        metadata: { userId },
      }),
    );
    loaded.length = 0;
    await runJob(stack, "streams:job:load", { tenantId, noteId });
    expect(loaded).toEqual([events]);
  });
});
