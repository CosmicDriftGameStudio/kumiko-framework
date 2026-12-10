// kumiko-lint-ignore-file test-stack-drift The seed runner is boot-time code, not an HTTP route.
// setupTestStack/buildServer would create a Hono app that we do not need:
// the seed runner calls dispatcher.write directly before entrypoint.start().
// This matches the run-prod-app.ts integration, where createDispatcher is
// built inline with the same context shape before entrypoint.start().
//
// End-to-end integration test against the real stack.
// Covers bug classes that runner.integration.ts does not cover with its
// mock dispatcher:
//   - handler-QN resolution
//   - access-rule behavior
//   - tenantId stream matching
//
// Setup: createTestDb plus tenant/config features. A real aggregate is created
// in the demo tenant through TenantHandlers.addMember. The seed migration
// calls updateMemberRoles and MUST use tenantIdOverride; otherwise it causes
// version_conflict.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asRawClient, selectMany, withEsMaintenance } from "@cosmicdrift/kumiko-framework/db";
import { createRegistry, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createEsOperationsTable,
  createSeedMigrationContext,
  esOperationsTable,
  runPendingSeedMigrations,
} from "@cosmicdrift/kumiko-framework/es-ops";
import { createDispatcher, type Dispatcher } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createConfigFeature } from "../config/feature.ts";
import { createConfigResolver } from "../config/resolver.ts";
import { configValuesTable } from "../config/table.ts";
import { createTenantFeature } from "../tenant/feature.ts";
import { tenantMembershipsTable } from "../tenant/membership-table.ts";
import { tenantEntity } from "../tenant/schema/tenant.ts";
import { TenantHandlers, TenantQueries } from "../tenant/web/constants.ts";

let testDb: TestDb;
let dispatcher: Dispatcher;
let registry: ReturnType<typeof createRegistry>;

const systemAdmin = TestUsers.systemAdmin;
const membershipRowsSchema = z.array(
  z.object({ tenantId: z.string(), roles: z.array(z.string()) }),
);
// Demo-Tenant — NOT SYSTEM_TENANT. This reflects the real app, where
// publicstatus stores its memberships in Demo-Tenants `...0001` / `...0002`.
const demoTenantId = "00000000-0000-4000-8000-000000000001" as TenantId;
const adminUserId = "01900000-0000-7000-8000-000000000aaa";

beforeAll(async () => {
  testDb = await createTestDb();
  await unsafeCreateEntityTable(testDb.db, tenantEntity);
  await unsafePushTables(testDb.db, { tenantMembershipsTable, configValuesTable });
  await createEsOperationsTable(testDb.db);

  registry = createRegistry([createConfigFeature(), createTenantFeature()]);
  const resolver = createConfigResolver();
  dispatcher = createDispatcher(registry, {
    db: testDb.db,
    redis: undefined as never,
    registry,
    configResolver: resolver,
  });
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`
    TRUNCATE kumiko_es_operations, kumiko_events, read_tenants, read_tenant_memberships
  `),
  );
});

function makeTempSeedsDir(files: readonly { name: string; content: string }[]): string {
  const dir = mkdtempSync(join(tmpdir(), "es-ops-e2e-"));
  for (const f of files) writeFileSync(join(dir, f.name), f.content);
  return dir;
}

describe("es-ops E2E against real stack", () => {
  test("seed-migration can call updateMemberRoles on an aggregate in Demo-Tenant (tenantIdOverride)", async () => {
    // Setup-Stage: tenant + membership ES-konform via Handler erstellen.
    // event lebt im demoTenant-stream.
    const tenantRes = await dispatcher.write(
      TenantHandlers.create,
      { id: demoTenantId, key: "demo", name: "Demo Tenant" },
      { ...systemAdmin, tenantId: demoTenantId },
    );
    expect(tenantRes.isSuccess).toBe(true);

    const addRes = await dispatcher.write(
      TenantHandlers.addMember,
      { userId: adminUserId, tenantId: demoTenantId, roles: ["Admin"] },
      { ...systemAdmin, tenantId: demoTenantId },
    );
    expect(addRes.isSuccess).toBe(true);

    // Plan: the seed migrates the role. KEY: tenantIdOverride = demoTenantId,
    // otherwise the SYSTEM_TENANT_ID default is used and the write causes
    // version_conflict.
    const dir = makeTempSeedsDir([
      {
        name: "2026-05-21-add-tenant-admin.ts",
        content: `
          export default {
            description: "ergänze TenantAdmin auf admin-membership im demo-tenant",
            run: async (ctx) => {
              const memberships = await ctx.findMembershipsOfUser("${adminUserId}");
              for (const m of memberships) {
                if (m.roles.includes("TenantAdmin")) continue;
                await ctx.systemWriteAs(
                  "tenant:write:update-member-roles",
                  { userId: "${adminUserId}", tenantId: m.tenantId, roles: [...m.roles, "TenantAdmin"] },
                  m.tenantId,  // ← tenantIdOverride (Phase 1.5 API)
                );
              }
            },
          };
        `,
      },
    ]);

    try {
      const result = await runPendingSeedMigrations({
        db: testDb.db,
        seedsDir: dir,
        appliedBy: "boot",
        registry,
        createContext: (dbRunner) => createSeedMigrationContext({ dispatcher, dbRunner }),
        logger: () => {},
      });
      expect(result.appliedIds).toEqual(["2026-05-21-add-tenant-admin"]);

      // Verify (a) marker
      const markers = await selectMany(testDb.db, esOperationsTable);
      expect(markers).toHaveLength(1);
      expect(markers[0]?.["id"]).toBe("2026-05-21-add-tenant-admin");

      // Verify (b): event in the store with tenant-membership.updated
      const events = (await asRawClient(testDb.db).unsafe(
        `SELECT type, tenant_id::text AS tenant_id FROM kumiko_events ORDER BY id`,
      )) as unknown as readonly { type: string; tenant_id: string }[];
      const updateEvents = events.filter((e) => e.type === "tenant-membership.updated");
      expect(updateEvents).toHaveLength(1);
      expect(updateEvents[0]?.tenant_id).toBe(demoTenantId);

      // Verify (c) read-model aktualisiert
      const memberships = (await asRawClient(testDb.db).unsafe(
        `SELECT roles FROM read_tenant_memberships WHERE user_id = $1`,
        [adminUserId],
      )) as unknown as readonly { roles: string }[];
      expect(JSON.parse(memberships[0]?.roles ?? "[]")).toEqual(["Admin", "TenantAdmin"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("seed-migration with handler-QN-typo fails in dry-run (before write)", async () => {
    // The seed dry-run validator must catch the camelCase typo
    // BEFORE the dispatcher attempts the write.
    const dir = makeTempSeedsDir([
      {
        name: "2026-05-21-bad-qn.ts",
        content: `
          export default {
            description: "uses camelCase typo for handler-QN",
            run: async (ctx) => {
              await ctx.systemWriteAs(
                "tenant:write:updateMemberRoles", // ← camelCase typo
                { userId: "x", tenantId: "y", roles: ["z"] },
                "y",
              );
            },
          };
        `,
      },
    ]);
    try {
      await expect(
        runPendingSeedMigrations({
          db: testDb.db,
          seedsDir: dir,
          appliedBy: "boot",
          registry, // ← dry-run catches the typo and throws a clear message
          createContext: (dbRunner) => createSeedMigrationContext({ dispatcher, dbRunner }),
          logger: () => {},
        }),
      ).rejects.toThrow(
        // The dry-run validator throws with the specific
        // phrase "dry-run found ... unknown handler-QN" and the QN in the body.
        /dry-run found.*unknown handler-QN/,
      );

      const markers = await selectMany(testDb.db, esOperationsTable);
      expect(markers).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("seed-migration reads through systemQueryAs and acts on the result", async () => {
    const tenantRes = await dispatcher.write(
      TenantHandlers.create,
      { id: demoTenantId, key: "demo", name: "Demo Tenant" },
      { ...systemAdmin, tenantId: demoTenantId },
    );
    expect(tenantRes.isSuccess).toBe(true);

    const addRes = await dispatcher.write(
      TenantHandlers.addMember,
      { userId: adminUserId, tenantId: demoTenantId, roles: ["Admin"] },
      { ...systemAdmin, tenantId: demoTenantId },
    );
    expect(addRes.isSuccess).toBe(true);

    const dir = makeTempSeedsDir([
      {
        name: "2026-05-22-add-tenant-admin-via-query.ts",
        content: `
          export default {
            description: "ergänze TenantAdmin über systemQueryAs",
            run: async (ctx) => {
              const memberships = await ctx.systemQueryAs("tenant:query:memberships", { userId: "${adminUserId}" });
              for (const m of memberships) {
                if (m.roles.includes("TenantAdmin")) continue;
                await ctx.systemWriteAs(
                  "tenant:write:update-member-roles",
                  { userId: "${adminUserId}", tenantId: m.tenantId, roles: [...m.roles, "TenantAdmin"] },
                  m.tenantId,
                );
              }
            },
          };
        `,
      },
    ]);

    try {
      const result = await runPendingSeedMigrations({
        db: testDb.db,
        seedsDir: dir,
        appliedBy: "boot",
        registry,
        createContext: (dbRunner) => createSeedMigrationContext({ dispatcher, dbRunner }),
        logger: () => {},
      });
      expect(result.appliedIds).toEqual(["2026-05-22-add-tenant-admin-via-query"]);

      const memberships = membershipRowsSchema.parse(
        await dispatcher.query(TenantQueries.memberships, { userId: adminUserId }, systemAdmin),
      );
      const demoMembership = memberships.find((m) => m.tenantId === demoTenantId);
      expect(demoMembership?.roles).toEqual(["Admin", "TenantAdmin"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("seed-migration with query-QN-typo fails in dry-run", async () => {
    const dir = makeTempSeedsDir([
      {
        name: "2026-05-22-bad-query-qn.ts",
        content: `
          export default {
            description: "uses a typo for a query handler-QN",
            run: async (ctx) => {
              await ctx.systemQueryAs("tenant:query:membershipz", { userId: "x" });
            },
          };
        `,
      },
    ]);
    try {
      await expect(
        runPendingSeedMigrations({
          db: testDb.db,
          seedsDir: dir,
          appliedBy: "boot",
          registry,
          createContext: (dbRunner) => createSeedMigrationContext({ dispatcher, dbRunner }),
          logger: () => {},
        }),
      ).rejects.toThrow(/dry-run found 1 unknown handler-QN/);

      const markers = await selectMany(testDb.db, esOperationsTable);
      expect(markers).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
