import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { RawDbClient } from "../../db/connection.ts";
import { table, text, uuid } from "../../db/dialect.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { snapshotsTable } from "../../event-store/snapshot.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { getStep } from "../define-step.ts";
import { createEntity, createTextField } from "../index.ts";
import { buildUnsafeProjectionUpsertStep } from "../steps/unsafe-projection-upsert.ts";
import type { PipelineCtx } from "../types/step.ts";

const testTable = table("test_projection", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  externalId: text("external_id").notNull().unique(),
  label: text("label"),
});

// New bun-db path: step uses asRawClient(tenantDbRunner(ctx.db)).unsafe(sqlText, params).
// Capture the raw SQL string + params per call instead of the old
// insert/values/onConflictDoUpdate chain.
const unsafeMock = mock(async (_sqlText: string, _params?: readonly unknown[]) => []);
const rawDb: RawDbClient = { unsafe: unsafeMock, begin: (fn) => fn(rawDb) };
const ctxDb = createTenantDb({ db: rawDb, tenantId: testTenantId(1) });

const mockCtx = {
  db: ctxDb,
  event: { type: "test", payload: {} },
  steps: {},
  scope: {},
} as unknown as PipelineCtx;

describe("buildUnsafeProjectionUpsertStep", () => {
  it("returns a StepInstance with kind unsafeProjectionUpsert", () => {
    const step = buildUnsafeProjectionUpsertStep({
      table: testTable,
      on: ["externalId"],
      row: { tenantId: "t1", externalId: "e1", label: "hello" },
    });
    expect(step.kind).toBe("unsafeProjectionUpsert");
    expect(step.args).toMatchObject({
      table: testTable,
      on: ["externalId"],
    });
  });

  it("accepts a static row resolver", () => {
    const step = buildUnsafeProjectionUpsertStep({
      table: testTable,
      on: ["externalId"],
      row: { tenantId: "t1", externalId: "e1" },
    });
    expect((step.args as { row: unknown }).row).toEqual({ tenantId: "t1", externalId: "e1" });
  });

  it("accepts a function row resolver", () => {
    const resolver = mock(() => ({ tenantId: "t1", externalId: "e1" }));
    const step = buildUnsafeProjectionUpsertStep({
      table: testTable,
      on: ["externalId"],
      row: resolver,
    });
    expect(typeof (step.args as { row: unknown }).row).toBe("function");
  });

  it("accepts multiple conflict key columns", () => {
    const step = buildUnsafeProjectionUpsertStep({
      table: testTable,
      on: ["tenantId", "externalId"],
      row: { tenantId: "t1", externalId: "e1" },
    });
    expect((step.args as { on: string[] }).on).toEqual(["tenantId", "externalId"]);
  });
});

describe("unsafeProjectionUpsert run", () => {
  beforeEach(() => {
    mock.clearAllMocks();
  });

  it("rejects an r.entity table and an event-store table at run time", async () => {
    const stepDef = getStep("unsafeProjectionUpsert");
    const entityTable = buildEntityTable(
      createEntity({
        name: "upsertStepProbe",
        fields: { title: createTextField({ required: true, personal: false, reason: "test" }) },
      }),
    );

    for (const target of [entityTable, snapshotsTable]) {
      await expect(
        stepDef!.run({ table: target, on: ["id"], row: { id: "x" } }, mockCtx),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it("throws when a conflict-key column does not exist on the table", async () => {
    const stepDef = getStep("unsafeProjectionUpsert");
    expect(stepDef).toBeDefined();

    await expect(
      stepDef!.run(
        {
          table: testTable,
          on: ["nonExistentColumn"],
          row: { tenantId: "t1" },
        },
        mockCtx,
      ),
    ).rejects.toThrow(/column "nonExistentColumn" not found/);
  });

  it("builds conflict targets from the `on` keys and excludes them from updateSet", async () => {
    const stepDef = getStep("unsafeProjectionUpsert");
    const row = { tenantId: "t1", externalId: "e1", label: "hello" };

    await stepDef!.run({ table: testTable, on: ["tenantId", "externalId"], row }, mockCtx);

    expect(unsafeMock).toHaveBeenCalledTimes(1);
    const [sqlText, params] = unsafeMock.mock.calls[0]!;
    expect(sqlText).toMatch(/INSERT INTO "test_projection"/);
    expect(sqlText).toMatch(/ON CONFLICT \("tenant_id", "external_id"\) DO UPDATE SET/);
    // SET clause excludes the conflict-key columns but includes the others (label).
    expect(sqlText).toMatch(/SET "label" = \$/);
    expect(sqlText).not.toMatch(/SET .*"external_id" = \$/);
    expect(params).toEqual(["t1", "e1", "hello", "hello"]);
  });

  it("rejects a conflict key without tenantId on a tenant-scoped table", async () => {
    const stepDef = getStep("unsafeProjectionUpsert");

    await expect(
      stepDef!.run(
        { table: testTable, on: ["externalId"], row: { tenantId: "t1", externalId: "e1" } },
        mockCtx,
      ),
    ).rejects.toThrow(/"tenantId" must be part of the conflict key/);
    expect(unsafeMock).not.toHaveBeenCalled();
  });

  it("calls INSERT ... ON CONFLICT DO UPDATE with the resolved row + conflict targets", async () => {
    const stepDef = getStep("unsafeProjectionUpsert");

    await stepDef!.run(
      {
        table: testTable,
        on: ["tenantId", "externalId"],
        row: { tenantId: "t1", externalId: "e1", label: "hi" },
      },
      mockCtx,
    );

    expect(unsafeMock).toHaveBeenCalled();
    const [sqlText] = unsafeMock.mock.calls[0]!;
    expect(sqlText).toMatch(/INSERT INTO "test_projection"/);
    expect(sqlText).toMatch(/ON CONFLICT \("tenant_id", "external_id"\) DO UPDATE/);
  });
});
