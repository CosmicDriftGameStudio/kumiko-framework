import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AuthHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { resolveTokenVerifier } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantMembershipsTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { OAUTH_PATHS } from "@cosmicdrift/kumiko-oauth-server";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { mcpSignInFeatures } from "../feature";
import { CALLBACK, CLIENT_ID, ISSUER, oauthClient } from "./oauth-client";

let stack: TestStack;
const { postForm, mcp, listOrders, approve, exchange, connect } = oauthClient(() => stack);

beforeAll(async () => {
  stack = await setupTestStack({
    features: composeFeatures(
      mcpSignInFeatures({
        issuer: ISSUER,
        // Stands in for the client's metadata document, which lives on the client's own https host.
        clientResolver: async () => ({
          ok: true,
          clientId: CLIENT_ID,
          clientName: "Claude",
          redirectUris: [CALLBACK],
        }),
      }),
      { includeBundled: true },
    ),
    authConfig: {
      publicOrigin: ISSUER,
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

async function signedInMember(tenantId: TenantId, email: string): Promise<SessionUser> {
  const { id } = await seedUser(stack.db, { email, displayName: email });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["User"] });
  return { id, tenantId, roles: ["User"], signedInAt: Math.floor(Date.now() / 1000) };
}

async function createOrder(owner: SessionUser, title: string): Promise<void> {
  await stack.http.writeOk(
    "orders:write:order:create",
    { title, customerPhone: "+49 30 1234567" },
    owner,
  );
}

describe("MCP sign-in with OAuth", () => {
  test("a client discovers the sign-in, gets a token and reads orders without the personal field", async () => {
    const user = await signedInMember(testTenantId(1), "member@example.com");
    await createOrder(user, "Replace the boiler");

    const refused = await mcp("tools/list");
    expect(refused.status).toBe(401);
    const resourceMetadataUrl = /resource_metadata="([^"]+)"/.exec(
      refused.headers.get("www-authenticate") ?? "",
    )?.[1];
    const resource = await stack.app.request(new URL(resourceMetadataUrl ?? "").pathname);
    expect(await resource.json()).toMatchObject({
      resource: `${ISSUER}/api/mcp`,
      authorization_servers: [ISSUER],
    });
    const server = await stack.app.request(OAUTH_PATHS.metadata);
    expect(await server.json()).toMatchObject({
      authorization_endpoint: `${ISSUER}${OAUTH_PATHS.authorize}`,
      token_endpoint: `${ISSUER}${OAUTH_PATHS.token}`,
    });

    const { access_token } = await connect(user);
    // The app itself does return the number, so its absence below is the MCP server's doing.
    const inApp = await stack.http.queryOk("orders:query:order:list", {}, user);
    expect(JSON.stringify(inApp)).toContain("1234567");

    const tools: { result: { tools: { name: string }[] } } = await (
      await mcp("tools/list", access_token)
    ).json();
    expect(tools.result.tools.map((tool) => tool.name)).toContain("list_order");
    const orders = await listOrders(access_token);
    expect(orders).toContain("Replace the boiler");
    expect(orders).not.toContain("customerPhone");
    expect(orders).not.toContain("1234567");
  });

  test("a wrong PKCE verifier gets no token", async () => {
    const user = await signedInMember(testTenantId(2), "pkce@example.com");

    const response = await exchange(await approve(user), "w".repeat(43));

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body).toMatchObject({ error: "invalid_grant" });
    expect(body).not.toHaveProperty("access_token");
  });

  test("a connection reads only the orders of its own workspace", async () => {
    const ours = await signedInMember(testTenantId(3), "ours@example.com");
    const theirs = await signedInMember(testTenantId(4), "theirs@example.com");
    await createOrder(ours, "Our order");
    await createOrder(theirs, "Their order");

    const orders = await listOrders((await connect(theirs)).access_token);

    expect(orders).toContain("Their order");
    expect(orders).not.toContain("Our order");
  });

  test("revoking ends the connection: the access token and the refresh token stop working", async () => {
    const user = await signedInMember(testTenantId(5), "revoke@example.com");
    const tokens = await connect(user);
    expect(tokens.refresh_token).toBeString();
    expect((await mcp("tools/list", tokens.access_token)).status).toBe(200);

    const revoked = await postForm(OAUTH_PATHS.revoke, {
      token: tokens.access_token,
      client_id: CLIENT_ID,
    });

    expect(revoked.status).toBe(200);
    expect((await mcp("tools/list", tokens.access_token)).status).toBe(401);
    const refreshed = await postForm(OAUTH_PATHS.token, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: CLIENT_ID,
    });
    expect(await refreshed.json()).toMatchObject({
      error: "invalid_grant",
      error_description: "the refresh token has been revoked",
    });
  });
});
