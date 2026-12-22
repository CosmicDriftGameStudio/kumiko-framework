// An app with the `oauth` option answers every 401 on /api/mcp with a pointer to its protected
// resource metadata, and serves that document anonymously (RFC 9728).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { McpOAuthDiscovery } from "@cosmicdrift/kumiko-framework/api";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createWorkerEntrypoint } from "@cosmicdrift/kumiko-framework/entrypoint";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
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
import { apiTokenEntity, apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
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

const TENANT: TenantId = testTenantId(52);
const ORIGIN = "https://app.example.com";

const FEATURE_NAMES: ReadonlySet<string> = new Set([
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
]);

let stack: TestStack;
let helpers: ReturnType<typeof makeSessionHelpers>;

function ping(token?: string): Promise<Response> {
  return Promise.resolve(
    stack.app.request("/api/mcp", {
      method: "POST",
      headers: {
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    }),
  );
}

async function bootWith(oauth: McpOAuthDiscovery): Promise<void> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const failed = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ kinds: ["mcp"], scopes: {} }),
      createAuthFoundationFeature(),
      createAgentToolsFeature(),
      createAuditFeature(),
      createMcpServerFeature({ oauth }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    authConfig: {
      publicOrigin: ORIGIN,
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
  });
  await failed.cleanup();
}

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({
        kinds: ["mcp"],
        scopes: { notes: { label: "Notes", read: ["notes:query:*"] } },
      }),
      createAuthFoundationFeature(),
      createAgentToolsFeature(),
      createAuditFeature(),
      createMcpServerFeature({
        oauth: {
          authorizationServers: ["https://auth.example.com"],
          scopesSupported: ["mcp:read"],
          resourceDocumentation: "https://example.com/docs/mcp",
        },
      }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    anonymousAccess: { defaultTenantId: TENANT },
    authConfig: {
      publicOrigin: ORIGIN,
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures: () => FEATURE_NAMES,
          },
          raw,
        ),
    },
  });
  for (const entity of [userEntity, tenantEntity, userSessionEntity, apiTokenEntity]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable, accessLogTable });
  helpers = makeSessionHelpers(stack, TENANT);
});

afterAll(async () => {
  await stack.cleanup();
});

const CHALLENGE = `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/api/mcp", scope="mcp:read"`;

describe("OAuth discovery", () => {
  test("a call without a token is 401 and points at the metadata document", async () => {
    const res = await ping();
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(CHALLENGE);
  });

  test("an invalid token is 401 with the same challenge", async () => {
    const res = await ping("kmcp_not-a-real-token");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(CHALLENGE);
  });

  test("an expired token is 401 with the same challenge", async () => {
    const { userId } = await helpers.seedUser("expired@oauth.test", "pw");
    const actor: SessionUser = {
      id: userId,
      tenantId: TENANT,
      roles: ["User"],
      signedInAt: Math.floor(Date.now() / 1000),
    };
    const created = await stack.http.writeOk<{ token: string; id: string }>(
      PatHandlers.create,
      { name: "mcp", scopes: ["notes:read"], kind: "mcp" },
      actor,
    );
    await updateMany(
      stack.db,
      apiTokenTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: created.id },
    );
    const res = await ping(created.token);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(CHALLENGE);
  });

  test("the metadata document is served anonymously", async () => {
    const res = await stack.app.request("/.well-known/oauth-protected-resource/api/mcp");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(await res.json()).toEqual({
      resource: `${ORIGIN}/api/mcp`,
      authorization_servers: ["https://auth.example.com"],
      scopes_supported: ["mcp:read"],
      bearer_methods_supported: ["header"],
      resource_documentation: "https://example.com/docs/mcp",
    });
  });
});

describe("OAuth discovery without a resolvable anonymous tenant", () => {
  test("a call without token and tenant is 401 with the challenge, not 400 tenant_required", async () => {
    const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
    const noTenant = await setupTestStack({
      features: [
        createConfigFeature(),
        createUserFeature(),
        createTenantFeature(),
        createAuthEmailPasswordFeature(),
        createSessionsFeature(),
        createPersonalAccessTokensFeature({ kinds: ["mcp"], scopes: {} }),
        createAuthFoundationFeature(),
        createAgentToolsFeature(),
        createAuditFeature(),
        createMcpServerFeature({
          oauth: {
            authorizationServers: ["https://auth.example.com"],
            scopesSupported: ["mcp:read"],
          },
        }),
      ],
      extraContext: {
        configResolver: createConfigResolver({ cipher: encryption }),
        configEncryption: encryption,
      },
      anonymousAccess: {},
      authConfig: {
        publicOrigin: ORIGIN,
        membershipQuery: "tenant:query:memberships",
        loginHandler: AuthHandlers.login,
      },
    });
    try {
      const res = await noTenant.app.request("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe(CHALLENGE);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("missing_token");
    } finally {
      await noTenant.cleanup();
    }
  });
});

describe("OAuth discovery in the worker process", () => {
  test("a worker without auth.publicOrigin boots although mcp-server has oauth set", async () => {
    const { host, port, db } = stack.redis.redis.options;
    const worker = createWorkerEntrypoint({
      rowLevelSecurity: "on",
      registry: stack.registry,
      context: { db: stack.unscopedDb, redis: stack.redis.redis },
      jwtSecret: "oauth-worker-test-secret-must-be-32-chars!",
      redisUrl: `redis://${host}:${port}/${db}`,
      queueNamePrefix: testRunQueueNamePrefix("mcp-oauth-worker"),
    });
    expect(worker.mode).toBe("worker");
    await worker.stop();
  });
});

describe("OAuth discovery boot checks", () => {
  test("an authorization server that is not an https URL stops the start", async () => {
    await expect(bootWith({ authorizationServers: ["http://auth.example.com"] })).rejects.toThrow(
      "is not an https URL",
    );
    await expect(bootWith({ authorizationServers: ["not a url"] })).rejects.toThrow(
      "is not an https URL",
    );
  });

  test("a resource documentation that is not an http(s) URL stops the start", async () => {
    await expect(
      bootWith({
        authorizationServers: ["https://auth.example.com"],
        resourceDocumentation: "javascript:alert(1)",
      }),
    ).rejects.toThrow("is not an http(s) URL");
  });
});
