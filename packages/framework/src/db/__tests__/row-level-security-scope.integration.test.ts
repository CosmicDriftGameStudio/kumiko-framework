// The ambient scope decides which rows a statement of the application role sees. The pool has a
// single connection, so a scope or transaction that outlives its statement hits the next one.

import { beforeEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";
import { applicationRoleUrlOf, createTestDb } from "@cosmicdrift/kumiko-testing/stack";
import type { DbTx } from "@cosmicdrift/kumiko-types/db-connection";
import type { TenantDb } from "@cosmicdrift/kumiko-types/tenant-db-types";
import { SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { hasExecutorManagedWriteCapability } from "../executor-managed-tables.ts";
import { runMigrations } from "../migrate-runner.ts";
import { applyTableRowLevelSecurity } from "../queries/ddl.ts";
import {
  ensureIdempotencyKeyIndex,
  ensureSecondaryEventIndexes,
} from "../queries/event-store-indexes.ts";
import { asRawClient, runInSavepoint, transaction } from "../query.ts";
import {
  enforceRowLevelSecurity,
  rowLevelSecurityModeOf,
} from "../row-level-security-connection.ts";
import {
  outsideRowLevelSecurityScope,
  runInRowLevelSecurityScope,
  runInSystemRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
  withRowLevelSecurityScope,
} from "../row-level-security-scope.ts";
import { createTenantDb, type TenantDbGrants } from "../tenant-db.ts";
import {
  dbStage,
  globalLabelTable,
  labelsIn,
  labelsOf,
  labelTable,
  seedRowPerTenant,
  tenantDbOf,
} from "./db-stage.ts";
import { INSUFFICIENT_PRIVILEGE, pgCodeOf } from "./rls-probe.ts";

const { admin, otherTenant } = TestUsers;
const items = labelTable("store_rls_scope_items");
const globals = globalLabelTable("store_rls_scope_global");
const OWN_ROWS = ["own", "system"];
const FOREIGN_ROWS = ["foreign", "system"];
const ALL_ROWS = ["foreign", "own", "system"];

const stage = dbStage({ poolMax: 1, tables: [items, globals] });
const pool = () => stage.unscopedDb;
const seen = (runner: unknown = pool()) => labelsOf(runner, items);
const asUser = <T>({ tenantId }: typeof admin, run: () => T): T =>
  runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantId), run);
const asSystem = <T>(run: () => T): T =>
  runInSystemRowLevelSecurityScope("test reads the rows of every tenant", run);
const insertForeign = (runner: unknown) =>
  asRawClient(runner).unsafe(
    `INSERT INTO "store_rls_scope_items" (tenant_id, label) VALUES ($1::uuid, 'forged')`,
    [otherTenant.tenantId],
  );
beforeEach(() => seedRowPerTenant(stage.db, items));

type TaggedSql = (strings: TemplateStringsArray) => Promise<Record<string, unknown>[]>;
const isTaggedSql = (value: unknown): value is TaggedSql => typeof value === "function";

describe("a pool statement", () => {
  type FileSql = { file: (path: string) => Promise<unknown[]> };
  const hasFile = (value: unknown): value is FileSql =>
    typeof value === "function" && typeof Reflect.get(value, "file") === "function";
  const SCOPE_STATE = `SELECT current_setting('kumiko.tenant_id', true) AS tenant,
    coalesce(current_setting('kumiko.scope', true), '') AS scope`;

  test("sees the rows of its scope, and without one nothing", async () => {
    expect(await asUser(admin, () => seen())).toEqual(OWN_ROWS);
    expect(await asUser(otherTenant, () => seen())).toEqual(FOREIGN_ROWS);
    expect(await asSystem(() => seen())).toEqual(ALL_ROWS);
    expect(await seen()).toEqual([]);
  });

  test.each<[string, () => Promise<unknown>, string | undefined]>([
    ["that succeeds", () => seen(), undefined],
    ["that fails", () => asRawClient(pool()).unsafe(`SELECT 1/0`), "22012"],
    ["that a policy refuses", () => insertForeign(pool()), INSUFFICIENT_PRIVILEGE],
  ])("%s leaves no scope and no open transaction", async (_case, statement, code) => {
    expect(await pgCodeOf(asUser(admin, statement))).toBe(code);

    // Outside the scope, otherwise the observing statement would open its own transaction.
    const session = await outsideRowLevelSecurityScope(() =>
      asRawClient(pool()).unsafe(`SELECT
        coalesce(current_setting('kumiko.tenant_id', true), '') AS tenant,
        coalesce(current_setting('kumiko.scope', true), '') AS scope,
        now() <> statement_timestamp() AS in_open_transaction`),
    );
    expect(session).toEqual([{ tenant: "", scope: "", in_open_transaction: false }]);
    expect(await seen()).toEqual([]);
  });

  test("never crosses tenants among 50 concurrent ones on two connections", async () => {
    const { dbName } = stage.testDb;
    const pair = await createTestDb({
      applicationRole: true,
      poolMax: 2,
      dbName,
      persistent: true,
    });
    try {
      const users = Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? admin : otherTenant));
      const reads = await Promise.all(users.map((user) => asUser(user, () => seen(pair.db))));
      expect(reads).toEqual(users.map((user) => (user === admin ? OWN_ROWS : FOREIGN_ROWS)));
    } finally {
      await pair.cleanup();
    }
  });

  // set_config is transaction-local: seeing the tenant proves the statement shared its transaction.
  test.each<[string, (file: string) => Promise<readonly unknown[]>]>([
    [
      "tagged template",
      async () => {
        const sql = pool();
        if (!isTaggedSql(sql)) throw new Error("expected a callable pool");
        return sql`SELECT current_setting('kumiko.tenant_id', true) AS tenant,
          coalesce(current_setting('kumiko.scope', true), '') AS scope`;
      },
    ],
    ["unsafe", async () => asRawClient(pool()).unsafe(SCOPE_STATE)],
    [
      "unsafe with params",
      async () => asRawClient(pool()).unsafe(`${SCOPE_STATE} WHERE $1::int = 1`, [1]),
    ],
    [
      "file",
      async (path) => {
        const sql = pool();
        if (!hasFile(sql)) throw new Error("expected a pool with file()");
        return sql.file(path);
      },
    ],
  ])("issued as %s runs inside the scoped transaction", async (_style, issue) => {
    const path = join(tmpdir(), `rls-scope-${crypto.randomUUID()}.sql`);
    await Bun.write(path, SCOPE_STATE);
    try {
      const rows = await asUser(admin, () => issue(path));
      expect([...rows]).toEqual([{ tenant: admin.tenantId, scope: "" }]);
    } finally {
      await rm(path);
    }
  });

  test("sees nothing over a system scope left on the session of its connection", async () => {
    // A startup parameter is a session default, the leak a pooled connection could carry over.
    const planted = enforceRowLevelSecurity(
      new Bun.SQL(applicationRoleUrlOf(testDatabaseUrl(), stage.testDb.dbName), {
        max: 1,
        connection: { "kumiko.scope": "system" },
      }),
    );
    try {
      const session = await outsideRowLevelSecurityScope(() =>
        asRawClient(planted).unsafe(`SELECT current_setting('kumiko.scope', true) AS scope`),
      );
      expect(session).toEqual([{ scope: "system" }]);
      expect(await seen(planted)).toEqual([]);
      expect(await transaction(planted, (tx) => seen(tx))).toEqual([]);
    } finally {
      await planted.close();
    }
  });
});

describe("a transaction", () => {
  test.each([
    ["released", "SELECT 1", undefined],
    ["rolled-back", "SELECT 1/0", "22012"],
  ])("does not keep the system scope of a %s savepoint", async (_end, lastStatement, code) => {
    const reads = await asUser(admin, () =>
      transaction(pool(), async (tx) => {
        const before = await seen(tx);
        const inside: string[][] = [];
        const savepoint = runInSavepoint(tx, async (sp) => {
          inside.push(await asSystem(() => seen(sp)));
          await asRawClient(sp).unsafe(lastStatement);
        });
        const ended = await pgCodeOf(savepoint);
        return { before, inside, ended, after: await seen(tx) };
      }),
    );
    expect(reads).toEqual({
      before: OWN_ROWS,
      inside: [ALL_ROWS],
      ended: code,
      after: OWN_ROWS,
    });
  });

  test("gives concurrent and following statements each their own scope", async () => {
    await transaction(pool(), async (tx) => {
      expect(
        await Promise.all([
          asUser(admin, () => seen(tx)),
          asSystem(() => seen(tx)),
          asUser(otherTenant, () => seen(tx)),
        ]),
      ).toEqual([OWN_ROWS, ALL_ROWS, FOREIGN_ROWS]);
      expect(await seen(tx)).toEqual([]);
    });
  });

  test("gives every tagged template the scope it is issued in", async () => {
    const reads = await transaction(pool(), async (tx: DbTx) => {
      const sql: unknown = tx;
      if (!isTaggedSql(sql)) throw new Error("expected a callable transaction handle");
      const read = (user: typeof admin) =>
        asUser(user, async () =>
          (await sql`SELECT label FROM "store_rls_scope_items" ORDER BY label`).map(
            (row) => row["label"],
          ),
        );
      return [await read(admin), await read(otherTenant), await read(admin)];
    });
    expect(reads).toEqual([OWN_ROWS, FOREIGN_ROWS, OWN_ROWS]);
  });

  test("refuses a foreign insert of a tenant after a system statement", async () => {
    const attempt = transaction(pool(), async (tx) => {
      await asSystem(() => seen(tx));
      await asUser(admin, () => insertForeign(tx));
    });
    expect(await pgCodeOf(attempt)).toBe(INSUFFICIENT_PRIVILEGE);
  });
});

describe("a TenantDb", () => {
  const grants: TenantDbGrants = {
    unsafeRaw: { reason: "unsafe raw scope test", grants: ["unsafeRaw"] },
  };
  const { tenantId } = admin;
  const rawDb = () => createTenantDb({ db: pool(), tenantId, grants });
  const systemDb = () =>
    createTenantDb({
      db: pool(),
      tenantId,
      mode: "system",
      reason: "test proves system mode sees rows of every tenant, also on unsafeRaw",
      grants,
    });

  test("in tenant mode keeps to its tenant even inside a system scope", async () => {
    expect(await labelsIn(tenantDbOf(pool(), admin), items)).toEqual(OWN_ROWS);
    expect(await asSystem(() => labelsIn(tenantDbOf(pool(), admin), items))).toEqual(OWN_ROWS);
  });

  test("in system mode sees every tenant, also through unsafeRaw()", async () => {
    expect(await labelsIn(systemDb(), items)).toEqual(ALL_ROWS);
    expect(await seen(systemDb().unsafeRaw())).toEqual(ALL_ROWS);
  });

  test("holds unsafeRaw() to its tenant, on the pool and in a transaction", async () => {
    expect(await seen(rawDb().unsafeRaw())).toEqual(OWN_ROWS);
    expect(await pgCodeOf(insertForeign(rawDb().unsafeRaw()))).toBe(INSUFFICIENT_PRIVILEGE);
    const inTransaction = transaction(pool(), (tx) =>
      seen(createTenantDb({ db: tx, tenantId, grants }).unsafeRaw()),
    );
    expect(await inTransaction).toEqual(OWN_ROWS);
  });

  test("shows every tenant through unsafeRawAllTenants(), the audited escape", async () => {
    expect(await seen(rawDb().unsafeRawAllTenants())).toEqual(ALL_ROWS);
  });

  test("hands out no raw runner without the grant", () => {
    const db = tenantDbOf(pool(), admin);
    expect(() => db.unsafeRaw()).toThrow(AccessDeniedError);
    expect(() => db.unsafeRawAllTenants()).toThrow(AccessDeniedError);
  });

  test("on a raw runner keeps the personal-data gate, without write capability", async () => {
    const denied: string[] = [];
    const personalDataGate = (tableName: string) => {
      denied.push(tableName);
      throw new AccessDeniedError({ message: "personal data denied" });
    };
    const gated = createTenantDb({ db: pool(), tenantId, grants: { ...grants, personalDataGate } });
    const runner = gated.unsafeRawAllTenants();
    expect(hasExecutorManagedWriteCapability(runner)).toBe(false);

    const inner: TenantDb = tenantDbOf(runner, admin);
    await expect(inner.insertOne(items, { label: "blocked" })).rejects.toThrow(AccessDeniedError);
    expect(denied).toContain("store_rls_scope_items");
  });

  test("writes a global table whose tenant_id column has policies", async () => {
    // Unmanaged global tables carry no tenant_id of their own; entity-derived ones do.
    await asRawClient(pool()).unsafe(`ALTER TABLE "store_rls_scope_global"
      ADD COLUMN tenant_id uuid NOT NULL DEFAULT '${SYSTEM_TENANT_ID}'`);
    await applyTableRowLevelSecurity(pool(), { ...globals, columns: items.columns });
    const globalWrites = { reason: "scope test", grants: ["globalWrites"] } as const;
    const db = createTenantDb({ db: pool(), tenantId, grants: { globalWrites } });

    expect(await db.global(globals).insertOne({ label: "new" })).toMatchObject({ label: "new" });
  });
});

describe("maintenance over the application role", () => {
  test("a migration without a tenant filter reaches every tenant and leaves no scope", async () => {
    const { applied } = await runMigrations(pool(), [
      {
        id: "0001_rewrite_labels",
        checksum: "rls-test-0001",
        statements: [`UPDATE "store_rls_scope_items" SET label = 'after'`],
      },
    ]);
    expect(applied).toEqual(["0001_rewrite_labels"]);
    expect(await seen()).toEqual([]);
    expect(await seen(stage.db)).toEqual(["after", "after", "after"]);
  });

  test("the event indexes are created inside a scope, outside a transaction", async () => {
    const ensured = asSystem(async () => {
      await ensureIdempotencyKeyIndex(pool());
      await ensureSecondaryEventIndexes(pool());
    });
    await expect(ensured).resolves.toBeUndefined();
  });
});

describe("rowLevelSecurityModeOf", () => {
  const superuser = dbStage({ applicationRole: false, tables: [] });

  test("is on for the pool of the application role, its transactions and wrappers", async () => {
    const wrapper = withRowLevelSecurityScope(pool(), { kind: "system", reason: "scope wrapper" });
    expect(rowLevelSecurityModeOf(pool())).toBe("on");
    expect(rowLevelSecurityModeOf(wrapper)).toBe("on");
    expect(await transaction(pool(), async (tx) => rowLevelSecurityModeOf(tx))).toBe("on");
    expect(rowLevelSecurityModeOf(superuser.unscopedDb)).toBe("off");
  });
});
