// A list sorted by a `sortable` reference field must order by the
// target row's labelField, not by the FK column's UUID. The fixture pins three
// mutually distinct orderings (label / own id / referenced UUID) so a passing
// assertion can only come from the label expression, never from the column the
// read path used to fall back to.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { asRawClient } from "../../db/query.ts";
import { createEntity, createTextField, from, type SessionUser } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";
import { type BunTestDb, createTestDb } from "./query/bun-test-db.ts";

const textField = () => createTextField({ personal: false, reason: "test_fixture" });
const requiredText = () =>
  createTextField({ required: true, personal: false, reason: "test_fixture" });

const customerEntity = createEntity({
  name: "refSortCustomer",
  table: "read_ref_sort_customers",
  softDelete: true,
  fields: { name: requiredText() },
});
const customerTable = buildEntityTable(customerEntity);

const customerRef = {
  type: "reference",
  entity: "refSortCustomer",
  labelField: "name",
  sortable: true,
} as const;

const orderEntity = createEntity({
  name: "refSortOrder",
  table: "read_ref_sort_orders",
  fields: { note: textField(), customerId: customerRef },
});
const orderTable = buildEntityTable(orderEntity);

const nullsFirstOrderEntity = createEntity({
  name: "refSortNullsFirstOrder",
  table: "read_ref_sort_nulls_first_orders",
  fields: { note: textField(), customerId: { ...customerRef, sortNulls: "first" } },
});
const nullsFirstOrderTable = buildEntityTable(nullsFirstOrderEntity);

// The reference column is Admin-only: a caller who cannot read the column must not be able to
// probe its target's label through the ordering (the read path gates sorting like projection).
const restrictedOrderEntity = createEntity({
  name: "refSortRestrictedOrder",
  table: "read_ref_sort_restricted_orders",
  fields: {
    note: textField(),
    customerId: { ...customerRef, access: { read: { Admin: "all" } } },
  },
});
const restrictedOrderTable = buildEntityTable(restrictedOrderEntity);

// Targets whose own read access restricts which rows / which label a viewer may see.
const ownedCustomerEntity = createEntity({
  name: "refSortOwnedCustomer",
  table: "read_ref_sort_owned_customers",
  fields: { ownerId: requiredText(), name: requiredText() },
  access: { read: { Admin: "all", User: from("user:id", "ownerId") } },
});
const ownedCustomerTable = buildEntityTable(ownedCustomerEntity);

const labelRestrictedCustomerEntity = createEntity({
  name: "refSortLabelRestrictedCustomer",
  table: "read_ref_sort_label_restricted_customers",
  fields: {
    name: createTextField({
      required: true,
      personal: false,
      reason: "test_fixture",
      access: { read: { Admin: "all" } },
    }),
  },
  access: { read: { Admin: "all", User: "all" } },
});
const labelRestrictedCustomerTable = buildEntityTable(labelRestrictedCustomerEntity);

const mike = { id: "11111111-1111-4111-8111-111111111111", name: "Mike" };
const alpha = { id: "22222222-2222-4222-8222-222222222222", name: "Alpha" };
const zulu = { id: "33333333-3333-4333-8333-333333333333", name: "Zulu" };

// Own ids ascend a < b < c while the labels they point at do not, so the three
// candidate orderings are pairwise different:
//   by label:            [orderC, orderB, orderA]  (Alpha, Mike, Zulu)
//   by own id:           [orderA, orderB, orderC]
//   by customerId UUID:  [orderB, orderC, orderA]  (1111…, 2222…, 3333…)
const ORDER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ORDER_D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const BY_LABEL = [ORDER_C, ORDER_B, ORDER_A];
const BY_OWN_ID = [ORDER_A, ORDER_B, ORDER_C];

const orders = [
  { id: ORDER_A, note: "a", customerId: zulu.id },
  { id: ORDER_B, note: "b", customerId: mike.id },
  { id: ORDER_C, note: "c", customerId: alpha.id },
];

function sortBy(
  targetEntityName: string,
  resolveEntity: (name: string) => EntityDefinition | undefined,
) {
  return {
    fields: [{ fieldName: "customerId", targetEntityName, labelField: "name" }],
    resolveEntity,
  };
}
const referenceSort = sortBy("refSortCustomer", (name) =>
  name === "refSortCustomer" ? customerEntity : undefined,
);

let testDb: BunTestDb;
let tdbA: TenantDb;
const admin = TestUsers.admin;
const orderExec = createEventStoreExecutor(orderTable, orderEntity, { entityName: "refSortOrder" });
const nullsFirstOrderExec = createEventStoreExecutor(nullsFirstOrderTable, nullsFirstOrderEntity, {
  entityName: "refSortNullsFirstOrder",
});
const restrictedOrderExec = createEventStoreExecutor(restrictedOrderTable, restrictedOrderEntity, {
  entityName: "refSortRestrictedOrder",
});

// Rows land in the admin's tenant unless the row names another one.
async function plant(
  table: Parameters<typeof seedRows>[1],
  rows: Array<Record<string, unknown>>,
): Promise<void> {
  await seedRows(
    testDb.db,
    table,
    rows.map((row) => ({ tenantId: admin.tenantId, ...row })),
    { projectionOnly: "fixture plants a projection row without its event" },
  );
}

async function seedFixture(): Promise<void> {
  await plant(customerTable, [mike, alpha, zulu]);
  await plant(orderTable, orders);
}

const idsOf = (rows: readonly Record<string, unknown>[]): unknown[] => rows.map((r) => r["id"]);

type Sort = ReturnType<typeof sortBy>;

async function sortedIds(
  sort: Sort = referenceSort,
  user: SessionUser = admin,
  exec: Pick<typeof orderExec, "list"> = orderExec,
  sortDirection: "asc" | "desc" = "asc",
): Promise<unknown[]> {
  const res = await exec.list({ sort: "customerId", sortDirection }, user, tdbA, {
    referenceSort: sort,
  });
  return idsOf(res.rows);
}

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, customerEntity, "refSortCustomer");
  await unsafeCreateEntityTable(testDb.db, orderEntity, "refSortOrder");
  await unsafeCreateEntityTable(testDb.db, nullsFirstOrderEntity, "refSortNullsFirstOrder");
  await unsafeCreateEntityTable(testDb.db, restrictedOrderEntity, "refSortRestrictedOrder");
  await unsafeCreateEntityTable(testDb.db, ownedCustomerEntity, "refSortOwnedCustomer");
  await unsafeCreateEntityTable(
    testDb.db,
    labelRestrictedCustomerEntity,
    "refSortLabelRestrictedCustomer",
  );
  tdbA = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      "TRUNCATE kumiko_events, read_ref_sort_customers, read_ref_sort_orders, read_ref_sort_nulls_first_orders, " +
        "read_ref_sort_restricted_orders, read_ref_sort_owned_customers, " +
        "read_ref_sort_label_restricted_customers RESTART IDENTITY CASCADE",
    ),
  );
});

describe("event-store-executor.list — sortable reference fields", () => {
  test("orders ascending by the target row's label, not by the FK UUID", async () => {
    await seedFixture();
    expect(await sortedIds()).toEqual(BY_LABEL);
  });

  test("orders descending by the target row's label", async () => {
    await seedFixture();
    const ids = await sortedIds(referenceSort, admin, orderExec, "desc");
    expect(ids).toEqual([ORDER_A, ORDER_B, ORDER_C]);
  });

  test("sortNulls first puts orders without a reference ahead of the labels, across cursor pages", async () => {
    await seedFixture();
    await plant(nullsFirstOrderTable, [...orders, { id: ORDER_D, note: "none" }]);

    const ids: unknown[] = [];
    let cursor: string | undefined;
    do {
      const page = await nullsFirstOrderExec.list(
        { sort: "customerId", sortDirection: "asc", limit: 2, ...(cursor && { cursor }) },
        admin,
        tdbA,
        { referenceSort },
      );
      ids.push(...idsOf(page.rows));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);

    expect(ids).toEqual([ORDER_D, ...BY_LABEL]);
  });

  test("does not leak the sort-label projection into the returned rows", async () => {
    await seedFixture();
    const res = await orderExec.list({ sort: "customerId" }, admin, tdbA, { referenceSort });
    for (const row of res.rows) {
      expect(Object.keys(row)).not.toContain("__kumiko_sort_label");
    }
  });

  test("pages through the label order with a keyset cursor, no gaps or repeats", async () => {
    await seedFixture();
    const query = {
      sort: "customerId",
      sortDirection: "asc",
      limit: 2,
      totalCount: true,
    } as const;

    const page1 = await orderExec.list(query, admin, tdbA, { referenceSort });
    expect(idsOf(page1.rows)).toEqual([ORDER_C, ORDER_B]);
    expect(page1.total).toBe(3);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await orderExec.list(
      { ...query, cursor: page1.nextCursor as string },
      admin,
      tdbA,
      { referenceSort },
    );
    expect(idsOf(page2.rows)).toEqual([ORDER_A]);
    // totalCount counts the same WHERE the page used, so a cursored page counts what is left.
    // What matters is that it answers at all: the count binds only the WHERE params while
    // ORDER BY adds its own, and Postgres rejects a statement handed more parameters than it uses.
    expect(page2.total).toBe(1);
  });

  test.each([
    // Reference UUIDs carry no FK constraint, so a tenant-A row can point at a tenant-B target.
    // Resolving it would sort "AAA Foreign" first and leak its existence.
    [
      "a target row in a foreign tenant contributes no label and sorts last",
      {
        id: "44444444-4444-4444-8444-444444444444",
        tenantId: TestUsers.otherTenant.tenantId,
        name: "AAA Foreign",
      },
    ],
    [
      "a soft-deleted target row contributes no label and sorts last",
      { id: "55555555-5555-4555-8555-555555555555", name: "AAA Deleted", isDeleted: true },
    ],
  ])("%s", async (_name, hiddenCustomer) => {
    await seedFixture();
    await plant(customerTable, [hiddenCustomer]);
    await plant(orderTable, [{ id: ORDER_D, note: "d", customerId: hiddenCustomer.id }]);

    expect(await sortedIds()).toEqual([...BY_LABEL, ORDER_D]);
  });

  test("a reference field that did not opt into sortable falls back to id order, never UUID order", async () => {
    await seedFixture();
    const sort = { fields: [], resolveEntity: referenceSort.resolveEntity };
    expect(await sortedIds(sort)).toEqual(BY_OWN_ID);
  });

  test("an unresolvable target entity falls back to id order, never UUID order", async () => {
    await seedFixture();
    const sort = { fields: referenceSort.fields, resolveEntity: () => undefined };
    expect(await sortedIds(sort)).toEqual(BY_OWN_ID);
  });

  test("a caller without read access to the reference column gets id order, an Admin gets label order", async () => {
    await plant(customerTable, [mike, alpha, zulu]);
    await plant(restrictedOrderTable, orders);

    const asUser = await sortedIds(referenceSort, TestUsers.user, restrictedOrderExec);
    expect(asUser).toEqual(BY_OWN_ID);
    expect(await sortedIds(referenceSort, admin, restrictedOrderExec)).toEqual(BY_LABEL);
  });

  const ownedSort = sortBy("refSortOwnedCustomer", (name) =>
    name === "refSortOwnedCustomer" ? ownedCustomerEntity : undefined,
  );

  test("target rows the caller may not read contribute no label and sort last", async () => {
    await plant(ownedCustomerTable, [
      { ...mike, ownerId: TestUsers.user.id },
      { ...alpha, ownerId: admin.id },
      { ...zulu, ownerId: TestUsers.user.id },
    ]);
    await plant(orderTable, orders);

    // Alpha belongs to the admin: its label must not influence the User's order.
    const asUser = await sortedIds(ownedSort, TestUsers.user);
    expect(asUser).toEqual([ORDER_B, ORDER_A, ORDER_C]);
    expect(await sortedIds(ownedSort)).toEqual(BY_LABEL);
  });

  test("a target without any read grant for the caller gets id order", async () => {
    await plant(
      ownedCustomerTable,
      [mike, alpha, zulu].map((customer) => ({ ...customer, ownerId: admin.id })),
    );
    await plant(orderTable, orders);

    expect(await sortedIds(ownedSort, TestUsers.driver)).toEqual(BY_OWN_ID);
  });

  test("a label field with restricted read access is not sortable through the reference", async () => {
    await plant(labelRestrictedCustomerTable, [mike, alpha, zulu]);
    await plant(orderTable, orders);
    const restrictedSort = sortBy(
      "refSortLabelRestrictedCustomer",
      () => labelRestrictedCustomerEntity,
    );

    expect(await sortedIds(restrictedSort, TestUsers.user)).toEqual(BY_OWN_ID);
    expect(await sortedIds(restrictedSort)).toEqual(BY_LABEL);
  });
});
