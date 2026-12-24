// ctx.events.snapshot + loadWithSnapshot: the snapshot short-circuits the replay, later events are
// folded on top, and a stored snapshot never leaks across tenants.

import { beforeEach, describe, expect, test } from "bun:test";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage } from "./pipeline-stage.ts";

const { admin, otherTenant } = TestUsers;
const COUNTER = "snap-counter";
const TICKED = "snaptest:event:ticked";
const INITIAL_STATE = { totalCents: 0, ticks: 0 };
type CounterState = typeof INITIAL_STATE;

const ticked = z.object({ amountCents: z.number().int() });

function foldTick(state: CounterState, { payload }: { payload: unknown }): CounterState {
  const { amountCents } = ticked.parse(payload);
  return { totalCents: state.totalCents + amountCents, ticks: state.ticks + 1 };
}

const feature = defineFeature("snaptest", (r) => {
  r.defineEvent("ticked", ticked, {
    piiFields: "none",
    version: 2,
    migrations: [
      {
        fromVersion: 1,
        toVersion: 2,
        transform: (payload) => {
          const { amount } = z.object({ amount: z.string() }).parse(payload);
          return { amountCents: Math.round(Number.parseFloat(amount) * 100) };
        },
      },
    ],
  });
  // Version and aggregate type are the caller's, to reach the guards.
  r.writeHandler(
    probeWriteHandler(
      "snapshot",
      z.object({ aggregateId: z.uuid(), version: z.number(), aggregateType: z.string() }),
      async (ctx, snapshot) => {
        const events = await ctx.events.load(snapshot.aggregateId);
        const covered = events.filter(({ version }) => version <= snapshot.version);
        await ctx.events.snapshot({ ...snapshot, state: covered.reduce(foldTick, INITIAL_STATE) });
      },
      ["Admin"],
    ),
  );
  r.queryHandler({
    name: "state",
    schema: z.object({ id: z.uuid() }),
    handler: async ({ payload }, ctx) =>
      ctx.events.loadWithSnapshot<CounterState>(payload.id, foldTick, INITIAL_STATE),
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
});

const stage = pipelineStage({ features: [feature] });
const { stack } = stage;

let aggregateId: string;
let version: number;
beforeEach(() => {
  aggregateId = generateId();
  version = 0;
});

async function tick(payload: Record<string, unknown>, eventVersion = 2): Promise<void> {
  const position = { aggregateId, aggregateType: COUNTER, expectedVersion: version };
  await stage.append(TICKED, { ...position, eventVersion, payload });
  version += 1;
}
const snapshotAt = async (at: number, aggregateType = COUNTER) => {
  const payload = { aggregateId, version: at, aggregateType };
  return (await stack.http.write("snaptest:write:snapshot", payload, admin)).status;
};
const stateFor = (user = admin) =>
  stack.http.queryOk("snaptest:query:state", { id: aggregateId }, user);

describe("ctx.events.snapshot + ctx.events.loadWithSnapshot", () => {
  test.each([
    ["the end", 2],
    ["an earlier version", 1],
  ])(
    "starts from a snapshot at %s of the stream and folds later events once",
    async (_name, at) => {
      await tick({ amountCents: 100 });
      await tick({ amountCents: 250 });
      const beforeSnapshot = { totalCents: 350, ticks: 2 };
      expect(await stateFor()).toEqual({ snapshotHit: false, version: 2, state: beforeSnapshot });

      expect(await snapshotAt(at)).toBe(200);
      expect(await stateFor()).toEqual({ snapshotHit: true, version: 2, state: beforeSnapshot });
      await tick({ amountCents: 50 });
      expect(await stateFor()).toEqual({
        snapshotHit: true,
        version: 3,
        state: { totalCents: 400, ticks: 3 },
      });
    },
  );

  test("a v1 event appended after the snapshot reaches the reducer upcasted", async () => {
    await tick({ amountCents: 100 });
    expect(await snapshotAt(1)).toBe(200);
    await tick({ amount: "2.50" }, 1);
    expect(await stateFor()).toEqual({
      snapshotHit: true,
      version: 2,
      state: { totalCents: 350, ticks: 2 },
    });
  });

  test("another tenant sees neither the snapshot nor the state", async () => {
    await tick({ amountCents: 100 });
    expect(await snapshotAt(1)).toBe(200);
    expect(await stateFor()).toMatchObject({ snapshotHit: true });
    expect(await stateFor(otherTenant)).toEqual({
      snapshotHit: false,
      version: 0,
      state: INITIAL_STATE,
    });
  });

  test.each<[string, number, string]>([
    ["beyond the end of the stream", 2, COUNTER],
    ["at version 0", 0, COUNTER],
    ["naming another aggregate type than the stream", 1, "some-other-type"],
  ])("a snapshot %s is rejected and stores nothing", async (_name, at, aggregateType) => {
    await tick({ amountCents: 100 });
    expect(await snapshotAt(at, aggregateType)).toBe(500);
    expect(await stateFor()).toEqual({
      snapshotHit: false,
      version: 1,
      state: { totalCents: 100, ticks: 1 },
    });
  });
});
