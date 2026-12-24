// ctx.events.load and loadByTypes hand a query handler the stream of an aggregate, each payload
// upcasted to the current version of its event.
import { describe, expect, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { defineFeature, type HandlerContext } from "../../engine/index.ts";
import { loadAggregate as loadAggregateRaw, type StoredEvent } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage } from "./pipeline-stage.ts";

const APPROVED = "billing:event:approved";
const billingFeature = defineFeature("billing", (r) => {
  r.defineEvent("approved", z.object({ cents: z.number().int(), approvedBy: z.string() }), {
    piiFields: "none",
    version: 2,
    migrations: [
      {
        fromVersion: 1,
        toVersion: 2,
        transform: (payload) => {
          const { amount, approvedBy } = z
            .object({ amount: z.string(), approvedBy: z.string() })
            .parse(payload);
          return { cents: Math.round(Number.parseFloat(amount) * 100), approvedBy };
        },
      },
    ],
  });
});

const stage = pipelineStage({ features: [billingFeature] });
const { stack } = stage;
const { tenantId } = TestUsers.admin;

const approve = (aggregateId: string, payload: object, eventVersion = 2, expectedVersion = 1) =>
  stage.append(APPROVED, {
    aggregateId,
    aggregateType: "widget",
    payload: { ...payload },
    eventVersion,
    expectedVersion,
  });
const boss = { cents: 1500, approvedBy: "boss" };
// Written before the event had version 2.
const legacy = { amount: "42.50", approvedBy: "legacy" };
const upcasted = { cents: 4250, approvedBy: "legacy" };

async function approvedWidget(): Promise<string> {
  const id = await stage.appendWidget("Acme");
  await approve(id, boss);
  return id;
}

type Loaded = Pick<StoredEvent, "version" | "type" | "payload">;
/** What the handler of a query loads, as it arrives over HTTP. */
const load = (id: string, options?: Parameters<HandlerContext["events"]["load"]>[1]) =>
  stage.inQuery<Loaded[]>(async (ctx) => {
    const events = await ctx.events.load(id, options);
    return events.map(({ version, type, payload }) => ({ version, type, payload }));
  });
const created = {
  version: 1,
  type: "widget.created",
  payload: expect.objectContaining({ name: "Acme" }),
};
const approved = { version: 2, type: APPROVED, payload: boss };

test("loadByTypes answers only the requested types of the requested aggregates", async () => {
  const first = await approvedWidget();
  await approvedWidget();
  const old = generateId();
  await approve(old, legacy, 1, 0);

  const events = await stage.inQuery((ctx) =>
    ctx.events.loadByTypes({ aggregateIds: [first, old], eventTypes: [APPROVED] }),
  );
  expect(events).toEqual([
    expect.objectContaining({ aggregateId: first, type: APPROVED, payload: boss }),
    expect.objectContaining({ aggregateId: old, type: APPROVED, payload: upcasted }),
  ]);
});

describe("load", () => {
  test("answers the whole stream in order", async () => {
    expect(await load(await approvedWidget())).toEqual([created, approved]);
  });

  test("with asOf leaves out what happened later", async () => {
    const id = await stage.appendWidget("Acme");
    // The cutoff comes from the row (Postgres now()): a container has its own clock.
    const [first] = await loadAggregateRaw(stack.db, id, tenantId);
    if (!first) throw new Error("the widget has no event");
    await sleep(10);
    await approve(id, boss);

    expect(await load(id)).toEqual([created, approved]);
    expect(await load(id, { asOf: first.createdAt })).toEqual([created]);
  });

  test("upcasts an old event on reading and leaves the stored one alone", async () => {
    const id = await stage.appendWidget("Acme");
    await approve(id, legacy, 1);

    expect(await load(id)).toEqual([created, { ...approved, payload: upcasted }]);
    const [, stored] = await loadAggregateRaw(stack.db, id, tenantId);
    expect(stored).toMatchObject({ type: APPROVED, eventVersion: 1 });
    expect(stored?.payload).toEqual(legacy);
  });

  test("with atVersion answers the event of that version alone", async () => {
    const id = await approvedWidget();
    expect(await load(id, { atVersion: 2 })).toEqual([approved]);
    expect(await load(id, { atVersion: 1 })).toEqual([created]);
    expect(await load(id, { atVersion: 99 })).toEqual([]);
  });
});
