import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { EscapeHatchReporter } from "@cosmicdrift/kumiko-types/handlers";
import type { RawDbClient } from "../../db/connection.ts";
import { table, text, uuid } from "../../db/dialect.ts";
import { createTenantDb, createUncheckedSystemDb, type TenantDb } from "../../db/tenant-db.ts";
import { AccessDeniedError, InternalError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { getStep } from "../define-step.ts";
import { buildReadFindManyStep } from "../steps/read-find-many.ts";
import { buildReadFindOneStep } from "../steps/read-find-one.ts";
import { SYSTEM_TENANT_ID } from "../types/identifiers.ts";
import type { PipelineCtx } from "../types/step.ts";

const testTable = table("test_read", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label"),
});

// ctx.db is a TenantDb, so selectMany applies the tenant filter before reaching .unsafe(),
// which this mock uses to feed rows back.
const unsafeMock = mock(
  async (_sqlText: string, _params?: readonly unknown[]): Promise<Record<string, unknown>[]> => [],
);
const rawDb: RawDbClient = { unsafe: unsafeMock, begin: mock() };
const ownTenantId = testTenantId(1);

const reportCalls: Array<{ kind: string; reason: string }> = [];
const recordingReport: EscapeHatchReporter = (kind, reason) => {
  reportCalls.push({ kind, reason });
};

function pipelineCtx(parts: Record<string, unknown>): PipelineCtx {
  return {
    event: { type: "test", payload: {} },
    steps: {},
    scope: {},
    ...parts,
  } as unknown as PipelineCtx;
}
const mockCtx = pipelineCtx({
  db: createTenantDb({ db: rawDb, tenantId: ownTenantId }),
  obs: { log: { warn() {} } },
});
const grantedCtx = pipelineCtx({
  db: createTenantDb({
    db: rawDb,
    tenantId: ownTenantId,
    mode: "tenant",
    grants: {
      unsafeRaw: {
        reason: "fw#2914 unit test — declared cross-tenant read",
        grants: ["unsafeRaw"],
      },
      report: recordingReport,
    },
  }),
});

const run = (kind: string, args: Record<string, unknown>, ctx: PipelineCtx = mockCtx) =>
  getStep(kind)!.run({ name: "lookup", table: testTable, ...args }, ctx);

function resetMocks(): void {
  mock.clearAllMocks();
  unsafeMock.mockResolvedValue([]);
  reportCalls.length = 0;
}

const KINDS = ["read.findOne", "read.findMany"];

describe("foreign where.tenantId narrowing warning", () => {
  const warnMock = mock((_msg: string, _data?: Record<string, unknown>) => {});
  const log = {
    info() {},
    debug() {},
    warn: warnMock,
    error() {},
    child() {
      return log;
    },
  };
  const loggingCtx = { ...mockCtx, obs: { ...mockCtx.obs, log } } as unknown as PipelineCtx;

  beforeEach(resetMocks);

  it.each(KINDS)("%s warns once, pointing at unsafeAllTenants, and still narrows", async (kind) => {
    await run(kind, { where: { tenantId: "someone-else" } }, loggingCtx);

    expect(warnMock).toHaveBeenCalledTimes(1);
    const [message, data] = warnMock.mock.calls[0]!;
    expect(message).toContain("narrowed");
    expect(data?.["hint"]).toContain("unsafeAllTenants");
    const [, params] = unsafeMock.mock.calls[0]!;
    expect(params).toEqual([ownTenantId, SYSTEM_TENANT_ID]);
  });

  it.each(KINDS)("%s stays silent for own/system tenant and no tenant filter", async (kind) => {
    for (const where of [
      { tenantId: ownTenantId },
      { tenantId: [ownTenantId, SYSTEM_TENANT_ID] },
      { tenantId: { in: [ownTenantId] } },
      { tenantId: { eq: ownTenantId } },
      { id: "x" },
    ]) {
      await run(kind, { where }, loggingCtx);
    }
    expect(warnMock).not.toHaveBeenCalled();
  });
});

describe("buildReadFindOneStep", () => {
  const step = buildReadFindOneStep("lookupResult", { table: testTable, where: { id: "x" } });

  it("returns a StepInstance with kind read.findOne", () => {
    expect(step.kind).toBe("read.findOne");
    expect((step.args as { name: string }).name).toBe("lookupResult");
  });

  it("stores the result key from the name arg", () => {
    const def = getStep("read.findOne");
    expect(def?.resultKey?.(step.args as { name: string })).toBe("lookupResult");
  });
});

describe("buildReadFindManyStep", () => {
  it("returns a StepInstance with kind read.findMany", () => {
    const step = buildReadFindManyStep("myList", { table: testTable });
    expect(step.kind).toBe("read.findMany");
    expect((step.args as { name: string }).name).toBe("myList");
  });

  it("accepts an optional limit", () => {
    const step = buildReadFindManyStep("myList", { table: testTable, limit: 10 });
    expect((step.args as { limit: number }).limit).toBe(10);
  });

  it("stores unsafeAllTenants on step.args and rejects a boolean at the type level", () => {
    const reason = "fw#2914 unit test — unsafeAllTenants stored on step.args";
    const step = buildReadFindManyStep("x", { table: testTable, unsafeAllTenants: { reason } });
    expect(step.args).toMatchObject({ unsafeAllTenants: { reason } });

    // @ts-expect-error unsafeAllTenants requires { reason: string }, not a boolean
    const rejected = buildReadFindManyStep("x", { table: testTable, unsafeAllTenants: true });
    expect(rejected.args).toMatchObject({ unsafeAllTenants: true });
  });
});

describe("read step runs", () => {
  beforeEach(resetMocks);

  it("findOne returns null when no row is found", async () => {
    expect(await run("read.findOne", { where: { id: "x" } })).toBeNull();
  });

  it("findOne returns the first row when found", async () => {
    const row = { id: "abc", tenantId: "t1", label: "hello" };
    unsafeMock.mockResolvedValueOnce([row]);
    expect(await run("read.findOne", { where: { id: "abc" } })).toEqual(row);
  });

  it("findMany returns an empty array when no rows exist", async () => {
    expect(await run("read.findMany", {})).toEqual([]);
  });

  it("findMany applies the limit when specified", async () => {
    unsafeMock.mockResolvedValueOnce([{ id: "a" }, { id: "b" }]);
    await run("read.findMany", { limit: 2 });

    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [sqlText] = unsafeMock.mock.calls[0]!;
    expect(sqlText).toMatch(/LIMIT 2/);
  });

  it.each<[string, Record<string, unknown>, RegExp, unknown[]]>([
    [
      "read.findOne",
      { where: { id: "x" } },
      /"tenant_id" IN \(\$\d, \$\d\)/,
      expect.arrayContaining([ownTenantId, SYSTEM_TENANT_ID]),
    ],
    ["read.findMany", {}, /"tenant_id" IN \(\$1, \$2\)/, [ownTenantId, SYSTEM_TENANT_ID]],
  ])("%s filters by own tenant + SYSTEM_TENANT_ID", async (kind, args, filter, expected) => {
    await run(kind, args);

    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [sqlText, params] = unsafeMock.mock.calls[0]!;
    expect(sqlText).toMatch(filter);
    expect(params).toEqual(expected);
  });

  it("findOne narrows a foreign where.tenantId to the caller's own scope", async () => {
    const whereFn = mock(() => ({ tenantId: "dyn-tenant" }));
    await run("read.findOne", { where: whereFn });

    expect(whereFn).toHaveBeenCalledWith(mockCtx);
    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [sqlText, params] = unsafeMock.mock.calls[0]!;
    expect(sqlText).toMatch(/SELECT \* FROM "test_read"/);
    expect(sqlText).toMatch(/"tenant_id" IN \(\$1, \$2\)/);
    expect(params).toEqual([ownTenantId, SYSTEM_TENANT_ID]);
  });

  it.each(KINDS)("%s rejects unsafeAllTenants without a grant, before unsafe()", async (kind) => {
    const unsafeAllTenants = { reason: "fw#2914 unit test — no grant" };
    await expect(run(kind, { unsafeAllTenants })).rejects.toThrow(AccessDeniedError);
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it("rejects a placeholder unsafeAllTenants reason before touching the db", async () => {
    const args = { where: { id: "x" }, unsafeAllTenants: { reason: "todo" } };
    await expect(run("read.findOne", args)).rejects.toThrow(/placeholder/);
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it("rejects a boolean unsafeAllTenants with a framework error, not a TypeError", async () => {
    const args = { where: { id: "x" }, unsafeAllTenants: true };
    await expect(run("read.findOne", args)).rejects.toThrow(InternalError);
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it.each(KINDS)("%s with a grant skips the tenant filter, reports unsafe-raw", async (kind) => {
    const reason = "fw#2914 unit test — declared cross-tenant read";
    await run(kind, { unsafeAllTenants: { reason } }, grantedCtx);

    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [sqlText] = unsafeMock.mock.calls[0]!;
    expect(sqlText).not.toMatch(/tenant_id/);
    expect(reportCalls).toEqual([{ kind: "unsafe-raw", reason }]);
  });
});

describe("read steps in a systemScope handler", () => {
  // Mirrors createSystemScopedDbGuard (pipeline/dispatch-context-helpers.ts) — a
  // systemScope() handler's ctx.db is a Proxy that throws on first touch.
  const throwingDb = new Proxy({} as TenantDb, {
    get(_target, prop) {
      throw new Error(`ctx.db is unavailable in a systemScope() handler (read "${String(prop)}")`);
    },
  });
  const systemScopeCtx = pipelineCtx({
    db: throwingDb,
    systemDb: createUncheckedSystemDb(
      createTenantDb({
        db: rawDb,
        tenantId: testTenantId(1),
        mode: "system",
        reason: "test builds the system-mode source of a cross-tenant read step",
      }),
      undefined,
      recordingReport,
    ),
  });

  beforeEach(resetMocks);

  it("findMany with unsafeAllTenants reads via ctx.systemDb unfiltered and reports", async () => {
    const reason = "fw#2914 unit test — system-wide read step";
    await run("read.findMany", { unsafeAllTenants: { reason } }, systemScopeCtx);

    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [sqlText] = unsafeMock.mock.calls[0]!;
    expect(sqlText).not.toMatch(/tenant_id/);
    expect(reportCalls).toEqual([{ kind: "unsafe-raw", reason }]);
  });

  it("findMany without unsafeAllTenants falls through to the throwing ctx.db proxy", async () => {
    await expect(run("read.findMany", {}, systemScopeCtx)).rejects.toThrow();
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it("findMany rejects a whitespace-only reason in unsafeRaw before any query", async () => {
    const args = { unsafeAllTenants: { reason: "  " } };
    await expect(run("read.findMany", args, systemScopeCtx)).rejects.toThrow("non-empty");
    expect(unsafeMock).not.toHaveBeenCalled();
  });
});
