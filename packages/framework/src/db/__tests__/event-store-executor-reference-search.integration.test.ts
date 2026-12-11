// A text search on an entity must also match its `searchable`
// reference fields by the target row's labelField, not just the raw FK
// column (a GUID never contains the search term a human types). Covers the
// four required cases: reference-only match, union with a native text match
// (no duplicates), cross-tenant target label match (must yield zero rows —
// the hard security constraint), and the >200-match cap (drop the reference
// clause, native search still applies).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { asRawClient } from "../../db/query.ts";
import { createEntity, createTextField, from } from "../../engine/index.ts";
import { createInMemorySearchAdapter } from "../../search/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { createEventStoreExecutor } from "../event-store-executor.ts";
import { withEsMaintenance } from "../queries/es-maintenance.ts";
import { buildEntityTable } from "../table-builder.ts";
import { createTenantDb, type TenantDb } from "../tenant-db.ts";
import { type BunTestDb, createTestDb } from "./query/bun-test-db.ts";

const customerEntity = createEntity({
  name: "refSearchCustomer",
  table: "read_ref_search_customers",
  softDelete: true,
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
});
const customerTable = buildEntityTable(customerEntity);

const orderEntity = createEntity({
  name: "refSearchOrder",
  table: "read_ref_search_orders",
  fields: {
    note: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
    customerId: {
      type: "reference",
      entity: "refSearchCustomer",
      labelField: "name",
      searchable: true,
    },
  },
});
const orderTable = buildEntityTable(orderEntity);

// A caller who cannot read `customerId` itself must not be able to infer its
// value by matching the target's label through the reference clause — the
// same probe surface applies to filter/sort.
const restrictedOrderEntity = createEntity({
  name: "refSearchRestrictedOrder",
  table: "read_ref_search_restricted_orders",
  fields: {
    note: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
    customerId: {
      type: "reference",
      entity: "refSearchCustomer",
      labelField: "name",
      searchable: true,
      access: { read: { Admin: "all" } },
    },
  },
});
const restrictedOrderTable = buildEntityTable(restrictedOrderEntity);

// Minimal stand-in for the real bundled `tenant` entity (table `read_tenants`)
// — mirrors the pattern in entity-table-from-registry.test.ts. Only `name`
// matters here: the implicit tenantId->tenant.name row-meta reference
// (LIST_ROW_META_REFERENCES) is what's under test, not tenant's full schema.
const tenantMetaEntity = createEntity({
  name: "tenant",
  table: "read_tenants",
  fields: { name: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const tenantMetaTable = buildEntityTable(tenantMetaEntity);

// PII target with a derived search index — ciphertext at rest, plaintext
// mirrored into the adapter; `ownerId` + `access.read` gives a real row-owned rule.
const piiCustomerEntity = createEntity({
  name: "refSearchPiiCustomer",
  table: "read_ref_search_pii_customers",
  fields: {
    ownerId: createTextField({ personal: false, reason: "test_fixture", required: true }),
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
  fields: {
    note: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
    customerId: {
      type: "reference",
      entity: "refSearchPiiCustomer",
      labelField: "name",
      searchable: true,
    },
  },
});
const piiOrderTable = buildEntityTable(piiOrderEntity);

// Plaintext label (ILIKE path) on a target with row-owned read, and on a
// target whose label field itself has restricted read access.
const ownedPlainCustomerEntity = createEntity({
  name: "refSearchOwnedCustomer",
  table: "read_ref_search_owned_customers",
  fields: {
    ownerId: createTextField({ personal: false, reason: "test_fixture", required: true }),
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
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

const guardedTargets: Readonly<Record<string, EntityDefinition>> = {
  refSearchOwnedCustomer: ownedPlainCustomerEntity,
  refSearchLabelRestrictedCustomer: labelRestrictedCustomerEntity,
};

function guardedReferenceSearch(targetEntityName: string) {
  return {
    fields: [{ fieldName: "customerId", targetEntityName, labelField: "name" }],
    resolveEntity: (name: string) => guardedTargets[name],
  };
}

function resolvePiiEntity(name: string): EntityDefinition | undefined {
  return name === "refSearchPiiCustomer" ? piiCustomerEntity : undefined;
}

const piiReferenceSearch = {
  fields: [
    { fieldName: "customerId", targetEntityName: "refSearchPiiCustomer", labelField: "name" },
  ],
  resolveEntity: resolvePiiEntity,
};

function resolveEntity(name: string): EntityDefinition | undefined {
  return name === "refSearchCustomer" ? customerEntity : undefined;
}

const referenceSearch = {
  fields: [{ fieldName: "customerId", targetEntityName: "refSearchCustomer", labelField: "name" }],
  resolveEntity,
};

const restrictedReferenceSearch = {
  fields: referenceSearch.fields,
  resolveEntity,
};

// Same fields as `referenceSearch`, but resolves "tenant" too — kept separate
// from the module-default `referenceSearch` so the other tests (whose
// resolveEntity never resolves "tenant") never issue a query against
// `read_tenants`.
const referenceSearchWithTenant = {
  fields: referenceSearch.fields,
  resolveEntity: (name: string) => (name === "tenant" ? tenantMetaEntity : resolveEntity(name)),
};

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

describe("event-store-executor.list — searchable reference fields", () => {
  test("matches via the reference column's label with no text-field match", async () => {
    const [acme] = await seedRows(
      testDb.db,
      customerTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Acme Corp" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [order] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "totally unrelated note",
          customerId: (acme as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    await searchAdapter.index(admin.tenantId, {
      entityType: "refSearchOrder",
      entityId: (order as { id: string }).id,
      weight: 1,
      fields: { note: "totally unrelated note" },
    });

    const res = await orderExec.list({ search: "acme" }, admin, tdbA, {
      searchAdapter,
      referenceSearch,
    });
    expect(res.rows.map((r) => r["id"])).toEqual([(order as { id: string }).id]);
  });

  test("unions a native text-field match with a reference-label match, no duplicates", async () => {
    const [acme, other] = await seedRows(
      testDb.db,
      customerTable,
      [
        { id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Acme Corp" },
        { id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Some Other Customer" },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [textMatchOrder, refMatchOrder, decoyOrder] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "great acme deal closed",
          customerId: (other as { id: string }).id,
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "nothing special here",
          customerId: (acme as { id: string }).id,
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "nothing special here either",
          customerId: (other as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    for (const o of [textMatchOrder, refMatchOrder, decoyOrder]) {
      const row = o as { id: string; note: string };
      await searchAdapter.index(admin.tenantId, {
        entityType: "refSearchOrder",
        entityId: row.id,
        weight: 1,
        fields: { note: row.note },
      });
    }

    const res = await orderExec.list({ search: "acme" }, admin, tdbA, {
      searchAdapter,
      referenceSearch,
    });
    const ids = res.rows.map((r) => r["id"]);
    expect(ids.sort()).toEqual(
      [(textMatchOrder as { id: string }).id, (refMatchOrder as { id: string }).id].sort(),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("a label match on a soft-deleted target never surfaces a row", async () => {
    const [deleted] = await seedRows(
      testDb.db,
      customerTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Deleted Co", isDeleted: true }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [order] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "unrelated",
          customerId: (deleted as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    await searchAdapter.index(admin.tenantId, {
      entityType: "refSearchOrder",
      entityId: (order as { id: string }).id,
      weight: 1,
      fields: { note: "unrelated" },
    });

    const res = await orderExec.list({ search: "deleted co" }, admin, tdbA, {
      searchAdapter,
      referenceSearch,
    });
    expect(res.rows).toHaveLength(0);
  });

  test("a target label match in a foreign tenant never surfaces a row (mandatory)", async () => {
    const [confidential] = await seedRows(
      testDb.db,
      customerTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Confidential Co" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    // Reference UUIDs are freely settable (no FK constraint) — a tenant-B
    // row can point at a tenant-A id. If the target lookup weren't
    // tenant-scoped, this order would surface and leak that a
    // "Confidential Co" row exists in another tenant.
    const [order] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: otherTenantAdmin.tenantId,
          note: "unrelated",
          customerId: (confidential as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(otherTenantAdmin.tenantId, { searchableFields: ["note"] });
    await searchAdapter.index(otherTenantAdmin.tenantId, {
      entityType: "refSearchOrder",
      entityId: (order as { id: string }).id,
      weight: 1,
      fields: { note: "unrelated" },
    });

    const res = await orderExec.list({ search: "confidential" }, otherTenantAdmin, tdbB, {
      searchAdapter,
      referenceSearch,
    });
    expect(res.rows).toHaveLength(0);
  });

  test("totalCount with a reference hit excludes search ids that fall out of tenant scope", async () => {
    const [acme] = await seedRows(
      testDb.db,
      customerTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Acme Corp" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [refMatchOrder] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "nothing special here",
          customerId: (acme as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    // Native-search hit that the tenant filter removes afterwards: the id is
    // in tenant A's search index but the row lives in tenant B.
    const [foreignOrder] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: otherTenantAdmin.tenantId,
          note: "acme foreign deal",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    await searchAdapter.index(admin.tenantId, {
      entityType: "refSearchOrder",
      entityId: (foreignOrder as { id: string }).id,
      weight: 1,
      fields: { note: "acme foreign deal" },
    });

    const res = await orderExec.list({ search: "acme", totalCount: true }, admin, tdbA, {
      searchAdapter,
      referenceSearch,
    });
    expect(res.rows.map((r) => r["id"])).toEqual([(refMatchOrder as { id: string }).id]);
    expect(res.total).toBe(res.rows.length);
  });

  test("drops the reference clause above 200 target matches — native search still applies", async () => {
    const fooCustomers = Array.from({ length: 201 }, (_, i) => ({
      id: crypto.randomUUID(),
      tenantId: admin.tenantId,
      name: `Foo Customer ${i}`,
    }));
    await seedRows(testDb.db, customerTable, fooCustomers, {
      projectionOnly: "fixture plants a projection row without its event",
    });

    const [refOnlyOrder, textMatchOrder] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "no keyword here",
          customerId: fooCustomers[5]?.id,
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "foo appears right here",
          customerId: fooCustomers[10]?.id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    for (const o of [refOnlyOrder, textMatchOrder]) {
      const row = o as { id: string; note: string };
      await searchAdapter.index(admin.tenantId, {
        entityType: "refSearchOrder",
        entityId: row.id,
        weight: 1,
        fields: { note: row.note },
      });
    }

    const res = await orderExec.list({ search: "foo" }, admin, tdbA, {
      searchAdapter,
      referenceSearch,
    });
    expect(res.rows.map((r) => r["id"])).toEqual([(textMatchOrder as { id: string }).id]);
  });

  test("a caller without read access to the reference column gets no reference-match hit", async () => {
    const [acme] = await seedRows(
      testDb.db,
      customerTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Acme Corp" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [order] = await seedRows(
      testDb.db,
      restrictedOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "totally unrelated note",
          customerId: (acme as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });

    const asUser = await restrictedOrderExec.list({ search: "acme" }, TestUsers.user, tdbA, {
      searchAdapter,
      referenceSearch: restrictedReferenceSearch,
    });
    expect(asUser.rows).toHaveLength(0);

    const asAdmin = await restrictedOrderExec.list({ search: "acme" }, admin, tdbA, {
      searchAdapter,
      referenceSearch: restrictedReferenceSearch,
    });
    expect(asAdmin.rows.map((r) => r["id"])).toEqual([(order as { id: string }).id]);
  });

  test("matches via the implicit tenantId->tenant.name row-meta reference in a system-scoped cross-tenant search", async () => {
    const [acmeTenant] = await seedRows(
      testDb.db,
      tenantMetaTable,
      [{ id: admin.tenantId, tenantId: admin.tenantId, name: "Acme Tenant" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    await seedRows(
      testDb.db,
      tenantMetaTable,
      [
        {
          id: otherTenantAdmin.tenantId,
          tenantId: otherTenantAdmin.tenantId,
          name: "Globex Tenant",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [someCustomer] = await seedRows(
      testDb.db,
      customerTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Some Customer" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const [tenantAOrder] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "nothing relevant here",
          customerId: (someCustomer as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: otherTenantAdmin.tenantId,
          note: "also nothing relevant",
          customerId: (someCustomer as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(TestUsers.systemAdmin.tenantId, { searchableFields: ["note"] });

    const systemDb = createTenantDb({
      db: testDb.db,
      tenantId: TestUsers.systemAdmin.tenantId,
      mode: "system",
      reason: "test reads system-tenant reference rows through the executor",
    });
    const res = await orderExec.list({ search: "acme" }, TestUsers.systemAdmin, systemDb, {
      searchAdapter,
      referenceSearch: referenceSearchWithTenant,
    });

    expect(res.rows.map((r) => r["id"])).toEqual([(tenantAOrder as { id: string }).id]);
    // sanity: the match is scoped to the matching tenant, not "everything"
    expect((acmeTenant as { id: string }).id).toBe(admin.tenantId);
  });

  test("tenant-mode search never issues the tenantId row-meta lookup (gate)", async () => {
    await seedRows(
      testDb.db,
      tenantMetaTable,
      [{ id: admin.tenantId, tenantId: admin.tenantId, name: "Acme Tenant" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    await seedRows(
      testDb.db,
      orderTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, note: "nothing relevant" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });

    // Drop the lookup target so the gated query would throw ("relation does
    // not exist") if it were still issued — proves absence of the query, not
    // just an equal-looking result.
    await asRawClient(testDb.db).unsafe('DROP TABLE "read_tenants"');
    try {
      const res = await orderExec.list({ search: "acme" }, admin, tdbA, {
        searchAdapter,
        referenceSearch: referenceSearchWithTenant,
      });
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
  test('matches via the target\'s derived search index when the labelField is PII (find: "fuzzy")', async () => {
    const [contact] = await seedRows(
      testDb.db,
      piiCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: admin.id,
          name: "Confidential Contact",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [order] = await seedRows(
      testDb.db,
      piiOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "totally unrelated",
          customerId: (contact as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    // One shared per-tenant index across every entity type (real Meilisearch
    // adapter parity: one index per tenant, `_type` is only a filter
    // attribute) — `searchableFields` must list every entity's own
    // searchable field, not just this test's own entity's.
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note", "name"] });
    // Plaintext label lives in the search adapter under the target's own
    // type — never a raw ILIKE scan of the (encrypted-at-rest) column.
    await searchAdapter.index(admin.tenantId, {
      entityType: "refSearchPiiCustomer",
      entityId: (contact as { id: string }).id,
      weight: 1,
      fields: { name: "Confidential Contact" },
    });

    const res = await piiOrderExec.list({ search: "confidential" }, admin, tdbA, {
      searchAdapter,
      referenceSearch: piiReferenceSearch,
    });
    expect(res.rows.map((r) => r["id"])).toEqual([(order as { id: string }).id]);
  });

  test("drops the reference clause above 200 search-index matches — native search still applies", async () => {
    const fooCustomers = Array.from({ length: 201 }, (_, i) => ({
      id: crypto.randomUUID(),
      tenantId: admin.tenantId,
      ownerId: admin.id,
      name: `Foo Contact ${i}`,
    }));
    await seedRows(testDb.db, piiCustomerTable, fooCustomers, {
      projectionOnly: "fixture plants a projection row without its event",
    });

    const [refOnlyOrder, textMatchOrder] = await seedRows(
      testDb.db,
      piiOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "no keyword here",
          customerId: fooCustomers[5]?.id,
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "foo appears right here",
          customerId: fooCustomers[10]?.id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note", "name"] });
    for (const c of fooCustomers) {
      await searchAdapter.index(admin.tenantId, {
        entityType: "refSearchPiiCustomer",
        entityId: c.id,
        weight: 1,
        fields: { name: c.name },
      });
    }
    for (const o of [refOnlyOrder, textMatchOrder]) {
      const row = o as { id: string; note: string };
      await searchAdapter.index(admin.tenantId, {
        entityType: "refSearchPiiOrder",
        entityId: row.id,
        weight: 1,
        fields: { note: row.note },
      });
    }

    const res = await piiOrderExec.list({ search: "foo" }, admin, tdbA, {
      searchAdapter,
      referenceSearch: piiReferenceSearch,
    });
    expect(res.rows.map((r) => r["id"])).toEqual([(textMatchOrder as { id: string }).id]);
  });

  test("a target label match in a foreign tenant's search index never surfaces a row (mandatory)", async () => {
    const [contact] = await seedRows(
      testDb.db,
      piiCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: otherTenantAdmin.tenantId,
          ownerId: otherTenantAdmin.id,
          name: "Foreign Contact",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    await seedRows(
      testDb.db,
      piiOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: otherTenantAdmin.tenantId,
          note: "unrelated",
          customerId: (contact as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    // Indexed only under the OTHER tenant's search index — admin's own
    // search must never see it, regardless of the FK row's actual tenantId.
    await searchAdapter.index(otherTenantAdmin.tenantId, {
      entityType: "refSearchPiiCustomer",
      entityId: (contact as { id: string }).id,
      weight: 1,
      fields: { name: "Foreign Contact" },
    });

    const res = await piiOrderExec.list({ search: "foreign" }, admin, tdbA, {
      searchAdapter,
      referenceSearch: piiReferenceSearch,
    });
    expect(res.rows).toHaveLength(0);
  });

  test("a stale index document naming a foreign-tenant row never becomes a match, even for a full-access reader", async () => {
    const [contact] = await seedRows(
      testDb.db,
      piiCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: otherTenantAdmin.tenantId,
          ownerId: otherTenantAdmin.id,
          name: "Stale Contact",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    // Reference UUIDs carry no FK constraint, so an own-tenant order can point at the foreign row.
    const [order] = await seedRows(
      testDb.db,
      piiOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "unrelated",
          customerId: (contact as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note", "name"] });
    await searchAdapter.index(admin.tenantId, {
      entityType: "refSearchPiiCustomer",
      entityId: (contact as { id: string }).id,
      weight: 1,
      fields: { name: "Stale Contact" },
    });

    // Admin reads the target with `"all"`, so ownership alone adds no tenant predicate.
    const res = await piiOrderExec.list({ search: "stale" }, admin, tdbA, {
      searchAdapter,
      referenceSearch: piiReferenceSearch,
    });
    expect(res.rows.map((r) => r["id"])).not.toContain((order as { id: string }).id);
    expect(res.rows).toHaveLength(0);
  });

  test("row-level ownership on the target entity intersects the search-index candidates, same as the target's own list would", async () => {
    const [ownRow, otherRow] = await seedRows(
      testDb.db,
      piiCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: TestUsers.user.id,
          name: "Shared Label",
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: admin.id,
          name: "Shared Label",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [ownOrder, otherOrder] = await seedRows(
      testDb.db,
      piiOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "n1",
          customerId: (ownRow as { id: string }).id,
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "n2",
          customerId: (otherRow as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note", "name"] });
    for (const row of [ownRow, otherRow]) {
      const r = row as { id: string; name: string };
      await searchAdapter.index(admin.tenantId, {
        entityType: "refSearchPiiCustomer",
        entityId: r.id,
        weight: 1,
        fields: { name: r.name },
      });
    }

    // Both customers match "shared" in the index — the search index itself
    // has no ownership awareness. Only the order pointing at the customer
    // TestUsers.user (role "User") actually owns via ownerId may surface.
    const res = await piiOrderExec.list({ search: "shared" }, TestUsers.user, tdbA, {
      searchAdapter,
      referenceSearch: piiReferenceSearch,
    });
    expect(res.rows.map((r) => r["id"])).toEqual([(ownOrder as { id: string }).id]);
    expect(res.rows.map((r) => r["id"])).not.toContain((otherOrder as { id: string }).id);
  });

  test("totalCount with a reference hit and a native hit counts exactly the rows the ownership filter lets through", async () => {
    const [ownRow, otherRow] = await seedRows(
      testDb.db,
      piiCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: TestUsers.user.id,
          name: "Shared Label",
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: admin.id,
          name: "Shared Label",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const [ownOrder, otherOrder, nativeOrder] = await seedRows(
      testDb.db,
      piiOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "n1",
          customerId: (ownRow as { id: string }).id,
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "n2",
          customerId: (otherRow as { id: string }).id,
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "shared note",
          customerId: null,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note", "name"] });
    for (const row of [ownRow, otherRow]) {
      const r = row as { id: string; name: string };
      await searchAdapter.index(admin.tenantId, {
        entityType: "refSearchPiiCustomer",
        entityId: r.id,
        weight: 1,
        fields: { name: r.name },
      });
    }
    await searchAdapter.index(admin.tenantId, {
      entityType: "refSearchPiiOrder",
      entityId: (nativeOrder as { id: string }).id,
      weight: 1,
      fields: { note: "shared note" },
    });

    const res = await piiOrderExec.list(
      { search: "shared", totalCount: true },
      TestUsers.user,
      tdbA,
      { searchAdapter, referenceSearch: piiReferenceSearch },
    );
    const ids = res.rows.map((r) => r["id"]);
    expect(ids.sort()).toEqual(
      [(ownOrder as { id: string }).id, (nativeOrder as { id: string }).id].sort(),
    );
    expect(ids).not.toContain((otherOrder as { id: string }).id);
    expect(res.total).toBe(res.rows.length);
  });

  test("a role with no read grant on the target entity gets no reference-match hit at all", async () => {
    const [contact] = await seedRows(
      testDb.db,
      piiCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: admin.id,
          name: "Driver Blind Spot",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    await seedRows(
      testDb.db,
      piiOrderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "unrelated",
          customerId: (contact as { id: string }).id,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note", "name"] });
    await searchAdapter.index(admin.tenantId, {
      entityType: "refSearchPiiCustomer",
      entityId: (contact as { id: string }).id,
      weight: 1,
      fields: { name: "Driver Blind Spot" },
    });

    // "Driver" has no rule at all on piiCustomerEntity.access.read →
    // buildOwnershipClause returns "empty" — no reference-match hit, no
    // matter what the search index found.
    const res = await piiOrderExec.list({ search: "driver" }, TestUsers.driver, tdbA, {
      searchAdapter,
      referenceSearch: piiReferenceSearch,
    });
    expect(res.rows).toHaveLength(0);
  });
});

describe("event-store-executor.list — plaintext reference label respects target read access", () => {
  async function seedOrderFor(targetId: string): Promise<string> {
    const [order] = await seedRows(
      testDb.db,
      orderTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          note: "unrelated",
          customerId: targetId,
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    return (order as { id: string }).id;
  }

  test("row-level ownership on the target filters the ILIKE label match", async () => {
    const [ownRow, otherRow] = await seedRows(
      testDb.db,
      ownedPlainCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: TestUsers.user.id,
          name: "Shared Label",
        },
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: admin.id,
          name: "Shared Label",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const ownOrderId = await seedOrderFor((ownRow as { id: string }).id);
    await seedOrderFor((otherRow as { id: string }).id);

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    const res = await orderExec.list({ search: "shared" }, TestUsers.user, tdbA, {
      searchAdapter,
      referenceSearch: guardedReferenceSearch("refSearchOwnedCustomer"),
    });
    expect(res.rows.map((r) => r["id"])).toEqual([ownOrderId]);
  });

  test("a role without any read grant on the target gets no ILIKE label match", async () => {
    const [row] = await seedRows(
      testDb.db,
      ownedPlainCustomerTable,
      [
        {
          id: crypto.randomUUID(),
          tenantId: admin.tenantId,
          ownerId: admin.id,
          name: "Driver Spot",
        },
      ],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    await seedOrderFor((row as { id: string }).id);

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    const res = await orderExec.list({ search: "driver" }, TestUsers.driver, tdbA, {
      searchAdapter,
      referenceSearch: guardedReferenceSearch("refSearchOwnedCustomer"),
    });
    expect(res.rows).toHaveLength(0);
  });

  test("a label field with restricted read access is not searchable through the reference", async () => {
    const [row] = await seedRows(
      testDb.db,
      labelRestrictedCustomerTable,
      [{ id: crypto.randomUUID(), tenantId: admin.tenantId, name: "Confidential Name" }],
      { projectionOnly: "fixture plants a projection row without its event" },
    );
    const orderId = await seedOrderFor((row as { id: string }).id);

    const searchAdapter = createInMemorySearchAdapter();
    await searchAdapter.configure(admin.tenantId, { searchableFields: ["note"] });
    const referenceSearch = guardedReferenceSearch("refSearchLabelRestrictedCustomer");

    const asUser = await orderExec.list({ search: "confidential" }, TestUsers.user, tdbA, {
      searchAdapter,
      referenceSearch,
    });
    expect(asUser.rows).toHaveLength(0);

    const asAdmin = await orderExec.list({ search: "confidential" }, admin, tdbA, {
      searchAdapter,
      referenceSearch,
    });
    expect(asAdmin.rows.map((r) => r["id"])).toEqual([orderId]);
  });
});
