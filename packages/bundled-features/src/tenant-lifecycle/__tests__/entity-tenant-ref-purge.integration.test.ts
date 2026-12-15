// An entity row kept under an operator tenant but ABOUT another tenant (tenantRef): destroying that
// tenant forgets the row and erases its record key, so neither the row nor its event history keeps
// readable personal data. Rows of other tenants and rows inside the owner's blockDelete keepFor stay.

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
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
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
const heldDealerEntity = createEntity({
  name: "heldDealer",
  table: "read_etr_held_dealer",
  tenantRef: "dealerTenantId",
  fields: dealerFields,
  retention: { keepFor: "1y", strategy: "blockDelete" },
});
const importedDealerTable = buildEntityTable(importedDealerEntity);
const heldDealerTable = buildEntityTable(heldDealerEntity);

const probeFeature = defineFeature("etr-probe", (r) => {
  r.entity(importedDealerEntity);
  r.entity(heldDealerEntity);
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
  });
  await unsafeCreateEntityTable(stack.db, importedDealerEntity);
  await unsafeCreateEntityTable(stack.db, heldDealerEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    tenantTable,
    tenantMembershipsTable,
    importedDealerTable,
    heldDealerTable,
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
): Promise<string> {
  const db = createTenantDb({
    db: stack.db,
    tenantId: operator,
    mode: "system",
    reason: "test seeds a row of the operator tenant about a dealer tenant",
  });
  const user = { id: crypto.randomUUID(), tenantId: operator, roles: ["Admin"] };
  const created = await createEventStoreExecutor(table, entity, { entityName }).create(
    { dealerTenantId, email },
    user,
    db,
  );
  if (!created.isSuccess) throw new Error(`seeding ${entityName} failed`);
  return String(created.data.id);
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

  test("a row inside the owner's blockDelete keepFor is kept untouched", async () => {
    const operator = await createTenant("operator");
    const dealerOne = await createTenant("dealer-one");
    const heldRow = await writeDealerRow(
      heldDealerEntity,
      heldDealerTable,
      "heldDealer",
      operator,
      dealerOne,
      EMAIL_ONE,
    );

    // The shared helper sweeps ten years ahead, where the keepFor has long run out.
    await seedDestroyingTenant(stack, dealerOne);
    for (let tick = 0; tick < 20; tick++) {
      await runTenantDestructionSweep({
        db: stack.db,
        registry: stack.registry,
        now: getTemporal().Now.instant(),
      });
    }
    const [dealerRow] = await selectMany<{ status: string }>(stack.db, tenantTable, {
      id: dealerOne,
    });
    expect(dealerRow?.status).toBe("destroyed");

    expect(await selectMany(stack.db, heldDealerTable, { id: heldRow })).toHaveLength(1);
    expect(await eventTypesOf(heldRow)).not.toContain("heldDealer.forgotten");
    expect(await kms.getKey({ kind: "record", entity: "heldDealer", id: heldRow })).toBeDefined();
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
});
