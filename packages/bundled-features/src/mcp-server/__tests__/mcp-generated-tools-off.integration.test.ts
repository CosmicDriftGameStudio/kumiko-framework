// generatedTools: false over the real route: tools/list shows only the allowlisted query and a
// generated tool called by name answers like a tool that never existed.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { accessLogTable } from "../../audit/access-log.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers } from "../../personal-access-tokens/web/constants.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { MCP_MANIFEST_URI } from "../constants.ts";
import { createMcpServerFeature } from "../feature.ts";

const TENANT: TenantId = testTenantId(61);
const FEATURES = new Set([
  "config",
  "user",
  "tenant",
  "auth-email-password",
  "sessions",
  "personal-access-tokens",
  "auth-foundation",
  "agent-tools",
  "audit",
  "shop",
  "mcp-server",
]);

const orderEntity = createEntity({
  name: "order",
  table: "mcp_gto_orders",
  fields: {
    title: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      personal: false,
      reason: "technical_reference",
    }),
  },
});

const shop = defineFeature("shop", (r) => {
  r.crud(orderEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
  });
  r.queryHandler({
    name: "order:summary",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["User"] },
    description: "A summary the app releases on purpose.",
  });
});

let stack: TestStack;
let token: string;

type RpcJson = {
  error?: { data: { code: string } };
  result: { tools: { name: string }[]; contents: { text: string }[] };
};

async function rpc(body: unknown): Promise<RpcJson> {
  const res = await stack.app.request("/api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as RpcJson;
}

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const effectiveFeatures = () => FEATURES;
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({
        kinds: ["api", "mcp"],
        scopes: { orders: { label: "Orders", read: ["shop:query:order:*"] } },
      }),
      createAuthFoundationFeature(),
      createAgentToolsFeature(),
      createAuditFeature(),
      shop,
      createMcpServerFeature({
        generatedTools: false,
        queryAllowlist: ["shop:query:order:summary"],
      }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    effectiveFeatures,
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures,
          },
          raw,
        ),
      patRateLimiter: createInMemoryLoginRateLimiter(120, 60_000),
    },
  });
  for (const entity of [userEntity, tenantEntity, userSessionEntity, apiTokenEntity, orderEntity]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable, accessLogTable });
  const { userId } = await makeSessionHelpers(stack, TENANT).seedUser("gto@a.test", "pw");
  const actor: SessionUser = {
    id: userId,
    tenantId: TENANT,
    roles: ["User"],
    signedInAt: Math.floor(Date.now() / 1000),
  };
  const created = await stack.http.writeOk<{ token: string }>(
    PatHandlers.create,
    { name: "t", scopes: ["orders:read"], kind: "mcp" },
    actor,
  );
  token = created.token;
});

afterAll(async () => {
  await stack.cleanup();
});

describe("generatedTools off", () => {
  test("tools/list shows only the allowlisted query", async () => {
    const json = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(json.result.tools.map((tool) => tool.name)).toEqual(["shop_order_summary"]);
  });

  test("tools/call on a generated tool answers unknown_tool", async () => {
    const json = await rpc({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "list_order", arguments: {} },
    });
    expect(json.error?.data.code).toBe("unknown_tool");
    const rejections = await selectMany<{ details: { tool?: string } }>(stack.db, accessLogTable, {
      subjectType: "api-token",
      action: "rejected",
    });
    expect(rejections.map((row) => row.details.tool)).not.toContain("list_order");
  });

  test("the manifest resource lists only the allowlisted handler and its entity", async () => {
    const json = await rpc({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: MCP_MANIFEST_URI },
    });
    const manifest = JSON.parse(json.result.contents[0]?.text ?? "{}") as {
      entities: { name: string }[];
      handlers: { qn: string }[];
    };
    // The allowlisted query belongs to "order", so that entity stays listed; no other handler may appear.
    expect(manifest.entities.map((entity) => entity.name)).toEqual(["order"]);
    expect(manifest.handlers.map((handler) => handler.qn)).toEqual(["shop:query:order:summary"]);
  });
});
