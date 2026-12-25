// Two exchanges of one code: the one that loses the claim ends the connection the winner opened.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { OAUTH_PATHS, OauthHandlers } from "../constants.ts";
import { createOauthServerFeature } from "../feature.ts";
import type { OauthServerOptions } from "../options.ts";
import { s256Challenge } from "../pkce.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";

const CLIENT_ID = "https://claude.example.test/client.json";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(43);

const { port, tokens } = createInMemoryMcpTokenPort();
const options: OauthServerOptions = {
  issuer: "https://app.example.test",
  scopes: ["tokens:read"],
  mcpTokens: port,
  clientResolver: async () => ({
    ok: true,
    clientId: CLIENT_ID,
    clientName: "Test Client",
    redirectUris: [CALLBACK],
  }),
};
const user = { ...createTestUser({ id: 2, roles: ["User"] }), signedInAt: 0 };
let stack: TestStack;
let ipCounter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createAuthFoundationFeature(), createOauthServerFeature(options)],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  });
});
afterAll(() => stack.cleanup());

async function newCode(): Promise<string> {
  const result = await stack.http.writeOk<{ redirectTo: string }>(
    OauthHandlers.consentGrant,
    {
      responseType: "code",
      clientId: CLIENT_ID,
      redirectUri: CALLBACK,
      codeChallenge: s256Challenge(VERIFIER),
      codeChallengeMethod: "S256",
      scope: "tokens:read offline_access",
      state: "s",
      shownUserId: user.id,
      shownTenantId: user.tenantId,
    },
    { ...user, signedInAt: Math.floor(Date.now() / 1000) },
  );
  return new URL(result.redirectTo).searchParams.get("code") ?? "";
}

function exchange(code: string) {
  ipCounter += 1;
  return stack.app.request(
    OAUTH_PATHS.token,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: VERIFIER,
        client_id: CLIENT_ID,
        redirect_uri: CALLBACK,
      }).toString(),
    },
    `10.7.0.${ipCounter}`,
  );
}

const activeTokens = () => [...tokens.values()].filter((entry) => entry.active).length;

describe("two exchanges of one code", () => {
  test("the second comes after the connection exists: it ends the connection", async () => {
    const code = await newCode();
    expect((await exchange(code)).status).toBe(200);
    expect(activeTokens()).toBe(1);
    const second = await exchange(code);
    expect(second.status).toBe(400);
    expect(activeTokens()).toBe(0);
  });

  test("two real parallel exchanges: one wins the code, the other ends the connection", async () => {
    tokens.clear();
    const code = await newCode();
    const [a, b] = await Promise.all([exchange(code), exchange(code)]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
    expect(activeTokens()).toBe(0);
  });
});
