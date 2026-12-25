import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { pruneEndedRefreshTokens, pruneExpiredCodes } from "../code-cleanup.ts";
import { connectionStreamId } from "../connection-events.ts";
import { OAUTH_PATHS, OauthHandlers, OauthQueries } from "../constants.ts";
import { createOauthServerFeature } from "../feature.ts";
import type { ClientResolver } from "../options.ts";
import { s256Challenge } from "../pkce.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "../schema.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";
import type { PortDispatch } from "../token-port.ts";

const ISSUER = "https://app.example.test";
const CLIENT_ID = "https://claude.example.test/client.json";
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(43);
const CHALLENGE = s256Challenge(VERIFIER);

const clientResolver: ClientResolver = async (clientIdUrl) =>
  clientIdUrl === CLIENT_ID
    ? {
        ok: true,
        clientId: CLIENT_ID,
        clientName: "Test Client",
        redirectUris: [CLAUDE_CALLBACK, "http://localhost/callback"],
      }
    : { ok: false, reason: "fetch_failed" };

const { port, tokens } = createInMemoryMcpTokenPort();
const baseUser = createTestUser({ id: 2, roles: ["User"] });
const user = baseUser;
// A grant mints a token, so the session must have signed in a moment ago.
const signedIn = () => ({ ...baseUser, signedInAt: Math.floor(Date.now() / 1000) });
let stack: TestStack;
let ipCounter = 0;

function featureWith(extra: Partial<Parameters<typeof createOauthServerFeature>[0]> = {}) {
  return createOauthServerFeature({
    issuer: ISSUER,
    scopes: ["tokens:read"],
    mcpTokens: port,
    clientResolver,
    ...extra,
  });
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createAuthFoundationFeature(), featureWith()],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function nextIp(): string {
  ipCounter += 1;
  return `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

function form(target: TestStack, path: string, fields: Record<string, string>) {
  return target.app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    nextIp(),
  );
}

const authorizeFields = {
  responseType: "code",
  clientId: CLIENT_ID,
  redirectUri: CLAUDE_CALLBACK,
  codeChallenge: CHALLENGE,
  codeChallengeMethod: "S256",
  scope: "tokens:read offline_access",
  state: "xyz",
};

const shownAccount = { shownUserId: baseUser.id, shownTenantId: baseUser.tenantId };
const grantFields = { ...authorizeFields, ...shownAccount };

async function obtainCode(
  target: TestStack = stack,
  fields: Record<string, string> = authorizeFields,
): Promise<string> {
  const result = await target.http.writeOk<{ redirectTo: string }>(
    OauthHandlers.consentGrant,
    { ...fields, ...shownAccount },
    signedIn(),
  );
  const url = new URL(result.redirectTo);
  expect(url.searchParams.get("state")).toBe("xyz");
  const code = url.searchParams.get("code");
  if (code === null) throw new Error("no code in redirect");
  return code;
}

function exchange(target: TestStack, code: string, overrides: Record<string, string> = {}) {
  return form(target, OAUTH_PATHS.token, {
    grant_type: "authorization_code",
    code,
    code_verifier: VERIFIER,
    client_id: CLIENT_ID,
    redirect_uri: CLAUDE_CALLBACK,
    ...overrides,
  });
}

function refresh(refreshToken: string) {
  return form(stack, OAUTH_PATHS.token, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
  });
}

type TokenBody = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  token_type: string;
  error?: string;
};

function refreshOf(body: TokenBody): string {
  if (body.refresh_token === undefined) throw new Error("no refresh_token in response");
  return body.refresh_token;
}

async function issuedTokens(): Promise<TokenBody> {
  const res = await exchange(stack, await obtainCode());
  expect(res.status).toBe(200);
  return (await res.json()) as TokenBody;
}

describe("metadata", () => {
  test("advertises the OAuth 2.1 profile Claude expects", async () => {
    const res = await stack.app.request(OAUTH_PATHS.metadata, {}, nextIp());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["issuer"]).toBe(ISSUER);
    expect(body["authorization_endpoint"]).toBe(`${ISSUER}/oauth/authorize`);
    expect(body["token_endpoint"]).toBe(`${ISSUER}/oauth/token`);
    expect(body["revocation_endpoint"]).toBe(`${ISSUER}/oauth/revoke`);
    expect(body["response_types_supported"]).toEqual(["code"]);
    expect(body["grant_types_supported"]).toEqual(["authorization_code", "refresh_token"]);
    expect(body["code_challenge_methods_supported"]).toEqual(["S256"]);
    expect(body["token_endpoint_auth_methods_supported"]).toEqual(["none"]);
    expect(body["client_id_metadata_document_supported"]).toBe(true);
    expect(body["scopes_supported"]).toEqual(["tokens:read", "offline_access"]);
    expect(body["revocation_endpoint_auth_methods_supported"]).toEqual(["none"]);
    expect(body["authorization_response_iss_parameter_supported"]).toBe(true);
    expect(body).not.toHaveProperty("registration_endpoint");
  });
});

describe("authorization request", () => {
  function authorize(overrides: Record<string, string>) {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: CLAUDE_CALLBACK,
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      state: "xyz",
      ...overrides,
    });
    return stack.app.request(
      `${OAUTH_PATHS.authorize}?${params}`,
      { redirect: "manual" },
      nextIp(),
    );
  }

  test("a valid request goes to the consent page with its parameters", async () => {
    const res = await authorize({});
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.pathname).toBe("/consent");
    expect(location.searchParams.get("client_id")).toBe(CLIENT_ID);
  });

  test("a request without S256 is rejected with invalid_request and the state", async () => {
    const res = await authorize({ code_challenge_method: "plain" });
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(CLAUDE_CALLBACK);
    expect(location.searchParams.get("error")).toBe("invalid_request");
    expect(location.searchParams.get("state")).toBe("xyz");
  });

  test("a request without a challenge is rejected", async () => {
    const res = await authorize({ code_challenge: "" });
    expect(new URL(res.headers.get("location") ?? "").searchParams.get("error")).toBe(
      "invalid_request",
    );
  });

  test("a redirect_uri outside the allowlist shows an error page and never redirects", async () => {
    const res = await authorize({ redirect_uri: "https://evil.example.test/cb" });
    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
  });

  test("a loopback redirect_uri is accepted with any port", async () => {
    const res = await authorize({ redirect_uri: "http://localhost:53123/callback" });
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/consent");
  });

  test("an unknown client shows an error page", async () => {
    const res = await authorize({ client_id: "https://unknown.example.test/c.json" });
    expect(res.status).toBe(400);
  });

  test("the consent write refuses a request without S256", async () => {
    const err = await stack.http.writeErr(
      OauthHandlers.consentGrant,
      { ...grantFields, codeChallengeMethod: "plain" },
      user,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("the consent query names the client, the redirect host and the caller's tenant", async () => {
    const context = await stack.http.queryOk<Record<string, unknown>>(
      OauthQueries.consentContext,
      authorizeFields,
      user,
    );
    expect(context["kind"]).toBe("ready");
    expect(context["clientHost"]).toBe("claude.example.test");
    expect(context["clientLabel"]).toBe("claude.example.test");
    expect(context["clientName"]).toBe("Test Client");
    expect(context["redirectHost"]).toBe("claude.ai");
    expect(context["tenantId"]).toBe(user.tenantId);
  });

  test("denying reports access_denied with the state", async () => {
    const result = await stack.http.writeOk<{ redirectTo: string }>(
      OauthHandlers.consentDeny,
      authorizeFields,
      user,
    );
    const url = new URL(result.redirectTo);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("xyz");
  });
});

describe("token endpoint", () => {
  test("exchanges a code once, with no-store and an expiry", async () => {
    const code = await obtainCode();
    const res = await exchange(stack, code);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as TokenBody;
    expect(body.token_type).toBe("Bearer");
    expect(body.expires_in).toBe(86400);
    expect(body.access_token.startsWith("kmcp_")).toBe(true);
    expect(refreshOf(body).length).toBeGreaterThan(30);
    const entry = [...tokens.values()].find(
      (candidate) => candidate.rawToken === body.access_token,
    );
    expect(entry?.userId).toBe(user.id);
    expect(entry?.tenantId).toBe(user.tenantId);

    const second = await exchange(stack, code);
    expect(second.status).toBe(400);
    expect(((await second.json()) as TokenBody).error).toBe("invalid_grant");
  });

  test("a wrong verifier, client or redirect_uri is invalid_grant and burns the code", async () => {
    const code = await obtainCode();
    const wrong = await exchange(stack, code, { code_verifier: "b".repeat(43) });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as TokenBody).error).toBe("invalid_grant");
    const retry = await exchange(stack, code);
    expect(((await retry.json()) as TokenBody).error).toBe("invalid_grant");

    const other = await exchange(stack, await obtainCode(), {
      redirect_uri: "http://localhost/callback",
    });
    expect(((await other.json()) as TokenBody).error).toBe("invalid_grant");
  });

  test("a code older than its lifetime is refused", async () => {
    const code = await obtainCode();
    await updateMany(
      stack.db,
      oauthCodeTable,
      { expiresAt: Temporal.Now.instant().subtract({ seconds: 5 }) },
      { codeHash: hashOpaqueTokenSync(code) },
    );
    const res = await exchange(stack, code);
    expect(res.status).toBe(400);
    expect(((await res.json()) as TokenBody).error).toBe("invalid_grant");
  });

  test("unsupported grant types and missing client are RFC 6749 errors", async () => {
    const grant = await form(stack, OAUTH_PATHS.token, {
      grant_type: "password",
      client_id: CLIENT_ID,
    });
    expect(grant.status).toBe(400);
    expect(((await grant.json()) as TokenBody).error).toBe("unsupported_grant_type");
    const client = await form(stack, OAUTH_PATHS.token, { grant_type: "refresh_token" });
    expect(client.status).toBe(401);
    expect(((await client.json()) as TokenBody).error).toBe("invalid_client");
  });

  test("a JSON body is invalid_request", async () => {
    const res = await stack.app.request(
      OAUTH_PATHS.token,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      nextIp(),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as TokenBody).error).toBe("invalid_request");
  });
});

describe("refresh rotation", () => {
  test("rotates the secret of the same token row and keeps the connection alive", async () => {
    const first = await issuedTokens();
    const rowsBefore = tokens.size;
    const res = await refresh(refreshOf(first));
    expect(res.status).toBe(200);
    const second = (await res.json()) as TokenBody;
    expect(refreshOf(second)).not.toBe(refreshOf(first));
    expect(second.access_token).not.toBe(first.access_token);
    expect(tokens.size).toBe(rowsBefore);
    expect([...tokens.values()].some((entry) => entry.rawToken === first.access_token)).toBe(false);
    const fresh = [...tokens.values()].find((entry) => entry.rawToken === second.access_token);
    expect(fresh?.active).toBe(true);
    expect(fresh?.tenantId).toBe(user.tenantId);
  });

  test("reusing an old refresh token revokes the whole chain", async () => {
    const first = await issuedTokens();
    const second = (await (await refresh(refreshOf(first))).json()) as TokenBody;
    await ageRefreshToken(refreshOf(first), {
      usedAt: Temporal.Now.instant().subtract({ seconds: 61 }),
    });
    const reuse = await refresh(refreshOf(first));
    expect(reuse.status).toBe(400);
    expect(((await reuse.json()) as TokenBody).error).toBe("invalid_grant");
    const afterReuse = await refresh(refreshOf(second));
    expect(((await afterReuse.json()) as TokenBody).error).toBe("invalid_grant");
    const current = [...tokens.values()].find((entry) => entry.rawToken === second.access_token);
    expect(current?.active).toBe(false);
  });

  test("a refresh token of another client is refused", async () => {
    const first = await issuedTokens();
    const res = await form(stack, OAUTH_PATHS.token, {
      grant_type: "refresh_token",
      refresh_token: refreshOf(first),
      client_id: "https://other.example.test/c.json",
    });
    expect(((await res.json()) as TokenBody).error).toBe("invalid_grant");
  });

  test("revoking the access token elsewhere ends the grant", async () => {
    const first = await issuedTokens();
    const entry = [...tokens.values()].find(
      (candidate) => candidate.rawToken === first.access_token,
    );
    if (entry) entry.active = false;
    const res = await refresh(refreshOf(first));
    expect(((await res.json()) as TokenBody).error).toBe("invalid_grant");
  });
});

const OTHER_TENANT = "00000000-0000-4000-8000-0000000000aa";

function ageRefreshToken(refreshToken: string, patch: Record<string, unknown>) {
  return updateMany(stack.db, oauthRefreshTokenTable, patch, {
    tokenHash: hashOpaqueTokenSync(refreshToken),
  });
}

function entryOf(accessToken: string) {
  return [...tokens.values()].find((candidate) => candidate.rawToken === accessToken);
}

describe("connection binding and lifetime", () => {
  test("the token label is the host of the client id, never the client's own name", async () => {
    const first = await issuedTokens();
    expect(entryOf(first.access_token)?.label).toBe("claude.example.test");
  });

  test("user and tenant come from the stored grant, not from request fields", async () => {
    const code = await obtainCode();
    const res = await exchange(stack, code, {
      tenant_id: OTHER_TENANT,
      tenantId: OTHER_TENANT,
      user_id: "someone-else",
      userId: "someone-else",
    });
    const first = (await res.json()) as TokenBody;
    expect(entryOf(first.access_token)?.tenantId).toBe(user.tenantId);
    expect(entryOf(first.access_token)?.userId).toBe(user.id);

    const refreshed = await form(stack, OAUTH_PATHS.token, {
      grant_type: "refresh_token",
      refresh_token: refreshOf(first),
      client_id: CLIENT_ID,
      tenant_id: OTHER_TENANT,
      user_id: "someone-else",
    });
    const second = (await refreshed.json()) as TokenBody;
    expect(refreshed.status).toBe(200);
    expect(entryOf(second.access_token)?.tenantId).toBe(user.tenantId);
    expect(entryOf(second.access_token)?.userId).toBe(user.id);
  });

  test("a refresh token unused for more than the idle limit is invalid_grant and ends the connection", async () => {
    const first = await issuedTokens();
    const stale = Temporal.Now.instant().subtract({ hours: 31 * 24 });
    await ageRefreshToken(refreshOf(first), { lastUsedAt: stale });
    const res = await refresh(refreshOf(first));
    expect(res.status).toBe(400);
    expect(((await res.json()) as TokenBody).error).toBe("invalid_grant");
    expect(entryOf(first.access_token)?.active).toBe(false);
  });

  test("a connection past its maximum lifetime is invalid_grant however recently it was used", async () => {
    const first = await issuedTokens();
    const past = Temporal.Now.instant().subtract({ hours: 1 });
    await ageRefreshToken(refreshOf(first), { connectionExpiresAt: past });
    const res = await refresh(refreshOf(first));
    expect(((await res.json()) as TokenBody).error).toBe("invalid_grant");
    expect(entryOf(first.access_token)?.active).toBe(false);
  });

  test("the maximum lifetime of the first sign-in is carried along every rotation", async () => {
    const first = await issuedTokens();
    const second = (await (await refresh(refreshOf(first))).json()) as TokenBody;
    const connectionEnd = async (refreshToken: string) => {
      const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
        tokenHash: hashOpaqueTokenSync(refreshToken),
      });
      return row?.["connectionExpiresAt"];
    };
    const before = await connectionEnd(refreshOf(first));
    expect(before).toBeDefined();
    expect(String(await connectionEnd(refreshOf(second)))).toBe(String(before));
  });
});

describe("revocation", () => {
  test("revoking a refresh token invalidates it and its access token", async () => {
    const first = await issuedTokens();
    const res = await form(stack, OAUTH_PATHS.revoke, { token: refreshOf(first) });
    expect(res.status).toBe(200);
    expect(((await (await refresh(refreshOf(first))).json()) as TokenBody).error).toBe(
      "invalid_grant",
    );
    expect([...tokens.values()].find((e) => e.rawToken === first.access_token)?.active).toBe(false);
  });

  test("revoking an access token also ends the refresh token", async () => {
    const first = await issuedTokens();
    const res = await form(stack, OAUTH_PATHS.revoke, { token: first.access_token });
    expect(res.status).toBe(200);
    expect(((await (await refresh(refreshOf(first))).json()) as TokenBody).error).toBe(
      "invalid_grant",
    );
  });

  test("an unknown token is accepted silently", async () => {
    const res = await form(stack, OAUTH_PATHS.revoke, { token: "not-a-token" });
    expect(res.status).toBe(200);
  });
});

function codeRow(code: string) {
  return selectMany(stack.db, oauthCodeTable, { codeHash: hashOpaqueTokenSync(code) }).then(
    (rows) => rows[0],
  );
}

function authorizeRedirect(overrides: Record<string, string>) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: CLAUDE_CALLBACK,
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "xyz",
    ...overrides,
  });
  return stack.app.request(`${OAUTH_PATHS.authorize}?${params}`, { redirect: "manual" }, nextIp());
}

describe("fresh sign-in before a grant", () => {
  test.each([
    ["no sign-in time", baseUser],
    [
      "a sign-in older than five minutes",
      { ...baseUser, signedInAt: Math.floor(Date.now() / 1000) - 3600 },
    ],
  ])("%s: no code is created and the client is told to sign in again", async (_label, stale) => {
    const before = (await selectMany(stack.db, oauthCodeTable, {})).length;
    const err = await stack.http.writeErr(OauthHandlers.consentGrant, grantFields, stale);
    expect(err.httpStatus).toBe(422);
    expect(JSON.stringify(err)).toContain("fresh_sign_in_required");
    expect((await selectMany(stack.db, oauthCodeTable, {})).length).toBe(before);
  });

  // Own user: the shared one is close to the 30 grants per minute.
  const switcher = createTestUser({ id: 7, roles: ["User"] });
  test.each([
    ["tenant", { shownTenantId: "00000000-0000-4000-8000-00000000beef" }],
    ["user", { shownUserId: baseUser.id }],
  ])("a grant for another %s than the page showed creates no code", async (_label, shown) => {
    const before = (await selectMany(stack.db, oauthCodeTable, {})).length;
    const err = await stack.http.writeErr(
      OauthHandlers.consentGrant,
      {
        ...authorizeFields,
        shownUserId: switcher.id,
        shownTenantId: switcher.tenantId,
        ...shown,
      },
      { ...switcher, signedInAt: Math.floor(Date.now() / 1000) },
    );
    expect(err.httpStatus).toBe(422);
    expect(JSON.stringify(err)).toContain("consent_account_changed");
    expect((await selectMany(stack.db, oauthCodeTable, {})).length).toBe(before);
  });

  test("denying needs no fresh sign-in", async () => {
    const result = await stack.http.writeOk<{ redirectTo: string }>(
      OauthHandlers.consentDeny,
      authorizeFields,
      baseUser,
    );
    expect(new URL(result.redirectTo).searchParams.get("error")).toBe("access_denied");
  });
});

describe("scopes", () => {
  test("a request without scope gets the default scopes and no refresh token", async () => {
    const { scope: _omit, ...withoutScope } = authorizeFields;
    const res = await exchange(stack, await obtainCode(stack, withoutScope));
    const body = (await res.json()) as TokenBody & { scope: string };
    expect(body.scope).toBe("tokens:read");
    expect(body.refresh_token).toBeUndefined();
  });

  test("a refresh token is issued only when offline_access was asked for", async () => {
    const withIt = (await (await exchange(stack, await obtainCode())).json()) as TokenBody;
    expect(withIt.refresh_token).toBeDefined();
    const without = (await (
      await exchange(stack, await obtainCode(stack, { ...authorizeFields, scope: "tokens:read" }))
    ).json()) as TokenBody;
    expect(without.refresh_token).toBeUndefined();
  });

  test("offline_access alone is invalid_scope at the authorize route and at the grant", async () => {
    const res = await authorizeRedirect({ scope: "offline_access" });
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("error")).toBe("invalid_scope");
    const err = await stack.http.writeErr(
      OauthHandlers.consentGrant,
      { ...grantFields, scope: "offline_access" },
      signedIn(),
    );
    expect(err.httpStatus).toBe(422);
  });

  test("a scope the app does not offer is invalid_scope", async () => {
    const res = await authorizeRedirect({ scope: "tokens:read admin" });
    expect(new URL(res.headers.get("location") ?? "").searchParams.get("error")).toBe(
      "invalid_scope",
    );
  });
});

describe("issuer in every redirect", () => {
  test("a redirect error, a denial and a grant carry iss", async () => {
    const error = await authorizeRedirect({ code_challenge_method: "plain" });
    expect(new URL(error.headers.get("location") ?? "").searchParams.get("iss")).toBe(ISSUER);
    const denied = await stack.http.writeOk<{ redirectTo: string }>(
      OauthHandlers.consentDeny,
      authorizeFields,
      user,
    );
    expect(new URL(denied.redirectTo).searchParams.get("iss")).toBe(ISSUER);
    const granted = await stack.http.writeOk<{ redirectTo: string }>(
      OauthHandlers.consentGrant,
      grantFields,
      signedIn(),
    );
    expect(new URL(granted.redirectTo).searchParams.get("iss")).toBe(ISSUER);
  });
});

describe("client metadata failures", () => {
  test("an unreachable client says only that its metadata is unavailable", async () => {
    const res = await authorizeRedirect({ client_id: "https://unknown.example.test/c.json" });
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain("client_metadata_unavailable");
    expect(page).not.toContain("fetch_failed");
  });
});

describe("the consent context is rate limited", () => {
  test("the 31st lookup of one user within a minute is refused", async () => {
    const limited = { ...baseUser, id: "00000000-0000-4000-8000-0000000000bb" };
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await stack.http.queryOk(OauthQueries.consentContext, authorizeFields, limited);
    }
    const err = await stack.http.queryErr(OauthQueries.consentContext, authorizeFields, limited);
    expect(err.httpStatus).toBe(429);
  });
});

describe("authorization code reuse", () => {
  test("a used code stays as a marker with the connection it opened", async () => {
    const code = await obtainCode();
    const body = (await (await exchange(stack, code)).json()) as TokenBody;
    const row = await codeRow(code);
    expect(row?.["usedAt"]).toBeDefined();
    expect(row?.["patId"]).toBe(
      [...tokens.entries()].find(([, entry]) => entry.rawToken === body.access_token)?.[0],
    );
  });

  test("using a code twice ends the connection of the first use", async () => {
    const code = await obtainCode();
    const first = (await (await exchange(stack, code)).json()) as TokenBody;
    expect(entryOf(first.access_token)?.active).toBe(true);
    const second = await exchange(stack, code);
    expect(second.status).toBe(400);
    expect(((await second.json()) as TokenBody).error).toBe("invalid_grant");
    expect(entryOf(first.access_token)?.active).toBe(false);
    expect(((await (await refresh(refreshOf(first))).json()) as TokenBody).error).toBe(
      "invalid_grant",
    );
  });

  test("the cleanup removes codes a day past their expiry and keeps the others", async () => {
    const old = await obtainCode();
    const recent = await obtainCode();
    const aged = (hours: number) => Temporal.Now.instant().subtract({ hours });
    await updateMany(
      stack.db,
      oauthCodeTable,
      { expiresAt: aged(25) },
      { codeHash: hashOpaqueTokenSync(old) },
    );
    await updateMany(
      stack.db,
      oauthCodeTable,
      { expiresAt: aged(2) },
      { codeHash: hashOpaqueTokenSync(recent) },
    );
    await pruneExpiredCodes(
      createTenantDb({
        db: stack.db,
        tenantId: SYSTEM_TENANT_ID,
        mode: "system",
        reason: "test sweep of the codes of every tenant",
      }),
      Temporal.Now.instant(),
    );
    expect(await codeRow(old)).toBeUndefined();
    expect(await codeRow(recent)).toBeDefined();
  });
});

describe("refresh record cleanup", () => {
  test("the cleanup drops revoked records and records past the connection lifetime, keeps the rest", async () => {
    const first = await issuedTokens();
    const rotated = (await (await refresh(refreshOf(first))).json()) as TokenBody;
    const sweep = () =>
      pruneEndedRefreshTokens(
        createTenantDb({
          db: stack.db,
          tenantId: SYSTEM_TENANT_ID,
          mode: "system",
          reason: "test sweep of the refresh records of every tenant",
        }),
        port,
        {
          writeAs: (user: SessionUser, handler: unknown, payload: unknown) =>
            stack.dispatcher.write(handler as string, payload, user),
        } as unknown as PortDispatch,
        Temporal.Now.instant(),
        30,
      );
    const stored = async (tokens: TokenBody) =>
      (
        await selectMany(stack.db, oauthRefreshTokenTable, {
          tokenHash: hashOpaqueTokenSync(refreshOf(tokens)),
        })
      )[0];
    const patId = String((await stored(rotated))?.["patId"]);
    const endReasons = async () =>
      (await selectMany(stack.db, eventsTable, { aggregateId: connectionStreamId(patId) }))
        .filter((event) => event["type"] === "oauth:event:connection-ended")
        .map((event) => (event["payload"] as { reason: string }).reason);
    await ageRefreshToken(refreshOf(first), {
      revokedAt: Temporal.Now.instant().subtract({ hours: 25 }),
    });
    await sweep();
    expect(await stored(first)).toBeUndefined();
    expect(await stored(rotated)).toBeDefined();
    expect(await endReasons()).toEqual([]);
    await ageRefreshToken(refreshOf(rotated), {
      connectionExpiresAt: Temporal.Now.instant().subtract({ hours: 1 }),
    });
    await sweep();
    expect(await stored(rotated)).toBeUndefined();
    expect(await endReasons()).toEqual(["expired"]);
  });
});

describe("access token lifetime on refresh", () => {
  test("a rotation never outlives the connection and says so in expires_in", async () => {
    const first = await issuedTokens();
    expect(first.expires_in).toBe(86400);
    const end = Temporal.Now.instant().add({ hours: 2 });
    await ageRefreshToken(refreshOf(first), { connectionExpiresAt: end });
    const rotated = (await (await refresh(refreshOf(first))).json()) as TokenBody;
    expect(rotated.expires_in).toBeLessThanOrEqual(7200);
    expect(rotated.expires_in).toBeGreaterThan(7100);
  });
});

describe("disconnect", () => {
  test("revokes the token and deletes every refresh record of the connection at once", async () => {
    const first = await issuedTokens();
    const rotated = (await (await refresh(refreshOf(first))).json()) as TokenBody;
    const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
      tokenHash: hashOpaqueTokenSync(refreshOf(rotated)),
    });
    const patId = String(row?.["patId"]);
    const result = await stack.dispatcher.write(
      OauthHandlers.disconnect,
      { patId, userId: user.id },
      createSystemUser(user.tenantId),
    );
    expect(result.isSuccess).toBe(true);
    expect(entryOf(rotated.access_token)).toBeUndefined();
    expect(await selectMany(stack.db, oauthRefreshTokenTable, { patId })).toEqual([]);
  });
});
