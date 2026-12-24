// The policies themselves: the DDL that a push, a migration and a rebuild leave in the catalog,
// and what they let a role without BYPASSRLS do. No TenantDb takes part, so nothing else can
// keep the tenants apart here.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { seedRows, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import type { DbTx } from "../connection.ts";
import type { EntityTableMeta } from "../entity-table-meta.ts";
import { type RowLevelSecurityChange, renderRowLevelSecurityChanges } from "../migrate-rls-diff.ts";
import { applyTableRowLevelSecurity } from "../queries/ddl.ts";
import { assertRebuildableRowLevelSecurity } from "../queries/rebuild-rls-guard.ts";
import { readRowLevelSecurityState } from "../queries/rls-catalog.ts";
import {
  buildShadowTable,
  ensureRebuildSchema,
  PROJECTION_REBUILD_SCHEMA,
  swapShadowIntoLive,
} from "../queries/shadow-swap.ts";
import { asRawClient, transaction } from "../query.ts";
import { SYSTEM_SCOPE, tenantRowLevelSecurityFor } from "../render-rls-ddl.ts";
import { unsafePushTables } from "../table-push.ts";
import {
  dbStage,
  globalLabelTable,
  labelsOf,
  labelTable,
  openTransaction,
  seedRowPerTenant,
} from "./db-stage.ts";
import {
  asProbe,
  createProbeRole,
  grantProbeDml,
  INSUFFICIENT_PRIVILEGE,
  type ProbeRunner,
  type ProbeSettings,
  pgCodeOf,
  visibleTenants,
} from "./rls-probe.ts";

const own = TestUsers.admin.tenantId;
const foreign = TestUsers.otherTenant.tenantId;
const items = labelTable("store_rls_items");
const textItems = labelTable("store_rls_text_items", { tenantIdType: "text" });

const stage = dbStage({ applicationRole: false, tables: [items, textItems] });
const run = <T>(statement: string) => asRawClient(stage.db).unsafe<T>(statement);
const push = (table: EntityTableMeta, rowLevelSecurity?: "on") =>
  unsafePushTables(stage.db, { table }, undefined, { rowLevelSecurity });
const isolate = (table: EntityTableMeta) => push(table, "on");
const stateOf = ({ tableName }: EntityTableMeta) =>
  readRowLevelSecurityState(stage.db, "public", tableName);

const UNPROTECTED = { enabled: false, forced: false, policies: [] };
const policiesNamed = (...names: string[]) =>
  names.map((name) => expect.objectContaining({ name }));
const ISOLATED = {
  enabled: true,
  forced: true,
  policies: policiesNamed("kumiko_system_tenant_read", "kumiko_tenant_isolation"),
};

beforeAll(async () => {
  await isolate(items);
  await isolate(textItems);
  await createProbeRole(stage.db);
  await grantProbeDml(stage.db, [items.tableName, textItems.tableName]);
  await ensureRebuildSchema(stage.db);
});

describe("DDL", () => {
  test("a push isolates a uuid or text tenant_id, a second one changes nothing", async () => {
    for (const table of [items, textItems]) {
      const before = await stateOf(table);
      expect(before).toEqual(ISOLATED);
      await isolate(table);
      expect(await stateOf(table)).toEqual(before);
    }
  });

  test("a push with it off, or of a table without tenant_id, adds nothing", async () => {
    const off = labelTable("store_rls_off");
    const global = globalLabelTable("store_rls_global");
    await push(off);
    await isolate(global);

    expect(await stateOf(off)).toEqual(UNPROTECTED);
    expect(await stateOf(global)).toEqual(UNPROTECTED);
  });

  test("a push against the previous table isolates it as well", async () => {
    const table = labelTable("store_rls_late");
    await push(table);
    expect(await stateOf(table)).toEqual(UNPROTECTED);

    await unsafePushTables(stage.db, { table }, { table }, { rowLevelSecurity: "on" });

    expect(await stateOf(table)).toEqual(ISOLATED);
  });

  test("two parallel pushes both succeed", async () => {
    const table = labelTable("store_rls_raced");
    await push(table);
    await Promise.all([isolate(table), isolate(table)]);
    expect(await stateOf(table)).toEqual(ISOLATED);
  });

  test("a migration enables and disables", async () => {
    const table = labelTable("store_rls_changes");
    const { tableName } = table;
    const spec = tenantRowLevelSecurityFor(table);
    if (!spec) throw new Error("labelTable must have a tenant_id column");
    async function migrate(change: RowLevelSecurityChange) {
      const lines = renderRowLevelSecurityChanges([change]);
      for (const line of lines.filter((l) => l !== "" && !l.startsWith("--"))) await run(line);
    }
    await push(table);

    await migrate({ kind: "enable", tableName, next: spec });
    expect(await stateOf(table)).toEqual(ISOLATED);

    await migrate({ kind: "disable", tableName, previous: spec });
    expect(await stateOf(table)).toEqual(UNPROTECTED);
  });

  test("an already isolated table is neither locked nor altered again", async () => {
    await run(`CREATE TABLE ddl_log (tag text)`);
    await run(`CREATE FUNCTION log_ddl() RETURNS event_trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO ddl_log SELECT command_tag FROM pg_event_trigger_ddl_commands(); END $$`);
    await run(`CREATE EVENT TRIGGER log_ddl_end ON ddl_command_end EXECUTE FUNCTION log_ddl()`);
    const holder = await openTransaction(stage.testDb.outsideTransactionDb, (tx) =>
      asRawClient(tx).unsafe(`LOCK TABLE "store_rls_items" IN ACCESS EXCLUSIVE MODE`),
    );
    try {
      const outcome = await Promise.race([
        applyTableRowLevelSecurity(stage.db, items).then(() => "done"),
        Bun.sleep(1500).then(() => "blocked"),
      ]);
      expect(outcome).toBe("done");
    } finally {
      await holder.release();
      await run(`DROP EVENT TRIGGER log_ddl_end`);
    }
    expect(await run(`SELECT tag FROM ddl_log`)).toStrictEqual([]);
  });

  test("a table that lost FORCE gets it back", async () => {
    const table = labelTable("store_rls_unforced");
    await isolate(table);
    await run(`ALTER TABLE "store_rls_unforced" NO FORCE ROW LEVEL SECURITY`);
    expect(await stateOf(table)).toMatchObject({ enabled: true, forced: false });

    await applyTableRowLevelSecurity(stage.db, table);

    expect(await stateOf(table)).toEqual(ISOLATED);
  });
});

describe("enforcement", () => {
  const TEXT_TENANT = "text-tenant-a";
  const asOwn = <T>(probe: (raw: ProbeRunner) => Promise<T>) =>
    asProbe(stage.db, { tenantId: own }, probe);
  const insertFor = (tenantId: string) => (raw: ProbeRunner) =>
    pgCodeOf(raw.unsafe(`INSERT INTO "store_rls_items" (tenant_id) VALUES ($1::uuid)`, [tenantId]));
  beforeEach(() => seedRowPerTenant(stage.db, items));

  test.each<[string, ProbeSettings, string[]]>([
    ["no setting", {}, []],
    ["an empty tenant", { tenantId: "" }, []],
    ["a tenant", { tenantId: own }, [own, SYSTEM_TENANT_ID]],
    ["the system scope", { scope: SYSTEM_SCOPE }, [own, foreign, SYSTEM_TENANT_ID]],
  ])("%s sees its rows only", async (_case, settings, tenants) => {
    const visible = await asProbe(stage.db, settings, (raw) =>
      visibleTenants(raw, "store_rls_items"),
    );
    expect(visible).toEqual(tenants.sort());
  });

  test("a tenant inserts for itself only, the system scope for any tenant", async () => {
    expect(await asOwn(insertFor(own))).toBeUndefined();
    expect(await asOwn(insertFor(foreign))).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await asOwn(insertFor(SYSTEM_TENANT_ID))).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await asProbe(stage.db, { scope: SYSTEM_SCOPE }, insertFor(foreign))).toBeUndefined();
  });

  test.each([
    `UPDATE "store_rls_items" SET label = 'changed' RETURNING tenant_id`,
    `DELETE FROM "store_rls_items" RETURNING tenant_id`,
  ])("%s reaches the own row only", async (statement) => {
    expect(await asOwn((raw) => raw.unsafe(statement))).toEqual([{ tenant_id: own }]);
  });

  test("an own row cannot move to another tenant", async () => {
    const move = `UPDATE "store_rls_items" SET tenant_id = $1::uuid WHERE label = 'own'`;
    expect(await asOwn((raw) => pgCodeOf(raw.unsafe(move, [foreign])))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });

  test("ON CONFLICT DO UPDATE reaches the own row, never a foreign or system one", async () => {
    const conflictWith = (label: string, action: string) => (raw: ProbeRunner) =>
      raw.unsafe(
        `INSERT INTO "store_rls_items" (id, tenant_id) VALUES ($1::uuid, $2::uuid)
          ON CONFLICT (id) ${action} RETURNING label`,
        [idOf.get(label), own],
      );
    const seeded = await run<{ id: string; label: string }>(
      `SELECT id, label FROM "store_rls_items"`,
    );
    const idOf = new Map(seeded.map(({ id, label }) => [label, id]));
    const hijack = `DO UPDATE SET label = 'hijacked'`;

    expect(await asOwn(conflictWith("own", hijack))).toEqual([{ label: "hijacked" }]);
    for (const label of ["foreign", "system"]) {
      const refused = await asOwn((raw) => pgCodeOf(conflictWith(label, hijack)(raw)));
      expect(refused).toBe(INSUFFICIENT_PRIVILEGE);
    }
    expect(await asOwn(conflictWith("foreign", "DO NOTHING"))).toStrictEqual([]);
    expect(await labelsOf(stage.db, items)).toEqual(["foreign", "own", "system"]);
  });

  test("a text tenant_id isolates the same way", async () => {
    const tenants = [SYSTEM_TENANT_ID, TEXT_TENANT, "text-tenant-b"];
    await seedRows(
      stage.db,
      textItems,
      tenants.map((tenantId) => ({ tenantId })),
    );
    const outcome = await asProbe(stage.db, { tenantId: TEXT_TENANT }, async (raw) => ({
      visible: await visibleTenants(raw, "store_rls_text_items"),
      foreignInsert: await pgCodeOf(
        raw.unsafe(`INSERT INTO "store_rls_text_items" (tenant_id) VALUES ('text-tenant-b')`),
      ),
    }));
    expect(outcome).toEqual({
      visible: [SYSTEM_TENANT_ID, TEXT_TENANT],
      foreignInsert: INSUFFICIENT_PRIVILEGE,
    });
  });
});

describe("a projection rebuild", () => {
  const swap = (table: EntityTableMeta) =>
    transaction(stage.db, async (tx: DbTx) => {
      await buildShadowTable(tx, table);
      await swapShadowIntoLive(tx, table.tableName);
    });

  test("waits out an in-flight ENABLE and CREATE POLICY and carries them over", async () => {
    const table = labelTable("store_swap_inflight");
    await push(table);
    const enabler = await openTransaction(stage.db, async (tx) => {
      const raw = asRawClient(tx);
      await raw.unsafe(`ALTER TABLE "store_swap_inflight" ENABLE ROW LEVEL SECURITY`);
      await raw.unsafe(`CREATE POLICY in_flight ON "store_swap_inflight" USING (true)`);
    });
    const swapped = swap(table);
    try {
      await waitFor(async () => {
        const waiting = await run(`SELECT 1 FROM pg_locks
          WHERE NOT granted AND relation = 'public.store_swap_inflight'::regclass`);
        return waiting.length > 0;
      });
    } finally {
      await enabler.release();
    }
    await swapped;

    expect(await stateOf(table)).toEqual({
      enabled: true,
      forced: false,
      policies: policiesNamed("in_flight"),
    });
  });

  test("rolls back as a whole when a policy cannot be restored", async () => {
    const table = labelTable("store_swap_rollback");
    await isolate(table);
    // The shadow has no `extra` column, so recreating needs_extra must fail.
    await run(`ALTER TABLE "store_swap_rollback" ADD COLUMN extra boolean`);
    await run(`CREATE POLICY needs_extra ON "store_swap_rollback"
      AS RESTRICTIVE FOR UPDATE TO PUBLIC USING (extra IS NOT TRUE)`);
    await seedRowPerTenant(stage.db, table);
    const before = await stateOf(table);
    expect(before?.policies).toEqual([...ISOLATED.policies, ...policiesNamed("needs_extra")]);

    await expect(swap(table)).rejects.toThrow(/extra/);

    expect(await stateOf(table)).toEqual(before);
    expect(await labelsOf(stage.db, table)).toEqual(["foreign", "own", "system"]);
    const shadow = `${PROJECTION_REBUILD_SCHEMA}.store_swap_rollback`;
    expect(await run(`SELECT to_regclass('${shadow}')::text AS shadow`)).toEqual([
      { shadow: null },
    ]);
  });

  describe("assertRebuildableRowLevelSecurity", () => {
    const check = (table: EntityTableMeta) =>
      transaction(stage.db, (tx) => assertRebuildableRowLevelSecurity(tx, table));

    test("passes our policies, a further permissive one and no protection", async () => {
      const [on, off] = [labelTable("store_guard_ok"), labelTable("store_guard_off")];
      await isolate(on);
      await push(off);
      await run(`CREATE POLICY foreign_permissive ON "store_guard_ok"
        AS PERMISSIVE FOR UPDATE TO PUBLIC USING (false)`);

      await expect(check(on)).resolves.toBeUndefined();
      await expect(check(off)).resolves.toBeUndefined();
    });

    test.each([
      [
        "a restrictive policy",
        "store_guard_restrictive",
        `CREATE POLICY hand_restrictive ON "store_guard_restrictive"
          AS RESTRICTIVE FOR SELECT TO PUBLIC USING (true)`,
        /public\.store_guard_restrictive.*hand_restrictive \(RESTRICTIVE SELECT\)/,
      ],
      [
        "a missing tenant isolation",
        "store_guard_missing",
        `DROP POLICY kumiko_tenant_isolation ON "store_guard_missing"`,
        /public\.store_guard_missing/,
      ],
      [
        "a tenant isolation without the system scope branch",
        "store_guard_expr",
        `ALTER POLICY kumiko_tenant_isolation ON "store_guard_expr" USING
          (tenant_id = NULLIF(current_setting('kumiko.tenant_id', true), '')::uuid)`,
        /public\.store_guard_expr/,
      ],
    ])("refuses %s and names the table", async (_case, tableName, ddl, message) => {
      const table = labelTable(tableName);
      await isolate(table);
      await run(ddl);
      await expect(check(table)).rejects.toThrow(message);
    });
  });
});
