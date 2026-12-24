import { describe, expect, mock, test } from "bun:test";
import type { EscapeHatchReporter } from "@cosmicdrift/kumiko-types/handlers";
import { table, text, uuid } from "../../db/dialect.ts";
import { createTenantDb, createUncheckedSystemDb, type TenantDb } from "../../db/tenant-db.ts";
import { AccessDeniedError, InternalError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { buildReadFindManyStep } from "../steps/read-find-many.ts";
import { SYSTEM_TENANT_ID } from "../types/identifiers.ts";
import { pipelineCtx, recordingDb, runStep } from "./_step-fixtures.ts";

const testTable = table("test_read", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label"),
});
const tenantId = testTenantId(1);
const ownScope = [tenantId, SYSTEM_TENANT_ID];
const reason = "unit test of a declared cross-tenant read";

// Mirrors createSystemScopedDbGuard (pipeline/dispatch-context-helpers.ts): the ctx.db of a
// systemScope() handler is a Proxy that throws on first touch.
const throwingDb = new Proxy({} as TenantDb, {
  get(_target, prop) {
    throw new Error(`ctx.db is unavailable in a systemScope() handler (read "${String(prop)}")`);
  },
});

/** A read step run against a recording connection, in a plain, granted or systemScope handler. */
function setup(handler: "plain" | "granted" | "systemScope", rows: Record<string, unknown>[] = []) {
  const { rawDb, unsafe, statement } = recordingDb(rows);
  const reported: unknown[][] = [];
  const report: EscapeHatchReporter = (...call) => {
    reported.push(call);
  };
  const warn = mock((_message: string, _data?: Record<string, unknown>) => {});
  const unsafeRaw = { reason, grants: ["unsafeRaw"] } as const;
  const systemDb = () =>
    createTenantDb({
      db: rawDb,
      tenantId,
      mode: "system",
      reason: "test: source of a system-wide read",
    });
  const parts = {
    plain: () => ({ db: createTenantDb({ db: rawDb, tenantId }) }),
    granted: () => ({
      db: createTenantDb({ db: rawDb, tenantId, mode: "tenant", grants: { unsafeRaw, report } }),
    }),
    systemScope: () => ({
      db: throwingDb,
      systemDb: createUncheckedSystemDb(systemDb(), undefined, report),
    }),
  };
  const ctx = pipelineCtx({ ...parts[handler](), obs: { log: { warn } } });
  const run = (kind: string, args: object = {}) =>
    runStep(kind, { name: "lookup", table: testTable, ...args }, ctx);
  return { ctx, run, unsafe, statement, reported, warn };
}

describe.each(["read.findOne", "read.findMany"])("%s", (kind) => {
  test("filters by own tenant and system tenant", async () => {
    const { run, unsafe, statement } = setup("plain");
    await run(kind);
    expect(unsafe).toHaveBeenCalledTimes(1);
    expect(statement().sqlText).toMatch(/SELECT \* FROM "test_read"/);
    expect(statement().sqlText).toMatch(/"tenant_id" IN \(\$1, \$2\)/);
    expect(statement().params).toEqual(ownScope);
  });

  test("narrows a foreign tenant filter and warns once, pointing at unsafeAllTenants", async () => {
    const { ctx, run, statement, warn } = setup("plain");
    const where = mock(() => ({ tenantId: "someone-else" }));
    await run(kind, { where });

    expect(where).toHaveBeenCalledWith(ctx);
    expect(statement().sqlText).toMatch(/"tenant_id" IN \(\$1, \$2\)/);
    expect(statement().params).toEqual(ownScope);
    const hint = expect.stringContaining("unsafeAllTenants");
    expect(warn.mock.calls).toEqual([
      [expect.stringContaining("narrowed"), expect.objectContaining({ hint })],
    ]);
  });

  test.each([
    { tenantId },
    { tenantId: ownScope },
    { tenantId: { in: [tenantId] } },
    { tenantId: { eq: tenantId } },
    { id: "x" },
  ])("does not warn for %j", async (where) => {
    const { run, warn } = setup("plain");
    await run(kind, { where });
    expect(warn).not.toHaveBeenCalled();
  });

  test("rejects unsafeAllTenants without a grant, before any query", async () => {
    const { run, unsafe } = setup("plain");
    await expect(run(kind, { unsafeAllTenants: { reason } })).rejects.toThrow(AccessDeniedError);
    expect(unsafe).not.toHaveBeenCalled();
  });

  test("with a grant skips the tenant filter and reports unsafe-raw", async () => {
    const { run, unsafe, statement, reported } = setup("granted");
    await run(kind, { unsafeAllTenants: { reason } });
    expect(unsafe).toHaveBeenCalledTimes(1);
    expect(statement().sqlText).not.toMatch(/tenant_id/);
    expect(reported).toEqual([["unsafe-raw", reason]]);
  });
});

describe("read results", () => {
  const rows = [{ id: "abc", label: "hello" }, { id: "b" }];

  test.each([
    ["read.findOne", [], null],
    ["read.findOne", rows, rows[0]],
    ["read.findMany", [], []],
    ["read.findMany", rows, rows],
  ])("%s with rows %j", async (kind, found, result) => {
    const { run } = setup("plain", found);
    expect(await run(kind)).toEqual(result);
  });

  test("findMany applies the limit", async () => {
    const { run, statement } = setup("plain");
    await run("read.findMany", { limit: 2 });
    expect(statement().sqlText).toMatch(/LIMIT 2/);
  });
});

describe("unsafeAllTenants", () => {
  test("is kept on step.args and rejects a boolean at the type level", () => {
    const step = buildReadFindManyStep("x", { table: testTable, unsafeAllTenants: { reason } });
    expect(step.args).toMatchObject({ unsafeAllTenants: { reason } });

    // @ts-expect-error unsafeAllTenants requires { reason: string }, not a boolean
    const rejected = buildReadFindManyStep("x", { table: testTable, unsafeAllTenants: true });
    expect(rejected.args).toMatchObject({ unsafeAllTenants: true });
  });

  test("a boolean is a framework error, not a TypeError", async () => {
    const { run, unsafe } = setup("plain");
    await expect(run("read.findOne", { unsafeAllTenants: true })).rejects.toThrow(InternalError);
    expect(unsafe).not.toHaveBeenCalled();
  });

  test.each([
    ["plain", "read.findOne", { unsafeAllTenants: { reason: "todo" } }, /placeholder/],
    ["systemScope", "read.findMany", { unsafeAllTenants: { reason: "  " } }, /non-empty/],
    ["systemScope", "read.findMany", {}, /ctx\.db is unavailable/],
  ] as const)("in a %s handler %s with %j is refused before any query", async (...testRow) => {
    const [handler, kind, args, message] = testRow;
    const { run, unsafe } = setup(handler);
    await expect(run(kind, args)).rejects.toThrow(message);
    expect(unsafe).not.toHaveBeenCalled();
  });

  test("in a systemScope handler it reads through ctx.systemDb and reports", async () => {
    const { run, unsafe, statement, reported } = setup("systemScope");
    await run("read.findMany", { unsafeAllTenants: { reason } });
    expect(unsafe).toHaveBeenCalledTimes(1);
    expect(statement().sqlText).not.toMatch(/tenant_id/);
    expect(reported).toEqual([["unsafe-raw", reason]]);
  });
});
