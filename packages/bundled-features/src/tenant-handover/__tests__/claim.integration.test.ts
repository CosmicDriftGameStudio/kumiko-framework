// tenant-handover's `claim` write end-to-end over real /api/write calls:
// an anonymous run (root entity + a parentRef-linked child) created under a
// source tenant, claimed into a destination tenant's account via a row-bound
// grant. Fixture entities stand in for offlot-app's vehicle/photo pair — see
// ../grant.ts and ../move-entity-graph.ts headers for the identity +
// same-transaction design this exercises.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  executeRawQuery,
  toPostgresArrayLiteral,
  withEsMaintenance,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  type EntityDefinition,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AGGREGATE_TRANSFER_STREAM_TYPE,
  AGGREGATE_TRANSFERRED_EVENT_TYPE,
  loadAggregate,
} from "@cosmicdrift/kumiko-framework/event-store";
import { fileRefEntity, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { signTenantHandoverGrant } from "../grant.ts";
import { createTenantHandoverFeature } from "../index.ts";

const CLAIM = "tenant-handover:write:claim";
const SECRET = "tenant-handover-integration-secret";

const requiredText = createTextField({
  required: true,
  personal: false,
  reason: "technical_reference",
});
const optionalText = createTextField({ personal: false, reason: "technical_reference" });

const runEntity: EntityDefinition = createEntity({
  name: "run",
  table: "handover_run",
  idType: "uuid",
  transferable: true,
  fields: {
    name: createTextField({
      required: true,
      personal: false,
      reason: "technical_reference",
      searchable: true,
    }),
  },
});

const photoEntity: EntityDefinition = createEntity({
  name: "photo",
  table: "handover_photo",
  idType: "uuid",
  transferable: true,
  parentRef: { entityTypeField: "hostType", entityIdField: "hostId", allowedTypes: ["run"] },
  fields: {
    hostType: requiredText,
    hostId: requiredText,
    caption: optionalText,
  },
});

// Deliberately declares NO `transferable` — proves the named-error rejection.
const noteEntity: EntityDefinition = createEntity({
  name: "note",
  table: "handover_note",
  idType: "uuid",
  parentRef: { entityTypeField: "hostType", entityIdField: "hostId", allowedTypes: ["run"] },
  fields: {
    hostType: requiredText,
    hostId: requiredText,
    body: optionalText,
  },
});

// A second edge off the root, so `campaign` below is reachable both directly
// from the run and one hop further out through here.
const bundleEntity: EntityDefinition = createEntity({
  name: "bundle",
  table: "handover_bundle",
  idType: "uuid",
  transferable: true,
  fields: {
    runId: { type: "reference", entity: "run", required: true },
    label: optionalText,
  },
});

// Hangs off the root through a plain `reference` field rather than a parentRef
// — offlot-app's campaign.vehicleId shape. Neither reference is required: a
// campaign reached through the bundle names no run, which is what puts it on the
// longer of the two paths.
const campaignEntity: EntityDefinition = createEntity({
  name: "campaign",
  table: "handover_campaign",
  idType: "uuid",
  transferable: true,
  fields: {
    runId: { type: "reference", entity: "run" },
    bundleId: { type: "reference", entity: "bundle" },
    label: optionalText,
  },
});

// The second level: references the campaign, not the root. Nothing links it to
// the run directly, so it only moves if the graph nests.
const channelTextEntity: EntityDefinition = createEntity({
  name: "channelText",
  table: "handover_channel_text",
  idType: "uuid",
  transferable: true,
  fields: {
    campaignId: { type: "reference", entity: "campaign", required: true },
    body: optionalText,
  },
});

// A two-type reference cycle. Terminating on one is no longer a property of the
// resolver — it follows from the mover's statements only matching rows still in
// the source tenant — and a cycle is the one shape the boot validator's depth
// check cannot measure, because how far it runs depends on the rows rather than
// the declaration.
const linkAEntity: EntityDefinition = createEntity({
  name: "linkA",
  table: "handover_link_a",
  idType: "uuid",
  transferable: true,
  fields: {
    runId: { type: "reference", entity: "run" },
    viaB: { type: "reference", entity: "linkB" },
  },
});

const linkBEntity: EntityDefinition = createEntity({
  name: "linkB",
  table: "handover_link_b",
  idType: "uuid",
  transferable: true,
  fields: {
    viaA: { type: "reference", entity: "linkA", required: true },
  },
});

// Deliberately declares NO `transferable`, but hangs off the root through a
// plain reference edge (not a parentRef) — proves the named-error rejection on
// that edge kind.
const memoEntity: EntityDefinition = createEntity({
  name: "memo",
  table: "handover_memo",
  idType: "uuid",
  fields: {
    runId: { type: "reference", entity: "run", required: true },
    body: optionalText,
  },
});

// Not transferable, and its reference says so: rows stay behind on purpose.
const stayMemoEntity: EntityDefinition = createEntity({
  name: "stayMemo",
  table: "handover_stay_memo",
  idType: "uuid",
  fields: {
    runId: { type: "reference", entity: "run", required: true, handover: "stay" },
    body: optionalText,
  },
});

const handoverFixturesFeature = defineFeature("handover-fixtures", (r) => {
  r.entity(runEntity);
  r.entity(photoEntity);
  r.entity(noteEntity);
  r.entity(bundleEntity);
  r.entity(campaignEntity);
  r.entity(channelTextEntity);
  r.entity(linkAEntity);
  r.entity(linkBEntity);
  r.entity(memoEntity);
  r.entity(stayMemoEntity);
});

// A `reference` field's `entity` may carry a feature prefix
// ("<feature>:<entity>", engine/parse-ref-target.ts) for cross-feature refs —
// transfer-graph resolution must strip it, or an entity linked this way is never
// reachable from the root and the claim silently moves only the rows it happened
// to name directly. Root (run, "handover-fixtures") -> child (own feature) ->
// grandchild (a THIRD feature), both edges declared with a feature-prefixed
// target.
const prefixedChildEntity: EntityDefinition = createEntity({
  name: "prefixedChild",
  table: "handover_prefixed_child",
  idType: "uuid",
  transferable: true,
  fields: {
    runId: { type: "reference", entity: "handover-fixtures:run", required: true },
    label: optionalText,
  },
});

const handoverPrefixedChildFeature = defineFeature("handover-fixtures-prefixed-child", (r) => {
  r.entity(prefixedChildEntity);
});

const prefixedGrandchildEntity: EntityDefinition = createEntity({
  name: "prefixedGrandchild",
  table: "handover_prefixed_grandchild",
  idType: "uuid",
  transferable: true,
  fields: {
    parentId: {
      type: "reference",
      entity: "handover-fixtures-prefixed-child:prefixedChild",
      required: true,
    },
    label: optionalText,
  },
});

const handoverPrefixedGrandchildFeature = defineFeature(
  "handover-fixtures-prefixed-grandchild",
  (r) => {
    r.entity(prefixedGrandchildEntity);
  },
);

const crudFor = (entity: EntityDefinition, entityName: string) =>
  createEventStoreExecutor(buildEntityTable(entity), entity, { entityName });

const runCrud = crudFor(runEntity, "run");
const photoCrud = crudFor(photoEntity, "photo");
const noteCrud = crudFor(noteEntity, "note");
const bundleCrud = crudFor(bundleEntity, "bundle");
const campaignCrud = crudFor(campaignEntity, "campaign");
const channelTextCrud = crudFor(channelTextEntity, "channelText");
const linkACrud = crudFor(linkAEntity, "linkA");
const linkBCrud = crudFor(linkBEntity, "linkB");
const memoCrud = crudFor(memoEntity, "memo");
const stayMemoCrud = crudFor(stayMemoEntity, "stayMemo");
const prefixedChildCrud = crudFor(prefixedChildEntity, "prefixedChild");
const prefixedGrandchildCrud = crudFor(prefixedGrandchildEntity, "prefixedGrandchild");
const fileRefCrud = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

const SOURCE_TENANT = testTenantId(3);

// The claim handler rate-limits `per: "user"` — a fresh, distinct user id per
// call keeps every test (and every concurrency-loop iteration) in its own
// bucket instead of tripping the limiter across unrelated calls.
let nextUserId = 1;

function destinationUser(tenantN: number) {
  return createTestUser({ id: nextUserId++, tenantId: testTenantId(tenantN), roles: ["User"] });
}

const stack = setupTestStackForSuite(() => ({
  features: [
    createTenantHandoverFeature({ grantSecret: SECRET }),
    handoverFixturesFeature,
    handoverPrefixedChildFeature,
    handoverPrefixedGrandchildFeature,
  ],
}));

beforeAll(async () => {
  await unsafeCreateEntityTable(stack.db, fileRefEntity);
});

beforeEach(async () => {
  stack.events.reset();
  await withEsMaintenance(
    stack.db,
    async (tx) =>
      await tx.unsafe?.(
        `TRUNCATE kumiko_events, kumiko_snapshots, kumiko_event_consumers, handover_run, handover_photo, handover_note, handover_bundle, handover_campaign, handover_channel_text, handover_link_a, handover_link_b, handover_memo, handover_stay_memo, handover_prefixed_child, handover_prefixed_grandchild, file_refs RESTART IDENTITY CASCADE`,
      ),
  );
  await stack.eventDispatcher?.ensureRegistered();
});

function systemDb(tenantId: TenantId) {
  return createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test seeds and inspects rows of both sides of a tenant handover",
  });
}

// Every fixture row starts in the source tenant.
async function seed(
  crud: ReturnType<typeof crudFor>,
  data: Record<string, unknown>,
): Promise<string> {
  const result = await crud.create(data, createSystemUser(SOURCE_TENANT), systemDb(SOURCE_TENANT));
  if (!result.isSuccess) throw new Error(`seed failed: ${result.error.message}`);
  return String(result.data.id);
}

const seedRun = (name: string) => seed(runCrud, { name });
const seedPhoto = (hostId: string, caption: string) =>
  seed(photoCrud, { hostType: "run", hostId, caption });
const seedCampaign = (runId: string, label: string) => seed(campaignCrud, { runId, label });
const seedChannelText = (campaignId: string, body: string) =>
  seed(channelTextCrud, { campaignId, body });
const seedLinkA = (parent: { readonly runId: string } | { readonly viaB: string }) =>
  seed(linkACrud, parent);
const seedLinkB = (viaA: string) => seed(linkBCrud, { viaA });

// Closes the cycle in the DATA, not just in the schema: `linkA` can only point back once its
// `linkB` exists. Without this the return edge matches no row and the walk terminates for the
// wrong reason.
async function pointLinkABack(linkAId: string, viaB: string): Promise<void> {
  const result = await linkACrud.update(
    { id: linkAId, version: 1, changes: { viaB } },
    createSystemUser(SOURCE_TENANT),
    systemDb(SOURCE_TENANT),
  );
  if (!result.isSuccess) throw new Error(`pointLinkABack failed: ${result.error.message}`);
}

const seedFileRef = (entityType: string, entityId: string) =>
  seed(fileRefCrud, {
    storageKey: `${SOURCE_TENANT}/${entityType}/${entityId}/photo/x.jpg`,
    fileName: "photo.jpg",
    mimeType: "image/jpeg",
    size: 10,
    entityType,
    entityId,
    fieldName: "photo",
  });

function grantFor(rowId: string): string {
  return signTenantHandoverGrant({
    entityType: "run",
    rowId,
    sourceTenantId: SOURCE_TENANT,
    ttlMinutes: 30,
    secret: SECRET,
  }).token;
}

async function readTenantId(table: string, id: string): Promise<string | undefined> {
  const rows = await executeRawQuery<{ tenantId: string }>(
    stack.db,
    `SELECT tenant_id AS "tenantId" FROM ${table} WHERE id = $1`,
    [id],
  );
  return rows[0]?.tenantId;
}

async function expectTenant(tenantId: string, table: string, ...ids: string[]): Promise<void> {
  for (const id of ids) expect(await readTenantId(table, id)).toBe(tenantId);
}

const claimPayload = (runId: string) => ({ token: grantFor(runId), entityType: "run" });

const claim = (runId: string, dest: ReturnType<typeof destinationUser>) =>
  stack.http.writeOk<{
    id: string;
    sourceTenantId: string;
    destinationTenantId: string;
    movedEntities: Record<string, number>;
  }>(CLAIM, claimPayload(runId), dest);

const claimErr = (runId: string, dest: ReturnType<typeof destinationUser>) =>
  stack.http.writeErr(CLAIM, claimPayload(runId), dest);

// The history moves with the row: visible under the destination, gone under the source.
async function expectHistoryMoved(id: string, createdType: string, tenantId: TenantId) {
  const events = await loadAggregate(stack.db, id, tenantId);
  expect(events.some((e) => e.type === createdType)).toBe(true);
  expect(await loadAggregate(stack.db, id, SOURCE_TENANT)).toHaveLength(0);
}

describe("tenant-handover :: claim", () => {
  test("claims the root, its parentRef-linked child, and both attached files into the caller's tenant, leaving an unrelated run of the same type untouched", async () => {
    const runId = await seedRun("my run");
    const photoId = await seedPhoto(runId, "front");
    const runFileRefId = await seedFileRef("run", runId);
    const photoFileRefId = await seedFileRef("photo", photoId);

    // A second, unrelated run of the SAME entity type, still in the source
    // tenant — proves the claim moves only the identified run's rows, not
    // every "run" row that happens to share the type.
    const otherRunId = await seedRun("someone else's run");
    const otherPhotoId = await seedPhoto(otherRunId, "side");

    const dest = destinationUser(1);
    const data = await claim(runId, dest);

    expect(data.id).toBe(runId);
    expect(data.sourceTenantId).toBe(SOURCE_TENANT);
    expect(data.destinationTenantId).toBe(dest.tenantId);
    expect(data.movedEntities).toEqual({ run: 1, photo: 1, fileRef: 2 });

    // Only the identified run's rows moved — the projection tables themselves
    // now carry the destination tenant.
    await expectTenant(dest.tenantId, "handover_run", runId);
    await expectTenant(dest.tenantId, "handover_photo", photoId);
    const fileRows = await executeRawQuery<{ tenantId: string; entityId: string }>(
      stack.db,
      `SELECT tenant_id AS "tenantId", entity_id AS "entityId" FROM file_refs WHERE entity_id = ANY($1)`,
      [toPostgresArrayLiteral([runId, photoId])],
    );
    expect(fileRows).toHaveLength(2);
    for (const row of fileRows) expect(row.tenantId).toBe(dest.tenantId);

    // The event history moved too, not just the projection row: loading the
    // aggregate under the NEW tenant still sees its full history.
    const events = await loadAggregate(stack.db, runId, dest.tenantId);
    expect(events.some((e) => e.type === "run.created")).toBe(true);

    // The audit entry: its own aggregate (events.ts), naming source tenant,
    // destination tenant, and a count per moved entity.
    const auditEvents = await executeRawQuery<{ payload: Record<string, unknown> }>(
      stack.db,
      `SELECT payload FROM kumiko_events WHERE type = 'tenant-handover:event:claimed' AND tenant_id = $1`,
      [dest.tenantId],
    );
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]?.payload).toMatchObject({
      entityType: "run",
      rootRowId: runId,
      sourceTenantId: SOURCE_TENANT,
      destinationTenantId: dest.tenantId,
      movedEntities: { run: 1, photo: 1, fileRef: 2 },
    });

    // Nothing is left behind under the source tenant.
    const eventsUnderSource = await loadAggregate(stack.db, runId, SOURCE_TENANT);
    expect(eventsUnderSource).toHaveLength(0);

    // The unrelated run (same entity type, different row) never moved.
    await expectTenant(SOURCE_TENANT, "handover_run", otherRunId);
    await expectTenant(SOURCE_TENANT, "handover_photo", otherPhotoId);

    // The event store's own transfer primitive left its own audit trail too:
    // exactly one aggregate.transferred system event per moved aggregate,
    // landed in the destination tenant.
    const transferEvents = await executeRawQuery<{ payload: Record<string, unknown> }>(
      stack.db,
      `SELECT payload FROM kumiko_events WHERE tenant_id = $1 AND aggregate_type = $2 AND type = $3`,
      [dest.tenantId, AGGREGATE_TRANSFER_STREAM_TYPE, AGGREGATE_TRANSFERRED_EVENT_TYPE],
    );
    expect(transferEvents).toHaveLength(4);
    const byMovedAggregateId = new Map(
      transferEvents.map((row) => [row.payload["aggregateId"], row.payload]),
    );
    for (const [aggregateId, aggregateType] of [
      [runId, "run"],
      [photoId, "photo"],
      [runFileRefId, "fileRef"],
      [photoFileRefId, "fileRef"],
    ] as const) {
      expect(byMovedAggregateId.get(aggregateId)).toMatchObject({
        aggregateType,
        aggregateId,
        sourceTenantId: SOURCE_TENANT,
        destinationTenantId: dest.tenantId,
      });
    }

    // A projection rebuild of the root entity after the claim still resolves
    // it under the destination tenant with the same content — the transfer
    // didn't leave the projection and the event store out of sync.
    await rebuildProjection("handover-fixtures:projection:run-entity", {
      db: stack.db,
      registry: stack.registry,
    });
    await expectTenant(dest.tenantId, "handover_run", runId);
    const rebuiltRow = await executeRawQuery<{ name: string }>(
      stack.db,
      `SELECT name FROM handover_run WHERE id = $1`,
      [runId],
    );
    expect(rebuiltRow[0]?.name).toBe("my run");

    // The event store's version bookkeeping survived the move: a normal
    // write against the claimed root in its new tenant still succeeds.
    const destUser = createSystemUser(dest.tenantId);
    const followUpWrite = await runCrud.update(
      { id: runId, version: 1, changes: { name: "renamed after claim" } },
      destUser,
      systemDb(dest.tenantId),
    );
    expect(followUpWrite.isSuccess).toBe(true);
  });

  // Before this, resolveChildCandidates only knew parentRef, so a graph hanging
  // off `reference` fields moved the root row alone and left its children in the
  // source tenant.
  test("claims a two-level reference graph whole: root -> campaign -> channelText", async () => {
    const runId = await seedRun("my run");
    const campaignId = await seedCampaign(runId, "spring");
    const channelTextId = await seedChannelText(campaignId, "for sale");

    // A second run with its own campaign and text — proves the walk follows
    // the identified row's edges, not every row of a participating type.
    const otherRunId = await seedRun("someone else's run");
    const otherCampaignId = await seedCampaign(otherRunId, "summer");
    const otherChannelTextId = await seedChannelText(otherCampaignId, "theirs");

    const dest = destinationUser(1);
    const data = await claim(runId, dest);

    expect(data.movedEntities).toEqual({ run: 1, campaign: 1, channelText: 1 });

    await expectTenant(dest.tenantId, "handover_run", runId);
    await expectTenant(dest.tenantId, "handover_campaign", campaignId);
    // The second level: reachable only through the campaign, never named by
    // the grant.
    await expectTenant(dest.tenantId, "handover_channel_text", channelTextId);

    // Event history follows at every level, not just for the root.
    await expectHistoryMoved(channelTextId, "channelText.created", dest.tenantId);

    // The unrelated run's whole chain stayed put.
    await expectTenant(SOURCE_TENANT, "handover_run", otherRunId);
    await expectTenant(SOURCE_TENANT, "handover_campaign", otherCampaignId);
    await expectTenant(SOURCE_TENANT, "handover_channel_text", otherChannelTextId);
  });

  // `campaign` is reachable one hop from the run AND two hops through the bundle.
  // The level-wise walk ran the campaign->channelText edge once, on the first
  // level it was reachable, so the texts under the campaign found on the longer
  // path stayed in the source tenant — silently, the same failure class one level
  // deeper.
  test("follows a type reached by two paths of different length down both", async () => {
    const runId = await seedRun("my run");
    const bundleId = await seed(bundleCrud, { runId, label: "bundle" });
    const nearCampaignId = await seedCampaign(runId, "straight off the run");
    const farCampaignId = await seed(campaignCrud, { bundleId, label: "via the bundle" });
    const nearTextId = await seedChannelText(nearCampaignId, "near");
    const farTextId = await seedChannelText(farCampaignId, "far");

    const dest = destinationUser(1);
    const data = await claim(runId, dest);

    expect(data.movedEntities).toEqual({ run: 1, bundle: 1, campaign: 2, channelText: 2 });

    await expectTenant(dest.tenantId, "handover_bundle", bundleId);
    await expectTenant(dest.tenantId, "handover_campaign", nearCampaignId, farCampaignId);
    await expectTenant(dest.tenantId, "handover_channel_text", nearTextId, farTextId);

    // History follows the late-found rows too, not just their projection.
    await expectHistoryMoved(farTextId, "channelText.created", dest.tenantId);
  });

  // A cycle used to terminate because each edge ran at most once. That rule is
  // gone — termination now rests on every statement filtering `tenant_id = source`
  // and returning only the rows it flipped, so a row enters the worklist exactly
  // once. Nothing else bounds the walk, which is why the rows below point at each
  // other BOTH ways: the return edge has to match `linkA` and be turned away by
  // the tenant filter, not miss it.
  test("terminates on a reference cycle instead of running the rounds out", async () => {
    const runId = await seedRun("my run");
    const linkAId = await seedLinkA({ runId });
    const linkBId = await seedLinkB(linkAId);
    await pointLinkABack(linkAId, linkBId);

    const dest = destinationUser(1);
    const data = await claim(runId, dest);

    expect(data.movedEntities).toEqual({ run: 1, linkA: 1, linkB: 1 });
    await expectTenant(dest.tenantId, "handover_link_a", linkAId);
    await expectTenant(dest.tenantId, "handover_link_b", linkBId);
  });

  // The boot validator skips cycles when measuring depth, so this graph boots
  // clean and only the mover can catch it. Failing the whole claim is the
  // point: the alternative is moving the first five hops and leaving the rest,
  // which is the silent partial move this claim is meant to end.
  test("fails the claim when rows still hang below the last allowed hop", async () => {
    const runId = await seedRun("my run");
    const a1 = await seedLinkA({ runId });
    const b1 = await seedLinkB(a1);
    const a2 = await seedLinkA({ viaB: b1 });
    const b2 = await seedLinkB(a2);
    const a3 = await seedLinkA({ viaB: b2 });
    const b3 = await seedLinkB(a3);

    const dest = destinationUser(1);
    const err = await claimErr(runId, dest);

    expect(err.httpStatus).toBe(422);
    expectErrorIncludes(err, "transfer_graph_too_deep");

    // Rolled back whole: neither the root nor the rows five hops in moved.
    await expectTenant(SOURCE_TENANT, "handover_run", runId);
    await expectTenant(SOURCE_TENANT, "handover_link_a", a1, a3);
    await expectTenant(SOURCE_TENANT, "handover_link_b", b3);
  });

  // The edges still lead further (linkA -> linkB exists in the declaration), but
  // no row hangs below the fifth hop: nothing is stranded, so the claim succeeds.
  test("succeeds when the chain ends exactly at the last allowed hop", async () => {
    const runId = await seedRun("my run");
    const a1 = await seedLinkA({ runId });
    const b1 = await seedLinkB(a1);
    const a2 = await seedLinkA({ viaB: b1 });
    const b2 = await seedLinkB(a2);
    const a3 = await seedLinkA({ viaB: b2 });

    const dest = destinationUser(1);
    const data = await claim(runId, dest);

    expect(data.movedEntities).toEqual({ run: 1, linkA: 3, linkB: 2 });
    await expectTenant(dest.tenantId, "handover_link_a", a3);
  });

  test("replaying the same grant fails the same way an invalid one would, and changes nothing", async () => {
    const runId = await seedRun("my run");
    const dest = destinationUser(1);
    const token = grantFor(runId);

    await stack.http.writeOk(CLAIM, { token, entityType: "run" }, dest);
    const replay = await stack.http.writeErr(CLAIM, { token, entityType: "run" }, dest);

    expect(replay.httpStatus).toBe(422);
    await expectTenant(dest.tenantId, "handover_run", runId);
  });

  test("two simultaneous claims of one grant into different tenants leave exactly one winner", async () => {
    for (let i = 0; i < 20; i++) {
      const runId = await seedRun(`run-${i}`);
      const token = grantFor(runId);
      const destA = destinationUser(1);
      const destB = destinationUser(2);

      const [resA, resB] = await Promise.all([
        stack.http.write(CLAIM, { token, entityType: "run" }, destA),
        stack.http.write(CLAIM, { token, entityType: "run" }, destB),
      ]);

      expect([resA.status, resB.status].sort()).toEqual([200, 422]);

      const finalTenant = await readTenantId("handover_run", runId);
      if (finalTenant === undefined) throw new Error("run row disappeared after the race");
      expect([destA.tenantId, destB.tenantId]).toContain(finalTenant);

      await withEsMaintenance(
        stack.db,
        async (tx) =>
          await tx.unsafe?.(
            `TRUNCATE kumiko_events, kumiko_snapshots, handover_run RESTART IDENTITY CASCADE`,
          ),
      );
    }
  });

  test("a caller without an allowed role is rejected before the handler body runs", async () => {
    // "Driver" is a real role in this framework's test fixtures but is not
    // in claim's access.roles list (Member/User/TenantAdmin/SystemAdmin) —
    // role-gating rejects it at dispatch, before the handler ever reads
    // event.payload, so a garbage token/entityType still proves the point.
    const outsider = createTestUser({
      id: nextUserId++,
      tenantId: testTenantId(1),
      roles: ["Driver"],
    });
    const err = await stack.http.writeErr(
      CLAIM,
      { token: "not.a.token", entityType: "run" },
      outsider,
    );
    expectErrorIncludes(err, "access_denied");
  });

  test("an unregistered or not-declared-transferable entityType is rejected before the grant is even touched", async () => {
    const dest = destinationUser(1);
    const err = await stack.http.writeErr(
      CLAIM,
      { token: "not.a.token", entityType: "unknown-entity" },
      dest,
    );
    expect(err.httpStatus).toBe(422);
  });

  // Transfer-graph resolution previously took a reference field's `entity` raw,
  // so "<feature>:<entity>" targets never formed an edge and only the root ever
  // moved. Root and child live in different features (both prefixed edges),
  // grandchild in a third.
  test("claims a chain of feature-prefixed reference edges whole: root -> child -> grandchild", async () => {
    const runId = await seedRun("my run");
    const childId = await seed(prefixedChildCrud, { runId, label: "child" });
    const grandchildId = await seed(prefixedGrandchildCrud, {
      parentId: childId,
      label: "grandchild",
    });

    const dest = destinationUser(1);
    const data = await claim(runId, dest);

    expect(data.movedEntities).toEqual({ run: 1, prefixedChild: 1, prefixedGrandchild: 1 });

    await expectTenant(dest.tenantId, "handover_run", runId);
    await expectTenant(dest.tenantId, "handover_prefixed_child", childId);
    await expectTenant(dest.tenantId, "handover_prefixed_grandchild", grandchildId);

    await expectHistoryMoved(grandchildId, "prefixedGrandchild.created", dest.tenantId);
  });

  test("a reference-linked child that is not declared transferable blocks the whole claim, root and transferable siblings included", async () => {
    const runId = await seedRun("my run");
    const campaignId = await seedCampaign(runId, "spring");
    const memoId = await seed(memoCrud, { runId, body: "undeclared child" });
    const dest = destinationUser(1);

    const err = await claimErr(runId, dest);

    expect(err.httpStatus).toBe(422);
    expectErrorIncludes(err, "entity_not_transferable");
    await expectTenant(SOURCE_TENANT, "handover_run", runId);
    await expectTenant(SOURCE_TENANT, "handover_campaign", campaignId);
    await expectTenant(SOURCE_TENANT, "handover_memo", memoId);
  });

  test("a parentRef-linked child that is not declared transferable blocks the whole claim, root included", async () => {
    const runId = await seedRun("my run");
    await seed(noteCrud, { hostType: "run", hostId: runId, body: "undeclared child" });
    const dest = destinationUser(1);

    const err = await claimErr(runId, dest);
    expect(err.httpStatus).toBe(422);

    // The whole transaction rolled back — the root never moved either.
    await expectTenant(SOURCE_TENANT, "handover_run", runId);
  });

  test("a non-transferable child behind a handover: stay reference does not block the claim and its rows stay in the source tenant", async () => {
    const runId = await seedRun("my run");
    const memoId = await seed(stayMemoCrud, { runId, body: "stays behind" });
    const dest = destinationUser(1);

    await claim(runId, dest);

    await expectTenant(dest.tenantId, "handover_run", runId);
    await expectTenant(SOURCE_TENANT, "handover_stay_memo", memoId);
  });

  test("the claimed root's search document moves from the source to the destination tenant index", async () => {
    const runId = await seedRun("searchable handover run");
    await stack.eventDispatcher?.runOnce();
    const sourceBefore = await stack.search.search(SOURCE_TENANT, "searchable handover", {
      filterType: "run",
    });
    expect(sourceBefore.map((hit) => String(hit.entityId))).toEqual([runId]);

    const dest = destinationUser(1);
    await claim(runId, dest);
    await stack.eventDispatcher?.runOnce();

    expect(
      await stack.search.search(SOURCE_TENANT, "searchable handover", { filterType: "run" }),
    ).toEqual([]);
    const destinationHits = await stack.search.search(dest.tenantId, "searchable handover", {
      filterType: "run",
    });
    expect(destinationHits.map((hit) => String(hit.entityId))).toEqual([runId]);
  });
});
