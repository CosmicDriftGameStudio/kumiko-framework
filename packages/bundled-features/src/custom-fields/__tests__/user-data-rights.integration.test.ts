// Export and forget through the real runners. The wiring only exports: custom fields hold
// business data, no PII, so a forget has nothing to redact in them.

import { describe, expect, test } from "bun:test";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { EXT_USER_DATA, type UserDataDeleteHook } from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantRetentionOverrideTable } from "../../data-retention/schema/tenant-retention-override.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { runForgetCleanup } from "../../user-data-rights/run-forget-cleanup.ts";
import { runUserExport } from "../../user-data-rights/run-user-export.ts";
import { wireCustomFieldsUserDataRightsFor } from "../wire-user-data-rights.ts";
import { customFieldsSuite, propertyTable } from "./custom-fields-stage.ts";

const HOST_HOOK_REASON =
  "fw#2914 test fixture: host export/delete against a managed entity table needs raw SQL (TenantDb's typed write API rejects non-Writable tables); filtered by inserted_by_id + tenant_id";

// The host's own part: anonymize clears the owner and keeps the row with its custom fields.
const deleteHostRows: UserDataDeleteHook = async (ctx, strategy) => {
  const statement =
    strategy === "delete"
      ? "DELETE FROM read_custom_fields_property"
      : "UPDATE read_custom_fields_property SET inserted_by_id = NULL";
  await asRawClient(ctx.db.unsafeRawAllTenants()).unsafe(
    `${statement} WHERE inserted_by_id = $1 AND tenant_id = $2`,
    [ctx.userId, ctx.tenantId],
  );
};

const { stack, as, project, storedProperty } = customFieldsSuite({
  features: userDataRightsFeatures(),
  extendHosts: (r) => {
    wireCustomFieldsUserDataRightsFor(r, {
      entityName: "property",
      entityTable: propertyTable,
      userIdColumn: "inserted_by_id",
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "property",
      export: async ({ db, userId, tenantId }) => {
        const own = { insertedById: userId, tenantId };
        const rows = await selectMany<{ id: string; name: string }>(
          db.unsafeRawAllTenants(),
          propertyTable,
          own,
        );
        return { entity: "property", rows: rows.map(({ id, name }) => ({ id, name })) };
      },
      delete: deleteHostRows,
      escapeHatch: { reason: HOST_HOOK_REASON },
    });
  },
});

const now = () => getTemporal().Now.instant();
const VALUES = { contactRef: "crm-4711", vipFlag: true };

/** An admin with a user row and a membership, so that both runners visit the tenant. */
async function memberWithStatus(status: Record<string, unknown>) {
  const admin = as();
  const { id, tenantId } = admin.user;
  const roles = '["TenantAdmin"]';
  await seedRowViaEventStore(stack.db, userTable, {
    id,
    email: `${id}@example.com`,
    passwordHash: "hashed",
    displayName: "Admin",
    locale: "de",
    emailVerified: true,
    roles,
    ...status,
  });
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, { tenantId, userId: id, roles });

  return {
    userId: id,
    tenantId,
    async createWithValues() {
      await admin.define("contactRef");
      await admin.define("vipFlag", { type: "boolean" });
      const propertyId = await admin.create();
      for (const [key, value] of Object.entries(VALUES)) {
        await admin.setValue(propertyId, key, value);
      }
      expect((await storedProperty(propertyId))?.customFields).toEqual(VALUES);
      return propertyId;
    },
    create: admin.create,
  };
}

describe("export", () => {
  const active = { status: USER_STATUS.Active };

  async function exportedRows(userId: string, tenantId: string, entity: string) {
    await project();
    const { db, registry } = stack;
    const { tenants } = await runUserExport({ db, registry, userId, now: now() });
    const section = tenants.find((tenant) => tenant.tenantId === tenantId);
    return section?.entities.find((snippet) => snippet.entity === entity)?.rows;
  }

  test("contains the custom fields of the user's rows", async () => {
    const { userId, tenantId, createWithValues } = await memberWithStatus(active);
    const id = await createWithValues();
    expect(await exportedRows(userId, tenantId, "property.customFields")).toEqual([
      { id, customFields: VALUES },
    ]);
  });

  test("leaves out rows without custom fields", async () => {
    const { userId, tenantId, create } = await memberWithStatus(active);
    const id = await create("NoCustomFields");
    expect(await exportedRows(userId, tenantId, "property")).toEqual([
      { id, name: "NoCustomFields" },
    ]);
    expect(await exportedRows(userId, tenantId, "property.customFields")).toBeUndefined();
  });
});

describe("forget", () => {
  const dueForForget = () => ({
    status: USER_STATUS.DeletionRequested,
    gracePeriodEnd: now().subtract({ minutes: 1 }),
  });

  async function forget(userId: string) {
    const { db, registry } = stack;
    const result = await runForgetCleanup({ db, registry, now: now() });
    expect(result.processedUserIds).toContain(userId);
    expect(result.errors).toEqual([]);
  }

  test("with strategy anonymize clears the owner and keeps the custom fields", async () => {
    const { userId, tenantId, createWithValues } = await memberWithStatus(dueForForget());
    await seedRowViaEventStore(stack.db, tenantRetentionOverrideTable, {
      entityName: "property",
      config: JSON.stringify({ keepFor: "30d", strategy: "anonymize" }),
      reason: "test",
      tenantId,
    });
    const id = await createWithValues();
    await forget(userId);
    expect(await storedProperty(id)).toEqual({ insertedById: null, customFields: VALUES });
  });

  test("without a retention override deletes the row", async () => {
    const { userId, createWithValues } = await memberWithStatus(dueForForget());
    const id = await createWithValues();
    await forget(userId);
    expect(await storedProperty(id)).toBeUndefined();
  });
});
