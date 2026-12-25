import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { OAUTH_PATHS, OauthHandlers } from "../constants.ts";
import { createOauthServerFeature } from "../feature.ts";
import { s256Challenge } from "../pkce.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";

const CLIENT_ID = "https://claude.example.test/client.json";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(43);
const FORM_HEADERS = { "content-type": "application/x-www-form-urlencoded" };

const baseUser = createTestUser({ id: 72, roles: ["User"] });
let stack: TestStack;
let ipCounter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createAuthFoundationFeature(),
      createOauthServerFeature({
        issuer: "https://app.example.test",
        scopes: ["tokens:read"],
        mcpTokens: createInMemoryMcpTokenPort().port,
        clientResolver: async () => ({
          ok: true,
          clientId: CLIENT_ID,
          clientName: "Test Client",
          redirectUris: [CALLBACK],
        }),
      }),
    ],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function nextIp(): string {
  ipCounter += 1;
  return `10.72.0.${ipCounter}`;
}

function post(path: string, body: string) {
  return stack.app.request(path, { method: "POST", headers: FORM_HEADERS, body }, nextIp());
}

async function obtainCode(): Promise<string> {
  const result = await stack.http.writeOk<{ redirectTo: string }>(
    OauthHandlers.consentGrant,
    {
      responseType: "code",
      clientId: CLIENT_ID,
      redirectUri: CALLBACK,
      codeChallenge: s256Challenge(VERIFIER),
      codeChallengeMethod: "S256",
      shownUserId: baseUser.id,
      shownTenantId: baseUser.tenantId,
    },
    { ...baseUser, signedInAt: Math.floor(Date.now() / 1000) },
  );
  const code = new URL(result.redirectTo).searchParams.get("code");
  if (code === null) throw new Error("no code in redirect");
  return code;
}

describe("form body limit", () => {
  function chunked(text: string): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
  }

  const padding = `&padding=${"a".repeat(16 * 1024)}`;

  test("an over-long token request without a declared length is refused and not processed", async () => {
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code: await obtainCode(),
      code_verifier: VERIFIER,
      client_id: CLIENT_ID,
    }).toString();

    const refused = await stack.app.request(
      OAUTH_PATHS.token,
      { method: "POST", headers: FORM_HEADERS, body: chunked(form + padding) },
      nextIp(),
    );

    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: "invalid_request" });
    expect((await post(OAUTH_PATHS.token, form)).status).toBe(200);
  });

  test("an over-long revocation is refused", async () => {
    const res = await stack.app.request(
      OAUTH_PATHS.revoke,
      { method: "POST", headers: FORM_HEADERS, body: chunked(`token=x${padding}`) },
      nextIp(),
    );
    expect(res.status).toBe(400);
  });
});

describe("request parameters", () => {
  test("the code exchange works without redirect_uri", async () => {
    const res = await post(
      OAUTH_PATHS.token,
      new URLSearchParams({
        grant_type: "authorization_code",
        code: await obtainCode(),
        code_verifier: VERIFIER,
        client_id: CLIENT_ID,
      }).toString(),
    );
    expect(res.status).toBe(200);
  });

  test("a sent redirect_uri is still compared exactly", async () => {
    const res = await post(
      OAUTH_PATHS.token,
      new URLSearchParams({
        grant_type: "authorization_code",
        code: await obtainCode(),
        code_verifier: VERIFIER,
        client_id: CLIENT_ID,
        redirect_uri: `${CALLBACK}/other`,
      }).toString(),
    );
    expect(await res.json()).toMatchObject({ error: "invalid_grant" });
  });

  test("revoking an over-long unknown token answers 200", async () => {
    const res = await post(OAUTH_PATHS.revoke, `token=${"x".repeat(3000)}`);
    expect(res.status).toBe(200);
  });

  test.each([
    [OAUTH_PATHS.token, "grant_type=refresh_token&client_id=a&client_id=b&refresh_token=x"],
    [OAUTH_PATHS.revoke, "token=a&token=b"],
  ])("%s refuses a repeated parameter", async (path, body) => {
    const res = await post(path, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_request" });
  });

  test("authorize shows an error page for a repeated parameter and never redirects", async () => {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: CALLBACK,
      code_challenge: s256Challenge(VERIFIER),
      code_challenge_method: "S256",
    });
    params.append("redirect_uri", CALLBACK);
    const res = await stack.app.request(
      `${OAUTH_PATHS.authorize}?${params}`,
      { redirect: "manual" },
      nextIp(),
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
  });
});
