// to: { tenant, roles } narrows a tenant broadcast to members holding one of the roles.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  type NotifyFn,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { expectSuccess } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { createDeliveryFeature } from "../feature.ts";
import { notificationPreferencesTable } from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";

const NOTIFICATION_TYPE = "app:notify:tenant-alert";
const roleTenantId = "00000000-0000-4000-8000-0000000d15e0" as TenantId;
const admin = TestUsers.admin;
const tenantAdminInRoleTenant = createTestUser({
  id: 954,
  roles: ["TenantAdmin"],
  tenantId: roleTenantId,
});
const maintenanceLead = createTestUser({ id: 951, roles: ["User"], tenantId: roleTenantId });
const maintenanceAndAuditor = createTestUser({ id: 952, roles: ["User"], tenantId: roleTenantId });
const auditorOnly = createTestUser({ id: 953, roles: ["User"], tenantId: roleTenantId });

// The consumer path: a write handler calls ctx.notify, delivery is deferred until after commit.
const roleProbeFeature = defineFeature("role-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.writeHandler(
    defineWriteHandler({
      name: "alert-maintenance",
      schema: z.object({ title: z.string() }),
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => {
        const notify = ctx.notify as NotifyFn;
        await notify(NOTIFICATION_TYPE, {
          to: { tenant: event.user.tenantId, roles: ["Maintenance"] },
          data: { title: event.payload.title, body: "X" },
        });
        return { isSuccess: true as const, data: { ok: true } };
      },
    }),
  );
});

let stack: TestStack;
let db: DbConnection;

async function addRoleMember(user: { readonly id: string }, roles: readonly string[]) {
  expectSuccess(
    await stack.dispatcher.write(
      "tenant:write:add-member",
      { userId: user.id, tenantId: roleTenantId, roles },
      createSystemUser(TestUsers.systemAdmin.tenantId, ["SystemAdmin"]),
    ),
  );
}

async function recipientsOf(title: string): Promise<readonly unknown[]> {
  const messages = await selectMany(db, inAppMessagesTable, {
    notificationType: NOTIFICATION_TYPE,
    title,
  });
  return messages.map((m) => m["userId"]);
}

function serviceWith(tenantUserIdsQuery: string) {
  return createDeliveryService({
    db,
    registry: stack.registry,
    channels: collectChannels(stack.registry),
    tenantUserIdsQuery,
  });
}

function broadcast(
  tenantUserIdsQuery: string,
  to: { readonly tenant: TenantId; readonly roles?: readonly string[] },
  title: string,
) {
  return serviceWith(tenantUserIdsQuery).notify(
    NOTIFICATION_TYPE,
    { to, data: { title, body: "X" } },
    admin,
    roleTenantId,
  );
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      roleProbeFeature,
    ],
    extraContext: (deps) =>
      createDeliveryTestContext(deps, { tenantUserIdsQuery: TenantQueries.resolveUserIds }),
  });
  db = stack.db;
  await unsafePushTables(db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    inAppMessagesTable,
  });
  await unsafeCreateEntityTable(db, tenantEntity, "tenant");
  await addRoleMember(maintenanceLead, ["Maintenance"]);
  await addRoleMember(maintenanceAndAuditor, ["Auditor", "Maintenance"]);
  await addRoleMember(auditorOnly, ["Auditor"]);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("to { tenant, roles }", () => {
  test("roles reaches only members holding one of them", async () => {
    const title = "role-broadcast-maintenance";
    await broadcast(
      TenantQueries.resolveUserIds,
      { tenant: roleTenantId, roles: ["Maintenance"] },
      title,
    );
    expect([...(await recipientsOf(title))].sort()).toEqual(
      [maintenanceLead.id, maintenanceAndAuditor.id].sort(),
    );
  });

  test("several roles reach each member once", async () => {
    const title = "role-broadcast-both";
    await broadcast(
      TenantQueries.resolveUserIds,
      { tenant: roleTenantId, roles: ["Maintenance", "Auditor"] },
      title,
    );
    expect([...(await recipientsOf(title))].sort()).toEqual(
      [maintenanceLead.id, maintenanceAndAuditor.id, auditorOnly.id].sort(),
    );
  });

  test("without roles every member is reached", async () => {
    const title = "role-broadcast-all";
    await broadcast(TenantQueries.resolveUserIds, { tenant: roleTenantId }, title);
    expect([...(await recipientsOf(title))].sort()).toEqual(
      [maintenanceLead.id, maintenanceAndAuditor.id, auditorOnly.id].sort(),
    );
  });

  test("a custom tenantUserIdsQuery with roles is rejected instead of reaching everyone", async () => {
    const title = "role-broadcast-custom-query";
    await expect(
      broadcast("custom:query:user-ids", { tenant: roleTenantId, roles: ["Maintenance"] }, title),
    ).rejects.toThrow(/resolveUserIds query/);
    expect(await recipientsOf(title)).toEqual([]);
  });

  test("ctx.notify from a write handler keeps roles through the deferred after-commit delivery", async () => {
    const title = "role-broadcast-ctx-notify";
    await stack.http.writeOk(
      "role-probe:write:alert-maintenance",
      { title },
      tenantAdminInRoleTenant,
    );
    expect([...(await recipientsOf(title))].sort()).toEqual(
      [maintenanceLead.id, maintenanceAndAuditor.id].sort(),
    );
  });

  test("an empty roles array is rejected", async () => {
    await expect(
      broadcast(TenantQueries.resolveUserIds, { tenant: roleTenantId, roles: [] }, "role-empty"),
    ).rejects.toThrow(/at least one role/);
  });
});
