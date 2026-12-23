// A text search on an entity must also match its `searchable` reference fields by the target row's
// labelField, not just the raw FK column (a GUID never contains the search term a human types).
// Core cases: reference-only match, union with a native text match (no duplicates), cross-tenant
// target label match (must yield zero rows: the hard security constraint), and the >200-match cap
// (drop the reference clause, native search still applies).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { asRawClient } from "../../db/query.ts";
import { createEntity, createTextField, from, type SessionUser } from "../../engine/index.ts";
import { createInMemorySearchAdapter } from "../../search/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";
import { type BunTestDb, createTestDb } from "./query/bun-test-db.ts";

const requiredText = () =>
  createTextField({ required: true, personal: false, reason: "test_fixture" });
const searchableNote = () =>
  createTextField({ searchable: true, personal: false, reason: "test_fixture" });
const reference = (entity: string) => ({
  type: "reference" as const,
  entity,
  labelField: "name",
  searchable: true,
});

const customerEntity = createEntity({
  name: "refSearchCustomer",
  table: "read_ref_search_customers",
  softDelete: true,
  fields: { name: requiredText() },
});
const customerTable = buildEntityTable(customerEntity);

const orderEntity = createEntity({
  name: "refSearchOrder",
  table: "read_ref_search_orders",
  fields: { note: searchableNote(), customerId: reference("refSearchCustomer") },
});
const orderTable = buildEntityTable(orderEntity);

// A caller who cannot read `customerId` itself must not be able to infer its value by matching the
// target's label through the reference clause; the same probe surface applies to filter/sort.
const restrictedOrderEntity = createEntity({
  name: "refSearchRestrictedOrder",
  table: "read_ref_search_restricted_orders",
  fields: {
    note: searchableNote(),
    customerId: { ...reference("refSearchCustomer"), access: { read: { Admin: "all" } } },
  },
});
const restrictedOrderTable = buildEntityTable(restrictedOrderEntity);

// Minimal stand-in for the bundled `tenant` entity (table `read_tenants`): only `name` matters for
// the implicit tenantId->tenant.name row-meta reference (LIST_ROW_META_REFERENCES).
const tenantMetaEntity = createEntity({
  name: "tenant",
  table: "read_tenants",
  fields: { name: requiredText() },
});
const tenantMetaTable = buildEntityTable(tenantMetaEntity);

// PII target with a derived search index: ciphertext at rest, plaintext mirrored into the adapter.
// `ownerId` + `access.read` gives a real row-owned rule.
const piiCustomerEntity = createEntity({
  name: "refSearchPiiCustomer",
  table: "read_ref_search_pii_customers",
  softDelete: true,
  fields: {
    ownerId: requiredText(),
    name: createTextField({ required: true, personal: "self", find: "fuzzy" }),
  },
  access: {
    read: { Admin: "all", User: from("user:id", "ownerId") },
  },
});
const piiCustomerTable = buildEntityTable(piiCustomerEntity);

const piiOrderEntity = createEntity({
  name: "refSearchPiiOrder",
  table: "read_ref_search_pii_orders",
  fields: { note: searchableNote(), customerId: reference("refSearchPiiCustomer") },
});
const piiOrderTable = buildEntityTable(piiOrderEntity);

// Plaintext label (ILIKE path) on a target with row-owned read, and on a target whose label field
// itself has restricted read access.
const ownedPlainCustomerEntity = createEntity({
  name: "refSearchOwnedCustomer",
  table: "read_ref_search_owned_customers",
  fields: { ownerId: requiredText(), name: requiredText() },
  access: {
    read: { Admin: "all", User: from("user:id", "ownerId") },
  },
});
const ownedPlainCustomerTable = buildEntityTable(ownedPlainCustomerEntity);

const labelRestrictedCustomerEntity = createEntity({
  name: "refSearchLabelRestrictedCustomer",
  table: "read_ref_search_label_restricted_customers",
  fields: {
    name: createTextField({
      required: true,
      personal: false,
      reason: "test_fixture",
      access: { read: { Admin: "all" } },
    }),
  },
  access: {
    read: { Admin: "all", User: "all" },
  },
});
const labelRestrictedCustomerTable = buildEntityTable(labelRestrictedCustomerEntity);

function customerReference(
  targetEntityName: string,
  resolveEntity: (name: string) => EntityDefinition | undefined,
) {
  return {
    fields: [{ fieldName: "customerId", targetEntityName, labelField: "name" }],
    resolveEntity,
  };
}

const guardedTargets: Readonly<Record<string, EntityDefinition>> = {
  refSearchOwnedCustomer: ownedPlainCustomerEntity,
  refSearchLabelRestrictedCustomer: labelRestrictedCustomerEntity,
};
const guardedReferenceSearch = (target: string) =>
  customerReference(target, (name) => guardedTargets[name]);

const piiReferenceSearch = customerReference("refSearchPiiCustomer", (name) =>
  name === "refSearchPiiCustomer" ? piiCustomerEntity : undefined,
);

function resolveEntity(name: string): EntityDefinition | undefined {
  return name === "refSearchCustomer" ? customerEntity : undefined;
}

const referenceSearch = customerReference("refSearchCustomer", resolveEntity);

// Kept separate from `referenceSearch` so the other tests (which never resolve "tenant") never
// issue a query against `read_tenants`.
const referenceSearchWithTenant = customerReference("refSearchCustomer", (name) =>
  name === "tenant" ? tenantMetaEntity : resolveEntity(name),
);

let testDb: BunTestDb;
let tdbA: TenantDb;
let tdbB: TenantDb;
const admin = TestUsers.admin;
const otherTenantAdmin = TestUsers.otherTenant;
const orderExec = createEventStoreExecutor(orderTable, orderEntity, {
  entityName: "refSearchOrder",
});
const restrictedOrderExec = createEventStoreExecutor(restrictedOrderTable, restrictedOrderEntity, {
  entityName: "refSearchRestrictedOrder",
});
const piiOrderExec = createEventStoreExecutor(piiOrderTable, piiOrderEntity, {
  entityName: "refSearchPiiOrder",
});

beforeAll(async () => {
  await ensureTemporalPolyfill();
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, customerEntity, "refSearchCustomer");
  await unsafeCreateEntityTable(testDb.db, orderEntity, "refSearchOrder");
  await unsafeCreateEntityTable(testDb.db, restrictedOrderEntity, "refSearchRestrictedOrder");
  await unsafeCreateEntityTable(testDb.db, piiCustomerEntity, "refSearchPiiCustomer");
  await unsafeCreateEntityTable(testDb.db, piiOrderEntity, "refSearchPiiOrder");
  await unsafeCreateEntityTable(testDb.db, ownedPlainCustomerEntity, "refSearchOwnedCustomer");
  await unsafeCreateEntityTable(
    testDb.db,
    labelRestrictedCustomerEntity,
    "refSearchLabelRestrictedCustomer",
  );
  await unsafeCreateEntityTable(testDb.db, tenantMetaEntity, "tenant");
  tdbA = createTenantDb({ db: testDb.db, tenantId: admin.tenantId });
  tdbB = createTenantDb({ db: testDb.db, tenantId: otherTenantAdmin.tenantId });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(
      "TRUNCATE kumiko_events, read_ref_search_customers, read_ref_search_orders, " +
        "read_ref_search_restricted_orders, read_ref_search_pii_customers, " +
        "read_ref_search_pii_orders, read_ref_search_owned_customers, " +
        "read_ref_search_label_restricted_customers, read_tenants RESTART IDENTITY CASCADE",
    ),
  );
});

type FixtureRow = { id?: string } & Record<string, unknown>;

// Rows land in admin's tenant unless the row names another one.
async function seedMany(table: Parameters<typeof seedRows>[1], rows: readonly FixtureRow[]) {
  const planted = rows.map((row) => ({
    id: crypto.randomUUID() as string,
    tenantId: admin.tenantId,
    ...row,
  }));
  await seedRows(testDb.db, table, planted, {
    projectionOnly: "fixture plants a projection row without its event",
  });
  return planted.map((row) => row.id);
}

async function seedOne(table: Parameters<typeof seedRows>[1], row: FixtureRow): Promise<string> {
  const [id] = await seedMany(table, [row]);
  return id!;
}

type SearchAdapter = ReturnType<typeof createInMemorySearchAdapter>;

async function searchIndex(searchableFields: string[], tenantId = admin.tenantId) {
  const adapter = createInMemorySearchAdapter();
  await adapter.configure(tenantId, { searchableFields });
  return adapter;
}

async function indexDoc(
  adapter: SearchAdapter,
  entityType: string,
  entityId: string,
  fields: Record<string, string>,
  tenantId = admin.tenantId,
) {
  await adapter.index(tenantId, { entityType, entityId, weight: 1, fields });
}

const using = (searchAdapter: SearchAdapter, search = referenceSearch) => ({
  searchAdapter,
  referenceSearch: search,
});

const idsOf = (res: { rows: ReadonlyArray<Record<string, unknown>> }) =>
  res.rows.map((r) => r["id"]);

// 201 matching targets (one above the cap), an order pointing at one of them without the keyword
// and one whose own note carries it.
async function seedAboveCap(
  customers: Parameters<typeof seedRows>[1],
  orders: Parameters<typeof seedRows>[1],
  extra: Record<string, unknown>,
  label: string,
) {
  const rows = Array.from({ length: 201 }, (_, i) => ({ ...extra, name: `${label} ${i}` }));
  const ids = await seedMany(customers, rows);
  const addOrder = async (note: string, index: number) => ({
    id: await seedOne(orders, { note, customerId: ids[index] }),
    note,
  });
  const refOnly = await addOrder("no keyword here", 5);
  const textMatch = await addOrder("foo appears right here", 10);
  return { customers: ids.map((id, i) => ({ id, name: `${label} ${i}` })), refOnly, textMatch };
}

describe("event-store-executor.list — searchable reference fields", () => {
  test("matches via the reference column's label with no text-field match", async () => {
    const acme = await seedOne(customerTable, { name: "Acme Corp" });
    const note = "totally unrelated note";
    const order = await seedOne(orderTable, { note, customerId: acme });
    const adapter = await searchIndex(["note"]);
    await indexDoc(adapter, "refSearchOrder", order, { note });

    const res = await orderExec.list({ search: "acme" }, admin, tdbA, using(adapter));

    expect(idsOf(res)).toEqual([order]);
  });

  test("unions a native text-field match with a reference-label match, no duplicates", async () => {
    const acme = await seedOne(customerTable, { name: "Acme Corp" });
    const other = await seedOne(customerTable, { name: "Some Other Customer" });
    const adapter = await searchIndex(["note"]);
    const addOrder = async (note: string, customerId: string) => {
      const id = await seedOne(orderTable, { note, customerId });
      await indexDoc(adapter, "refSearchOrder", id, { note });
      return id;
    };
    const textMatch = await addOrder("great acme deal closed", other);
    const refMatch = await addOrder("nothing special here", acme);
    await addOrder("nothing special here either", other);

    const res = await orderExec.list({ search: "acme" }, admin, tdbA, using(adapter));

    const ids = idsOf(res);
    expect(ids.sort()).toEqual([textMatch, refMatch].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("a label match on a soft-deleted target never surfaces a row", async () => {
    const deleted = await seedOne(customerTable, { name: "Deleted Co", isDeleted: true });
    const order = await seedOne(orderTable, { note: "unrelated", customerId: deleted });
    const adapter = await searchIndex(["note"]);
    await indexDoc(adapter, "refSearchOrder", order, { note: "unrelated" });

    const res = await orderExec.list({ search: "deleted co" }, admin, tdbA, using(adapter));

    expect(res.rows).toHaveLength(0);
  });

  test("a target label match in a foreign tenant never surfaces a row (mandatory)", async () => {
    const confidential = await seedOne(customerTable, { name: "Confidential Co" });
    // No FK constraint: a tenant-B row can point at a tenant-A id. An unscoped target lookup would
    // surface this order and leak that "Confidential Co" exists in another tenant.
    const tenantId = otherTenantAdmin.tenantId;
    const order = await seedOne(orderTable, {
      tenantId,
      note: "unrelated",
      customerId: confidential,
    });
    const adapter = await searchIndex(["note"], tenantId);
    await indexDoc(adapter, "refSearchOrder", order, { note: "unrelated" }, tenantId);

    const res = await orderExec.list(
      { search: "confidential" },
      otherTenantAdmin,
      tdbB,
      using(adapter),
    );

    expect(res.rows).toHaveLength(0);
  });

  test("totalCount with a reference hit excludes search ids that fall out of tenant scope", async () => {
    const acme = await seedOne(customerTable, { name: "Acme Corp" });
    const refMatch = await seedOne(orderTable, {
      note: "nothing special here",
      customerId: acme,
    });
    // In tenant A's search index, but the row lives in tenant B: the tenant filter removes it.
    const foreignOrder = await seedOne(orderTable, {
      tenantId: otherTenantAdmin.tenantId,
      note: "acme foreign deal",
    });
    const adapter = await searchIndex(["note"]);
    await indexDoc(adapter, "refSearchOrder", foreignOrder, { note: "acme foreign deal" });

    const res = await orderExec.list(
      { search: "acme", totalCount: true },
      admin,
      tdbA,
      using(adapter),
    );

    expect(idsOf(res)).toEqual([refMatch]);
    expect(res.total).toBe(res.rows.length);
  });

  test("drops the reference clause above 200 target matches — native search still applies", async () => {
    const { refOnly, textMatch } = await seedAboveCap(
      customerTable,
      orderTable,
      {},
      "Foo Customer",
    );
    const adapter = await searchIndex(["note"]);
    for (const { id, note } of [refOnly, textMatch]) {
      await indexDoc(adapter, "refSearchOrder", id, { note });
    }

    const res = await orderExec.list({ search: "foo" }, admin, tdbA, using(adapter));

    expect(idsOf(res)).toEqual([textMatch.id]);
  });

  test("a caller without read access to the reference column gets no reference-match hit", async () => {
    const acme = await seedOne(customerTable, { name: "Acme Corp" });
    const order = await seedOne(restrictedOrderTable, {
      note: "totally unrelated note",
      customerId: acme,
    });
    const adapter = await searchIndex(["note"]);
    const searchAs = (user: SessionUser) =>
      restrictedOrderExec.list({ search: "acme" }, user, tdbA, using(adapter));

    expect((await searchAs(TestUsers.user)).rows).toHaveLength(0);
    expect(idsOf(await searchAs(admin))).toEqual([order]);
  });

  test("matches via the implicit tenantId->tenant.name row-meta reference in a system-scoped cross-tenant search", async () => {
    const seedTenant = (tenantId: string, name: string) =>
      seedOne(tenantMetaTable, { id: tenantId, tenantId, name });
    const acmeTenant = await seedTenant(admin.tenantId, "Acme Tenant");
    await seedTenant(otherTenantAdmin.tenantId, "Globex Tenant");
    const customerId = await seedOne(customerTable, { name: "Some Customer" });
    const tenantAOrder = await seedOne(orderTable, { note: "nothing relevant here", customerId });
    await seedOne(orderTable, {
      tenantId: otherTenantAdmin.tenantId,
      note: "also nothing relevant",
      customerId,
    });
    const adapter = await searchIndex(["note"], TestUsers.systemAdmin.tenantId);
    const systemDb = createTenantDb({
      db: testDb.db,
      tenantId: TestUsers.systemAdmin.tenantId,
      mode: "system",
      reason: "test reads system-tenant reference rows through the executor",
    });

    const res = await orderExec.list(
      { search: "acme" },
      TestUsers.systemAdmin,
      systemDb,
      using(adapter, referenceSearchWithTenant),
    );

    expect(idsOf(res)).toEqual([tenantAOrder]);
    // sanity: the match is scoped to the matching tenant, not "everything"
    expect(acmeTenant).toBe(admin.tenantId);
  });

  test("tenant-mode search never issues the tenantId row-meta lookup (gate)", async () => {
    await seedOne(tenantMetaTable, { id: admin.tenantId, name: "Acme Tenant" });
    await seedOne(orderTable, { note: "nothing relevant" });
    const adapter = await searchIndex(["note"]);

    // Without its lookup target the gated query would throw ("relation does not exist"), so this
    // proves the query is absent, not just that the result looks equal.
    await asRawClient(testDb.db).unsafe('DROP TABLE "read_tenants"');
    try {
      const res = await orderExec.list(
        { search: "acme" },
        admin,
        tdbA,
        using(adapter, referenceSearchWithTenant),
      );
      expect(res.rows).toHaveLength(0);
    } finally {
      await unsafeCreateEntityTable(testDb.db, ownedPlainCustomerEntity, "refSearchOwnedCustomer");
      await unsafeCreateEntityTable(
        testDb.db,
        labelRestrictedCustomerEntity,
        "refSearchLabelRestrictedCustomer",
      );
      await unsafeCreateEntityTable(testDb.db, tenantMetaEntity, "tenant");
    }
  });
});

describe("event-store-executor.list — searchable reference to an encrypted/PII labelField via the search index", () => {
  const seedContact = (name: string, owner = admin) =>
    seedOne(piiCustomerTable, { tenantId: owner.tenantId, ownerId: owner.id, name });
  const indexContact = (
    adapter: SearchAdapter,
    id: string,
    name: string,
    tenantId = admin.tenantId,
  ) => indexDoc(adapter, "refSearchPiiCustomer", id, { name }, tenantId);
  const searchPii = (search: string, adapter: SearchAdapter, user: SessionUser = admin) =>
    piiOrderExec.list({ search }, user, tdbA, using(adapter, piiReferenceSearch));

  // Two equally labelled contacts, one owned by TestUsers.user and one by admin, each with an order.
  async function seedSharedLabel(adapter: SearchAdapter) {
    const orderFor = async (ownerId: string, note: string) => {
      const customerId = await seedOne(piiCustomerTable, { ownerId, name: "Shared Label" });
      await indexContact(adapter, customerId, "Shared Label");
      return seedOne(piiOrderTable, { note, customerId });
    };
    return {
      ownOrder: await orderFor(TestUsers.user.id, "n1"),
      otherOrder: await orderFor(admin.id, "n2"),
    };
  }

  test('matches via the target\'s derived search index when the labelField is PII (find: "fuzzy")', async () => {
    const contact = await seedContact("Confidential Contact");
    const order = await seedOne(piiOrderTable, { note: "totally unrelated", customerId: contact });
    // Meilisearch parity: one shared index per tenant (`_type` is only a filter), so
    // `searchableFields` lists every entity's searchable field.
    const adapter = await searchIndex(["note", "name"]);
    // The plaintext label lives in the search adapter, never an ILIKE scan of the encrypted column.
    await indexContact(adapter, contact, "Confidential Contact");

    expect(idsOf(await searchPii("confidential", adapter))).toEqual([order]);
  });

  test("drops the reference clause above 200 search-index matches — native search still applies", async () => {
    const { customers, refOnly, textMatch } = await seedAboveCap(
      piiCustomerTable,
      piiOrderTable,
      { ownerId: admin.id },
      "Foo Contact",
    );
    const adapter = await searchIndex(["note", "name"]);
    for (const { id, name } of customers) await indexContact(adapter, id, name);
    for (const { id, note } of [refOnly, textMatch]) {
      await indexDoc(adapter, "refSearchPiiOrder", id, { note });
    }

    expect(idsOf(await searchPii("foo", adapter))).toEqual([textMatch.id]);
  });

  test("a target label match in a foreign tenant's search index never surfaces a row (mandatory)", async () => {
    const contact = await seedContact("Foreign Contact", otherTenantAdmin);
    await seedOne(piiOrderTable, {
      tenantId: otherTenantAdmin.tenantId,
      note: "unrelated",
      customerId: contact,
    });
    const adapter = await searchIndex(["note"]);
    // Indexed only under the OTHER tenant's index: admin's search must never see it.
    await indexContact(adapter, contact, "Foreign Contact", otherTenantAdmin.tenantId);

    expect((await searchPii("foreign", adapter)).rows).toHaveLength(0);
  });

  test("a stale index document naming a foreign-tenant row never becomes a match, even for a full-access reader", async () => {
    const contact = await seedContact("Stale Contact", otherTenantAdmin);
    // No FK constraint, so an own-tenant order can point at the foreign row.
    const order = await seedOne(piiOrderTable, { note: "unrelated", customerId: contact });
    const adapter = await searchIndex(["note", "name"]);
    await indexContact(adapter, contact, "Stale Contact");

    // Admin reads the target with `"all"`, so ownership alone adds no tenant predicate.
    const res = await searchPii("stale", adapter);

    expect(idsOf(res)).not.toContain(order);
    expect(res.rows).toHaveLength(0);
  });

  test("a soft-deleted target whose document is still indexed no longer matches", async () => {
    const contact = await seedOne(piiCustomerTable, {
      ownerId: admin.id,
      name: "Removed Contact",
      isDeleted: true,
    });
    await seedOne(piiOrderTable, { note: "unrelated", customerId: contact });
    const adapter = await searchIndex(["note", "name"]);
    await indexContact(adapter, contact, "Removed Contact");

    expect((await searchPii("removed", adapter)).rows).toHaveLength(0);
  });

  test("row-level ownership on the target entity intersects the search-index candidates, same as the target's own list would", async () => {
    const adapter = await searchIndex(["note", "name"]);
    const { ownOrder, otherOrder } = await seedSharedLabel(adapter);

    // The index has no ownership awareness: only the order pointing at TestUsers.user's own
    // customer may surface.
    const res = await searchPii("shared", adapter, TestUsers.user);

    expect(idsOf(res)).toEqual([ownOrder]);
    expect(idsOf(res)).not.toContain(otherOrder);
  });

  test("totalCount with a reference hit and a native hit counts exactly the rows the ownership filter lets through", async () => {
    const adapter = await searchIndex(["note", "name"]);
    const { ownOrder, otherOrder } = await seedSharedLabel(adapter);
    const nativeOrder = await seedOne(piiOrderTable, { note: "shared note", customerId: null });
    await indexDoc(adapter, "refSearchPiiOrder", nativeOrder, { note: "shared note" });

    const res = await piiOrderExec.list(
      { search: "shared", totalCount: true },
      TestUsers.user,
      tdbA,
      using(adapter, piiReferenceSearch),
    );

    const ids = idsOf(res);
    expect(ids.sort()).toEqual([ownOrder, nativeOrder].sort());
    expect(ids).not.toContain(otherOrder);
    expect(res.total).toBe(res.rows.length);
  });

  test("a role with no read grant on the target entity gets no reference-match hit at all", async () => {
    const contact = await seedContact("Driver Blind Spot");
    await seedOne(piiOrderTable, { note: "unrelated", customerId: contact });
    const adapter = await searchIndex(["note", "name"]);
    await indexContact(adapter, contact, "Driver Blind Spot");

    // "Driver" has no rule on piiCustomerEntity.access.read, so the ownership clause is "empty".
    expect((await searchPii("driver", adapter, TestUsers.driver)).rows).toHaveLength(0);
  });
});

describe("event-store-executor.list — plaintext reference label respects target read access", () => {
  const seedOrderFor = (customerId: string) =>
    seedOne(orderTable, { note: "unrelated", customerId });
  const searchGuarded = async (search: string, user: SessionUser, target: string) =>
    orderExec.list(
      { search },
      user,
      tdbA,
      using(await searchIndex(["note"]), guardedReferenceSearch(target)),
    );
  const seedOwned = (ownerId: string, name: string) =>
    seedOne(ownedPlainCustomerTable, { ownerId, name });

  test("row-level ownership on the target filters the ILIKE label match", async () => {
    const ownRow = await seedOwned(TestUsers.user.id, "Shared Label");
    const otherRow = await seedOwned(admin.id, "Shared Label");
    const ownOrderId = await seedOrderFor(ownRow);
    await seedOrderFor(otherRow);

    const res = await searchGuarded("shared", TestUsers.user, "refSearchOwnedCustomer");

    expect(idsOf(res)).toEqual([ownOrderId]);
  });

  test("a role without any read grant on the target gets no ILIKE label match", async () => {
    await seedOrderFor(await seedOwned(admin.id, "Driver Spot"));

    const res = await searchGuarded("driver", TestUsers.driver, "refSearchOwnedCustomer");

    expect(res.rows).toHaveLength(0);
  });

  test("a label field with restricted read access is not searchable through the reference", async () => {
    const row = await seedOne(labelRestrictedCustomerTable, { name: "Confidential Name" });
    const orderId = await seedOrderFor(row);
    const searchAs = (user: SessionUser) =>
      searchGuarded("confidential", user, "refSearchLabelRestrictedCustomer");

    expect((await searchAs(TestUsers.user)).rows).toHaveLength(0);
    expect(idsOf(await searchAs(admin))).toEqual([orderId]);
  });
});
