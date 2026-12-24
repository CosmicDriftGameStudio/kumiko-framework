// A list searches and sorts a reference field by the label of the target row, not by the id in the
// column. Whatever the reader may not see of the target is neither found nor visible in the order.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { InMemoryKmsAdapter } from "../../crypto/index.ts";
import {
  createEntity,
  createTextField,
  type EntityDefinition,
  from,
  type SessionUser,
} from "../../engine/index.ts";
import { createInMemorySearchAdapter } from "../../search/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { asRawClient } from "../query.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";
import { dbStage, entityStore, plainText, requiredText, written } from "./db-stage.ts";

const customerId = {
  type: "reference",
  entity: "refCustomer",
  labelField: "name",
  searchable: true,
  sortable: true,
} as const;
const orderFields = {
  note: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
  customerId,
};
const orderEntity = createEntity({ name: "refOrder", fields: orderFields });
const nullsFirstOrderEntity = createEntity({
  name: "refNullsFirstOrder",
  fields: { ...orderFields, customerId: { ...customerId, sortNulls: "first" } },
});
const restrictedOrderEntity = createEntity({
  name: "refRestrictedOrder",
  fields: { ...orderFields, customerId: { ...customerId, access: { read: { Admin: "all" } } } },
});

const targetFields = { ownerId: plainText, name: requiredText };
const customerEntity = createEntity({ name: "refCustomer", fields: targetFields });
const ownerRead = { read: { Admin: "all", User: from("user:id", "ownerId") } } as const;
const ownedCustomerEntity = createEntity({
  name: "refOwnedCustomer",
  softDelete: true,
  fields: targetFields,
  access: ownerRead,
});
// The table holds only ciphertext of this label; its plaintext is in the search index alone.
const personalCustomerEntity = createEntity({
  name: "refPersonalCustomer",
  softDelete: true,
  fields: {
    ownerId: plainText,
    name: createTextField({ required: true, personal: "self", find: "fuzzy" }),
  },
  access: ownerRead,
});
const secretLabelCustomerEntity = createEntity({
  name: "refSecretLabelCustomer",
  fields: {
    ownerId: plainText,
    name: createTextField({
      required: true,
      personal: false,
      reason: "test_fixture",
      access: { read: { Admin: "all" } },
    }),
  },
  access: { read: { Admin: "all", User: "all" } },
});
const linkEntity = createEntity({ name: "refGateLink", fields: { customerId: requiredText } });
const gatedCustomerEntity = createEntity({
  name: "refGatedCustomer",
  fields: targetFields,
  readGate: { anyLink: { entity: "refGateLink", field: "customerId" } },
});
// Minimal stand-in for the bundled `tenant` entity: a list across tenants also searches the name
// behind the row's tenantId (LIST_ROW_META_REFERENCES).
const tenantEntity = createEntity({
  name: "tenant",
  table: "read_tenants",
  fields: { name: requiredText },
});

const stage = dbStage({
  entities: [
    orderEntity,
    nullsFirstOrderEntity,
    restrictedOrderEntity,
    linkEntity,
    customerEntity,
    ownedCustomerEntity,
    personalCustomerEntity,
    secretLabelCustomerEntity,
    gatedCustomerEntity,
  ],
});
const orders = entityStore(stage, orderEntity);
const nullsFirstOrders = entityStore(stage, nullsFirstOrderEntity);
const restrictedOrders = entityStore(stage, restrictedOrderEntity);
type OrderStore = Pick<typeof orders, "as" | "add">;

const kms = new InMemoryKmsAdapter();
const targetOf = (entity: EntityDefinition) => ({
  ...entityStore(stage, entity, { kms }),
  /** The options that make a list search and sort `customerId` by this target's label. */
  reference: {
    fields: [
      { fieldName: "customerId", targetEntityName: String(entity.name), labelField: "name" },
    ],
    resolveEntity: (name: string) =>
      [entity, tenantEntity].find((candidate) => candidate.name === name),
  },
});
type Target = ReturnType<typeof targetOf>;
const customers = targetOf(customerEntity);
const ownedCustomers = targetOf(ownedCustomerEntity);
const personalCustomers = targetOf(personalCustomerEntity);
const secretLabelCustomers = targetOf(secretLabelCustomerEntity);
const gatedCustomers = targetOf(gatedCustomerEntity);
const ungatedCustomers = targetOf({ ...gatedCustomerEntity, readGate: undefined });

const { admin, driver, otherTenant: otherAdmin, systemAdmin, user } = TestUsers;

let adapter: ReturnType<typeof createInMemorySearchAdapter>;
beforeEach(async () => {
  adapter = createInMemorySearchAdapter();
  // Meilisearch parity: one shared index per tenant, so it lists every entity's searchable field.
  for (const { tenantId } of [admin, otherAdmin, systemAdmin]) {
    await adapter.configure(tenantId, { searchableFields: ["note", "name"] });
  }
});

const indexed = (entityType: string, entityId: string, fields: object, { tenantId }: SessionUser) =>
  adapter.index(tenantId, { entityType, entityId, weight: 1, fields: { ...fields } });

/** Adds an order of `owner`'s tenant whose note is in that tenant's search index. */
async function addOrder(note: string, customer: string | null, owner: SessionUser = admin) {
  const id = await orders.add({ note, customerId: customer }, owner);
  await indexed("refOrder", id, { note }, owner);
  return id;
}

async function search(
  target: Target,
  term: string,
  reader: SessionUser = admin,
  store: OrderStore = orders,
  db?: TenantDb,
) {
  const { rows, total } = await store
    .as(reader, db)
    .list(
      { search: term, totalCount: true },
      { searchAdapter: adapter, referenceSearch: target.reference },
    );
  // The total is counted by its own query; it must never tell of a row the list leaves out.
  expect(total).toBe(rows.length);
  return rows.map(({ id }) => id).sort();
}

describe("no tenant names", () => {
  // read_tenants does not exist here, so a lookup of tenant names fails with "relation does not
  // exist": this proves the query is absent, not just that the result looks equal.
  test("a search within one tenant does not look up tenant names", async () => {
    await addOrder("nothing relevant", null);
    expect(await search(customers, "acme")).toEqual([]);
  });
});

describe("tenant names", () => {
  const tenants = entityStore(stage, tenantEntity);
  beforeAll(() => unsafePushTables(stage.unscopedDb, { tenants: tenants.table }));
  afterAll(async () => {
    await asRawClient(stage.unscopedDb).unsafe('DROP TABLE "read_tenants"');
  });

  test("a search across tenants also finds the rows of a tenant by its name", async () => {
    await tenants.add({ id: admin.tenantId, name: "Acme Tenant" });
    await tenants.add({ id: otherAdmin.tenantId, name: "Globex Tenant" }, otherAdmin);
    const order = await addOrder("nothing relevant here", null);
    const otherOrder = await addOrder("also nothing relevant", null, otherAdmin);
    const systemDb = createTenantDb({
      db: stage.db,
      tenantId: systemAdmin.tenantId,
      mode: "system",
      reason: "test reads system-tenant reference rows through the executor",
    });

    expect(await search(customers, "acme", systemAdmin, orders, systemDb)).toEqual([order]);
    expect(await search(customers, "globex", systemAdmin, orders, systemDb)).toEqual([otherOrder]);
  });
});

describe.each([
  ["a plain label, matched in the table", ownedCustomers],
  ["an encrypted label, matched in the search index", personalCustomers],
] as const)("search by %s", (_label, target) => {
  /** Adds a customer; an encrypted name is found through the search index of `indexOwner`. */
  async function addCustomer(name: string, owner: SessionUser = admin, indexOwner = owner) {
    const id = await target.add({ name, ownerId: owner.id }, owner);
    if (target === personalCustomers) {
      await indexed("refPersonalCustomer", id, { name }, indexOwner);
    }
    return id;
  }

  test("finds an order by its own text or by its customer, each once", async () => {
    const acme = await addCustomer("Acme Corp");
    const other = await addCustomer("Some Other Customer");
    const byText = await addOrder("great acme deal closed", other);
    const byCustomer = await addOrder("nothing special here", acme);
    const byBoth = await addOrder("acme again", acme);
    await addOrder("nothing special here either", other);
    // Indexed for this tenant, but the row lives in another one: the tenant filter removes it.
    const foreign = await orders.add({ note: "acme foreign deal" }, otherAdmin);
    await indexed("refOrder", foreign, { note: "acme foreign deal" }, admin);

    expect(await search(target, "acme")).toEqual([byText, byCustomer, byBoth].sort());
  });

  // No FK constraint: an order can point at a customer of another tenant. An unscoped lookup would
  // find it and tell that this customer exists there. The index even names the foreign customer
  // under the reader's tenant, as a stale document would.
  test("a customer of another tenant or a deleted one is not found", async () => {
    const own = await addCustomer("Shared Label");
    const foreign = await addCustomer("Shared Label", otherAdmin, admin);
    const foreignIndexed = await addCustomer("Shared Label", otherAdmin);
    const deleted = await addCustomer("Shared Label");
    await written(target.delete({ id: deleted }));
    const ownOrder = await addOrder("n", own);
    for (const hidden of [foreign, foreignIndexed, deleted]) await addOrder("n", hidden);
    await addOrder("n", own, otherAdmin);
    const otherOrder = await addOrder("n", foreignIndexed, otherAdmin);

    expect(await search(target, "shared")).toEqual([ownOrder]);
    expect(await search(target, "shared", otherAdmin)).toEqual([otherOrder]);
  });

  test("a customer is found only by who may read it", async () => {
    const usersOrder = await addOrder("n", await addCustomer("Shared Label", user));
    const adminsOrder = await addOrder("n", await addCustomer("Shared Label"));
    const byText = await addOrder("shared note", null);

    expect(await search(target, "shared")).toEqual([usersOrder, adminsOrder, byText].sort());
    expect(await search(target, "shared", user)).toEqual([usersOrder, byText].sort());
    // No read rule names the driver's role.
    expect(await search(target, "shared", driver)).toEqual([byText]);
  });

  test("above 200 matching customers only the order's own text is searched", async () => {
    const names = Array.from({ length: 201 }, (_, index) => `Foo Customer ${index}`);
    const ids: string[] = [];
    for (const name of names) ids.push(await addCustomer(name));
    const last = String(ids.pop());
    await addOrder("no keyword here", String(ids[5]));
    const byText = await addOrder("foo appears right here", String(ids[10]));

    expect(await search(target, "foo")).toEqual([byText]);

    // One customer less and the reference counts again.
    await written(target.delete({ id: last }));
    await adapter.remove(admin.tenantId, "refPersonalCustomer", last);
    expect(await search(target, "foo")).toHaveLength(2);
  });
});

// The four candidate orders differ, so a passing assertion can only come from the label:
//   by label: [C, A, B] (Alpha, Mike, Zulu), descending [B, A, C]
//   by own id: [A, B, C]; by the id in customerId: [A, C, B]
const mike = { id: "11111111-1111-4111-8111-111111111111", name: "Mike" };
const alpha = { id: "22222222-2222-4222-8222-222222222222", name: "Alpha" };
const zulu = { id: "33333333-3333-4333-8333-333333333333", name: "Zulu" };
const ORDER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ORDER_D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const BY_LABEL = [ORDER_C, ORDER_A, ORDER_B];
const BY_OWN_ID = [ORDER_A, ORDER_B, ORDER_C];

async function addThreeCustomers(target: Target) {
  for (const customer of [mike, alpha, zulu]) await target.add({ ...customer, ownerId: admin.id });
}

async function addThreeOrders(store: OrderStore) {
  await store.add({ id: ORDER_A, note: "a", customerId: mike.id });
  await store.add({ id: ORDER_B, note: "b", customerId: zulu.id });
  await store.add({ id: ORDER_C, note: "c", customerId: alpha.id });
}

async function sorted(
  target: Pick<Target, "reference">,
  reader: SessionUser = admin,
  store: OrderStore = orders,
  sortDirection: "asc" | "desc" = "asc",
) {
  const query = { sort: "customerId", sortDirection };
  const { rows } = await store.as(reader).list(query, { referenceSort: target.reference });
  return rows.map(({ id }) => id);
}

describe("sort by the label", () => {
  beforeEach(() => addThreeCustomers(customers));

  test("orders in both directions and leaves no helper column in the rows", async () => {
    await addThreeOrders(orders);

    expect(await sorted(customers)).toEqual(BY_LABEL);
    expect(await sorted(customers, admin, orders, "desc")).toEqual(BY_LABEL.toReversed());

    const referenceSort = customers.reference;
    const { rows } = await orders.list({ sort: "customerId" }, { referenceSort });
    for (const row of rows) expect(row).not.toHaveProperty("__kumiko_sort_label");
  });

  test.each([
    ["last by default", orders, [ORDER_C, ORDER_A, ORDER_B, ORDER_D]],
    ["first with sortNulls", nullsFirstOrders, [ORDER_D, ORDER_C, ORDER_A, ORDER_B]],
  ] as const)("an order without a customer comes %s, across pages", async (_label, store, all) => {
    await addThreeOrders(store);
    await store.add({ id: ORDER_D, note: "none" });
    const query = { sort: "customerId", sortDirection: "asc", limit: 2, totalCount: true } as const;
    const pageAfter = (cursor?: string) =>
      store.list({ ...query, cursor }, { referenceSort: customers.reference });

    const page1 = await pageAfter();
    const page2 = await pageAfter(String(page1.nextCursor));

    expect([page1, page2].map(({ rows }) => rows.map(({ id }) => id))).toEqual([
      all.slice(0, 2),
      all.slice(2),
    ]);
    // The count binds only the WHERE params while ORDER BY adds its own, and Postgres rejects a
    // statement handed more parameters than it uses. A page behind a cursor counts what is left.
    expect([page1.total, page2.total]).toStrictEqual([4, 2]);
  });

  test.each([
    ["not marked sortable", { ...customers.reference, fields: [] }],
    ["of an unknown entity", { ...customers.reference, resolveEntity: () => undefined }],
  ])("a reference %s falls back to the order's own id", async (_label, reference) => {
    await addThreeOrders(orders);
    expect(await sorted({ reference })).toEqual(BY_OWN_ID);
  });
});

describe("sort by labels the reader may not see", () => {
  test("a customer of another tenant or a deleted one gives no label and comes last", async () => {
    await addThreeCustomers(ownedCustomers);
    const foreign = await ownedCustomers.add({ name: "AAA Foreign" }, otherAdmin);
    const deleted = await ownedCustomers.add({ name: "AAA Deleted" });
    await written(ownedCustomers.delete({ id: deleted }));
    await addThreeOrders(orders);
    const hidden = [
      await orders.add({ note: "d", customerId: foreign }),
      await orders.add({ note: "e", customerId: deleted }),
    ];

    const ids = await sorted(ownedCustomers);

    expect(ids.slice(0, 3)).toEqual(BY_LABEL);
    expect(ids.slice(3).sort()).toEqual(hidden.sort());
  });

  test("a customer the reader may not read comes last for them", async () => {
    await ownedCustomers.add({ ...mike, ownerId: admin.id });
    await ownedCustomers.add({ ...alpha, ownerId: user.id });
    await ownedCustomers.add({ ...zulu, ownerId: user.id });
    await addThreeOrders(orders);

    expect(await sorted(ownedCustomers, user)).toEqual([ORDER_C, ORDER_B, ORDER_A]);
    expect(await sorted(ownedCustomers)).toEqual(BY_LABEL);
  });
});

describe("neither found nor ordered by", () => {
  test.each([
    ["the column is not readable", restrictedOrders, customers, user],
    ["the label is not readable", orders, secretLabelCustomers, user],
    ["no read rule of the target names the role", orders, ownedCustomers, driver],
  ] as const)("when %s; an admin finds and orders", async (_label, store, target, reader) => {
    await addThreeCustomers(target);
    await addThreeOrders(store);

    expect(await search(target, "alpha", reader, store)).toEqual([]);
    expect(await sorted(target, reader, store)).toEqual(BY_OWN_ID);
    expect(await search(target, "alpha", admin, store)).toEqual([ORDER_C]);
    expect(await sorted(target, admin, store)).toEqual(BY_LABEL);
  });

  test("when a readGate of the target cannot be resolved; without the gate it is", async () => {
    await addThreeCustomers(gatedCustomers);
    await addThreeOrders(orders);

    expect(await search(gatedCustomers, "alpha")).toEqual([]);
    expect(await sorted(gatedCustomers)).toEqual(BY_OWN_ID);
    expect(await search(ungatedCustomers, "alpha")).toEqual([ORDER_C]);
    expect(await sorted(ungatedCustomers)).toEqual(BY_LABEL);
  });
});
