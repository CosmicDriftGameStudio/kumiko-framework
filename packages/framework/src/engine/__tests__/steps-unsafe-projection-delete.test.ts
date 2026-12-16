import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { RawDbClient } from "../../db/connection.ts";
import { table, text, uuid } from "../../db/dialect.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { getStep } from "../define-step.ts";
import { createEntity, createTextField } from "../index.ts";
import { buildUnsafeProjectionDeleteStep } from "../steps/unsafe-projection-delete.ts";
import type { PipelineCtx } from "../types/step.ts";

const testTable = table("test_projection", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label"),
});

// bun-db path: step calls deleteMany(tenantDbRunner(ctx.db), table, where) which
// lands on asRawClient(runner).unsafe(sqlText, params).
const unsafeMock = mock(
  async (_sqlText: string, _params?: readonly unknown[]): Promise<unknown[]> =>
    Object.assign([] as unknown[], { count: 0 }),
);
const rawDb: RawDbClient = { unsafe: unsafeMock, begin: mock() };
const ctxDb = createTenantDb({ db: rawDb, tenantId: testTenantId(1) });

const mockCtx = {
  db: ctxDb,
  event: { type: "test", payload: {} },
  steps: {},
  scope: {},
} as unknown as PipelineCtx;

describe("buildUnsafeProjectionDeleteStep", () => {
  it("returns a StepInstance with kind unsafeProjectionDelete", () => {
    const step = buildUnsafeProjectionDeleteStep({
      table: testTable,
      where: () => ({}),
    });
    expect(step.kind).toBe("unsafeProjectionDelete");
    expect(step.args).toMatchObject({ table: testTable });
  });

  it("accepts a static where clause", () => {
    const step = buildUnsafeProjectionDeleteStep({
      table: testTable,
      where: { id: "x" },
    });
    expect(step.args).toHaveProperty("table");
  });
});

describe("unsafeProjectionDelete run", () => {
  beforeEach(() => {
    mock.clearAllMocks();
  });

  it("issues DELETE ... WHERE ... with the resolved where clause", async () => {
    const stepDef = getStep("unsafeProjectionDelete");
    expect(stepDef).toBeDefined();

    await stepDef!.run({ table: testTable, where: { id: "abc" } }, mockCtx);

    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [sqlText, params] = unsafeMock.mock.calls[0]!;
    expect(sqlText).toMatch(/DELETE FROM "test_projection"/);
    expect(sqlText).toMatch(/"id" = \$1/);
    expect(params).toContain("abc");
  });

  it("scopes a where without tenantId to the tenant of ctx.db", async () => {
    const stepDef = getStep("unsafeProjectionDelete");

    await stepDef!.run({ table: testTable, where: { id: "abc" } }, mockCtx);

    const [sqlText, params] = unsafeMock.mock.calls[0]!;
    expect(sqlText).toMatch(/"tenant_id" = \$/);
    expect(params).toContain(testTenantId(1));
  });

  it("leaves a where without tenantId untouched on a system-mode connection", async () => {
    const stepDef = getStep("unsafeProjectionDelete");
    const systemCtx = {
      ...mockCtx,
      db: createTenantDb({
        db: rawDb,
        tenantId: testTenantId(1),
        mode: "system",
        reason: "test: cross-tenant projection purge",
      }),
    } as unknown as PipelineCtx;

    await stepDef!.run({ table: testTable, where: { label: "x" } }, systemCtx);

    const [sqlText, params] = unsafeMock.mock.calls[0]!;
    expect(sqlText).not.toMatch(/"tenant_id"/);
    expect(params).toEqual(["x"]);
  });

  it("rejects an r.entity table at run time", async () => {
    const stepDef = getStep("unsafeProjectionDelete");
    const entityTable = buildEntityTable(
      createEntity({
        name: "deleteStepProbe",
        fields: { title: createTextField({ required: true, personal: false, reason: "test" }) },
      }),
    );

    await expect(
      stepDef!.run({ table: entityTable, where: { id: "abc" } }, mockCtx),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it("resolves a function where-clause before calling delete", async () => {
    const stepDef = getStep("unsafeProjectionDelete");

    const whereFn = mock(() => ({ tenantId: testTenantId(1) }));
    await stepDef!.run({ table: testTable, where: whereFn }, mockCtx);

    expect(whereFn).toHaveBeenCalledWith(mockCtx);
    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [, params] = unsafeMock.mock.calls[0]!;
    expect(params).toEqual([testTenantId(1)]);
  });

  it("rejects a where whose tenantId belongs to another tenant than ctx.db", async () => {
    const stepDef = getStep("unsafeProjectionDelete");

    await expect(
      stepDef!.run({ table: testTable, where: { tenantId: testTenantId(2) } }, mockCtx),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it("lets a system-mode connection delete another tenant on purpose", async () => {
    const stepDef = getStep("unsafeProjectionDelete");
    const systemCtx = {
      ...mockCtx,
      db: createTenantDb({
        db: rawDb,
        tenantId: testTenantId(1),
        mode: "system",
        reason: "test: cross-tenant projection purge",
      }),
    } as unknown as PipelineCtx;

    await stepDef!.run({ table: testTable, where: { tenantId: testTenantId(2) } }, systemCtx);

    const [, params] = unsafeMock.mock.calls[0]!;
    expect(params).toEqual([testTenantId(2)]);
  });
});
