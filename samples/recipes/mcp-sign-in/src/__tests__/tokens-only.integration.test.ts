import { afterAll, beforeAll, expect, test } from "bun:test";
import { AuthHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  createAuthFoundationFeature,
  resolveTokenVerifier,
} from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantMembershipsTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { ordersFeature } from "../feature.ts";
import { mcpFeatures } from "../tokens-only.ts";
import { oauthClient } from "./oauth-client";

let stack: TestStack;
const { mcp, listOrders } = oauthClient(() => stack);

beforeAll(async () => {
  stack = await setupTestStack({
    features: composeFeatures([createAuthFoundationFeature(), ordersFeature, ...mcpFeatures], {
      includeBundled: true,
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures: () => new Set(stack.registry.features.keys()),
          },
          raw,
        ),
      patRateLimiter: createInMemoryLoginRateLimiter(100, 60_000),
    },
  });
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

test("a personal access token a user creates reads orders over MCP", async () => {
  const tenantId = testTenantId(1);
  const { id } = await seedUser(stack.db, {
    email: "token@example.com",
    displayName: "Token",
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["User"] });
  const user = { id, tenantId, roles: ["User"], signedInAt: Math.floor(Date.now() / 1000) };
  await stack.http.writeOk(
    "orders:write:order:create",
    { title: "Replace the boiler", customerPhone: "+49 30 1234567" },
    user,
  );

  expect((await mcp("tools/list")).status).toBe(401);
  const { token } = await stack.http.writeOk<{ token: string }>(
    "personal-access-tokens:write:create",
    { name: "Assistant", scopes: ["orders:read"], kind: "mcp" },
    user,
  );
  expect(await listOrders(token)).toContain("Replace the boiler");
});
