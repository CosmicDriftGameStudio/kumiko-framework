// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The OAuth flow against the real personal-access-tokens feature: the token and revoke routes
// dispatch their own handlers as the system user, and those handlers reach the token feature of the
// grant's tenant, a tenant other than the one the anonymous route runs in.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createAuthEmailPasswordFeature } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  createAuthFoundationFeature,
  EXT_CREDENTIAL_REVOKER,
  resolveTokenVerifier,
  revokeAllUserCredentials,
} from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  configValuesTable,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import {
  apiTokenEntity,
  apiTokenTable,
  createPersonalAccessTokensFeature,
  PatSystemApi,
} from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import {
  createSessionsFeature,
  userSessionEntity,
} from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature, userEntity } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb, createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { pruneEndedRefreshTokens } from "../code-cleanup.ts";
import { connectionStreamId } from "../connection-events.ts";
import {
  CONSENT_REFUSAL_I18N_KEYS,
  OAUTH_PATHS,
  OauthHandlers,
  OauthQueries,
} from "../constants.ts";
import { createOauthServerFeature } from "../feature.ts";
import type { ClientResolver } from "../options.ts";
import { createPatMcpTokenPort } from "../pat-token-port.ts";
import { s256Challenge } from "../pkce.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "../schema.ts";
import type { McpTokenPort, PortDispatch } from "../token-port.ts";

const ISSUER = "https://app.example.test";
const CLIENT_ID = "https://claude.example.test/client.json";
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(43);
const TENANT = testTenantId(71);
const FEATURES: ReadonlySet<string> = new Set([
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
  "oauth",
]);

// Lets a test change the user's credentials while a consent waits for the client document.
let duringClientFetch: () => Promise<void> = async () => {};

const clientResolver: ClientResolver = async () => {
  await duringClientFetch();
  return {
    ok: true,
    clientId: CLIENT_ID,
    clientName: "Name From The Client Document",
    redirectUris: [CLAUDE_CALLBACK],
  };
};

// Lets a test hold a code exchange open while the user's credentials are revoked.
let afterIssue: () => Promise<void> = async () => {};
let afterTokenRevokers: () => void = () => {};

const patPort = createPatMcpTokenPort();
const heldPort: McpTokenPort = {
  ...patPort,
  issue: async (ctx, grant) => {
    const issued = await patPort.issue(ctx, grant);
    await afterIssue();
    return issued;
  },
};

// Mounted between the token feature and oauth-server, so its revoker runs between theirs.
const revokerProbeFeature = defineFeature("revoker-probe", (r) => {
  r.applyExtension({
    name: EXT_CREDENTIAL_REVOKER,
    entity: "revoker-probe",
    revokeAllForUser: async () => {
      afterTokenRevokers();
      return 0;
    },
  });
});

let stack: TestStack;
let userId: string;
let ipCounter = 0;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: ["personal-access-tokens:query:mine"] } },
        kinds: ["mcp"],
      }),
      createAgentToolsFeature(),
      createAuditFeature(),
      createMcpServerFeature(),
      createAuthFoundationFeature(),
      revokerProbeFeature,
      createOauthServerFeature({
        issuer: ISSUER,
        scopes: ["tokens:read"],
        mcpTokens: heldPort,
        clientResolver,
      }),
    ],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: "auth-email-password:write:login",
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures: () => FEATURES,
          },
          raw,
        ),
      patRateLimiter: createInMemoryLoginRateLimiter(100, 60_000),
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
  const seeded = await seedUser(stack.db, { email: "member@example.com", displayName: "Member" });
  userId = seeded.id;
  await seedTenantMembership(stack.db, { userId, tenantId: TENANT, roles: ["User"] });
});

afterAll(async () => {
  await stack.cleanup();
});

function nextIp(): string {
  ipCounter += 1;
  return `10.8.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

function form(path: string, fields: Record<string, string>) {
  return stack.app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    nextIp(),
  );
}

type TokenBody = { access_token: string; refresh_token: string; error?: string };

function consentRequest(forUserId: string, scope: string) {
  return [
    OauthHandlers.consentGrant,
    {
      responseType: "code",
      clientId: CLIENT_ID,
      redirectUri: CLAUDE_CALLBACK,
      codeChallenge: s256Challenge(VERIFIER),
      codeChallengeMethod: "S256",
      scope,
      state: "s",
      shownUserId: forUserId,
      shownTenantId: TENANT,
    },
    { id: forUserId, tenantId: TENANT, roles: ["User"], signedInAt: Math.floor(Date.now() / 1000) },
  ] as const;
}

async function newCode(forUserId: string, scope: string): Promise<string> {
  const result = await stack.http.writeOk<{ redirectTo: string }>(
    ...consentRequest(forUserId, scope),
  );
  return new URL(result.redirectTo).searchParams.get("code") ?? "";
}

function exchange(code: string) {
  return form(OAUTH_PATHS.token, {
    grant_type: "authorization_code",
    code,
    code_verifier: VERIFIER,
    client_id: CLIENT_ID,
    redirect_uri: CLAUDE_CALLBACK,
  });
}

async function connect(
  forUserId: string = userId,
  scope = "tokens:read offline_access",
): Promise<TokenBody> {
  const res = await exchange(await newCode(forUserId, scope));
  expect(res.status).toBe(200);
  return (await res.json()) as TokenBody;
}

function refresh(refreshToken: string) {
  return form(OAUTH_PATHS.token, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
  });
}

async function seedMember(email: string): Promise<string> {
  const seededUser = await seedUser(stack.db, { email, displayName: email });
  await seedTenantMembership(stack.db, {
    userId: seededUser.id,
    tenantId: TENANT,
    roles: ["User"],
  });
  return seededUser.id;
}

function mcpStatus(accessToken: string): Promise<number> {
  return Promise.resolve(
    stack.app.request("/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  ).then((res) => res.status);
}

describe("OAuth flow on the real token feature", () => {
  test("the grant's tenant and user own the token, labelled with the host of the client id, and it works on /api/mcp", async () => {
    const issued = await connect();
    expect(await mcpStatus(issued.access_token)).toBe(200);
    const rows = await selectMany(stack.db, apiTokenTable, { userId });
    expect(rows.length).toBeGreaterThan(0);
    const mine = rows.filter((row) => row["tenantId"] === TENANT && row["kind"] === "mcp");
    expect(mine.length).toBe(rows.length);
    expect(mine.every((row) => row["name"] === "claude.example.test")).toBe(true);
  });

  test("refresh rotates in place: the old access token dies at once, the new one works", async () => {
    const first = await connect();
    const rowsBefore = (await selectMany(stack.db, apiTokenTable, { userId })).length;
    const res = await refresh(first.refresh_token);
    expect(res.status).toBe(200);
    const second = (await res.json()) as TokenBody;
    expect((await selectMany(stack.db, apiTokenTable, { userId })).length).toBe(rowsBefore);
    expect(await mcpStatus(first.access_token)).toBe(401);
    expect(await mcpStatus(second.access_token)).toBe(200);
  });

  // The token feature writes its own stream under the token id; a connection sharing it would
  // fail the code exchange with a version conflict.
  test("connect, refresh and disconnect keep the connection's events off the token's stream", async () => {
    const memberId = await seedMember("streams@example.com");
    const first = await connect(memberId);
    const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
      tokenHash: hashOpaqueTokenSync(first.refresh_token),
    });
    const patId = String(row?.["patId"]);
    expect((await refresh(first.refresh_token)).status).toBe(200);
    await stack.dispatcher.write(
      OauthHandlers.disconnect,
      { patId, userId: memberId },
      createSystemUser(TENANT),
    );
    const typesOn = async (aggregateId: string) =>
      (await selectMany(stack.db, eventsTable, { aggregateId }))
        .toSorted((a, b) => Number(a["version"]) - Number(b["version"]))
        .map((event) => String(event["type"]));
    expect(await typesOn(connectionStreamId(patId))).toEqual([
      "oauth:event:connection-granted",
      "oauth:event:connection-ended",
    ]);
    const tokenTypes = await typesOn(patId);
    expect(tokenTypes.length).toBeGreaterThan(0);
    expect(tokenTypes.filter((type) => type.startsWith("oauth:"))).toEqual([]);
  });

  test("a password change during a code exchange leaves no working access token behind", async () => {
    const memberId = await seedMember("revoked-mid-exchange@example.com");
    const code = await newCode(memberId, "tokens:read offline_access");
    const issued = Promise.withResolvers<void>();
    const tokenRevokersRan = Promise.withResolvers<void>();
    afterIssue = async () => {
      issued.resolve();
      await tokenRevokersRan.promise;
    };
    afterTokenRevokers = () => tokenRevokersRan.resolve();
    try {
      const exchanging = exchange(code);
      await issued.promise;
      await revokeAllUserCredentials(stack.registry, stack.db, memberId, {});
      const res = await exchanging;
      expect(res.status).toBe(200);
      const body = (await res.json()) as TokenBody;
      expect(await mcpStatus(body.access_token)).toBe(401);
    } finally {
      afterIssue = async () => {};
      afterTokenRevokers = () => {};
    }
  });

  test("a password change while consent waits for the client document yields no code", async () => {
    const memberId = await seedMember("revoked-mid-consent@example.com");
    duringClientFetch = () =>
      revokeAllUserCredentials(stack.registry, stack.db, memberId, { redis: stack.redis.redis });
    try {
      const res = await stack.http.write(...consentRequest(memberId, "tokens:read offline_access"));
      expect(res.status).toBe(422);
      expect(await res.text()).toContain("fresh_sign_in_required");
    } finally {
      duringClientFetch = async () => {};
    }
    expect(await selectMany(stack.db, oauthCodeTable, { userId: memberId })).toEqual([]);
  });

  test("a code that commits after the revocation is refused at the exchange and spent", async () => {
    const memberId = await seedMember("late-code@example.com");
    const code = await newCode(memberId, "tokens:read offline_access");
    await revokeAllUserCredentials(stack.registry, stack.db, memberId, {
      redis: stack.redis.redis,
    });
    // The revoker cannot see a row that is not committed yet: unspent again is that state.
    await updateMany(stack.db, oauthCodeTable, { usedAt: null }, { userId: memberId });
    const res = await exchange(code);
    expect(res.status).toBe(400);
    expect(((await res.json()) as TokenBody).error).toBe("invalid_grant");
    const [row] = await selectMany(stack.db, oauthCodeTable, { userId: memberId });
    expect(row?.["usedAt"]).not.toBeNull();
    expect(await selectMany(stack.db, oauthRefreshTokenTable, { userId: memberId })).toEqual([]);
  });

  test("a refresh request naming another tenant stays bound to the stored one", async () => {
    const first = await connect();
    const res = await form(OAUTH_PATHS.token, {
      grant_type: "refresh_token",
      refresh_token: first.refresh_token,
      client_id: CLIENT_ID,
      tenant_id: SYSTEM_TENANT_ID,
      tenantId: SYSTEM_TENANT_ID,
      user_id: "00000000-0000-4000-8000-0000000000aa",
      userId: "00000000-0000-4000-8000-0000000000aa",
    });
    expect(res.status).toBe(200);
    const second = (await res.json()) as TokenBody;
    expect(await mcpStatus(second.access_token)).toBe(200);
    const rows = await selectMany(stack.db, apiTokenTable, { userId });
    expect(rows.every((row) => row["tenantId"] === TENANT)).toBe(true);
    expect((await selectMany(stack.db, apiTokenTable, { tenantId: SYSTEM_TENANT_ID })).length).toBe(
      0,
    );
  });

  test("an old refresh token is invalid_grant and the reuse ends the connection", async () => {
    const first = await connect();
    const second = (await (await refresh(first.refresh_token)).json()) as TokenBody;
    const third = (await (await refresh(second.refresh_token)).json()) as TokenBody;
    const reuse = await refresh(first.refresh_token);
    expect(reuse.status).toBe(400);
    expect(((await reuse.json()) as TokenBody).error).toBe("invalid_grant");
    expect(await mcpStatus(third.access_token)).toBe(401);
  });

  test("revoking the refresh token takes the access token away at once", async () => {
    const issued = await connect();
    expect(await mcpStatus(issued.access_token)).toBe(200);
    const res = await form(OAUTH_PATHS.revoke, { token: issued.refresh_token });
    expect(res.status).toBe(200);
    expect(await mcpStatus(issued.access_token)).toBe(401);
    expect(((await (await refresh(issued.refresh_token)).json()) as TokenBody).error).toBe(
      "invalid_grant",
    );
  });

  test("revoking an unknown 300-character token answers 200", async () => {
    const res = await form(OAUTH_PATHS.revoke, { token: "k".repeat(300) });
    expect(res.status).toBe(200);
  });

  test("revoking the access token ends the connection although the host tenant is another one", async () => {
    const issued = await connect();
    const res = await form(OAUTH_PATHS.revoke, { token: issued.access_token });
    expect(res.status).toBe(200);
    expect(await mcpStatus(issued.access_token)).toBe(401);
    expect(((await (await refresh(issued.refresh_token)).json()) as TokenBody).error).toBe(
      "invalid_grant",
    );
  });

  test("disconnecting ends the token and leaves no refresh record of the connection", async () => {
    const issued = await connect();
    const other = await connect();
    const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
      tokenHash: hashOpaqueTokenSync(issued.refresh_token),
    });
    const patId = String(row?.["patId"]);
    expect(await mcpStatus(issued.access_token)).toBe(200);

    const result = await stack.dispatcher.write(
      OauthHandlers.disconnect,
      { patId, userId },
      createSystemUser(TENANT),
    );
    expect(result.isSuccess).toBe(true);

    expect(await mcpStatus(issued.access_token)).toBe(401);
    expect(await selectMany(stack.db, oauthRefreshTokenTable, { patId })).toEqual([]);
    expect(((await (await refresh(issued.refresh_token)).json()) as TokenBody).error).toBe(
      "invalid_grant",
    );
    expect(await mcpStatus(other.access_token)).toBe(200);
  });

  test("disconnecting never touches a connection of another tenant", async () => {
    const issued = await connect();
    const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
      tokenHash: hashOpaqueTokenSync(issued.refresh_token),
    });
    const patId = String(row?.["patId"]);
    await stack.dispatcher.write(
      OauthHandlers.disconnect,
      { patId, userId },
      createSystemUser(SYSTEM_TENANT_ID),
    );
    expect(await selectMany(stack.db, oauthRefreshTokenTable, { patId })).toHaveLength(1);
    expect(await mcpStatus(issued.access_token)).toBe(200);
  });

  describe("refresh while the token feature refuses for a temporary reason", () => {
    let limitedUserId = "";
    beforeAll(async () => {
      const seededUser = await seedUser(stack.db, {
        email: "limited@example.com",
        displayName: "L",
      });
      limitedUserId = seededUser.id;
      await seedTenantMembership(stack.db, {
        userId: limitedUserId,
        tenantId: TENANT,
        roles: ["User"],
      });
    });

    test("a full token limit fails the refresh without using the token or ending the connection, and it works once a slot is free", async () => {
      const issued = await connect(limitedUserId);
      const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
        tokenHash: hashOpaqueTokenSync(issued.refresh_token),
      });
      const patId = String(row?.["patId"]);
      await updateMany(
        stack.db,
        apiTokenTable,
        { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
        { id: patId },
      );
      const manualIds: string[] = [];
      for (let i = 0; i < 5; i += 1) {
        const made = await stack.dispatcher.write(
          PatSystemApi.issue,
          { userId: limitedUserId, scopes: ["tokens:read"], ttlSeconds: 3600, label: `m${i}` },
          createSystemUser(TENANT),
        );
        expect(made.isSuccess).toBe(true);
        manualIds.push(made.isSuccess ? made.data.tokenId : "");
      }

      const refused = await refresh(issued.refresh_token);
      expect(refused.status).toBeGreaterThanOrEqual(500);
      const [after] = await selectMany(stack.db, oauthRefreshTokenTable, { patId });
      expect(after?.["usedAt"]).toBeNull();
      expect(after?.["revokedAt"]).toBeNull();
      const [pat] = await selectMany(stack.db, apiTokenTable, { id: patId });
      expect(pat?.["revokedAt"]).toBeNull();

      await stack.dispatcher.write(
        PatSystemApi.revoke,
        { tokenId: manualIds[0] ?? "", userId: limitedUserId },
        createSystemUser(TENANT),
      );
      const again = await refresh(issued.refresh_token);
      expect(again.status).toBe(200);
    });

    test("a connection without offline_access ends with its access token, and the list says so", async () => {
      const issued = await connect(await seedMember("no-offline@example.com"), "tokens:read");
      expect(issued.refresh_token).toBeUndefined();
      const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
        accessTokenHash: hashOpaqueTokenSync(issued.access_token),
      });
      const endsAt = row?.["connectionExpiresAt"];
      expect(endsAt).toBeInstanceOf(Temporal.Instant);
      const hoursLeft =
        ((endsAt as Temporal.Instant).epochMilliseconds - Date.now()) / (60 * 60 * 1000);
      expect(hoursLeft).toBeLessThanOrEqual(24);
      expect(hoursLeft).toBeGreaterThan(23);
    });
  });

  describe("nightly cleanup of ended connections", () => {
    let cleanupUserId = "";
    beforeAll(async () => {
      const seededUser = await seedUser(stack.db, {
        email: "cleanup@example.com",
        displayName: "Cleanup",
      });
      cleanupUserId = seededUser.id;
      await seedTenantMembership(stack.db, {
        userId: cleanupUserId,
        tenantId: TENANT,
        roles: ["User"],
      });
    });
    const patRows = (patId: string) => selectMany(stack.db, apiTokenTable, { id: patId });
    const refreshRows = (patId: string) => selectMany(stack.db, oauthRefreshTokenTable, { patId });
    const patIdOf = async (refreshToken: string) => {
      const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
        tokenHash: hashOpaqueTokenSync(refreshToken),
      });
      return String(row?.["patId"]);
    };
    const endReasonsOf = async (patId: string) =>
      (await selectMany(stack.db, eventsTable, { aggregateId: connectionStreamId(patId) }))
        .filter((event) => event["type"] === "oauth:event:connection-ended")
        .map((event) => (event["payload"] as { reason: string }).reason);
    const IDLE_DAYS = 30;
    const sweep = (now: Temporal.Instant = Temporal.Now.instant()) =>
      pruneEndedRefreshTokens(
        createTenantDb({
          db: stack.db,
          tenantId: SYSTEM_TENANT_ID,
          mode: "system",
          reason: "test sweep of the connections of every tenant",
        }),
        createPatMcpTokenPort(),
        // The job passes its own dispatcher; the test's takes the user last.
        {
          writeAs: (user: SessionUser, handler: unknown, payload: unknown) =>
            stack.dispatcher.write(handler as string, payload, user),
        } as unknown as PortDispatch,
        now,
        IDLE_DAYS,
      );

    test("a revoked connection loses its refresh records and its token row, a live one and a hand-made token keep theirs", async () => {
      const ended = await connect(cleanupUserId);
      const live = await connect(cleanupUserId);
      const endedPatId = await patIdOf(ended.refresh_token);
      const livePatId = await patIdOf(live.refresh_token);
      const handMade = await stack.dispatcher.write(
        PatSystemApi.issue,
        { userId: cleanupUserId, scopes: ["tokens:read"], ttlSeconds: 3600, label: "by hand" },
        createSystemUser(TENANT),
      );
      expect(handMade.isSuccess).toBe(true);
      const handMadeId = handMade.isSuccess ? handMade.data.tokenId : "";
      await stack.dispatcher.write(
        PatSystemApi.revoke,
        { tokenId: handMadeId, userId: cleanupUserId },
        createSystemUser(TENANT),
      );

      expect(await mcpStatus(ended.access_token)).toBe(200);
      await form(OAUTH_PATHS.revoke, { token: ended.refresh_token });
      await updateMany(
        stack.db,
        oauthRefreshTokenTable,
        { revokedAt: Temporal.Now.instant().subtract({ hours: 25 }) },
        { patId: endedPatId },
      );
      await sweep();

      expect(await refreshRows(endedPatId)).toEqual([]);
      expect(await patRows(endedPatId)).toEqual([]);
      expect(await refreshRows(livePatId)).not.toEqual([]);
      expect(await patRows(livePatId)).toHaveLength(1);
      expect(await patRows(handMadeId)).toHaveLength(1);
    });

    test("a connection unused for longer than the idle limit loses all its refresh records and its token row", async () => {
      const idle = await connect(cleanupUserId);
      const idlePatId = await patIdOf(idle.refresh_token);
      const rotated = (await (await refresh(idle.refresh_token)).json()) as TokenBody;
      const live = await connect(cleanupUserId);
      const livePatId = await patIdOf(live.refresh_token);
      expect(await mcpStatus(rotated.access_token)).toBe(200);
      await updateMany(
        stack.db,
        oauthRefreshTokenTable,
        { lastUsedAt: Temporal.Now.instant().subtract({ hours: 24 * (IDLE_DAYS + 1) }) },
        { patId: idlePatId },
      );
      await updateMany(
        stack.db,
        apiTokenTable,
        { expiresAt: Temporal.Now.instant().subtract({ hours: 24 * IDLE_DAYS }) },
        { id: idlePatId },
      );
      await sweep();
      expect(await refreshRows(idlePatId)).toEqual([]);
      expect(await patRows(idlePatId)).toEqual([]);
      expect(await refreshRows(livePatId)).not.toEqual([]);
      expect(await patRows(livePatId)).toHaveLength(1);
      expect(await endReasonsOf(idlePatId)).toEqual(["inactive"]);
      expect(await endReasonsOf(livePatId)).toEqual([]);
    });

    test("rotating keeps one token row per connection and the cleanup leaves a living connection alone", async () => {
      const first = await connect(cleanupUserId);
      const patId = await patIdOf(first.refresh_token);
      const second = (await (await refresh(first.refresh_token)).json()) as TokenBody;
      await refresh(second.refresh_token);
      expect(await patRows(patId)).toHaveLength(1);
      const refreshCount = (await refreshRows(patId)).length;
      expect(refreshCount).toBe(3);
      await sweep(Temporal.Now.instant().add({ hours: 48 }));
      expect(await patRows(patId)).toHaveLength(1);
      expect(await refreshRows(patId)).toHaveLength(refreshCount);
    });

    test("a connection past its lifetime loses its expired token row", async () => {
      const issued = await connect(cleanupUserId);
      const patId = await patIdOf(issued.refresh_token);
      await updateMany(
        stack.db,
        apiTokenTable,
        { expiresAt: Temporal.Now.instant().subtract({ hours: 2 }) },
        { id: patId },
      );
      await updateMany(
        stack.db,
        oauthRefreshTokenTable,
        { connectionExpiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
        { patId },
      );
      await sweep();
      expect(await refreshRows(patId)).toEqual([]);
      expect(await patRows(patId)).toEqual([]);
      expect(await endReasonsOf(patId)).toEqual(["expired"]);
    });
  });

  test("disconnecting names the tenant and the user: an expired token of another tenant and another user's records stay", async () => {
    const ownerOfConnection = await seedMember("disconnect-scope@example.com");
    const issued = await connect(ownerOfConnection);
    const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
      tokenHash: hashOpaqueTokenSync(issued.refresh_token),
    });
    const patId = String(row?.["patId"]);
    await updateMany(
      stack.db,
      apiTokenTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: patId },
    );
    await stack.dispatcher.write(
      OauthHandlers.disconnect,
      { patId, userId: ownerOfConnection },
      createSystemUser(SYSTEM_TENANT_ID),
    );
    expect(await selectMany(stack.db, apiTokenTable, { id: patId })).toHaveLength(1);

    await stack.dispatcher.write(
      OauthHandlers.disconnect,
      { patId, userId: "00000000-0000-4000-8000-0000000000aa" },
      createSystemUser(TENANT),
    );
    expect(await selectMany(stack.db, oauthRefreshTokenTable, { patId })).toHaveLength(1);
    expect(await selectMany(stack.db, apiTokenTable, { id: patId })).toHaveLength(1);
    const [stillActive] = await selectMany(stack.db, apiTokenTable, { id: patId });
    expect(stillActive?.["revokedAt"]).toBeNull();
  });

  test("a member at the connection limit is told on the consent page and gets no code", async () => {
    const fullUserId = await seedMember("full@example.com");
    for (let i = 0; i < 5; i += 1) {
      const made = await stack.dispatcher.write(
        PatSystemApi.issue,
        { userId: fullUserId, scopes: ["tokens:read"], ttlSeconds: 3600, label: `f${i}` },
        createSystemUser(TENANT),
      );
      expect(made.isSuccess).toBe(true);
    }
    const member = {
      id: fullUserId,
      tenantId: TENANT,
      roles: ["User"],
      signedInAt: Math.floor(Date.now() / 1000),
    };
    const request = {
      responseType: "code",
      clientId: CLIENT_ID,
      redirectUri: CLAUDE_CALLBACK,
      codeChallenge: s256Challenge(VERIFIER),
      codeChallengeMethod: "S256",
    };

    const context = await stack.http.queryOk<{ refusal?: string }>(
      OauthQueries.consentContext,
      request,
      member,
    );
    expect(context.refusal).toBe("connection_limit");

    const refused = await stack.http.writeErr(
      OauthHandlers.consentGrant,
      { ...request, shownUserId: fullUserId, shownTenantId: TENANT },
      member,
    );
    expect(refused.httpStatus).toBe(422);
    expect(JSON.stringify(refused)).toContain(CONSENT_REFUSAL_I18N_KEYS.connection_limit);
    expect(await selectMany(stack.db, oauthCodeTable, { userId: fullUserId })).toEqual([]);
  });

  describe("own connections", () => {
    const OTHER_TENANT = testTenantId(72);
    let ownerId = "";
    let otherUserId = "";
    const mine = () => ({
      id: ownerId,
      tenantId: TENANT,
      roles: ["User"],
      signedInAt: Math.floor(Date.now() / 1000),
    });

    async function patIdOf(refreshToken: string): Promise<string> {
      const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
        tokenHash: hashOpaqueTokenSync(refreshToken),
      });
      return String(row?.["patId"]);
    }

    beforeAll(async () => {
      const owner = await seedUser(stack.db, { email: "owner@example.com", displayName: "Owner" });
      ownerId = owner.id;
      for (const tenantId of [TENANT, OTHER_TENANT]) {
        await seedTenantMembership(stack.db, { userId: ownerId, tenantId, roles: ["User"] });
      }
      const seeded = await seedUser(stack.db, {
        email: "colleague@example.com",
        displayName: "Colleague",
      });
      otherUserId = seeded.id;
      await seedTenantMembership(stack.db, {
        userId: otherUserId,
        tenantId: TENANT,
        roles: ["User"],
      });
    });

    test("disconnect-mine ends the own connection: 401 and no refresh record", async () => {
      const issued = await connect(ownerId);
      const patId = await patIdOf(issued.refresh_token);
      expect(await mcpStatus(issued.access_token)).toBe(200);
      await stack.http.writeOk(OauthHandlers.disconnectMine, { patId }, mine());
      expect(await mcpStatus(issued.access_token)).toBe(401);
      expect(await selectMany(stack.db, oauthRefreshTokenTable, { patId })).toEqual([]);
    });

    test("another user of the same tenant gets not found and the connection stays", async () => {
      const issued = await connect(ownerId);
      const patId = await patIdOf(issued.refresh_token);
      const error = await stack.http.writeErr(
        OauthHandlers.disconnectMine,
        { patId },
        {
          id: otherUserId,
          tenantId: TENANT,
          roles: ["User"],
          signedInAt: Math.floor(Date.now() / 1000),
        },
      );
      expect(error.httpStatus).toBe(404);
      expect(await mcpStatus(issued.access_token)).toBe(200);
    });

    test("a session of another tenant gets not found and the connection stays", async () => {
      const issued = await connect(ownerId);
      const patId = await patIdOf(issued.refresh_token);
      const error = await stack.http.writeErr(
        OauthHandlers.disconnectMine,
        { patId },
        {
          id: ownerId,
          tenantId: OTHER_TENANT,
          roles: ["User"],
          signedInAt: Math.floor(Date.now() / 1000),
        },
      );
      expect(error.httpStatus).toBe(404);
      expect(await mcpStatus(issued.access_token)).toBe(200);
    });

    test("a token session cannot disconnect or list", async () => {
      const issued = await connect(ownerId);
      const patId = await patIdOf(issued.refresh_token);
      const tokenUser = { ...mine(), pat: { id: patId, kind: "mcp", scopes: [] } } as never;
      const write = await stack.dispatcher.write(
        OauthHandlers.disconnectMine,
        { patId },
        tokenUser,
      );
      expect(write.isSuccess).toBe(false);
      const read = await stack.dispatcher.query(OauthQueries.myConnections, {}, tokenUser).then(
        () => "listed",
        () => "refused",
      );
      expect(read).toBe("refused");
      expect(await mcpStatus(issued.access_token)).toBe(200);
    });

    test("my-connections lists the own connections once each and no one else's", async () => {
      const first = await connect(ownerId);
      await refresh(first.refresh_token);
      const patId = await patIdOf(first.refresh_token);
      const rows = (
        await stack.http.queryOk<{ rows: { patId: string; label: string }[] }>(
          OauthQueries.myConnections,
          {},
          mine(),
        )
      ).rows;
      expect(rows.filter((row) => row.patId === patId)).toHaveLength(1);
      expect(rows[0]?.label).toBe("claude.example.test");
      const others = await stack.http.queryOk<{ rows: unknown[] }>(
        OauthQueries.myConnections,
        {},
        { id: otherUserId, tenantId: TENANT, roles: ["User"] },
      );
      expect(others.rows).toEqual([]);
    });

    test("a connection stays listed and can be disconnected after its access token expired", async () => {
      const issued = await connect(ownerId);
      const patId = await patIdOf(issued.refresh_token);
      await updateMany(
        stack.db,
        apiTokenTable,
        { expiresAt: Temporal.Now.instant().subtract({ hours: 3 }) },
        { id: patId },
      );
      expect(await mcpStatus(issued.access_token)).toBe(401);
      const listed = async () =>
        (
          await stack.http.queryOk<{ rows: { patId: string }[] }>(
            OauthQueries.myConnections,
            {},
            mine(),
          )
        ).rows.map((row) => row.patId);
      expect(await listed()).toContain(patId);
      await stack.http.writeOk(OauthHandlers.disconnectMine, { patId }, mine());
      expect(await listed()).not.toContain(patId);
    });

    test("a connection ends in the list when its token is revoked or its refresh token went idle", async () => {
      const revoked = await connect(ownerId);
      const revokedPatId = await patIdOf(revoked.refresh_token);
      await updateMany(
        stack.db,
        apiTokenTable,
        { revokedAt: Temporal.Now.instant() },
        { id: revokedPatId },
      );
      const idle = await connect(ownerId);
      const idlePatId = await patIdOf(idle.refresh_token);
      await updateMany(
        stack.db,
        oauthRefreshTokenTable,
        { lastUsedAt: Temporal.Now.instant().subtract({ hours: 24 * 31 }) },
        { patId: idlePatId },
      );
      const ids = (
        await stack.http.queryOk<{ rows: { patId: string }[] }>(
          OauthQueries.myConnections,
          {},
          mine(),
        )
      ).rows.map((row) => row.patId);
      expect(ids).not.toContain(revokedPatId);
      expect(ids).not.toContain(idlePatId);
    });
  });
});
