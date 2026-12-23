import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  type EntityDefinition,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { pushEntityProjectionTables } from "../push-entity-projection-tables.ts";
import { setupTestStack } from "../test-stack.ts";

function freshDbName(tag: string): string {
  return `kumiko_test_${tag}_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

const requiredName = createTextField({ personal: false, reason: "test_fixture", required: true });
const optionalText = createTextField({ personal: false, reason: "test_fixture" });

function entityFeature(featureName: string, entity: EntityDefinition) {
  return defineFeature(featureName, (r) => {
    r.entity(entity);
  });
}

function creatableWidgetFeature(featureName: string, widget: EntityDefinition) {
  return defineFeature(featureName, (r) => {
    r.entity(widget);
    r.writeHandler(defineEntityCreateHandler("widget", widget, { access: { roles: ["Admin"] } }));
  });
}

// Boots `v1` on a fresh database, then `v2` on the same one, and runs the checks against `v2`.
async function withSecondBoot(
  dbName: string,
  v1: FeatureDefinition,
  v2: FeatureDefinition,
  run: (secondBoot: Awaited<ReturnType<typeof setupTestStack>>) => Promise<void>,
): Promise<void> {
  // Owns the actual DROP DATABASE on cleanup.
  const firstBoot = await setupTestStack({ features: [v1], dbName });
  try {
    await pushEntityProjectionTables(firstBoot, firstBoot.registry);
    const secondBoot = await setupTestStack({ features: [v2], dbName, persistentDb: true });
    try {
      await run(secondBoot);
    } finally {
      await secondBoot.cleanup();
    }
  } finally {
    await firstBoot.cleanup();
  }
}

describe("pushEntityProjectionTables — persistent dev DB column sync", () => {
  test("a nullable field added after the first boot is backfilled without manual DDL", async () => {
    const table = "colsync_nullable_widgets";
    const v1 = createEntity({ name: "widget", table, fields: { name: requiredName } });
    const v2 = createEntity({
      name: "widget",
      table,
      fields: { name: requiredName, note: optionalText },
    });

    await withSecondBoot(
      freshDbName("colsync_nullable"),
      entityFeature("colsync-nullable", v1),
      creatableWidgetFeature("colsync-nullable", v2),
      async (secondBoot) => {
        await pushEntityProjectionTables(secondBoot, secondBoot.registry);
        const created = await secondBoot.http.writeOk<{ data: { note: string } }>(
          "colsync-nullable:write:widget:create",
          { name: "backfilled widget", note: "backfilled via HTTP write" },
          TestUsers.admin,
        );
        expect(created.data.note).toBe("backfilled via HTTP write");
      },
    );
  });

  test("a required field with no default added after the first boot fails with a clear, actionable error", async () => {
    const table = "colsync_required_gadgets";
    const v1 = createEntity({ name: "gadget", table, fields: { name: requiredName } });
    const v2 = createEntity({
      name: "gadget",
      table,
      fields: { name: requiredName, serial: requiredName },
    });

    await withSecondBoot(
      freshDbName("colsync_required"),
      entityFeature("colsync-required", v1),
      entityFeature("colsync-required", v2),
      async (secondBoot) => {
        const push = () => pushEntityProjectionTables(secondBoot, secondBoot.registry);
        await expect(push()).rejects.toThrow(/serial.*no default/i);
        await expect(push()).rejects.toThrow(/dropdb/);
      },
    );
  });

  test("a unique index declared after the first boot is created on the existing table", async () => {
    const table = "colsync_unique_widgets";
    const v1 = createEntity({ name: "widget", table, fields: { name: requiredName } });
    const v2 = createEntity({
      name: "widget",
      table,
      fields: { name: requiredName, code: optionalText },
      indexes: [{ columns: ["code"], unique: true }],
    });

    await withSecondBoot(
      freshDbName("colsync_unique"),
      entityFeature("colsync-unique", v1),
      creatableWidgetFeature("colsync-unique", v2),
      async (secondBoot) => {
        await pushEntityProjectionTables(secondBoot, secondBoot.registry);
        await secondBoot.http.writeOk(
          "colsync-unique:write:widget:create",
          { name: "first", code: "dup" },
          TestUsers.admin,
        );
        const second = await secondBoot.http.writeErr(
          "colsync-unique:write:widget:create",
          { name: "second", code: "dup" },
          TestUsers.admin,
        );
        expect(second.code).toBe("unique_violation");
      },
    );
  });

  test("an index declared on existing columns after the first boot is created", async () => {
    const table = "colsync_index_widgets";
    const fields = { name: requiredName, code: optionalText };
    const v1 = createEntity({ name: "widget", table, fields });
    const v2 = createEntity({
      name: "widget",
      table,
      fields,
      indexes: [{ columns: ["code"], unique: true }],
    });

    await withSecondBoot(
      freshDbName("colsync_index"),
      entityFeature("colsync-index", v1),
      creatableWidgetFeature("colsync-index", v2),
      async (secondBoot) => {
        await pushEntityProjectionTables(secondBoot, secondBoot.registry);
        await secondBoot.http.writeOk(
          "colsync-index:write:widget:create",
          { name: "first", code: "dup" },
          TestUsers.admin,
        );
        const second = await secondBoot.http.writeErr(
          "colsync-index:write:widget:create",
          { name: "second", code: "dup" },
          TestUsers.admin,
        );
        expect(second.code).toBe("unique_violation");
      },
    );
  });
});
