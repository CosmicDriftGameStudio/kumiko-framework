// What a destroyed tenant takes with it: its keys, name, search documents, access log and streams,
// and the rows other tenants keep about it (tenantRef). Everything else of other tenants stays.

import { beforeEach, describe, expect, test } from "bun:test";
import { isPiiCiphertext, PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  createTimestampField,
  defineFeature,
  EXT_TENANT_DATA,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable, isStreamArchived } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createTenantDb,
  deleteRowViaEventStore,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import { accessLogTable } from "../../audit/access-log.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideTable,
} from "../../data-retention/index.ts";
import { archiveTenantStreamsOfTypes, decryptStoredPii } from "../../shared/index.ts";
import { seedTenantMembership, updateTenantViaEventStore } from "../../tenant/testing.ts";
import { purgeEntityRowsReferencingTenant } from "../purge-entity-rows-referencing-tenant.ts";
import { DESTRUCTION_STAGES } from "../stages.ts";
import { seedDestroyingTenant } from "../testing.ts";
import { destructionSuite, farFuture, instantNow, SWEEP_JOB } from "./destruction-suite.ts";

const enquiryEntity = createEntity({
  name: "enquiry",
  table: "read_destroy_probe_enquiry",
  fields: { contact: createTextField({ personal: "self", find: "none" }) },
});
const noteEntity = createEntity({
  name: "note",
  table: "read_destroy_probe_note",
  fields: { body: createTextField({ personal: { of: "id" }, find: "none" }) },
});

// Rows an operator tenant keeps about a dealer tenant.
const technical = { personal: false, reason: "technical_reference" } as const;
const dealerFields = {
  dealerTenantId: createTextField({ ...technical, required: true }),
  email: createTextField({ personal: { of: "id" }, find: "none" }),
  endedAt: createTimestampField(technical),
};
const dealerEntity = createEntity({
  name: "dealer",
  table: "read_etr_dealer",
  tenantRef: "dealerTenantId",
  fields: dealerFields,
});
const trashDealerEntity = createEntity({
  name: "trashDealer",
  table: "read_etr_trash_dealer",
  tenantRef: "dealerTenantId",
  softDelete: true,
  fields: dealerFields,
});
const searchDealerEntity = createEntity({
  name: "searchDealer",
  table: "read_etr_search_dealer",
  tenantRef: "dealerTenantId",
  fields: { ...dealerFields, email: createTextField({ personal: { of: "id" }, find: "fuzzy" }) },
});
const enquiryTable = buildEntityTable(enquiryEntity);
const noteTable = buildEntityTable(noteEntity);
const dealerTable = buildEntityTable(dealerEntity);
const trashDealerTable = buildEntityTable(trashDealerEntity);
const searchDealerTable = buildEntityTable(searchDealerEntity);

const STREAM_ONLY_TYPE = "stream-only-probe";
const ARCHIVE_REASON = "test: archives streams that have no entity row";
const archiveRuns: Record<"first" | "second" | "noTypes", readonly string[]>[] = [];

const probeFeature = defineFeature("erasure-probe", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  for (const entity of [
    enquiryEntity,
    noteEntity,
    dealerEntity,
    trashDealerEntity,
    searchDealerEntity,
  ]) {
    r.entity(entity);
  }
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: STREAM_ONLY_TYPE,
    escapeHatch: { reason: ARCHIVE_REASON },
    destroy: async (ctx) => {
      const archive = (types: string[]) => archiveTenantStreamsOfTypes(ctx, types, ARCHIVE_REASON);
      archiveRuns.push({
        first: await archive([STREAM_ONLY_TYPE]),
        second: await archive([STREAM_ONLY_TYPE]),
        noTypes: await archive([]),
      });
    },
  });
});

const suite = destructionSuite({
  features: [createDataRetentionFeature(), createAuditFeature(), probeFeature],
  jobs: { consumerLane: "worker", scheduleCronJobs: false },
});
const { stack, createTenant, destroy, rowsOf, seedRow, statusOf, eventTypesOf, keyState } = suite;

describe("keys of the destroyed tenant", () => {
  const addMember = (tenantId: TenantId, userId: string) =>
    seedTenantMembership(stack.db, { tenantId, userId, roles: ["Member"] });

  test("self-PII and record-owned rows lose their keys, those of another tenant stay", async () => {
    // Neither the tenant key nor the member keys reach these subjects.
    const seedSubjects = async (tenantId: TenantId) => ({
      user: await seedRow(enquiryTable, tenantId, { contact: "buyer@example.com" }),
      note: await seedRow(noteTable, tenantId, { body: "private note" }),
    });
    const keyStates = async ({ user, note }: { user: string; note: string }) => [
      await keyState({ kind: "user", userId: user }),
      await keyState({ kind: "record", entity: "note", id: note }),
    ];
    const doomed = await createTenant("doomed");
    const doomedRows = await seedSubjects(doomed);
    const survivorRows = await seedSubjects(await createTenant("survivor"));

    await destroy(doomed);
    expect(await keyStates(doomedRows)).toEqual(["erased", "erased"]);
    expect(await keyStates(survivorRows)).toEqual(["usable", "usable"]);
  });

  test("a member of another live tenant keeps a usable key, a sole member is erased", async () => {
    const doomed = await createTenant("doomed");
    const sharedUser = crypto.randomUUID();
    const soleUser = crypto.randomUUID();
    await addMember(doomed, sharedUser);
    await addMember(doomed, soleUser);
    await addMember(await createTenant("survivor"), sharedUser);

    await destroy(doomed);
    // A tombstone would reject the key and so every later PII write for that user.
    await suite.createKey({ kind: "user", userId: sharedUser });
    expect(await keyState({ kind: "user", userId: sharedUser })).toBe("usable");
    expect(await keyState({ kind: "user", userId: soleUser })).toBe("erased");
  });

  test.each([
    [
      "already destroyed",
      (id: TenantId) => updateTenantViaEventStore(stack.db, id, { status: "destroyed" }),
    ],
    ["destroying at the same time", (id: TenantId) => seedDestroyingTenant(stack, id)],
  ])("a member whose other tenant is %s is erased", async (_state, endOtherTenant) => {
    const doomed = await createTenant("doomed");
    const other = await createTenant("other");
    const userId = crypto.randomUUID();
    await addMember(doomed, userId);
    await addMember(other, userId);
    await endOtherTenant(other);

    await destroy(doomed);
    expect(await keyState({ kind: "user", userId })).toBe("erased");
  });
});

describe("tenant.name", () => {
  const NAME = "Shred Me Holding";
  const decrypted = (name: unknown) => decryptStoredPii(String(name), "name", "test");

  function runTenantRowStage(tenantId: TenantId) {
    const stage = DESTRUCTION_STAGES.find(({ name }) => name === "tenant-row");
    if (!stage) throw new Error("tenant-row stage missing");
    const { db, registry } = stack;
    const deadlineAt = Number.POSITIVE_INFINITY;
    return stage.run({ db, registry, tenantId, now: instantNow(), deadlineAt });
  }

  test("decrypts to the erased sentinel in the row and in every event", async () => {
    const tenantId = await createTenant("shred-me", NAME);
    const storedName = async () => (await suite.tenantRow(tenantId))?.["name"];
    expect(isPiiCiphertext(await storedName())).toBe(true);
    expect(await decrypted(await storedName())).toBe(NAME);

    await destroy(tenantId);
    expect(isPiiCiphertext(await storedName())).toBe(true);
    expect(await decrypted(await storedName())).toBe(PII_ERASED_SENTINEL);
    const eventNames = (await suite.eventsOf(tenantId)).flatMap(({ payload }) =>
      payload["name"] === undefined ? [] : [payload["name"]],
    );
    expect(eventNames.length).toBeGreaterThan(0);
    for (const name of eventNames) expect(await decrypted(name)).toBe(PII_ERASED_SENTINEL);
  });

  test("its search document is purged with the key", async () => {
    const tenantId = await createTenant("shred-me", NAME);
    await stack.eventDispatcher?.runOnce();
    const [created] = await rowsOf(eventsTable, { aggregateId: tenantId });
    const isFound = async () => {
      const owner = String(created?.["tenantId"]);
      const hits = await stack.search.search(owner, "Shred", { filterType: "tenant" });
      return hits.some((hit) => String(hit.entityId) === tenantId);
    };
    expect(await isFound()).toBe(true);
    await destroy(tenantId, stack.search);
    expect(await isFound()).toBe(false);
  });

  test("the tenant-row stage succeeds a second time on a destroyed tenant", async () => {
    const tenantId = await createTenant("shred-me", NAME);
    await destroy(tenantId);
    expect((await runTenantRowStage(tenantId)).done).toBe(true);
    expect(await statusOf(tenantId)).toBe("destroyed");
  });

  test("the tenant-row stage throws, and so retries, when the tombstone fails", async () => {
    const unknownId: TenantId = crypto.randomUUID();
    await expect(runTenantRowStage(unknownId)).rejects.toThrow(
      `failed to mark tenant ${unknownId} destroyed`,
    );
    expect(await statusOf(unknownId)).not.toBe("destroyed");
  });
});

describe("rows and streams without an entity", () => {
  test("access log rows of the tenant are deleted, those of another tenant stay", async () => {
    const doomed = await createTenant("doomed");
    const survivor = await createTenant("survivor");
    for (const tenantId of [doomed, doomed, survivor, survivor]) {
      const db = createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test seeds access log rows",
      });
      await db.insertOne(accessLogTable, {
        id: crypto.randomUUID(),
        tenantId,
        occurredAt: instantNow(),
        actorId: "seed-actor",
        subjectType: "seed-doc",
        subjectId: "seed",
        action: "opened",
        details: {},
      });
    }

    await destroy(doomed);
    expect(await rowsOf(accessLogTable, { tenantId: doomed })).toHaveLength(0);
    expect(await rowsOf(accessLogTable, { tenantId: survivor })).toHaveLength(2);
  });

  test("archiveTenantStreamsOfTypes takes only its types and tenant, also twice", async () => {
    async function seedStream(tenantId: TenantId, aggregateType: string): Promise<string> {
      const aggregateId = crypto.randomUUID();
      for (const expectedVersion of [0, 1]) {
        await append(stack.db, {
          aggregateId,
          aggregateType,
          tenantId,
          expectedVersion,
          type: "stream-only-probe:event:logged",
          payload: { step: expectedVersion },
          metadata: { userId: "system", requestId: `test:stream-only:${aggregateId}` },
        });
      }
      return aggregateId;
    }
    const doomed = await createTenant("doomed");
    const survivor = await createTenant("survivor");
    const doomedStream = await seedStream(doomed, STREAM_ONLY_TYPE);
    const otherType = await seedStream(doomed, "other-stream-only-probe");
    const survivorStream = await seedStream(survivor, STREAM_ONLY_TYPE);
    archiveRuns.length = 0;

    await destroy(doomed);
    expect(archiveRuns.length).toBeGreaterThan(0);
    for (const run of archiveRuns) {
      expect(run).toEqual({ first: [doomedStream], second: [doomedStream], noTypes: [] });
    }
    expect(await isStreamArchived(stack.db, doomed, doomedStream)).toBe(true);
    expect(await isStreamArchived(stack.db, doomed, otherType)).toBe(false);
    expect(await isStreamArchived(stack.db, survivor, survivorStream)).toBe(false);
  });
});

describe("rows an operator tenant keeps about the destroyed dealer", () => {
  let operator: TenantId;
  let dealer: TenantId;
  let otherDealer: TenantId;

  beforeEach(async () => {
    operator = await createTenant("operator");
    dealer = await createTenant("dealer-one");
    otherDealer = await createTenant("dealer-two");
  });

  const seedDealerRow = (dealerTenantId = dealer, values: Record<string, unknown> = {}) =>
    seedRow(dealerTable, operator, { dealerTenantId, email: "one@example.com", ...values });

  /** What is left of a row: the row itself, its forgotten event and its key. */
  async function traceOf(id: string, table = dealerTable, entity = "dealer") {
    return {
      rows: (await rowsOf(table, { id })).length,
      forgotten: (await eventTypesOf(id)).includes(`${entity}.forgotten`),
      key: await keyState({ kind: "record", entity, id }),
    };
  }
  const FORGOTTEN = { rows: 0, forgotten: true, key: "erased" } as const;
  const KEPT = { rows: 1, forgotten: false, key: "usable" } as const;

  const purge = (budget: { readonly deadlineAt: number }) => {
    const { db, registry } = stack;
    // Object.assign or a spread would read the deadline getter of a test once and freeze it.
    return purgeEntityRowsReferencingTenant({
      db,
      registry,
      tenantId: dealer,
      now: instantNow(),
      get deadlineAt() {
        return budget.deadlineAt;
      },
    });
  };

  test("are forgotten with their keys, a rebuild and a second run change nothing", async () => {
    const doomedRow = await seedDealerRow();
    const otherRow = await seedDealerRow(otherDealer);
    const payloads = (await suite.eventsOf(doomedRow)).map(({ payload }) => payload);
    expect(payloads.length).toBeGreaterThan(0);
    expect(JSON.stringify(payloads)).not.toContain("one@example.com");

    await destroy(dealer);
    expect(await traceOf(doomedRow)).toEqual(FORGOTTEN);
    expect(await traceOf(otherRow)).toEqual(KEPT);

    const { db, registry } = stack;
    const projection = [...registry.getAllProjections()].find(([, it]) => it.source === "dealer");
    expect(projection).toBeDefined();
    await rebuildProjection(String(projection?.[0]), { db, registry });
    expect(await traceOf(doomedRow)).toEqual(FORGOTTEN);
    expect(await traceOf(otherRow)).toEqual(KEPT);

    const eventCount = (await rowsOf(eventsTable, {})).length;
    expect(await purge({ deadlineAt: Date.now() + 60_000 })).toBe(true);
    expect(await rowsOf(eventsTable, {})).toHaveLength(eventCount);
  });

  test("lose their search document, the document of another dealer's row stays", async () => {
    const seedIndexed = async (dealerTenantId: TenantId, email: string) => {
      const id = await seedRow(searchDealerTable, operator, { dealerTenantId, email });
      const document = { entityType: "searchDealer", entityId: id, weight: 1, fields: { email } };
      await stack.search.index(operator, document);
      return id;
    };
    const hitIds = async (query: string) =>
      (await stack.search.search(operator, query, { filterType: "searchDealer" })).map((hit) =>
        String(hit.entityId),
      );
    const doomedRow = await seedIndexed(dealer, "dealer-one@example.com");
    const otherRow = await seedIndexed(otherDealer, "dealer-two@example.com");
    expect(await hitIds("dealer-one")).toContain(doomedRow);
    expect(await hitIds("dealer-two")).toContain(otherRow);

    await destroy(dealer, stack.search);
    expect(await rowsOf(searchDealerTable, { id: doomedRow })).toHaveLength(0);
    expect(await hitIds("dealer-one")).not.toContain(doomedRow);
    expect(await hitIds("dealer-two")).toContain(otherRow);
  });

  test("are forgotten when soft-deleted too", async () => {
    const values = { dealerTenantId: dealer, email: "one@example.com" };
    const id = await seedRow(trashDealerTable, operator, values);
    const target = {
      table: trashDealerTable,
      entity: trashDealerEntity,
      entityName: "trashDealer",
    };
    await deleteRowViaEventStore(stack.db, target, { id }, { tenantId: operator });
    expect(await rowsOf(trashDealerTable, { id })).toHaveLength(1);

    await destroy(dealer);
    expect(await traceOf(id, trashDealerTable, "trashDealer")).toEqual(FORGOTTEN);
  });

  describe("under a blockDelete override of the operator", () => {
    const holdDealerRowsBy = (reference: string) =>
      seedRow(tenantRetentionOverrideTable, operator, {
        entityName: "dealer",
        config: JSON.stringify({ keepFor: "1y", strategy: "blockDelete", reference }),
        reason: "test legal hold",
      });

    // `destroy` sweeps ten years ahead, where every keepFor has run out.
    async function destroyDealerToday(): Promise<void> {
      await seedDestroyingTenant(stack, dealer);
      for (let tick = 0; tick < 20; tick++) await suite.sweep(instantNow());
      expect(await statusOf(dealer)).toBe("destroyed");
    }

    test("only rows dated before keepFor go, an undated row stays", async () => {
      await holdDealerRowsBy("endedAt");
      const endedDaysAgo = (days: number) =>
        seedDealerRow(dealer, {
          endedAt: instantNow()
            .subtract({ hours: 24 * days })
            .toString(),
        });
      const expired = await endedDaysAgo(800);
      const recent = await endedDaysAgo(30);
      const undated = await seedDealerRow(dealer, { endedAt: null });

      await destroyDealerToday();
      expect(await traceOf(expired)).toEqual(FORGOTTEN);
      expect(await traceOf(recent)).toEqual(KEPT);
      expect(await traceOf(undated)).toEqual(KEPT);
    });

    test("a reference column the table lacks keeps every row", async () => {
      await holdDealerRowsBy("noSuchColumn");
      const id = await seedDealerRow();
      await destroyDealerToday();
      expect(await traceOf(id)).toEqual(KEPT);
    });
  });

  test("an expired run forgets the rows it reached, the next run the rest", async () => {
    const ids = [await seedDealerRow(), await seedDealerRow(), await seedDealerRow()];
    const remaining = async () => (await rowsOf(dealerTable, { dealerTenantId: dealer })).length;

    // The deadline is read once per row, so this budget runs out after the first one.
    let reads = 0;
    const oneRowBudget = {
      get deadlineAt() {
        reads += 1;
        return reads === 1 ? Date.now() + 60_000 : 0;
      },
    };
    expect(await purge(oneRowBudget)).toBe(false);
    expect(await remaining()).toBe(2);

    expect(await purge({ deadlineAt: Date.now() + 60_000 })).toBe(true);
    expect(await remaining()).toBe(0);
    for (const id of ids) expect(await eventTypesOf(id)).toContain("dealer.forgotten");
  });

  test("written after the app-data stage are forgotten before the tombstone", async () => {
    await seedDestroyingTenant(stack, dealer);
    const appDataRuns = async () => (await suite.stageEvents("app-data", dealer)).succeeded.length;
    for (let tick = 0; tick < 20 && (await appDataRuns()) === 0; tick++) {
      await suite.sweep(farFuture());
    }
    expect(await appDataRuns()).toBe(1);

    const lateRow = await seedDealerRow();
    expect(await suite.sweepUntilSettled(dealer)).toBe("destroyed");
    expect(await traceOf(lateRow)).toEqual(FORGOTTEN);
  });

  test("are forgotten in an app without a KMS too", async () => {
    const id = await seedDealerRow();
    resetPiiSubjectKmsForTests();
    await destroy(dealer);
    expect(await rowsOf(dealerTable, { id })).toHaveLength(0);
    expect(await eventTypesOf(id)).toContain("dealer.forgotten");
  });

  test("are reached by the scheduled destruction job", async () => {
    const id = await seedDealerRow();
    await seedDestroyingTenant(stack, dealer);
    for (let tick = 0; tick < 25 && (await statusOf(dealer)) === "destroying"; tick++) {
      await suite.runJob(SWEEP_JOB);
    }
    expect(await statusOf(dealer)).toBe("destroyed");
    expect(await traceOf(id)).toEqual(FORGOTTEN);
  });
});
