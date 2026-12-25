import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { OAUTH_PATHS, OauthHandlers, OauthQueries } from "../constants.ts";
import { createOauthServerFeature } from "../feature.ts";
import { s256Challenge } from "../pkce.ts";
import { oauthCodeTable } from "../schema.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";

const ISSUER = "https://app.example.test";
const OWN_RESOURCE = `${ISSUER}/api/mcp`;
const FOREIGN_RESOURCE = "https://boese.example/mcp";
// Glued to the own address by a space, URL parsing would resolve these dot segments back to it.
const DOT_SEGMENT_RESOURCE = "https://boese.example/../../../mcp";
const CLIENT_ID = "https://claude.example.test/client.json";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(43);
const CHALLENGE = s256Challenge(VERIFIER);

const baseUser = createTestUser({ id: 71, roles: ["User"] });
const signedIn = () => ({ ...baseUser, signedInAt: Math.floor(Date.now() / 1000) });
let stack: TestStack;
let ipCounter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createAuthFoundationFeature(),
      createOauthServerFeature({
        issuer: ISSUER,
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
  return `10.71.0.${ipCounter}`;
}

const grantFields = {
  responseType: "code",
  clientId: CLIENT_ID,
  redirectUri: CALLBACK,
  codeChallenge: CHALLENGE,
  codeChallengeMethod: "S256",
  scope: "tokens:read offline_access",
  state: "xyz",
  shownUserId: baseUser.id,
  shownTenantId: baseUser.tenantId,
};

async function obtainCode(extra: Record<string, string> = {}): Promise<string> {
  const result = await stack.http.writeOk<{ redirectTo: string }>(
    OauthHandlers.consentGrant,
    { ...grantFields, ...extra },
    signedIn(),
  );
  const code = new URL(result.redirectTo).searchParams.get("code");
  if (code === null) throw new Error("no code in redirect");
  return code;
}

function authorize(resources: readonly string[]) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK,
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "xyz",
  });
  for (const resource of resources) params.append("resource", resource);
  return stack.app.request(`${OAUTH_PATHS.authorize}?${params}`, { redirect: "manual" }, nextIp());
}

function token(fields: Record<string, string>, resources: readonly string[]) {
  const body = new URLSearchParams(fields);
  for (const resource of resources) body.append("resource", resource);
  return stack.app.request(
    OAUTH_PATHS.token,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    },
    nextIp(),
  );
}

const codeFields = (code: string) => ({
  grant_type: "authorization_code",
  code,
  code_verifier: VERIFIER,
  client_id: CLIENT_ID,
  redirect_uri: CALLBACK,
});

async function errorOf(res: Response): Promise<unknown> {
  const body: unknown = await res.json();
  return typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
}

describe("resource indicator (RFC 8707)", () => {
  test.each([
    ["a foreign resource", [FOREIGN_RESOURCE]],
    ["two resources", [OWN_RESOURCE, FOREIGN_RESOURCE]],
    ["a second resource made of dot segments", [OWN_RESOURCE, DOT_SEGMENT_RESOURCE]],
    ["an empty second resource", [OWN_RESOURCE, ""]],
    ["one value holding two addresses", [`${OWN_RESOURCE} ${DOT_SEGMENT_RESOURCE}`]],
  ])("authorize redirects %s with invalid_target", async (_label, resources) => {
    const res = await authorize(resources);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(CALLBACK);
    expect(location.searchParams.get("error")).toBe("invalid_target");
  });

  test.each([OWN_RESOURCE, `${OWN_RESOURCE}/`, "HTTPS://APP.EXAMPLE.TEST:443/api/mcp"])(
    "authorize sends the own resource %s on to the consent page",
    async (resource) => {
      const res = await authorize([resource]);
      expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/consent");
    },
  );

  test("consent-grant for a foreign resource issues no code", async () => {
    const before = (await selectMany(stack.db, oauthCodeTable, {})).length;
    const err = await stack.http.writeErr(
      OauthHandlers.consentGrant,
      { ...grantFields, resource: FOREIGN_RESOURCE },
      signedIn(),
    );
    expect(err.httpStatus).toBe(422);
    expect((await selectMany(stack.db, oauthCodeTable, {})).length).toBe(before);
  });

  test("the consent query rejects a foreign resource", async () => {
    const context = await stack.http.queryOk<Record<string, unknown>>(
      OauthQueries.consentContext,
      { ...grantFields, resource: FOREIGN_RESOURCE },
      baseUser,
    );
    expect(context).toEqual({ kind: "rejected", reason: "invalid_target" });
  });

  test("the code exchange refuses a foreign resource and leaves the code usable", async () => {
    const code = await obtainCode({ resource: OWN_RESOURCE });
    for (const resources of [
      [FOREIGN_RESOURCE],
      [OWN_RESOURCE, OWN_RESOURCE],
      [OWN_RESOURCE, DOT_SEGMENT_RESOURCE],
      [OWN_RESOURCE, ""],
      [`${OWN_RESOURCE} ${DOT_SEGMENT_RESOURCE}`],
    ]) {
      const refused = await token(codeFields(code), resources);
      expect(refused.status).toBe(400);
      expect(await errorOf(refused)).toBe("invalid_target");
    }
    expect((await token(codeFields(code), [OWN_RESOURCE])).status).toBe(200);
  });

  test("a client that sends no resource still connects", async () => {
    expect((await token(codeFields(await obtainCode()), [])).status).toBe(200);
  });

  test("a refresh for a foreign resource is refused and the refresh token stays valid", async () => {
    const issued: unknown = await (await token(codeFields(await obtainCode()), [])).json();
    if (typeof issued !== "object" || issued === null || !("refresh_token" in issued)) {
      throw new Error("no refresh_token");
    }
    const fields = {
      grant_type: "refresh_token",
      refresh_token: String(issued.refresh_token),
      client_id: CLIENT_ID,
    };
    expect(await errorOf(await token(fields, [FOREIGN_RESOURCE]))).toBe("invalid_target");
    expect((await token(fields, [OWN_RESOURCE])).status).toBe(200);
  });
});
