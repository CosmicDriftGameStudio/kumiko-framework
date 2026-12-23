// A job acts as the system user of its tenant: it may set a config key that no admin can touch.

import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createSystemDbView, type DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  attachOutsideTransaction,
  bridgeStub,
  createTenantConfig,
  defineFeature,
  type Registry,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  createTestEnvelopeCipher,
  runJob,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigAccessor, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { jobsStage } from "./jobs-stage.ts";

const MONTHLY_TOTAL = "billing:config:monthly-total";

const billingFeature = defineFeature("billing", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      monthlyTotal: createTenantConfig("number", {
        default: 0,
        write: access.system,
        read: access.roles("Admin"),
      }),
    },
  });
  r.job({
    name: "calculateTotal",
    trigger: { manual: true },
    escapeHatch: {
      reason: "test job builds a system-mode handler context for config:write:set",
      grants: ["unsafeRaw"],
    },
    handler: async (_payload, ctx) => {
      const systemUser = ctx["systemUser"] as SessionUser;
      const jobDb = ctx.db.unsafeRawAllTenants() as DbConnection;
      const registry = ctx["registry"] as Registry;
      const handler = registry.getWriteHandler(ConfigHandlers.set);
      if (!handler) throw new Error("config.set not found");
      const tenantDb = createTenantDb({
        db: jobDb,
        tenantId: systemUser.tenantId,
        mode: "system",
        reason: "test inspects rows written by a job under the system user",
      });
      const payload = handler.schema.parse({ key: MONTHLY_TOTAL, value: 42000 });
      await handler.handler(
        { type: ConfigHandlers.set, payload, user: systemUser },
        {
          db: attachOutsideTransaction(tenantDb, tenantDb),
          systemDb: createSystemDbView(tenantDb),
          registry,
          ...bridgeStub({ services: { configResolver: ctx.services.configResolver } }),
        },
      );
    },
  });
});

const configEncryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
const configResolver = createConfigResolver({ cipher: configEncryption });
const stack = jobsStage([createConfigFeature(), billingFeature], {
  extraContext: { configResolver, configEncryption },
});

const totalOf = ({ tenantId, id }: SessionUser) =>
  createConfigAccessor(stack.registry, configResolver, tenantId, id, stack.db)(MONTHLY_TOTAL);

async function adminWithCalculatedTotal(): Promise<SessionUser> {
  const admin = userOfNewTenant(["Admin"]);
  await runJob(stack, "billing:job:calculate-total", { tenantId: admin.tenantId });
  return admin;
}

test("a job sets a system-only config key of its tenant, and of no other", async () => {
  expect(await totalOf(await adminWithCalculatedTotal())).toBe(42000);
  expect(await totalOf(userOfNewTenant(["Admin"]))).toBe(0);
});
test("an admin is refused the same key, and the value of the job stays", async () => {
  const admin = await adminWithCalculatedTotal();
  const change = { key: MONTHLY_TOTAL, value: 99999 };
  expect(await stack.http.writeErr(ConfigHandlers.set, change, admin)).toMatchObject({
    code: "access_denied",
    details: { reason: "config_key_is_system_only" },
  });
  expect(await totalOf(admin)).toBe(42000);
});
