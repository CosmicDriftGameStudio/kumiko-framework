// @runtime test
//
// MCP flow boot: the stock dev app with the MCP server mounted, a second user (the owner of the
// refused token) and a route that runs the token-alerts job once, so the spec does not wait for the
// hourly schedule. Only this server mounts them; the shared dev app and its specs stay untouched.

import { seedUserWithPassword } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { runDevApp } from "@cosmicdrift/kumiko-dev-server";
import { createE2eSeedRoutes } from "@cosmicdrift/kumiko-dev-server/testing";
import { ExtraRouteRejection, signatureRoute } from "@cosmicdrift/kumiko-framework/api";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { isSeedModeEnabled } from "@cosmicdrift/kumiko-framework/event-store";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { DEV_TENANT_ID } from "../src/app/auth-constants";
import { devAppOptions } from "../src/app/dev-app-options";
import { MCP_OWNER, RUN_TOKEN_ALERTS_ROUTE, TENANT_ADMIN_NAME } from "./mcp-constants";

let devStack: TestStack | undefined;

const runTokenAlertsRoute = signatureRoute<Record<string, never>>({
  method: "POST",
  path: RUN_TOKEN_ALERTS_ROUTE,
  entry: "signature",
  verify: async () => {
    if (!isSeedModeEnabled()) throw new ExtraRouteRejection(404, { error: "Not Found" });
    return {};
  },
  handler: async (c) => {
    if (devStack?.jobRunner === undefined) return c.json({ ok: false, error: "no jobRunner" }, 500);
    await devStack.jobRunner.dispatch("audit:job:token-alerts", {});
    return c.json({ ok: true });
  },
});

const admin = devAppOptions.auth.admin;

await runDevApp({
  ...devAppOptions,
  features: [...devAppOptions.features, createMcpServerFeature()],
  extraRoutes: [...devAppOptions.extraRoutes, ...createE2eSeedRoutes(), runTokenAlertsRoute],
  auth: {
    ...devAppOptions.auth,
    admin: {
      ...admin,
      displayName: TENANT_ADMIN_NAME,
      memberships: [
        {
          tenantId: DEV_TENANT_ID as TenantId,
          tenantKey: "dev",
          tenantName: "Autohaus Berger GmbH",
          roles: ["Admin", "TenantAdmin"],
        },
      ],
    },
  },
  seeds: [
    async (stack) => {
      devStack = stack;
      const { id } = await seedUserWithPassword(stack.db, {
        email: MCP_OWNER.email,
        password: MCP_OWNER.password,
        displayName: MCP_OWNER.displayName,
        emailVerified: true,
      });
      await seedTenantMembership(stack.db, {
        userId: id,
        tenantId: DEV_TENANT_ID as TenantId,
        roles: ["TenantMember"],
      });
    },
  ],
});
