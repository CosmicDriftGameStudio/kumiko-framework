// An entity row kept under an operator tenant but ABOUT another tenant (tenantRef): destroying that
// tenant forgets the row and erases its record key, so neither the row nor its event history keeps
// readable personal data. Rows of other tenants and rows the owner's retention may still hold stay.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  KeyErasedError,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  createTimestampField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  createTenantDb,
  createTestEnvelopeCipher,
  resetPiiSubjectKmsForTests,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideEntity,
  tenantRetentionOverrideTable,
} from "../../data-retention/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_QN } from "../constants.ts";
import { createTenantLifecycleFeature } from "../feature.ts";
import { purgeEntityRowsReferencingTenant } from "../purge-entity-rows-referencing-tenant.ts";
import {
  driveDestructionToCompletion,
  runTenantDestructionSweep,
  seedDestroyingTenant,
} from "../testing.ts";

const EMAIL_ONE = "dealer-one@example.com";
const EMAIL_TWO = "dealer-two@example.com";

const dealerFields = {
  dealerTenantId: createTextField({
    personal: false,
    reason: "technical_reference",
    required: true,
  }),
  email: createTextField({ personal: { of: "id" }, find: "none" }),
};
const importedDealerEntity = createEntity({
  name: "importedDealer",
  table: "read_etr_imported_dealer",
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
// The owner's tenant override makes these blockDelete; the entity itself may not declare it.
const periodDealerEntity = createEntity({
  name: "periodDealer",
  table: "read_etr_period_dealer",
  tenantRef: "dealerTenantId",
  fields: {
    ...dealerFields,
    endedAt: createTimestampField({ personal: false, reason: "technical_reference" }),
  },
});
const ghostDealerEntity = createEntity({
  name: "ghostDealer",
  table: "read_etr_ghost_dealer",
  tenantRef: "dealerTenantId",
  fields: dealerFields,
});
// A searchable record-owned field puts the row's plaintext into the search index.
const searchDealerEntity = createEntity({
  name: "searchDealer",
  table: "read_etr_search_dealer",
  tenantRef: "dealerTenantId",
  fields: {
    dealerTenantId: dealerFields.dealerTenantId,
    email: createTextField({ personal: { of: "id" }, find: "fuzzy" }),
  },
});
const searchDealerTable = buildEntityTable(searchDealerEntity);
const importedDealerTable = buildEntityTable(importedDealerEntity);
const trashDealerTable = buildEntityTable(trashDealerEntity);
const periodDealerTable = buildEntityTable(periodDealerEntity);
const ghostDealerTable = buildEntityTable(ghostDealerEntity);
const overrideCrud = createEventStoreExecutor(
  tenantRetentionOverrideTable,
  tenantRetentionOverrideEntity,
  { entityName: "tenant-retention-override" },
);

const probeFeature = defineFeature("etr-probe", (r) => {
  r.entity(importedDealerEntity);
  r.entity(trashDealerEntity);
  r.entity(periodDealerEntity);
  r.entity(ghostDealerEntity);
  r.entity(searchDealerEntity);
});

let stack: TestStack;
let kms: InMemoryKmsAdapter;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createDataRetentionFeature(),
      createTenantLifecycleFeature(),
      probeFeature,
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    jobs: { consumerLane: "worker" },
  });
  await unsafeCreateEntityTable(stack.db, importedDealerEntity);
  await unsafeCreateEntityTable(stack.db, trashDealerEntity);
  await unsafeCreateEntityTable(stack.db, periodDealerEntity);
  await unsafeCreateEntityTable(stack.db, ghostDealerEntity);
  await unsafeCreateEntityTable(stack.db, searchDealerEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    tenantTable,
    tenantMembershipsTable,
    importedDealerTable,
    trashDealerTable,
    periodDealerTable,
    ghostDealerTable,
    searchDealerTable,
    tenantRetentionOverrideTable,
    eventsTable,
  ]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

async function createTenant(key: string): Promise<TenantId> {
  const created = await stack.http.writeOk<{ id: string }>(
    TenantHandlers.create,
    { key, name: `Tenant ${key}` },
    TestUsers.systemAdmin,
  );
  return created.id as TenantId;
}

async function writeDealerRow(
  entity: typeof importedDealerEntity,
  table: typeof importedDealerTable,
  entityName: string,
  operator: TenantId,
  dealerTenantId: TenantId,
  email: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const db = createTenantDb({
    db: stack.db,
    tenantId: operator,
    mode: "system",
    reason: "test seeds a row of the operator tenant about a dealer tenant",
  });
  const user = { id: crypto.randomUUID(), tenantId: operator, roles: ["Admin"] };
  const created = await createEventStoreExecutor(table, entity, { entityName }).create(
    { dealerTenantId, email, ...extra },
    user,
    db,
  );
  if (!created.isSuccess) throw new Error(`seeding ${entityName} failed`);
  return String(created.data.id);
}

function systemUserOf(owner: TenantId) {
  return { id: crypto.randomUUID(), tenantId: owner, roles: ["Admin"] };
}

function systemDbOf(owner: TenantId) {
  return createTenantDb({
    db: stack.db,
    tenantId: owner,
    mode: "system",
    reason: "test seeds and trashes rows of the operator tenant",
  });
}

async function eventTypesOf(aggregateId: string): Promise<readonly string[]> {
  const events = await selectMany<{ type: string }>(stack.db, eventsTable, { aggregateId });
  return events.map((event) => event.type);
}

describe("tenant-lifecycle :: entity tenantRef purge", () => {
  test("rows about the destroyed tenant are forgotten with their keys, other rows stay, a second run does nothing", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    const dealerTwo = await createTenant("dealer-two");
    const rowOne = await writeDealerRow(
      importedDealerEntity,
      importedDealerTable,
      "importedDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );
    const rowTwo = await writeDealerRow(
      importedDealerEntity,
      importedDealerTable,
      "importedDealer",
      operator,
      dealerTwo,
      EMAIL_TWO,
    );
    const historyBefore = JSON.stringify(
      await selectMany(stack.db, eventsTable, { aggregateId: rowOne }),
      (_key, value) => (typeof value === "bigint" ? value.toString() : value),
    );
    expect(historyBefore).not.toContain(EMAIL_ONE);

    await seedDestroyingTenant(stack, dealerOne);
    expect(await driveDestructionToCompletion(stack, stack.db, dealerOne)).toBe("destroyed");

    expect(await selectMany(stack.db, importedDealerTable, { id: rowOne })).toHaveLength(0);
    expect(await eventTypesOf(rowOne)).toContain("importedDealer.forgotten");
    await expect(
      kms.getKey({ kind: "record", entity: "importedDealer", id: rowOne }),
    ).rejects.toBeInstanceOf(KeyErasedError);

    expect(await selectMany(stack.db, importedDealerTable, { id: rowTwo })).toHaveLength(1);
    expect(await eventTypesOf(rowTwo)).not.toContain("importedDealer.forgotten");
    expect(
      await kms.getKey({ kind: "record", entity: "importedDealer", id: rowTwo }),
    ).toBeDefined();

    // A rebuild replays the history including the forgotten event: the row stays gone, the other stays.
    const [implicitName] = [...stack.registry.getAllProjections()].find(
      ([, projection]) => projection.source === "importedDealer",
    ) ?? [undefined];
    expect(implicitName).toBeDefined();
    await rebuildProjection(String(implicitName), { db: stack.db, registry: stack.registry });
    expect(await selectMany(stack.db, importedDealerTable, { id: rowOne })).toHaveLength(0);
    expect(await selectMany(stack.db, importedDealerTable, { id: rowTwo })).toHaveLength(1);

    const eventCount = (await selectMany(stack.db, eventsTable, {})).length;
    const finished = await purgeEntityRowsReferencingTenant({
      db: stack.db,
      registry: stack.registry,
      tenantId: dealerOne,
      deadlineAt: Date.now() + 60_000,
      now: getTemporal().Now.instant(),
    });
    expect(finished).toBe(true);
    expect((await selectMany(stack.db, eventsTable, {})).length).toBe(eventCount);
  });

  test("the search document of a forgotten row is removed, the document of another dealer's row stays", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    const dealerTwo = await createTenant("dealer-two");
    const rowOne = await writeDealerRow(
      searchDealerEntity,
      searchDealerTable,
      "searchDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );
    const rowTwo = await writeDealerRow(
      searchDealerEntity,
      searchDealerTable,
      "searchDealer",
      operator,
      dealerTwo,
      EMAIL_TWO,
    );
    for (const [entityId, email] of [
      [rowOne, EMAIL_ONE],
      [rowTwo, EMAIL_TWO],
    ] as const) {
      await stack.search.index(operator, {
        entityType: "searchDealer",
        entityId,
        weight: 1,
        fields: { email },
      });
    }
    const hitIds = async (query: string) =>
      (await stack.search.search(operator, query, { filterType: "searchDealer" })).map((hit) =>
        String(hit.entityId),
      );
    expect(await hitIds("dealer-one")).toContain(rowOne);
    expect(await hitIds("dealer-two")).toContain(rowTwo);

    await seedDestroyingTenant(stack, dealerOne);
    expect(await driveDestructionToCompletion(stack, stack.db, dealerOne, stack.search)).toBe(
      "destroyed",
    );

    expect(await selectMany(stack.db, searchDealerTable, { id: rowOne })).toHaveLength(0);
    expect(await hitIds("dealer-one")).not.toContain(rowOne);
    expect(await hitIds("dealer-two")).toContain(rowTwo);
  });

  test("a soft-deleted row is forgotten too, with its key", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    const rowId = await writeDealerRow(
      trashDealerEntity,
      trashDealerTable,
      "trashDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );
    const trashed = await createEventStoreExecutor(trashDealerTable, trashDealerEntity, {
      entityName: "trashDealer",
    }).delete({ id: rowId }, systemUserOf(operator), systemDbOf(operator));
    expect(trashed.isSuccess).toBe(true);
    expect(await selectMany(stack.db, trashDealerTable, { id: rowId })).toHaveLength(1);

    await seedDestroyingTenant(stack, dealerOne);
    expect(await driveDestructionToCompletion(stack, stack.db, dealerOne)).toBe("destroyed");

    expect(await selectMany(stack.db, trashDealerTable, { id: rowId })).toHaveLength(0);
    expect(await eventTypesOf(rowId)).toContain("trashDealer.forgotten");
    await expect(
      kms.getKey({ kind: "record", entity: "trashDealer", id: rowId }),
    ).rejects.toBeInstanceOf(KeyErasedError);
  });

  async function setBlockDeleteOverride(
    owner: TenantId,
    entityName: string,
    reference: string,
  ): Promise<void> {
    const created = await overrideCrud.create(
      {
        entityName,
        config: JSON.stringify({ keepFor: "1y", strategy: "blockDelete", reference }),
        reason: "test legal hold",
      },
      systemUserOf(owner),
      systemDbOf(owner),
    );
    expect(created.isSuccess).toBe(true);
  }

  async function destroyWithRealClock(dealer: TenantId): Promise<void> {
    // The shared helper sweeps ten years ahead, where every keepFor has run out.
    await seedDestroyingTenant(stack, dealer);
    for (let tick = 0; tick < 20; tick++) {
      await runTenantDestructionSweep({
        db: stack.db,
        registry: stack.registry,
        now: getTemporal().Now.instant(),
      });
    }
    const [dealerRow] = await selectMany<{ status: string }>(stack.db, tenantTable, { id: dealer });
    expect(dealerRow?.status).toBe("destroyed");
  }

  test("under the owner's retention only rows with a date older than keepFor go, an undated row stays", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    await setBlockDeleteOverride(operator, "periodDealer", "endedAt");
    const write = (email: string, endedAt: unknown) =>
      writeDealerRow(
        periodDealerEntity,
        periodDealerTable,
        "periodDealer",
        operator,
        dealerOne,
        email,
        { endedAt },
      );
    const now = getTemporal().Now.instant();
    const expired = await write(
      "expired@example.com",
      now.subtract({ hours: 24 * 800 }).toString(),
    );
    const recent = await write("recent@example.com", now.subtract({ hours: 24 * 30 }).toString());
    const undated = await write("undated@example.com", null);

    await destroyWithRealClock(dealerOne);

    expect(await selectMany(stack.db, periodDealerTable, { id: expired })).toHaveLength(0);
    expect(await eventTypesOf(expired)).toContain("periodDealer.forgotten");
    for (const kept of [recent, undated]) {
      expect(await selectMany(stack.db, periodDealerTable, { id: kept })).toHaveLength(1);
      expect(await eventTypesOf(kept)).not.toContain("periodDealer.forgotten");
      expect(await kms.getKey({ kind: "record", entity: "periodDealer", id: kept })).toBeDefined();
    }
  });

  test("a retention reference column the table lacks keeps every row of the entity", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    await setBlockDeleteOverride(operator, "ghostDealer", "noSuchColumn");
    const rowId = await writeDealerRow(
      ghostDealerEntity,
      ghostDealerTable,
      "ghostDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );

    await destroyWithRealClock(dealerOne);

    expect(await selectMany(stack.db, ghostDealerTable, { id: rowId })).toHaveLength(1);
    expect(await eventTypesOf(rowId)).not.toContain("ghostDealer.forgotten");
    expect(await kms.getKey({ kind: "record", entity: "ghostDealer", id: rowId })).toBeDefined();
  });

  test("an expired run forgets only the rows it reached and the next run finishes the rest", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    const rowIds: string[] = [];
    for (const email of [EMAIL_ONE, EMAIL_TWO, "dealer-three@example.com"]) {
      rowIds.push(
        await writeDealerRow(
          importedDealerEntity,
          importedDealerTable,
          "importedDealer",
          operator,
          dealerOne,
          email,
        ),
      );
    }
    const remaining = async () =>
      (await selectMany(stack.db, importedDealerTable, { dealerTenantId: dealerOne })).length;
    const baseCtx = {
      db: stack.db,
      registry: stack.registry,
      tenantId: dealerOne,
      now: getTemporal().Now.instant(),
    };

    // The budget runs out after the first row: the deadline is read once per row.
    let reads = 0;
    const firstRun = await purgeEntityRowsReferencingTenant({
      ...baseCtx,
      get deadlineAt() {
        reads += 1;
        return reads === 1 ? Date.now() + 60_000 : 0;
      },
    });
    expect(firstRun).toBe(false);
    expect(await remaining()).toBe(2);

    const secondRun = await purgeEntityRowsReferencingTenant({
      ...baseCtx,
      deadlineAt: Date.now() + 60_000,
    });
    expect(secondRun).toBe(true);
    expect(await remaining()).toBe(0);
    for (const id of rowIds) expect(await eventTypesOf(id)).toContain("importedDealer.forgotten");
  });

  test("a row written after the app-data stage ran is forgotten before the tenant counts as destroyed", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    await seedDestroyingTenant(stack, dealerOne);
    const farFuture = getTemporal()
      .Now.instant()
      .add({ hours: 24 * 3650 });
    const appDataSucceeded = async () =>
      (
        await selectMany<{ type: string; payload: Record<string, unknown> }>(
          stack.db,
          eventsTable,
          {
            aggregateId: dealerOne,
          },
        )
      ).some(
        (event) =>
          event.type === TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_QN &&
          event.payload["stage"] === "app-data",
      );
    for (let tick = 0; tick < 20 && !(await appDataSucceeded()); tick++) {
      await runTenantDestructionSweep({ db: stack.db, registry: stack.registry, now: farFuture });
    }
    expect(await appDataSucceeded()).toBe(true);

    const lateRow = await writeDealerRow(
      importedDealerEntity,
      importedDealerTable,
      "importedDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );
    expect(await driveDestructionToCompletion(stack, stack.db, dealerOne)).toBe("destroyed");

    expect(await selectMany(stack.db, importedDealerTable, { id: lateRow })).toHaveLength(0);
    expect(await eventTypesOf(lateRow)).toContain("importedDealer.forgotten");
    await expect(
      kms.getKey({ kind: "record", entity: "importedDealer", id: lateRow }),
    ).rejects.toBeInstanceOf(KeyErasedError);
  });

  test("an app without a KMS still destroys the tenant and forgets the rows about it", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    const rowId = await writeDealerRow(
      importedDealerEntity,
      importedDealerTable,
      "importedDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );
    resetPiiSubjectKmsForTests();

    await seedDestroyingTenant(stack, dealerOne);
    expect(await driveDestructionToCompletion(stack, stack.db, dealerOne)).toBe("destroyed");

    expect(await selectMany(stack.db, importedDealerTable, { id: rowId })).toHaveLength(0);
    expect(await eventTypesOf(rowId)).toContain("importedDealer.forgotten");
  });

  test("the scheduled destruction job reaches the rows of the other tenant", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    const rowId = await writeDealerRow(
      importedDealerEntity,
      importedDealerTable,
      "importedDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );
    await seedDestroyingTenant(stack, dealerOne);
    const statusOfDealer = async () =>
      (await selectMany<{ status: string }>(stack.db, tenantTable, { id: dealerOne }))[0]?.status;
    for (let tick = 0; tick < 25 && (await statusOfDealer()) === "destroying"; tick++) {
      await stack.jobRunner?.dispatch("tenant-lifecycle:job:run-tenant-destruction", {});
      await stack.drainJobs();
    }
    expect(await statusOfDealer()).toBe("destroyed");
    expect(await selectMany(stack.db, importedDealerTable, { id: rowId })).toHaveLength(0);
    expect(await eventTypesOf(rowId)).toContain("importedDealer.forgotten");
  });
});
