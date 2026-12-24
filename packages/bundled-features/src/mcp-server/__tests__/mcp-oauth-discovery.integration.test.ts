// An app with the `oauth` option answers every 401 on /api/mcp with a pointer to its protected
// resource metadata, and serves that document anonymously (RFC 9728).
import { describe, expect, test } from "bun:test";
import type { McpOAuthDiscovery } from "@cosmicdrift/kumiko-framework/api";
import { createWorkerEntrypoint } from "@cosmicdrift/kumiko-framework/entrypoint";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  type TestStackOptions,
  testRunQueueNamePrefix,
} from "@cosmicdrift/kumiko-testing/stack";
import { mcpApp, mcpClient, ORIGIN } from "./mcp-stage.ts";

const METADATA_PATH = "/.well-known/oauth-protected-resource/api/mcp";
const CHALLENGE = `Bearer resource_metadata="${ORIGIN}${METADATA_PATH}", scope="mcp:read"`;
const discovery = {
  authorizationServers: ["https://auth.example.com"],
  scopesSupported: ["mcp:read"],
};

const oauthApp = (
  getStack: () => TestStack,
  oauth: McpOAuthDiscovery,
  anonymousAccess?: TestStackOptions["anonymousAccess"],
) =>
  mcpApp(getStack, {
    tokenKinds: ["mcp"],
    scopes: { notes: { label: "Notes", read: ["notes:query:*"] } },
    mcp: { oauth },
    authConfig: { publicOrigin: ORIGIN },
    anonymousAccess,
  });

const stack = setupTestStackForSuite(() =>
  oauthApp(
    () => stack,
    { ...discovery, resourceDocumentation: "https://example.com/docs/mcp" },
    { defaultTenantId: crypto.randomUUID() },
  ),
);
const withoutTenant = setupTestStackForSuite(() => oauthApp(() => withoutTenant, discovery, {}));
const { expire, ping, tokenFor } = mcpClient(stack);

describe("OAuth discovery", () => {
  test("a call without a token, with an invalid or an expired one is pointed there", async () => {
    const expired = await tokenFor("notes:read");
    expect((await ping(expired.token)).status).toBe(200);
    await expire(expired);
    for (const token of [undefined, "kmcp_not-a-real-token", expired.token]) {
      const answer = await ping(token);
      expect(answer.status).toBe(401);
      expect(answer.headers.get("www-authenticate")).toBe(CHALLENGE);
    }
  });

  test("so is a call without token and tenant, instead of 400 tenant_required", async () => {
    const answer = await mcpClient(withoutTenant).ping();
    expect(answer.status).toBe(401);
    expect(answer.headers.get("www-authenticate")).toBe(CHALLENGE);
    expect(await answer.json()).toMatchObject({ error: { code: "missing_token" } });
  });

  test("the metadata document is served anonymously", async () => {
    const answer = await stack.app.request(METADATA_PATH);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("public, max-age=300");
    expect(await answer.json()).toEqual({
      resource: `${ORIGIN}/api/mcp`,
      authorization_servers: ["https://auth.example.com"],
      scopes_supported: ["mcp:read"],
      bearer_methods_supported: ["header"],
      resource_documentation: "https://example.com/docs/mcp",
    });
  });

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

  test.each([
    [{ authorizationServers: ["http://auth.example.com"] }, "is not an https URL"],
    [{ authorizationServers: ["not a url"] }, "is not an https URL"],
    [{ ...discovery, resourceDocumentation: "javascript:alert(1)" }, "is not an http(s) URL"],
  ])("%j stops the start", async (oauth, message) => {
    await expect(setupTestStack(oauthApp(() => stack, oauth))).rejects.toThrow(message);
  });
});
