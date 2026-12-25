import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createAuthFoundationFeature,
  revokeAllUserCredentials,
} from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createTenantDataDestroyDb,
  selectMany,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  EXT_TENANT_DATA,
  EXT_USER_DATA,
  isTenantDataExtensionHooks,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { connectionStreamId } from "../connection-events.ts";
import { OAUTH_PATHS, OauthHandlers } from "../constants.ts";
import { createOauthServerFeature } from "../feature.ts";
import { s256Challenge } from "../pkce.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "../schema.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";
import { oauthConnectionExportHook, oauthUserDataFeature } from "../user-data-feature.ts";

const CLIENT_ID = "https://claude.example.test/client.json";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(43);

const { port, tokens } = createInMemoryMcpTokenPort();
let stack: TestStack;
let ipCounter = 0;
let userCounter = 100;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createAuthFoundationFeature(),
      createOauthServerFeature({
        issuer: "https://app.example.test",
        scopes: ["tokens:read"],
        mcpTokens: port,
        clientResolver: async () => ({
          ok: true,
          clientId: CLIENT_ID,
          clientName: "Test Client",
          redirectUris: [CALLBACK],
        }),
      }),
    ],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [] },
  });
});
afterAll(() => stack.cleanup());

// A fresh user per test: the consent grant is rate limited per user.
function newUser() {
  userCounter += 1;
  return createTestUser({ id: userCounter, roles: ["User"] });
}

async function newCode(user: ReturnType<typeof newUser>): Promise<string> {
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

function post(fields: Record<string, string>, ip?: string) {
  ipCounter += 1;
  return stack.app.request(
    OAUTH_PATHS.token,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    ip ?? `10.6.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`,
  );
}

type TokenBody = { access_token: string; refresh_token: string; error?: string };

function exchange(code: string) {
  return post({
    grant_type: "authorization_code",
    code,
    code_verifier: VERIFIER,
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK,
  });
}

function refresh(refreshToken: string) {
  return post({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: CLIENT_ID });
}

const bodyOf = async (res: Response) => (await res.json()) as TokenBody;

async function connect(user: ReturnType<typeof newUser>): Promise<TokenBody> {
  const res = await exchange(await newCode(user));
  expect(res.status).toBe(200);
  return bodyOf(res);
}

async function rowOf(refreshToken: string) {
  const [row] = await selectMany(stack.db, oauthRefreshTokenTable, {
    tokenHash: hashOpaqueTokenSync(refreshToken),
  });
  return row;
}

const patIdOf = async (body: TokenBody) => String((await rowOf(body.refresh_token))?.["patId"]);

async function eventsOf(patId: string) {
  const rows = await selectMany(stack.db, eventsTable, {
    aggregateId: connectionStreamId(patId),
  });
  return rows
    .toSorted((a, b) => Number(a["version"]) - Number(b["version"]))
    .map((row) => ({ type: row["type"], tenantId: row["tenantId"], payload: row["payload"] }));
}

const isActive = (body: TokenBody) =>
  [...tokens.values()].find((entry) => entry.rawToken === body.access_token)?.active === true;

function ageUse(refreshToken: string, seconds: number) {
  return updateMany(
    stack.db,
    oauthRefreshTokenTable,
    { usedAt: Temporal.Now.instant().subtract({ seconds }) },
    { tokenHash: hashOpaqueTokenSync(refreshToken) },
  );
}

describe("repeating a refresh", () => {
  test("a lost response can be retried: new pair, the connection stays", async () => {
    const first = await connect(newUser());
    const lost = await bodyOf(await refresh(first.refresh_token));
    const res = await refresh(first.refresh_token);
    expect(res.status).toBe(200);
    const retried = await bodyOf(res);
    expect(retried.refresh_token).not.toBe(lost.refresh_token);
    expect(isActive(retried)).toBe(true);
    expect((await refresh(retried.refresh_token)).status).toBe(200);
  });

  test("the superseded successor ends the connection when it is presented", async () => {
    const first = await connect(newUser());
    const lost = await bodyOf(await refresh(first.refresh_token));
    const retried = await bodyOf(await refresh(first.refresh_token));
    expect((await refresh(lost.refresh_token)).status).toBe(400);
    expect((await refresh(retried.refresh_token)).status).toBe(400);
  });

  test("a retry after the successor was used ends the connection", async () => {
    const first = await connect(newUser());
    const second = await bodyOf(await refresh(first.refresh_token));
    const third = await bodyOf(await refresh(second.refresh_token));
    expect((await refresh(first.refresh_token)).status).toBe(400);
    expect(isActive(third)).toBe(false);
  });

  test("a retry 61 seconds after the rotation ends the connection", async () => {
    const first = await connect(newUser());
    const second = await bodyOf(await refresh(first.refresh_token));
    await ageUse(first.refresh_token, 61);
    expect((await refresh(first.refresh_token)).status).toBe(400);
    expect(isActive(second)).toBe(false);
  });

  test("two parallel refreshes of one token both succeed and the connection stays", async () => {
    const first = await connect(newUser());
    const [a, b] = await Promise.all([refresh(first.refresh_token), refresh(first.refresh_token)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const patId = await patIdOf(first);
    expect((await eventsOf(patId)).length).toBe(1);
  });
});

describe("disconnect input", () => {
  test("a patId that is no UUID is a validation error, an unknown UUID stays a success", async () => {
    const user = newUser();
    const disconnect = (patId: string) =>
      stack.dispatcher.write(
        OauthHandlers.disconnect,
        { patId, userId: user.id },
        createSystemUser(user.tenantId),
      );
    expect(await disconnect("not-a-uuid")).toMatchObject({
      isSuccess: false,
      error: { code: "validation_error", httpStatus: 400 },
    });
    expect((await disconnect("00000000-0000-4000-8000-00000000dead")).isSuccess).toBe(true);
  });
});

describe("connection events", () => {
  test("grant and disconnect are on the connection's stream, without secrets", async () => {
    const user = newUser();
    const first = await connect(user);
    const patId = await patIdOf(first);
    await stack.dispatcher.write(
      OauthHandlers.disconnect,
      { patId, userId: user.id },
      createSystemUser(user.tenantId),
    );
    const events = await eventsOf(patId);
    expect(events).toMatchObject([
      {
        type: "oauth:event:connection-granted",
        tenantId: user.tenantId,
        payload: {
          userId: user.id,
          clientId: CLIENT_ID,
          scopes: ["tokens:read", "offline_access"],
        },
      },
      {
        type: "oauth:event:connection-ended",
        tenantId: user.tenantId,
        payload: { userId: user.id, tokenId: patId, reason: "disconnected" },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain(first.refresh_token);
    expect(JSON.stringify(events)).not.toContain(hashOpaqueTokenSync(first.refresh_token));
  });

  test("the cleanup job records why a connection ended", async () => {
    const first = await connect(newUser());
    const patId = await patIdOf(first);
    await updateMany(
      stack.db,
      oauthRefreshTokenTable,
      { connectionExpiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { patId },
    );
    await stack.jobRunner?.dispatch("oauth:job:prune-expired-codes", {});
    await stack.drainJobs();
    expect((await eventsOf(patId))[1]).toMatchObject({ payload: { reason: "expired" } });
    expect(await selectMany(stack.db, oauthRefreshTokenTable, { patId })).toEqual([]);
  });
});

describe("credential change", () => {
  test("an open code is worthless afterwards and existing connections are ended", async () => {
    const user = newUser();
    const first = await connect(user);
    const openCode = await newCode(user);
    await revokeAllUserCredentials(stack.registry, stack.db, user.id, {});
    expect((await exchange(openCode)).status).toBe(400);
    expect((await refresh(first.refresh_token)).status).toBe(400);
    const patId = await patIdOf(first);
    expect((await eventsOf(patId))[1]).toMatchObject({
      payload: { reason: "credentials_revoked" },
    });
  });
});

describe("oauth-user-data", () => {
  const dbOf = (tenantId: string) => createTenantDb({ db: stack.db, tenantId, mode: "tenant" });

  test("the export names each connection once and carries no hashes", async () => {
    const user = newUser();
    const first = await connect(user);
    await refresh(first.refresh_token);
    const exported = await oauthConnectionExportHook({
      db: dbOf(user.tenantId),
      registry: stack.registry,
      tenantId: user.tenantId,
      userId: user.id,
    });
    expect(exported?.rows).toHaveLength(1);
    expect(exported?.rows[0]).toMatchObject({
      clientId: CLIENT_ID,
      scopes: ["tokens:read", "offline_access"],
    });
    expect(JSON.stringify(exported)).not.toContain("Hash");
  });

  test("account and tenant deletion leave no rows", async () => {
    const user = newUser();
    await connect(user);
    await newCode(user);
    const remaining = async () => [
      ...(await selectMany(stack.db, oauthCodeTable, { userId: user.id })),
      ...(await selectMany(stack.db, oauthRefreshTokenTable, { userId: user.id })),
    ];
    for (const usage of oauthUserDataFeature.extensionUsages) {
      if (usage.extensionName !== EXT_USER_DATA) continue;
      const remove = usage.options?.["delete"];
      if (typeof remove !== "function") throw new Error("delete hook missing");
      await remove(
        {
          db: dbOf(user.tenantId),
          registry: stack.registry,
          tenantId: user.tenantId,
          userId: user.id,
        },
        "delete",
      );
    }
    expect(await remaining()).toEqual([]);

    await connect(user);
    await newCode(user);
    for (const usage of oauthUserDataFeature.extensionUsages) {
      if (usage.extensionName !== EXT_TENANT_DATA) continue;
      if (!isTenantDataExtensionHooks(usage.options)) throw new Error("destroy hook missing");
      await usage.options.destroy({
        db: createTenantDataDestroyDb({ db: stack.db, tenantId: user.tenantId }),
        registry: stack.registry,
        tenantId: user.tenantId,
      });
    }
    expect(await selectMany(stack.db, oauthRefreshTokenTable, { tenantId: user.tenantId })).toEqual(
      [],
    );
    expect(await selectMany(stack.db, oauthCodeTable, { tenantId: user.tenantId })).toEqual([]);
  });
});

describe("token endpoint rate limit", () => {
  test("one address may send more than 60 requests a minute", async () => {
    const statuses = new Set<number>();
    for (let attempt = 0; attempt < 70; attempt += 1) {
      statuses.add((await post({ grant_type: "nope", client_id: CLIENT_ID }, "10.5.0.1")).status);
    }
    expect([...statuses]).toEqual([400]);
  });
});
