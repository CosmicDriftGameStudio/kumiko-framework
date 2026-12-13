import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  createTenantConfig,
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { SEARCH_CONSUMER_NAME } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import {
  createTierEngineFeature,
  TierEngineHandlers,
  tierAssignmentEntity,
} from "../../tier-engine/index.ts";
import { createCapOverviewFeature } from "../feature.ts";
import type { CapSpec } from "../types.ts";
import { CapOverviewQueries, capFieldName } from "../web/constants.ts";

const SEATS_KEY = "cap-seats-probe:config:seats";
const SEATS_DEFAULT = 10;
const TENANT_A = testTenantId(9301);
const TENANT_B = testTenantId(9302);
const TENANT_C = testTenantId(9303);
const READ_FOR_QUERY = "cap-seats-probe:query:read-for";

// Each tenant name is its own PII subject, so one DEK fetch is one decrypted name.
class CountingKmsAdapter extends InMemoryKmsAdapter {
  getKeyCalls = 0;

  override async getKey(subject: SubjectId) {
    this.getKeyCalls++;
    return super.getKey(subject);
  }
}
const kms = new CountingKmsAdapter();

const seatsFeature = defineFeature("cap-seats-probe", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      seats: createTenantConfig("number", {
        default: SEATS_DEFAULT,
        write: access.systemAdmin,
        read: access.systemAdmin,
      }),
    },
  });
  r.queryHandler({
    name: "read-for",
    schema: z.object({ tenantId: z.string() }),
    handler: async (query, ctx) => {
      const configFor = ctx.tenants.config;
      if (!configFor) throw new Error("ctx.configFor missing");
      return { value: await configFor(query.payload.tenantId as TenantId)(SEATS_KEY) }; // @cast-boundary test payload
    },
    access: { openToAll: { reason: "probe exercises the configFor gate itself" } },
  });
});

const seatsCap: CapSpec = {
  id: "seats",
  label: "test.cap.seats",
  limit: async (_tier, { config }) => {
    const value = await config?.(SEATS_KEY);
    return typeof value === "number" ? value : null;
  },
  usage: async () => 4,
};

// Stands in for an app-owned add-on booking: the limit reads the target tenant's own row through
// the db it is handed.
const extraAppsTenantKey = (tenantId: string): string => `cap-seats-${tenantId}`;
const appsCap: CapSpec = {
  id: "apps",
  label: "test.cap.apps",
  limit: async (_tier, { db, tenantId }) => {
    const rows = await selectMany<{ key: string }>(db, tenantTable, { id: tenantId });
    return rows[0]?.key === extraAppsTenantKey(TENANT_B) ? 10 : 1;
  },
  usage: async () => 3,
};

const BATCHED_LIMIT = 7;
let perTenantLimitCalls = 0;
let batchLimitCalls = 0;
const batchedCap: CapSpec = {
  id: "batched",
  label: "test.cap.batched",
  limit: async () => {
    perTenantLimitCalls += 1;
    return BATCHED_LIMIT;
  },
  limitBatch: async (tenants) => {
    batchLimitCalls += 1;
    return new Map(tenants.map(({ tenantId }) => [tenantId, BATCHED_LIMIT]));
  },
  usage: async () => 0,
};

let stack: TestStack;

const ADMIN_TOKEN = "kpat_cap-config-admin";
const tokenAdminA = {
  ...createTestUser({ id: 93014, tenantId: TENANT_A, roles: ["TenantAdmin", "SystemAdmin"] }),
  pat: {
    tokenId: "00000000-0000-4000-8000-0000000093a1",
    scopes: [],
    allowedQns: [READ_FOR_QUERY],
  },
};

const adminA = createTestUser({
  id: 93011,
  tenantId: TENANT_A,
  roles: ["TenantAdmin", "SystemAdmin"],
});
const adminB = createTestUser({
  id: 93021,
  tenantId: TENANT_B,
  roles: ["TenantAdmin", "SystemAdmin"],
});

beforeAll(async () => {
  stack = await setupTestStack({
    searchConfig: {
      tenantId: SYSTEM_TENANT_ID,
      searchableFields: ["name"],
      rankingFields: ["name"],
    },
    authConfig: {
      membershipQuery: "cap-seats-probe:query:nonexistent",
      tokenVerifier: async (raw) => (raw === ADMIN_TOKEN ? tokenAdminA : null),
    },
    features: [
      createConfigFeature(),
      seatsFeature,
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature(),
      createTierEngineFeature(),
      createCapOverviewFeature({ caps: [seatsCap, appsCap, batchedCap] }),
    ],
    extraContext: ({ registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      };
    },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafePushTables(stack.db, { configValuesTable });
  configurePiiSubjectKms(kms);

  for (const id of [TENANT_A, TENANT_B, TENANT_C]) {
    await seedTenant(stack.db, { id, key: `cap-seats-${id}`, name: `Seats ${id}` });
  }
  const adminC = createTestUser({ id: 93031, tenantId: TENANT_C, roles: ["SystemAdmin"] });
  for (const admin of [adminA, adminB, adminC]) {
    await stack.http.writeOk(TierEngineHandlers.create, { tier: "pro" }, admin);
  }
  // A and B carry different values; C keeps the default.
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: SEATS_KEY, value: 111, scope: "tenant" },
    adminA,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: SEATS_KEY, value: 222, scope: "tenant" },
    adminB,
  );
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

type CapsUsageResult = { readonly rows: readonly { id: string; limit: number | null }[] };
type TenantCapsListResult = {
  readonly rows: readonly (Record<string, unknown> & { tenantId: string })[];
};

describe("cross-tenant cap limits read the target tenant's config", () => {
  test("caps:usage with tenantId override shows the target tenant's limit", async () => {
    const result = await stack.http.queryOk<CapsUsageResult>(
      CapOverviewQueries.capsUsage,
      { tenantId: TENANT_B },
      adminA,
    );
    expect(result.rows.find((row) => row.id === "seats")?.limit).toBe(222);
  });

  test("caps:usage for a target without a value shows the default, not the caller's value", async () => {
    const result = await stack.http.queryOk<CapsUsageResult>(
      CapOverviewQueries.capsUsage,
      { tenantId: TENANT_C },
      adminA,
    );
    expect(result.rows.find((row) => row.id === "seats")?.limit).toBe(SEATS_DEFAULT);
  });

  test("caps:usage without override still uses the caller's own tenant", async () => {
    const result = await stack.http.queryOk<CapsUsageResult>(
      CapOverviewQueries.capsUsage,
      {},
      adminA,
    );
    expect(result.rows.find((row) => row.id === "seats")?.limit).toBe(111);
  });

  test("tenant-caps:list shows each tenant's own limit", async () => {
    const list = await stack.http.queryOk<TenantCapsListResult>(
      CapOverviewQueries.tenantCapsList,
      { limit: 50 },
      adminA,
    );
    const limitOf = (tenantId: string): unknown => {
      const row = list.rows.find((candidate) => candidate.tenantId === tenantId);
      return Object.values(row ?? {}).find(
        (value): value is { limit: number } => typeof value === "object" && value !== null,
      )?.limit;
    };
    expect(limitOf(TENANT_A)).toBe(111);
    expect(limitOf(TENANT_B)).toBe(222);
    expect(limitOf(TENANT_C)).toBe(SEATS_DEFAULT);
  });
});

describe("cap limits see the target tenant and a db to read its rows", () => {
  test("caps:usage resolves the limit for the overridden tenant", async () => {
    const own = await stack.http.queryOk<CapsUsageResult>(CapOverviewQueries.capsUsage, {}, adminA);
    const target = await stack.http.queryOk<CapsUsageResult>(
      CapOverviewQueries.capsUsage,
      { tenantId: TENANT_B },
      adminA,
    );
    expect(own.rows.find((row) => row.id === "apps")?.limit).toBe(1);
    expect(target.rows.find((row) => row.id === "apps")?.limit).toBe(10);
  });

  test("tenant-caps:list resolves the limit per listed tenant", async () => {
    const list = await stack.http.queryOk<TenantCapsListResult>(
      CapOverviewQueries.tenantCapsList,
      { limit: 50 },
      adminA,
    );
    const appsLimitOf = (tenantId: string): unknown => {
      const row = list.rows.find((candidate) => candidate.tenantId === tenantId);
      const cell = row?.[capFieldName("apps")];
      return typeof cell === "object" && cell !== null ? Reflect.get(cell, "limit") : undefined;
    };
    expect(appsLimitOf(TENANT_A)).toBe(1);
    expect(appsLimitOf(TENANT_B)).toBe(10);
  });
});

describe("tenant-caps:list resolves limits in one batch per cap", () => {
  test("a cap with limitBatch is asked once for the whole page, never per tenant", async () => {
    perTenantLimitCalls = 0;
    batchLimitCalls = 0;

    const list = await stack.http.queryOk<TenantCapsListResult>(
      CapOverviewQueries.tenantCapsList,
      { limit: 50 },
      adminA,
    );

    expect(batchLimitCalls).toBe(1);
    expect(perTenantLimitCalls).toBe(0);
    for (const tenantId of [TENANT_A, TENANT_B, TENANT_C]) {
      const cell = list.rows.find((row) => row.tenantId === tenantId)?.[capFieldName("batched")];
      expect(
        typeof cell === "object" && cell !== null ? Reflect.get(cell, "limit") : undefined,
      ).toBe(BATCHED_LIMIT);
    }
  });
});

describe("tenant-caps:list decrypts only what the request needs", () => {
  async function listWithDecryptCount(payload: Record<string, unknown>) {
    kms.getKeyCalls = 0;
    const list = await stack.http.queryOk<TenantCapsListResult & { total?: number }>(
      CapOverviewQueries.tenantCapsList,
      { totalCount: true, ...payload },
      adminA,
    );
    return { list, decryptCalls: kms.getKeyCalls };
  }

  test("a tier sort decrypts just the names of the returned page", async () => {
    const { list, decryptCalls } = await listWithDecryptCount({
      sort: "tier",
      limit: 1,
      offset: 1,
    });
    expect(list.total).toBeGreaterThanOrEqual(3);
    expect(list.rows).toHaveLength(1);
    expect(decryptCalls).toBe(1);
    const row = list.rows[0];
    expect(row?.["name"]).toBe(`Seats ${row?.tenantId}`);
  });

  test("a name sort is rejected; a key sort decrypts just the names of the returned page", async () => {
    const refused = await stack.http.queryErr(
      CapOverviewQueries.tenantCapsList,
      { sort: "name" },
      adminA,
    );
    expect(refused.httpStatus).toBe(400);
    const { list, decryptCalls } = await listWithDecryptCount({ sort: "key", limit: 2 });
    expect(list.rows).toHaveLength(2);
    expect(decryptCalls).toBe(2);
    for (const row of list.rows) expect(row["name"]).toBe(`Seats ${row.tenantId}`);
  });

  test("a search goes through the index and decrypts only the hits", async () => {
    await drainEventConsumers(stack, [SEARCH_CONSUMER_NAME]);
    const { list, decryptCalls } = await listWithDecryptCount({
      sort: "tier",
      search: `Seats ${TENANT_B}`,
      limit: 50,
    });
    expect(list.rows.map((row) => row.tenantId)).toEqual([TENANT_B]);
    expect(decryptCalls).toBe(1);
  });
});

describe("ctx.configFor gate", () => {
  test("a regular tenant member cannot read another tenant's config", async () => {
    const member = createTestUser({ id: 93012, tenantId: TENANT_A, roles: ["TenantAdmin"] });
    const error = await stack.http.queryErr(READ_FOR_QUERY, { tenantId: TENANT_B }, member);
    expect(error.httpStatus).toBe(403);
  });

  test("a regular tenant member may use configFor for its own tenant", async () => {
    const member = createTestUser({ id: 93013, tenantId: TENANT_A, roles: ["TenantAdmin"] });
    const result = await stack.http.queryOk<{ value: unknown }>(
      READ_FOR_QUERY,
      { tenantId: TENANT_A },
      member,
    );
    expect(result.value).toBe(111);
  });

  test("SystemAdmin and the system identity read another tenant's config", async () => {
    const viaAdmin = await stack.http.queryOk<{ value: unknown }>(
      READ_FOR_QUERY,
      { tenantId: TENANT_B },
      adminA,
    );
    expect(viaAdmin.value).toBe(222);
    const viaSystem = await stack.dispatcher.query(
      READ_FOR_QUERY,
      { tenantId: TENANT_B },
      createSystemUser(TENANT_A),
    );
    expect(viaSystem).toMatchObject({ value: 222 });
  });

  test("a token session reads its own tenant's config but never another tenant's, even as SystemAdmin", async () => {
    const readFor = (tenantId: string) =>
      stack.app.request("/api/query", {
        method: "POST",
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ type: READ_FOR_QUERY, payload: { tenantId } }),
      });

    const own = await readFor(TENANT_A);
    expect(own.status).toBe(200);
    expect(((await own.json()) as { data: { value: unknown } }).data.value).toBe(111);
    expect((await readFor(TENANT_B)).status).toBe(403);
  });
});
