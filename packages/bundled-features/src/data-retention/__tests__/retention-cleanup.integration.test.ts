import { describe, expect, test } from "bun:test";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemorySearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { deleteRows } from "@cosmicdrift/kumiko-testing/helpers";
import { tenantRetentionOverrideEntity } from "../schema/tenant-retention-override.ts";
import {
  ANONYMIZED,
  anonymized,
  businessText,
  EXPIRED,
  FRESH,
  keptFor30Days,
  now,
  retentionSuite,
  skipsOf,
} from "./retention-stage.ts";

// A row whose label is "expired" is locked: the sweep runs as system user and must still reach it.
const lockedWhen = { field: "label", eq: "expired" };
const label = businessText();

const hardEntity = keptFor30Days("c7-hard", "hardDelete", { label }, { lockedWhen });
const softEntity = keptFor30Days(
  "c7-soft",
  "softDelete",
  { label },
  { lockedWhen, softDelete: true },
);
const plainEntity = createEntity({ name: "c7-plain", table: "read_c7_plain", fields: { label } });
// The boot allows "lastSeenAt" on every entity, but this one has no such column.
const staleEntity = keptFor30Days("c7-stale", "hardDelete", { label }, { reference: "lastSeenAt" });
const heldEntity = keptFor30Days("c7-held", "blockDelete", { label: anonymized(label) });
const anonEntity = keptFor30Days(
  "c7-anon",
  "anonymize",
  { label: anonymized(label), note: businessText() },
  { lockedWhen: { field: "note", eq: "business-note" } },
);
const bareEntity = keptFor30Days("c7-bare", "anonymize", { label });
const bareHoldEntity = keptFor30Days("c7-barehold", "blockDelete", { label });
const personalHoldEntity = keptFor30Days("c7-personalhold", "blockDelete", {
  label: createTextField({ personal: "self", find: "none", default: "" }),
});
// A subject reference cannot carry anonymize, the user-data forget hook cuts it.
const subjectRefHoldEntity = keptFor30Days("c7-holdsubjectref", "blockDelete", {
  label: createTextField({ personal: "ref" }),
});

const { stack, as } = retentionSuite({
  features: [
    defineFeature("c7-retention-fixtures", (r) => {
      for (const entity of [hardEntity, softEntity, plainEntity, staleEntity, heldEntity]) {
        r.entity(entity);
      }
      for (const entity of [anonEntity, bareEntity, bareHoldEntity]) r.entity(entity);
      for (const entity of [personalHoldEntity, subjectRefHoldEntity]) r.entity(entity);
    }),
  ],
});

describe("retention cleanup", () => {
  test.each([
    ["called directly", "cleanup"],
    ["as the registered job", "runCleanupJob"],
  ] as const)("hardDelete %s removes only expired rows of the tenant", async (_case, run) => {
    const [tenant, other] = [as(), as()];
    await tenant.seed(hardEntity, { label: "expired" });
    await tenant.seed(hardEntity, { label: "fresh" }, FRESH);
    await other.seed(hardEntity, { label: "expired" });

    const result = await tenant[run]();

    if (result) expect(result.hardDeleted).toBe(1);
    expect(await tenant.labels(hardEntity)).toEqual(["fresh"]);
    expect(await other.labels(hardEntity)).toEqual(["expired"]);
  });

  test("softDelete marks expired rows, fresh ones stay live", async () => {
    const { seed, cleanup, labels } = as();
    await seed(softEntity, { label: "expired" });
    await seed(softEntity, { label: "fresh" }, FRESH);

    expect((await cleanup()).softDeleted).toBe(1);
    expect(await labels(softEntity, { isDeleted: false })).toEqual(["fresh"]);
    expect(await labels(softEntity)).toEqual(["expired", "fresh"]);
  });

  test("blockDelete anonymizes after the hold and never deletes", async () => {
    const { seed, cleanup, labels } = as();
    await seed(heldEntity, { label: "in-hold" }, FRESH);
    await seed(heldEntity, { label: "hold-expired" });

    const result = await cleanup();

    expect(await labels(heldEntity)).toEqual([ANONYMIZED, "in-hold"]);
    expect(result).toMatchObject({ hardDeleted: 0, softDeleted: 0, anonymized: 1 });
  });

  test("anonymize replaces only its fields of expired rows, a second run is silent", async () => {
    const { seed, cleanup, rows, eventCount } = as();
    await seed(anonEntity, { label: "old-pii", note: "business-note" });
    await seed(anonEntity, { label: "fresh-pii", note: "fresh-note" }, FRESH);

    expect((await cleanup()).anonymized).toBe(1);
    const stored = (await rows(anonEntity)).map((row) => `${row["note"]}: ${row["label"]}`);
    expect(stored.sort()).toEqual([`business-note: ${ANONYMIZED}`, "fresh-note: fresh-pii"]);

    const eventsAfterFirst = await eventCount(anonEntity);
    expect((await cleanup()).anonymized).toBe(0);
    expect(await eventCount(anonEntity)).toBe(eventsAfterFirst);
  });

  test("anonymize with batchLimit 1 pages past rows that are already done", async () => {
    const { seed, cleanup, labels } = as();
    for (const name of ["a-pii", "b-pii", "c-pii"]) {
      await seed(anonEntity, { label: name, note: `note-${name}` });
    }

    const counts: number[] = [];
    for (let run = 0; run < 4; run++) {
      counts.push((await cleanup({ batchLimit: 1 })).anonymized);
    }

    expect(counts).toEqual([1, 1, 1, 0]);
    expect(await labels(anonEntity)).toEqual([ANONYMIZED, ANONYMIZED, ANONYMIZED]);
  });

  test.each([
    ["no policy", plainEntity, []],
    ["a reference column that does not exist", staleEntity, ["missing_reference_column"]],
    ["anonymize without anonymize fields", bareEntity, ["missing_anonymize_fields"]],
    [
      "blockDelete with a personal field but no anonymize function",
      personalHoldEntity,
      ["missing_anonymize_fields"],
    ],
    ["blockDelete without anonymize fields, a pure hold", bareHoldEntity, []],
    ["blockDelete with only a subject reference, a pure hold", subjectRefHoldEntity, []],
  ] as const)("%s leaves the row and reports what is wrong", async (_case, entity, skips) => {
    const { seed, cleanup, labels } = as();
    await seed(entity, { label: "survives" });

    const result = await cleanup();

    expect(await labels(entity)).toEqual(["survives"]);
    expect(skipsOf(result, entity)).toEqual([...skips]);
    expect(result).toMatchObject({ hardDeleted: 0, softDeleted: 0, anonymized: 0 });
  });
});

describe("an override nobody can apply", () => {
  test.each([
    ["is unreadable", hardEntity, '{"keepFor":"10 years"}'],
    ["is incomplete with no policy below", plainEntity, '{"strategy":"hardDelete"}'],
  ])("%s: the rows stay and the entity is reported", async (_case, entity, config) => {
    const tenant = as();
    await tenant.seed(entity, { label: "expired" });
    const override = { entityName: entity.name, config, reason: "test" };
    await tenant.seed(tenantRetentionOverrideEntity, override);

    const result = await tenant.cleanup();

    expect(skipsOf(result, entity)).toEqual(["override_incomplete"]);
    expect(await tenant.labels(entity)).toEqual(["expired"]);
  });
});

describe("hardDelete with a search index", () => {
  const search = createInMemorySearchAdapter();

  /** A tenant whose rows are indexed; ids ascend in the order of seeding. */
  function indexedTenant() {
    const tenant = as();
    const { tenantId } = tenant.user;
    return {
      ...tenant,
      async seedIndexed(name: string, ageDays = EXPIRED) {
        const entityId = await tenant.seed(hardEntity, { label: name }, ageDays);
        const document = { entityType: hardEntity.name, entityId, fields: { name }, weight: 1 };
        await search.index(tenantId, document);
        return entityId;
      },
      async hits() {
        const found = await search.search(tenantId, "doc", { filterType: hardEntity.name });
        return found.map(({ entityId }) => String(entityId)).sort();
      },
    };
  }

  const searchWith = (beforeRemove: (id: string) => void | Promise<void>) => ({
    ...search,
    remove: async (tenantId: TenantId, entityType: string, id: string) => {
      await beforeRemove(id);
      await search.remove(tenantId, entityType, id);
    },
  });
  const failingFor = (...ids: readonly string[]) =>
    searchWith((id) => {
      if (ids.includes(id)) throw new Error("search backend unreachable");
    });

  test("removes the document of the expired row, the neighbour stays", async () => {
    const { seedIndexed, hits, cleanup } = indexedTenant();
    const expired = await seedIndexed("expired doc");
    const live = await seedIndexed("live doc", FRESH);
    expect(await hits()).toEqual([expired, live].sort());

    expect((await cleanup({ searchAdapter: search })).hardDeleted).toBe(1);
    expect(await hits()).toEqual([live]);
  });

  test.each([
    ["one failing row", 1, {}],
    ["one failing row in front, batchLimit 1", 1, { batchLimit: 1 }],
    ["five failing rows in front, batchLimit 1", 5, { batchLimit: 1 }],
  ])("%s: it stays for the next run, the row behind is deleted", async (_case, count, options) => {
    const { seedIndexed, cleanup, labels } = indexedTenant();
    const stuck: string[] = [];
    for (let n = 0; n < count; n++) stuck.push(await seedIndexed("stuck doc"));
    await seedIndexed("behind doc");

    const result = await cleanup({ searchAdapter: failingFor(...stuck), ...options });

    expect(result.hardDeleted).toBe(1);
    expect(skipsOf(result, hardEntity)).toEqual(["hard_delete_failed"]);
    expect(await labels(hardEntity)).toEqual(stuck.map(() => "stuck doc"));
  });

  test("a row whose forget is refused is reported as not deleted", async () => {
    const { seedIndexed, cleanup } = indexedTenant();
    const first = await seedIndexed("first doc");
    const vanishing = await seedIndexed("vanishing doc");
    // The sweep has already selected the second row when it disappears.
    const racingSearch = searchWith(async (id) => {
      if (id !== first) return;
      await deleteRows(
        stack.db,
        buildEntityTable(hardEntity),
        { id: vanishing },
        { projectionOnly: "test removes a row the sweep has already selected" },
      );
    });

    const result = await cleanup({ searchAdapter: racingSearch });

    expect(result.hardDeleted).toBe(1);
    expect(skipsOf(result, hardEntity)).toEqual(["hard_delete_failed"]);
  });

  test("a run that used up its time budget stops and reports the rest", async () => {
    const { seedIndexed, cleanup } = indexedTenant();
    for (let n = 0; n < 5; n++) await seedIndexed("stuck doc");
    let removeCalls = 0;
    const downSearch = searchWith(() => {
      removeCalls++;
      throw new Error("search backend unreachable");
    });
    let ticks = 0;
    const slowClock = () => now.add({ seconds: 30 * ticks++ });

    const result = await cleanup({
      clock: slowClock,
      searchAdapter: downSearch,
      batchLimit: 10,
    });

    expect(result.hardDeleted).toBe(0);
    expect(removeCalls).toBe(2);
    expect(skipsOf(result, hardEntity)).toEqual(["hard_delete_failed", "time_budget_exhausted"]);
  });
});
