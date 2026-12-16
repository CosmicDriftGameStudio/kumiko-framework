// Two server instances on one database and one Redis: the per-token call limit is shared, so
// 121 calls split across both instances still end in a 429. Each instance has its own registry,
// so this also pins that every app gets exactly its own MCP handler.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createRedisLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import type {
  FeatureDefinition,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestRedis,
  dropTestDb,
  setupTestStack,
  type TestRedis,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { accessLogTable } from "../../audit/access-log.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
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
import { createMcpServerFeature } from "../feature.ts";

const TENANT: TenantId = testTenantId(51);
const FEATURES = [
  "config",
  "user",
  "tenant",
  "auth-email-password",
  "sessions",
  "personal-access-tokens",
  "auth-foundation",
  "agent-tools",
  "audit",
  "mcp-server",
];
const effectiveFeatures = () => new Set(FEATURES);
const LIMIT = 120;
const ORIGIN_FIRST = "https://first.example.com";
const ORIGIN_SECOND = "https://second.example.com";
// Both stacks adopt this one database; the first creates it, the cleanup below drops it.
const dbName = `kumiko_test_mcp2_${randomBytes(4).toString("hex")}`;

let sharedRedis: TestRedis;
let first: TestStack;
let second: TestStack;

function features(origin: string): FeatureDefinition[] {
  return [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuthEmailPasswordFeature(),
    createSessionsFeature(),
    createPersonalAccessTokensFeature({
      kinds: ["api", "mcp"],
      scopes: { tickets: { label: "Tickets", read: ["crm:query:ticket:*"] } },
    }),
    createAuthFoundationFeature(),
    createAgentToolsFeature(),
    createAuditFeature(),
    createMcpServerFeature({ originAllowlist: [origin] }),
  ];
}

async function buildInstance(getStack: () => TestStack, origin: string): Promise<TestStack> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  return setupTestStack({
    features: features(origin),
    dbName,
    persistentDb: true,
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    effectiveFeatures,
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: "auth-email-password:[REDACTED:API key param]",
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: getStack().db,
            redis: sharedRedis.redis,
            registry: getStack().registry,
            effectiveFeatures,
          },
          raw,
        ),
      patRateLimiter: createRedisLoginRateLimiter(sharedRedis.redis, LIMIT, 60_000),
    },
  });
}

beforeAll(async () => {
  sharedRedis = await createTestRedis();
  first = await buildInstance(() => first, ORIGIN_FIRST);
  for (const entity of [userEntity, tenantEntity, userSessionEntity, apiTokenEntity]) {
    await unsafeCreateEntityTable(first.db, entity);
  }
  await unsafePushTables(first.db, { configValuesTable, tenantMembershipsTable, accessLogTable });
  second = await buildInstance(() => second, ORIGIN_SECOND);
});

afterAll(async () => {
  await second.cleanup();
  await first.cleanup();
  await sharedRedis.cleanup();
  await dropTestDb(process.env["TEST_DATABASE_URL"] ?? "", dbName);
});

async function ping(stack: TestStack, token: string, id: number): Promise<Response> {
  return await stack.app.request("/api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "ping" }),
  });
}

test("calls spread over two instances share one limit: the 121st is 429", async () => {
  const { userId } = await makeSessionHelpers(first, TENANT).seedUser("two@a.test", "pw");
  const actor: SessionUser = {
    id: userId,
    tenantId: TENANT,
    roles: ["User"],
    signedInAt: Math.floor(Date.now() / 1000),
  };
  const { token } = await first.http.writeOk<{ token: string }>(
    PatHandlers.create,
    { name: "t", scopes: ["tickets:read"], kind: "mcp" },
    actor,
  );

  const statuses: number[] = [];
  for (let index = 0; index < LIMIT + 1; index += 1) {
    const instance = index % 2 === 0 ? first : second;
    statuses.push((await ping(instance, token, index)).status);
  }
  expect(statuses.slice(0, LIMIT).every((status) => status === 200)).toBe(true);
  expect(statuses[LIMIT]).toBe(429);
});

test("each instance answers with its own handler, not the other app's", async () => {
  const { userId } = await makeSessionHelpers(first, TENANT).seedUser("own@a.test", "pw");
  const actor: SessionUser = {
    id: userId,
    tenantId: TENANT,
    roles: ["User"],
    signedInAt: Math.floor(Date.now() / 1000),
  };
  const { token } = await first.http.writeOk<{ token: string }>(
    PatHandlers.create,
    { name: "t", scopes: ["tickets:read"], kind: "mcp" },
    actor,
  );
  const withOrigin = (stack: TestStack, origin: string) =>
    stack.app.request("/api/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        origin,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
  expect((await withOrigin(first, ORIGIN_FIRST)).status).toBe(200);
  expect((await withOrigin(first, ORIGIN_SECOND)).status).toBe(403);
  expect((await withOrigin(second, ORIGIN_SECOND)).status).toBe(200);
  expect((await withOrigin(second, ORIGIN_FIRST)).status).toBe(403);
});
