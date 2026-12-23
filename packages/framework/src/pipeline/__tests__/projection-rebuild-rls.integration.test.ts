// Projection rebuild on a table with row level security: rows, flags and policies survive the swap,
// for a superuser connection and for the application role that is itself bound by the policies.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  asProbe,
  createProbeRole,
  createRole,
  grantProbeDml,
  pgCodeOf,
  visibleTenants,
} from "../../db/__tests__/rls-probe.ts";
import { integer, table as pgTable, uuid } from "../../db/dialect.ts";
import { applyTableRowLevelSecurity } from "../../db/queries/ddl.ts";
import { readRowLevelSecurityState } from "../../db/queries/rls-catalog.ts";
import { asRawClient, insertOne, selectMany, transaction } from "../../db/query.ts";
import type { RowLevelSecurityMode } from "../../db/render-rls-ddl.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { tableToMeta } from "../../db/table-push.ts";
import { createEntity, createSystemUser, defineApply, defineFeature } from "../../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { entityWriter, pipelineStage, plainText } from "./pipeline-stage.ts";

const LIVE_TABLE = "read_rebuild_rls_seen";
const MIXED_ROLE = '"Kumiko RLS Mixed Role"';
const LOCK_NOT_AVAILABLE = "55P03";
const { admin, otherTenant } = TestUsers;

const itemEntity = createEntity({
  name: "item",
  table: "read_rebuild_rls_items",
  fields: { name: plainText },
});
const seenTable = pgTable(LIVE_TABLE, {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  foreignItems: integer("foreign_items").notNull(),
});

const feature = defineFeature("rebuildrls", (r) => {
  r.entity(itemEntity);
  r.projection({
    name: "seen",
    source: "item",
    table: seenTable,
    apply: {
      // Reads the items without a tenant filter: only row level security decides what it sees.
      "item.created": defineApply(async ({ aggregateId: id, tenantId }, tx) => {
        const items = await selectMany(tx, buildEntityTable(itemEntity));
        const foreignItems = items.filter((item) => item["tenantId"] !== tenantId).length;
        await insertOne(tx, seenTable, { id, tenantId, foreignItems });
      }),
    },
  });
});

/** Every test starts with one item each of two tenants and of the system tenant. */
function rebuildWorld(rowLevelSecurity: RowLevelSecurityMode) {
  const stage = pipelineStage({ features: [feature], rowLevelSecurity });
  const items = entityWriter(stage, itemEntity);
  beforeEach(async () => {
    for (const user of [admin, otherTenant, createSystemUser(SYSTEM_TENANT_ID)]) {
      await items.create({ name: "item" }, user);
    }
  });
  return {
    stage,
    rebuild: (options?: Parameters<typeof stage.rebuild>[1]) =>
      stage.rebuild("rebuildrls:projection:seen", options),
    rows: () => stage.rows<{ tenantId: string; foreignItems: number }>(seenTable),
    securityState: () => readRowLevelSecurityState(stage.db, "public", LIVE_TABLE),
    sql: <TRow>(query: string) => asRawClient(stage.db).unsafe<TRow>(query),
  };
}

describe("on a superuser connection", () => {
  const { stage, rebuild, rows, securityState, sql } = rebuildWorld("off");

  afterEach(async () => {
    for (const { name } of (await securityState())?.policies ?? []) {
      await sql(`DROP POLICY "${name}" ON "${LIVE_TABLE}"`);
    }
    await sql(
      `ALTER TABLE "${LIVE_TABLE}" NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY`,
    );
    await sql(`DROP ROLE IF EXISTS ${MIXED_ROLE}`);
  });

  test("flags and permissive policies of any origin are carried over and enforced", async () => {
    await createProbeRole(stage.db);
    await createRole(stage.db, MIXED_ROLE);
    await applyTableRowLevelSecurity(stage.db, tableToMeta(seenTable));
    await sql(`CREATE POLICY handwritten ON "${LIVE_TABLE}" FOR UPDATE TO PUBLIC USING (false)`);
    await sql(
      `CREATE POLICY mixed_role ON "${LIVE_TABLE}" FOR INSERT TO ${MIXED_ROLE} WITH CHECK (true)`,
    );
    const before = await securityState();
    const mixedRole = before?.policies.find(({ name }) => name === "mixed_role");
    expect(mixedRole).toMatchObject({ rolesSql: MIXED_ROLE, withCheck: "true" });
    expect(mixedRole?.using).toBeUndefined();

    expect((await rebuild()).eventsProcessed).toBe(3);
    expect(await securityState()).toEqual(before);
    const [catalog] = await sql(
      `SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced,
         (SELECT string_agg(polname, ' ' ORDER BY polname COLLATE "C")
          FROM pg_policy WHERE polrelid = pg_class.oid) AS policies
       FROM pg_class WHERE oid = 'public.${LIVE_TABLE}'::regclass`,
    );
    expect(catalog).toEqual({
      enabled: true,
      forced: true,
      policies: "handwritten kumiko_tenant_isolation mixed_role",
    });

    await grantProbeDml(stage.db, [LIVE_TABLE]);
    const visibleTo = (settings: { tenantId?: string }) =>
      asProbe(stage.db, settings, (probe) => visibleTenants(probe, LIVE_TABLE));
    expect(await rows()).toHaveLength(3);
    expect(await visibleTo({ tenantId: admin.tenantId })).toEqual([admin.tenantId]);
    expect(await visibleTo({})).toEqual([]);
  });

  test("a RESTRICTIVE policy is refused, rows, flags and policies stay untouched", async () => {
    await applyTableRowLevelSecurity(stage.db, tableToMeta(seenTable));
    await sql(
      `CREATE POLICY hidden_rows ON "${LIVE_TABLE}" AS RESTRICTIVE FOR SELECT USING (false)`,
    );
    const before = [await securityState(), await rows()];
    expect(await rows()).toHaveLength(3);

    await expect(rebuild()).rejects.toThrow(
      new RegExp(`public\\.${LIVE_TABLE}.*hidden_rows \\(RESTRICTIVE SELECT\\)`),
    );
    expect([await securityState(), await rows()]).toEqual(before);
  });

  test("a policy without ENABLE is kept", async () => {
    await sql(`CREATE POLICY rls_probe ON "${LIVE_TABLE}" USING (true)`);
    const before = await securityState();
    expect(before).toMatchObject({ enabled: false, forced: false });
    expect(before?.policies.map(({ name }) => name)).toEqual(["rls_probe"]);

    await rebuild();
    expect(await securityState()).toEqual(before);
  });

  test("FORCE without ENABLE is kept", async () => {
    await sql(`ALTER TABLE "${LIVE_TABLE}" FORCE ROW LEVEL SECURITY`);
    await rebuild();
    expect(await securityState()).toEqual({ enabled: false, forced: true, policies: [] });
  });
});

describe("as the application role", () => {
  const { stage, rebuild, rows, securityState } = rebuildWorld("on");

  test("rows of all tenants and the policies stay, an apply sees its event's tenant", async () => {
    const before = [await securityState(), await rows()];
    expect(await securityState()).toMatchObject({ enabled: true, forced: true });
    const tenants = [admin.tenantId, otherTenant.tenantId, SYSTEM_TENANT_ID].toSorted();
    expect((await rows()).map(({ tenantId }) => tenantId).toSorted()).toEqual(tenants);
    // System scope would count the items of the other tenants (2).
    expect((await rows()).map(({ foreignItems }) => foreignItems)).toEqual([0, 0, 0]);

    expect((await rebuild()).eventsProcessed).toBe(3);
    expect([await securityState(), await rows()]).toEqual(before);
  });

  test("another connection cannot change policies during the replay but can read", async () => {
    // The rebuild's transaction holds one pooled connection, this one gets another.
    const onSecondConnection = (statement: string) =>
      transaction(stage.db, async (tx) => {
        await asRawClient(tx).unsafe(`SET LOCAL lock_timeout = '200ms'`);
        return asRawClient(tx).unsafe(statement);
      });
    const outcomes: unknown[] = [];
    await rebuild({
      __test_onBeforeFence: async () => {
        const policyChange = `CREATE POLICY mid_rebuild ON "${LIVE_TABLE}" USING (false)`;
        outcomes.push(
          await pgCodeOf(onSecondConnection(policyChange)),
          ...(await onSecondConnection(`SELECT count(*)::int AS rows FROM "${LIVE_TABLE}"`)),
        );
      },
    });

    expect(outcomes).toEqual([LOCK_NOT_AVAILABLE, { rows: 3 }]);
    const policies = (await securityState())?.policies.map(({ name }) => name);
    expect(policies).toEqual(["kumiko_tenant_isolation"]);
  });
});
