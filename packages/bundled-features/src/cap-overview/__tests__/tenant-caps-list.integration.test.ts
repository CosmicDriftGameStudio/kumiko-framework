// The operator's platform-wide views: the tenant list with its caps and the tenant picker.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  asRawClient,
  type DbConnection,
  type TenantDb,
  toPostgresArrayLiteral,
} from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { SEARCH_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { colleagueOf, outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { updateTenantViaEventStore } from "../../tenant/testing.ts";
import type { CapSpec } from "../types.ts";
import { CapOverviewQueries, capFieldName } from "../web/constants.ts";
import { capOverviewStage } from "./cap-overview-stage.ts";

const { tenantCapsList, tenantOptions } = CapOverviewQueries;

const widgetsUsed = new Map<TenantId, number | null>();
const limitCalls = { batch: 0, perTenant: 0 };

async function rawSums(db: TenantDb, tenantIds: readonly TenantId[]) {
  // @cast-boundary db-operator — unsafeRaw's DbRunner narrows to
  // DbConnection|DbTx; this call site only ever runs outside a tx.
  const raw = asRawClient(db.unsafeRawAllTenants() as DbConnection);
  const rows = await raw.unsafe<{ tenant_id: TenantId; total: number }>(
    `SELECT tenant_id, SUM(amount)::int AS total FROM cap_overview_raw_usage_probe
     WHERE tenant_id = ANY($1::text[]) GROUP BY tenant_id`,
    [toPostgresArrayLiteral(tenantIds)],
  );
  return new Map(rows.map((row) => [row.tenant_id, row.total]));
}

const caps: CapSpec[] = [
  {
    id: "widgets",
    label: "test.cap.widgets",
    limit: () => 10,
    usage: async (_db, tenantId) => widgetsUsed.get(tenantId) ?? null,
  },
  {
    id: "batched",
    label: "test.cap.batched",
    limit: async () => {
      limitCalls.perTenant += 1;
      return 7;
    },
    limitBatch: async (tenants) => {
      limitCalls.batch += 1;
      return new Map(tenants.map(({ tenantId }) => [tenantId, 7]));
    },
    usage: async () => null,
    usageBatch: async () => new Map(widgetsUsed),
  },
  {
    id: "raw-sum",
    label: "test.cap.rawSum",
    limit: () => 1000,
    usage: async (db, tenantId) => (await rawSums(db, [tenantId])).get(tenantId) ?? 0,
  },
  {
    id: "raw-sum-batch",
    label: "test.cap.rawSumBatch",
    limit: () => 1000,
    usage: async () => 0,
    usageBatch: rawSums,
  },
];

const { stack, kms, tenantOn, listed, listRowOf } = capOverviewStage({ caps });
const operator = TestUsers.systemAdmin;
let a: SessionUser;
let b: SessionUser;
let c: SessionUser;

// The list is platform-wide, so these three are all the tenants there are. A comes first by key
// and last by tier.
beforeAll(async () => {
  a = await tenantOn("starter", "Tenant A", "list-a");
  b = await tenantOn("pro", "Tenant B", "list-b");
  c = await tenantOn("pro", "Tenant C", "list-c");
  widgetsUsed.set(a.tenantId, 3).set(b.tenantId, 7).set(c.tenantId, null);

  const raw = asRawClient(stack.db);
  await raw.unsafe(
    "CREATE TABLE cap_overview_raw_usage_probe (tenant_id text NOT NULL, amount int NOT NULL)",
  );
  // The providers' own tenant filter is all that keeps B's row out of A's sum: the db handed to
  // them is unfiltered.
  await raw.unsafe(
    "INSERT INTO cap_overview_raw_usage_probe VALUES ($1, 30), ($1, 12), ($2, 500)",
    [a.tenantId, b.tenantId],
  );
});

const idsOf = (rows: readonly { readonly tenantId: string }[]) => rows.map((row) => row.tenantId);

/** The answer together with the tenants whose name was decrypted for it. */
async function listedWithKeyReads(payload: Record<string, unknown>) {
  kms.keyReads.length = 0;
  const page = await listed(payload);
  return { page, keyReads: [...kms.keyReads].sort() };
}

describe("access", () => {
  test.each([
    ["TenantAdmin", tenantCapsList],
    ["TenantAdmin", tenantOptions],
    ["User", tenantCapsList],
    ["User", tenantOptions],
  ])("a %s is refused by %s, which answers a SystemAdmin", async (role, query) => {
    const refused = await stack.http.query(query, {}, colleagueOf(a, [role]));
    expect(await outcomeOf(refused)).toBe("403 access_denied");
    const { rows } = await stack.http.queryOk<{ rows: unknown[] }>(query, {}, operator);
    expect(rows).toHaveLength(3);
  });
});

describe("usage and limits per tenant", () => {
  test.each(["widgets", "batched"])("%s shows each tenant its own number", async (capId) => {
    const field = capFieldName(capId);
    expect((await listRowOf(a))?.[field]).toMatchObject({ used: 3 });
    expect((await listRowOf(b))?.[field]).toMatchObject({ used: 7 });
    // Not measured is unknown, not zero.
    expect((await listRowOf(c))?.[field]).toMatchObject({ used: null, fraction: 0 });
  });

  test("a cap with limitBatch is asked once for the whole page, never per tenant", async () => {
    Object.assign(limitCalls, { batch: 0, perTenant: 0 });
    const { rows } = await listed();
    expect(limitCalls).toEqual({ batch: 1, perTenant: 0 });
    const sevenEach = Array.from({ length: 3 }, () => expect.objectContaining({ limit: 7 }));
    expect(rows.map((row) => row[capFieldName("batched")])).toEqual(sevenEach);
  });

  test("the list's own escape hatch lets providers sum app rows with raw SQL", async () => {
    for (const field of ["raw-sum", "raw-sum-batch"].map(capFieldName)) {
      expect((await listRowOf(a))?.[field]).toMatchObject({ used: 42 });
      expect((await listRowOf(b))?.[field]).toMatchObject({ used: 500 });
    }
  });
});

describe("paging, sorting and filtering", () => {
  test("the second page holds the next tenants, the total counts all of them", async () => {
    const page = { sort: "key", limit: 2, totalCount: true };
    const first = await listed({ ...page, offset: 0 });
    expect(idsOf(first.rows)).toEqual([a.tenantId, b.tenantId]);
    expect(first.total).toBe(3);

    const second = await listed({ ...page, offset: 2 });
    expect(idsOf(second.rows)).toEqual([c.tenantId]);
    expect(second).toMatchObject({ total: 3, nextCursor: null });

    expect((await listed({ limit: 2 })).total).toBeUndefined();
  });

  test("sorting by tier reorders the list", async () => {
    const { rows } = await listed({ sort: "tier", sortDirection: "asc" });
    expect(rows.map((row) => row.tier)).toEqual(["pro", "pro", "starter"]);
  });

  test("the operator ne excludes the tenants on that tier", async () => {
    const { rows } = await listed({ filters: [{ field: "tier", op: "ne", value: "pro" }] });
    expect(idsOf(rows)).toEqual([a.tenantId]);
  });

  const onTier = (op: string, value: string) => ({ field: "tier", op, value });
  test.each([
    ["a sort by name, which is stored as ciphertext", { sort: "name" }],
    ["a sort by an unsupported field", { sort: "usage" }],
    [
      "a filter on an unsupported field",
      { filters: [{ field: "billing", op: "eq", value: "manual" }] },
    ],
    ["two filters on the tier", { filters: [onTier("eq", "a"), onTier("eq", "b")] }],
    ["the operator lt on the tier", { filters: [onTier("lt", "pro")] }],
    ["a cursor", { cursor: "NTA=" }],
  ])("%s is rejected, not ignored", async (_what, payload) => {
    const response = await stack.http.query(tenantCapsList, payload, operator);
    expect(await outcomeOf(response)).toBe("400 validation_error");
  });
});

describe("encrypted tenant names", () => {
  test("the picker offers plaintext names in their order", async () => {
    const { rows } = await stack.http.queryOk<{ rows: unknown[] }>(tenantOptions, {}, operator);
    expect(rows).toEqual([
      { value: a.tenantId, label: "Tenant A" },
      { value: b.tenantId, label: "Tenant B" },
      { value: c.tenantId, label: "Tenant C" },
    ]);
  });

  test.each([
    ["by key", { sort: "key", limit: 2 }, 2],
    ["by tier", { sort: "tier", limit: 1, offset: 1 }, 1],
    ["by default", { limit: 1, offset: 1 }, 1],
  ])("a page sorted %s decrypts only the names it shows", async (_order, payload, size) => {
    const { page, keyReads } = await listedWithKeyReads(payload);
    expect(page.rows).toHaveLength(size);
    expect(keyReads).toEqual(idsOf(page.rows).sort());
    const names = { "list-a": "Tenant A", "list-b": "Tenant B", "list-c": "Tenant C" };
    expect(Object.entries(names)).toEqual(
      expect.arrayContaining(page.rows.map((row) => [row.key, row.name])),
    );
  });

  test("without a sort the list goes by key", async () => {
    const { rows } = await listed({ limit: 1, offset: 1 });
    expect(rows).toMatchObject([{ tenantId: b.tenantId, key: "list-b", name: "Tenant B" }]);
  });

  test("a search finds the name through the index and decrypts only the hits", async () => {
    await drainEventConsumers(stack, [SEARCH_CONSUMER_NAME]);
    const { page, keyReads } = await listedWithKeyReads({ search: "tenant b", sort: "tier" });
    expect(page.rows).toMatchObject([{ tenantId: b.tenantId, name: "Tenant B" }]);
    expect(page.rows).toHaveLength(1);
    expect(keyReads).toEqual([b.tenantId]);
  });

  test("a destroyed tenant is left out of the picker and the list", async () => {
    const { tenantId } = await tenantOn("pro", "Tenant Destroyed");
    const everywhere = async () => {
      const options = await stack.http.queryOk<{ rows: { value: string }[] }>(
        tenantOptions,
        {},
        operator,
      );
      return [options.rows.map((row) => row.value), idsOf((await listed()).rows)];
    };
    const listing = expect.arrayContaining([tenantId]);
    expect(await everywhere()).toEqual([listing, listing]);

    const destroyedAt = Temporal.Instant.from("2026-01-15T00:00:00Z");
    await updateTenantViaEventStore(stack.db, tenantId, { status: "destroyed", destroyedAt });

    for (const ids of await everywhere()) expect(ids).not.toContain(tenantId);
  });
});
