// Claiming an anonymous run: the row and everything that hangs off it change tenants together,
// with their event history, or not at all.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  createEntity,
  createTextField,
  defineFeature,
  type EntityDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AGGREGATE_TRANSFER_STREAM_TYPE,
  AGGREGATE_TRANSFERRED_EVENT_TYPE,
} from "@cosmicdrift/kumiko-framework/event-store";
import { fileRefEntity } from "@cosmicdrift/kumiko-framework/files";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { handoverStage } from "./handover-stage.ts";

const TECHNICAL = { personal: false, reason: "technical_reference" } as const;
const text = createTextField(TECHNICAL);
const requiredText = createTextField({ ...TECHNICAL, required: true });
const refTo = (entity: string) => ({ type: "reference", entity }) as const;

const fixture = (
  name: string,
  fields: EntityDefinition["fields"],
  options: Partial<EntityDefinition> = {},
): EntityDefinition =>
  createEntity({ name, table: `handover_${name.toLowerCase()}`, fields, ...options });

const movable = { transferable: true } as const;
const hostFields = { hostType: requiredText, hostId: requiredText, caption: text };
const hostedByRun: Partial<EntityDefinition> = {
  parentRef: { entityTypeField: "hostType", entityIdField: "hostId", allowedTypes: ["run"] },
};

const entities = [
  fixture("run", { name: createTextField({ ...TECHNICAL, searchable: true }) }, movable),
  fixture("photo", hostFields, { ...hostedByRun, ...movable }),
  // A campaign hangs off the run directly or, one step further out, off a bundle of the run.
  fixture("bundle", { runId: refTo("run") }, movable),
  fixture("campaign", { runId: refTo("run"), bundleId: refTo("bundle") }, movable),
  fixture("channelText", { campaignId: refTo("campaign") }, movable),
  // A cycle of two types: how deep it goes is up to the rows, so no boot check can measure it.
  fixture("linkA", { runId: refTo("run"), viaB: refTo("linkB") }, movable),
  fixture("linkB", { viaA: refTo("linkA") }, movable),
  // Neither may change tenants.
  fixture("note", hostFields, hostedByRun),
  fixture("memo", { runId: refTo("run") }),
  fixture("stayMemo", { runId: { ...refTo("run"), handover: "stay" } }),
];
const child = fixture("child", { runId: refTo("handover-fixtures:run") }, movable);
const grandchild = fixture("grandchild", { childId: refTo("handover-child:child") }, movable);

const { stack, rowOf, change, homesOf, newHandover } = handoverStage(
  [...entities, child, grandchild],
  [
    defineFeature("handover-fixtures", (r) => {
      for (const entity of entities) r.entity(entity);
    }),
    defineFeature("handover-child", (r) => r.entity(child)),
    defineFeature("handover-grandchild", (r) => r.entity(grandchild)),
  ],
);
type Handover = ReturnType<typeof newHandover>;
type Row = Awaited<ReturnType<Handover["seed"]>>;

// The files feature is not mounted here: a claim moves file rows without it.
beforeAll(() => unsafeCreateEntityTable(stack.db, fileRefEntity));

test("a claim moves the run, its photo and both their files, and records it", async () => {
  const { source, destination, seed, seedFile, claim } = newHandover();
  const runWithPhoto = async (name: string) => {
    const run = await seed("run", { name });
    const photo = await seed("photo", { hostType: "run", hostId: run.id, caption: name });
    return [run, photo, await seedFile(run), await seedFile(photo)] as const;
  };
  const mine = await runWithPhoto("my run");
  const others = await runWithPhoto("someone else's run");
  const [run] = mine;

  const movedEntities = { run: 1, photo: 1, fileRef: 2 };
  const tenants = { sourceTenantId: source, destinationTenantId: destination };
  expect(await claim(run)).toMatchObject({ id: run.id, ...tenants, movedEntities });

  expect(await homesOf(...mine)).toEqual([destination]);
  expect(await homesOf(...others)).toEqual([source]);

  const claimed = { tenantId: destination, type: "tenant-handover:event:claimed" };
  const audit = { entityType: "run", rootRowId: run.id, ...tenants, movedEntities };
  expect((await storedEvents(stack.db, claimed)).map(({ payload }) => payload)).toEqual([audit]);

  const transfers = await storedEvents(stack.db, {
    tenantId: destination,
    aggregateType: AGGREGATE_TRANSFER_STREAM_TYPE,
    type: AGGREGATE_TRANSFERRED_EVENT_TYPE,
  });
  expect(transfers).toHaveLength(mine.length);
  for (const { entity: aggregateType, id: aggregateId } of mine) {
    const transfer = transfers.find(({ payload }) => payload["aggregateId"] === aggregateId);
    expect(transfer?.payload).toMatchObject({ aggregateType, aggregateId, ...tenants });
  }

  // Rows and events agree: a rebuild changes nothing, and the claimant can go on writing.
  const projection = "handover-fixtures:projection:run-entity";
  await rebuildProjection(projection, { db: stack.db, registry: stack.registry });
  expect(await rowOf(run)).toMatchObject({ tenantId: destination, name: "my run" });
  await change(run, { name: "renamed after claim" }, destination);
  expect(await rowOf(run)).toMatchObject({ name: "renamed after claim" });
});

/** `length` links hanging off each other: linkA, linkB, linkA and so on. */
async function chainOfLinks({ seed }: Handover, run: Row, length: number): Promise<Row[]> {
  const chain: Row[] = [];
  let parent: object = { runId: run.id };
  for (let step = 0; step < length; step++) {
    const [entity, childField] = step % 2 === 0 ? ["linkA", "viaA"] : ["linkB", "viaB"];
    const link = await seed(entity, parent);
    chain.push(link);
    parent = { [childField]: link.id };
  }
  return chain;
}

describe("everything that hangs off the run moves", () => {
  test.each([
    [
      "through two levels of references",
      async ({ seed }: Handover, run: Row) => {
        const campaign = await seed("campaign", { runId: run.id });
        return [campaign, await seed("channelText", { campaignId: campaign.id })];
      },
      { campaign: 1, channelText: 1 },
    ],
    [
      "on two paths of different length to the same type",
      async ({ seed }: Handover, run: Row) => {
        const bundle = await seed("bundle", { runId: run.id });
        const near = await seed("campaign", { runId: run.id });
        const far = await seed("campaign", { bundleId: bundle.id });
        const texts = [near, far].map(({ id }) => seed("channelText", { campaignId: id }));
        return [bundle, near, far, ...(await Promise.all(texts))];
      },
      { bundle: 1, campaign: 2, channelText: 2 },
    ],
    [
      "through references into other features",
      async ({ seed }: Handover, run: Row) => {
        const own = await seed("child", { runId: run.id });
        return [own, await seed("grandchild", { childId: own.id })];
      },
      { child: 1, grandchild: 1 },
    ],
    [
      // Without the way back the walk would end for want of rows, not at the tenant filter.
      "once each, when the rows point at each other",
      async (handover: Handover, run: Row) => {
        const [linkA, linkB] = await chainOfLinks(handover, run, 2);
        if (!linkA || !linkB) throw new Error("no cycle");
        await change(linkA, { viaB: linkB.id }, handover.source);
        return [linkA, linkB];
      },
      { linkA: 1, linkB: 1 },
    ],
    [
      "down to the fifth and last allowed level",
      (handover: Handover, run: Row) => chainOfLinks(handover, run, 5),
      { linkA: 3, linkB: 2 },
    ],
  ])("%s", async (_case, hangOff, moved) => {
    const handover = newHandover();
    const run = await handover.seed("run", { name: "my run" });
    const mine = [run, ...(await hangOff(handover, run))];
    const otherRun = await handover.seed("run", { name: "someone else's run" });
    const others = [otherRun, ...(await hangOff(handover, otherRun))];

    expect((await handover.claim(run)).movedEntities).toEqual({ run: 1, ...moved });
    expect(await homesOf(...mine)).toEqual([handover.destination]);
    expect(await homesOf(...others)).toEqual([handover.source]);
  });
});

describe("a claim that would leave something behind moves nothing", () => {
  test.each([
    [
      "a sixth level",
      (handover: Handover, run: Row) => chainOfLinks(handover, run, 6),
      "422 transfer_graph_too_deep",
    ],
    [
      "a reference from an entity that may not change tenants",
      async ({ seed }: Handover, run: Row) => [await seed("memo", { runId: run.id })],
      "422 entity_not_transferable",
    ],
    [
      "an attachment that may not change tenants",
      async ({ seed }: Handover, run: Row) => [
        await seed("note", { hostType: "run", hostId: run.id }),
      ],
      "422 entity_not_transferable",
    ],
  ])("%s", async (_case, hangOff, outcome) => {
    const handover = newHandover();
    const run = await handover.seed("run", { name: "my run" });
    const campaign = await handover.seed("campaign", { runId: run.id });
    const rows = [run, campaign, ...(await hangOff(handover, run))];

    expect(await handover.claimOutcome(handover.claimPayload(run))).toBe(outcome);
    expect(await homesOf(...rows)).toEqual([handover.source]);
  });
});

test('a reference with handover: "stay" leaves its rows behind on purpose', async () => {
  const { source, destination, seed, claim } = newHandover();
  const run = await seed("run", { name: "my run" });
  const memo = await seed("stayMemo", { runId: run.id });

  expect((await claim(run)).movedEntities).toEqual({ run: 1 });
  expect(await homesOf(run)).toEqual([destination]);
  expect(await homesOf(memo)).toEqual([source]);
});

describe("grants", () => {
  test("a used grant fails like a forged one", async () => {
    const { destination, seed, claimPayload, claimOutcome } = newHandover();
    const run = await seed("run", { name: "my run" });
    const payload = claimPayload(run);
    const forged = { ...payload, token: "not.a.token" };

    expect(await claimOutcome(forged)).toBe("422 invalid_or_expired_grant");
    expect(await claimOutcome(payload)).toBe("200");
    expect(await claimOutcome(payload)).toBe("422 invalid_or_expired_grant");
    expect(await homesOf(run)).toEqual([destination]);
  });

  test("of two simultaneous claims by different tenants exactly one wins", async () => {
    for (let round = 0; round < 20; round++) {
      const { seed, claimPayload, claimOutcome, destination } = newHandover();
      const rival = userOfNewTenant(["User"]);
      const run = await seed("run", { name: `run-${round}` });
      const payload = claimPayload(run);

      const outcomes = await Promise.all([claimOutcome(payload), claimOutcome(payload, rival)]);
      expect([...outcomes].sort()).toEqual(["200", "422 invalid_or_expired_grant"]);
      const winner = outcomes[0] === "200" ? destination : rival.tenantId;
      expect(await homesOf(run)).toEqual([winner]);
    }
  });

  test("role and entity type are checked before the grant", async () => {
    const { claimOutcome } = newHandover();
    const payload = { token: "not.a.token", entityType: "run" };
    expect(await claimOutcome(payload, userOfNewTenant(["Driver"]))).toBe("403 access_denied");
    for (const entityType of ["unknown-entity", "memo"]) {
      const outcome = await claimOutcome({ ...payload, entityType });
      expect(outcome).toBe("422 entity_not_transferable");
    }
  });
});

test("the search finds the run in its new tenant only", async () => {
  const { source, destination, seed, claim } = newHandover();
  const run = await seed("run", { name: "searchable handover run" });
  const foundIn = async (tenantId: typeof source) => {
    await stack.eventDispatcher?.runOnce();
    const options = { filterType: "run" };
    const hits = await stack.search.search(tenantId, "searchable handover", options);
    return hits.map(({ entityId }) => String(entityId));
  };
  expect(await foundIn(source)).toEqual([run.id]);

  await claim(run);

  expect(await foundIn(source)).toEqual([]);
  expect(await foundIn(destination)).toEqual([run.id]);
});
