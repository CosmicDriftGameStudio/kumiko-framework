// The in-process token API of an app's own authorization server: issue, rekey, revoke and look up
// `mcp` tokens without a user session, called from an r.httpRoute through deps.dispatch.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { insertOne, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { createAuditFeature } from "../../audit/index.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createMcpServerFeature } from "../../mcp-server/index.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userEntity } from "../../user/schema/user.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { mintPatToken } from "../hash.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import { PatSystemApi } from "../system-api.ts";
import {
  DEFAULT_MCP_TOKENS_PER_USER,
  MCP_TOKEN_PREFIX,
  PatErrors,
  PatQueries,
  PatSystemHandlers,
  PatSystemQueries,
} from "../web/constants.ts";

const TENANT = testTenantId(61);
const OTHER_TENANT = testTenantId(62);
const scopes = { tokens: { label: "Tokens", read: [PatQueries.mine] } };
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
  "pat-system-probe",
]);

type Wire = { isSuccess: boolean; data?: unknown; error?: { details?: { reason?: string } } };

const SYSTEM_DISPATCH = {
  reason: "Test token endpoint that mints and rotates MCP tokens without a user session",
  allow: [...Object.values(PatSystemHandlers), ...Object.values(PatSystemQueries)],
};

// Stands in for an authorization server's token endpoint: anonymous, no user session.
const probeFeature = defineFeature("pat-system-probe", (r) => {
  r.httpRoute({
    method: "POST",
    path: "/pat-probe/write",
    anonymous: true,
    systemDispatch: SYSTEM_DISPATCH,
    handler: async (c, deps) => {
      const body = (await c.req.json()) as { type: string; payload: unknown; tenantId: string };
      return c.json(
        await deps.dispatch.write(body.type, body.payload, {
          as: "system",
          tenantId: body.tenantId as typeof TENANT,
        }),
      );
    },
  });
  r.httpRoute({
    method: "POST",
    path: "/pat-probe/query",
    anonymous: true,
    systemDispatch: SYSTEM_DISPATCH,
    handler: async (c, deps) => {
      const body = (await c.req.json()) as { type: string; payload: unknown; tenantId: string };
      return c.json(
        await deps.dispatch.query(body.type, body.payload, {
          as: "system",
          tenantId: body.tenantId as typeof TENANT,
        }),
      );
    },
  });
});

let stack: TestStack;
let sessions: ReturnType<typeof makeSessionHelpers>;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ scopes, kinds: ["mcp"] }),
      createAgentToolsFeature(),
      createAuditFeature(),
      createMcpServerFeature(),
      createAuthFoundationFeature(),
      probeFeature,
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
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
  sessions = makeSessionHelpers(stack, TENANT);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

async function newUser(email: string): Promise<SessionUser> {
  const { userId } = await sessions.seedUser(email, "pw");
  return { id: userId, tenantId: TENANT, roles: ["User"] };
}

async function probeRaw(kind: "write" | "query", type: string, payload: unknown, tenantId: string) {
  const res = await stack.http.raw("POST", `/pat-probe/${kind}`, { type, payload, tenantId });
  expect(res.status).toBe(200);
  return res.json();
}

async function probeWrite(
  type: string,
  payload: unknown,
  tenantId: string = TENANT,
): Promise<Wire> {
  return (await probeRaw("write", type, payload, tenantId)) as Wire;
}

// Queries answer the bare result, not the write envelope.
async function probeQuery<T>(
  type: string,
  payload: unknown,
  tenantId: string = TENANT,
): Promise<T> {
  return (await probeRaw("query", type, payload, tenantId)) as T;
}

type Issued = { tokenId: string; rawToken: string; expiresAt: string };

async function issue(
  userId: string,
  extra: Partial<{ scopes: string[]; ttlSeconds: number; label: string }> = {},
): Promise<Wire> {
  return probeWrite(PatSystemApi.issue.qualifiedName, {
    userId,
    scopes: ["tokens:read"],
    ttlSeconds: 3600,
    label: "Claude",
    ...extra,
  });
}

async function issueOk(userId: string, label = "Claude"): Promise<Issued> {
  const result = await issue(userId, { label });
  expect(result.isSuccess).toBe(true);
  return result.data as Issued;
}

function callMcp(token: string): Promise<Response> {
  return Promise.resolve(
    stack.app.request("/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  );
}

async function isUnrevoked(tokenId: string, userId: string): Promise<boolean> {
  const result = await probeQuery<{ tokenIds: string[] }>(PatSystemApi.unrevokedIds.qualifiedName, {
    userId,
    tokenIds: [tokenId],
  });
  return result.tokenIds.includes(tokenId);
}

async function canIssue(userId: string, tenantId: string = TENANT): Promise<unknown> {
  return probeQuery<unknown>(PatSystemApi.canIssue.qualifiedName, { userId }, tenantId);
}

describe("system API: issue", () => {
  test("mints an mcp token that works on /api/mcp and shows up in the member's list", async () => {
    const actor = await newUser("issue@example.com");
    const issued = await issue(actor.id, { label: "Claude Desktop" });
    expect(issued.isSuccess).toBe(true);
    const data = issued.data as Issued;
    expect(data.rawToken.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
    expect((await callMcp(data.rawToken)).status).toBe(200);

    const mine = await stack.http.queryOk<{
      rows: { id: string; name: string; status: string }[];
    }>(PatQueries.mine, {}, { ...actor, signedInAt: Math.floor(Date.now() / 1000) });
    const row = mine.rows.find((r) => r.id === data.tokenId);
    expect(row).toMatchObject({ name: "Claude Desktop", status: "active" });
  });

  test("refuses a user who is not a member of the tenant", async () => {
    const actor = await newUser("outsider@example.com");
    const result = await probeWrite(
      PatSystemApi.issue.qualifiedName,
      { userId: actor.id, scopes: ["tokens:read"], ttlSeconds: 3600, label: "x" },
      OTHER_TENANT,
    );
    expect(result.isSuccess).toBe(false);
    expect(result.error?.details?.reason).toBe(PatErrors.notAMember);
  });

  test("refuses a scope that is not in the app's catalog and a too long lifetime", async () => {
    const actor = await newUser("scope@example.com");
    const unknown = await issue(actor.id, { scopes: ["nope:read"] });
    expect(unknown.error?.details?.reason).toBe(PatErrors.unknownScope);
    const inherited = await issue(actor.id, { scopes: ["constructor:read"] });
    expect(inherited.error?.details?.reason).toBe(PatErrors.unknownScope);
    const tooLong = await issue(actor.id, { ttlSeconds: 91 * 86_400 });
    expect(tooLong.isSuccess).toBe(false);
  });

  test("the per-user limit counts only active tokens", async () => {
    const actor = await newUser("cap@example.com");
    await insertOne(stack.db, apiTokenTable, {
      id: generateId(),
      userId: actor.id,
      tenantId: TENANT,
      name: "old",
      tokenHash: mintPatToken("mcp").hash,
      prefix: "kmcp_old",
      scopes: JSON.stringify(["tokens:read"]),
      createdAt: getTemporal().Now.instant().subtract({ hours: 48 }),
      kind: "mcp",
      expiresAt: getTemporal().Now.instant().subtract({ hours: 24 }),
      revokedAt: null,
      lastUsedAt: null,
    });
    const first = await issueOk(actor.id);
    for (let i = 1; i < DEFAULT_MCP_TOKENS_PER_USER; i++) await issueOk(actor.id);
    const over = await issue(actor.id);
    expect(over.isSuccess).toBe(false);

    const revoked = await probeWrite(PatSystemApi.revoke.qualifiedName, {
      tokenId: first.tokenId,
      userId: actor.id,
    });
    expect(revoked.data).toEqual({ revoked: true });
    expect((await issue(actor.id)).isSuccess).toBe(true);
  });
});

describe("system API: rekey, revoke, lookup", () => {
  test("rekey keeps the row, kills the old secret and the new one works on /api/mcp", async () => {
    const actor = await newUser("rekey@example.com");
    const issued = await issueOk(actor.id);
    const rekeyed = await probeWrite(PatSystemApi.rekey.qualifiedName, {
      tokenId: issued.tokenId,
      userId: actor.id,
      ttlSeconds: 7200,
    });
    expect(rekeyed.isSuccess).toBe(true);
    const next = rekeyed.data as { rawToken: string; expiresAt: string };
    expect(next.rawToken).not.toBe(issued.rawToken);
    expect((await callMcp(issued.rawToken)).status).toBe(401);
    expect((await callMcp(next.rawToken)).status).toBe(200);

    const mine = await stack.http.queryOk<{ rows: { id: string }[] }>(
      PatQueries.mine,
      {},
      { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
    );
    expect(mine.rows.filter((r) => r.id === issued.tokenId)).toHaveLength(1);
    expect(mine.rows).toHaveLength(1);
  });

  test("rekey closes the open streams of the old secret and spares those of other tokens", async () => {
    const actor = await newUser("rekey-stream@example.com");
    const issued = await issueOk(actor.id);
    const closed: string[] = [];
    const unsubscribers = [issued.tokenId, "another-token"].map((patTokenId) =>
      stack.sseBroker.subscribeAccessInvalidation(
        actor.id,
        () => {
          closed.push(patTokenId);
        },
        { patTokenId },
      ),
    );
    try {
      const rekeyed = await probeWrite(PatSystemApi.rekey.qualifiedName, {
        tokenId: issued.tokenId,
        userId: actor.id,
        ttlSeconds: 7200,
      });
      expect(rekeyed.isSuccess).toBe(true);
      await stack.eventDispatcher?.runOnce();
      expect(closed).toEqual([issued.tokenId]);
    } finally {
      for (const unsubscribe of unsubscribers) unsubscribe();
    }
  });

  test("rekey also works after the token expired: the refresh case", async () => {
    const actor = await newUser("rekey-expired@example.com");
    const issued = await issueOk(actor.id);
    await updateMany(
      stack.db,
      apiTokenTable,
      { expiresAt: getTemporal().Now.instant().subtract({ hours: 1 }) },
      { id: issued.tokenId },
    );
    expect((await callMcp(issued.rawToken)).status).toBe(401);
    const rekeyed = await probeWrite(PatSystemApi.rekey.qualifiedName, {
      tokenId: issued.tokenId,
      userId: actor.id,
      ttlSeconds: 3600,
    });
    expect(rekeyed.isSuccess).toBe(true);
    const next = rekeyed.data as { rawToken: string };
    expect((await callMcp(next.rawToken)).status).toBe(200);
    expect((await callMcp(issued.rawToken)).status).toBe(401);
  });

  test("two parallel rekeys of one token: exactly one wins", async () => {
    const actor = await newUser("rekey-race@example.com");
    const issued = await issueOk(actor.id);
    const results = await Promise.all(
      [1, 2].map(() =>
        probeWrite(PatSystemApi.rekey.qualifiedName, {
          tokenId: issued.tokenId,
          userId: actor.id,
          ttlSeconds: 3600,
        }),
      ),
    );
    expect(results.filter((r) => r.isSuccess)).toHaveLength(1);
  });

  test("revoke takes effect at once; rekey of a revoked token is refused", async () => {
    const actor = await newUser("revoke@example.com");
    const issued = await issueOk(actor.id);
    expect(await isUnrevoked(issued.tokenId, actor.id)).toBe(true);
    await probeWrite(PatSystemApi.revoke.qualifiedName, {
      tokenId: issued.tokenId,
      userId: actor.id,
    });
    expect((await callMcp(issued.rawToken)).status).toBe(401);
    expect(await isUnrevoked(issued.tokenId, actor.id)).toBe(false);
    const again = await probeWrite(PatSystemApi.rekey.qualifiedName, {
      tokenId: issued.tokenId,
      userId: actor.id,
      ttlSeconds: 60,
    });
    expect(again.error?.details?.reason).toBe(PatErrors.tokenNotActive);
  });

  test("rekey and revoke with another user's id leave the token alone", async () => {
    const owner = await newUser("owner@example.com");
    const other = await newUser("other@example.com");
    const issued = await issueOk(owner.id);
    const rekeyed = await probeWrite(PatSystemApi.rekey.qualifiedName, {
      tokenId: issued.tokenId,
      userId: other.id,
      ttlSeconds: 3600,
    });
    expect(rekeyed.error?.details?.reason).toBe(PatErrors.tokenNotActive);
    const revoked = await probeWrite(PatSystemApi.revoke.qualifiedName, {
      tokenId: issued.tokenId,
      userId: other.id,
    });
    expect(revoked.data).toEqual({ revoked: false });
    expect(await isUnrevoked(issued.tokenId, other.id)).toBe(false);
    expect(await isUnrevoked(issued.tokenId, owner.id)).toBe(true);
    expect((await callMcp(issued.rawToken)).status).toBe(200);
  });

  test("rekey is refused once the member is no longer active in the tenant", async () => {
    const actor = await newUser("rekey-blocked@example.com");
    const issued = await issueOk(actor.id);
    await sessions.setUserStatus(actor.id, USER_STATUS.Restricted);
    const result = await probeWrite(PatSystemApi.rekey.qualifiedName, {
      tokenId: issued.tokenId,
      userId: actor.id,
      ttlSeconds: 60,
    });
    expect(result.error?.details?.reason).toBe(PatErrors.notAMember);
  });

  test("revoke leaves a token of another kind alone", async () => {
    const actor = await newUser("revoke-api@example.com");
    const apiTokenId = generateId();
    await insertOne(stack.db, apiTokenTable, {
      id: apiTokenId,
      userId: actor.id,
      tenantId: TENANT,
      name: "api",
      tokenHash: mintPatToken("api").hash,
      prefix: "kapi_x",
      scopes: JSON.stringify(["tokens:read"]),
      createdAt: getTemporal().Now.instant(),
      kind: "api",
      expiresAt: getTemporal().Now.instant().add({ hours: 24 }),
      revokedAt: null,
      lastUsedAt: null,
    });
    const result = await probeWrite(PatSystemApi.revoke.qualifiedName, {
      tokenId: apiTokenId,
      userId: actor.id,
    });
    expect(result.data).toEqual({ revoked: false });
    const [row] = await selectMany<{ revokedAt: unknown }>(stack.db, apiTokenTable, {
      id: apiTokenId,
    });
    expect(row?.revokedAt).toBeNull();
  });

  test("findByRawToken answers the token id, null for an unknown secret", async () => {
    const actor = await newUser("find@example.com");
    const issued = await issueOk(actor.id);
    const found = await probeQuery<unknown>(PatSystemApi.findByRawToken.qualifiedName, {
      rawToken: issued.rawToken,
    });
    expect(found).toEqual({
      tokenId: issued.tokenId,
      userId: actor.id,
    });
    const unknown = await probeQuery<unknown>(PatSystemApi.findByRawToken.qualifiedName, {
      rawToken: mintPatToken("mcp").raw,
    });
    expect(unknown).toBeNull();
  });
});

describe("system API: protection rules stay", () => {
  test("an issued token is refused on /api/query", async () => {
    const actor = await newUser("query@example.com");
    const issued = await issueOk(actor.id);
    const res = await sessions.authedPost("/api/query", issued.rawToken, {
      type: PatQueries.mine,
      payload: {},
    });
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.status).toBeLessThan(500);
  });

  test("the system handlers answer 404 over /api/write and /api/query", async () => {
    const actor = {
      ...(await newUser("http@example.com")),
      signedInAt: Math.floor(Date.now() / 1000),
    };
    const write = await stack.http.writeErr(
      PatSystemHandlers.revoke,
      { tokenId: generateId() },
      actor,
    );
    expect(write.httpStatus).toBe(404);
    const query = await stack.http.queryErr(
      PatSystemQueries.findByRawToken,
      { rawToken: mintPatToken("mcp").raw },
      actor,
    );
    expect(query.httpStatus).toBe(404);
  });
});

describe("system API: pre-check, deletion of ended tokens, event trail", () => {
  test("canIssue names the refusal and writes nothing", async () => {
    const actor = await newUser("can-issue@example.com");
    expect(await canIssue(actor.id)).toEqual({ ok: true });
    expect(await canIssue(actor.id, OTHER_TENANT)).toEqual({
      ok: false,
      reason: PatErrors.notAMember,
    });
    expect(await selectMany(stack.db, apiTokenTable, { userId: actor.id })).toHaveLength(0);
    for (let i = 0; i < DEFAULT_MCP_TOKENS_PER_USER; i++) await issueOk(actor.id);
    expect(await canIssue(actor.id)).toEqual({
      ok: false,
      reason: PatErrors.mcpTokenLimitReached,
    });
  });

  test("unrevokedIds keeps an expired token; deleteEnded removes only ended tokens of the owner", async () => {
    const owner = await newUser("delete-ended@example.com");
    const other = await newUser("delete-ended-other@example.com");
    const live = await issueOk(owner.id);
    const expired = await issueOk(owner.id);
    const revoked = await issueOk(owner.id);
    await updateMany(
      stack.db,
      apiTokenTable,
      { expiresAt: getTemporal().Now.instant().subtract({ hours: 1 }) },
      { id: expired.tokenId },
    );
    await probeWrite(PatSystemApi.revoke.qualifiedName, {
      tokenId: revoked.tokenId,
      userId: owner.id,
    });
    expect(await isUnrevoked(expired.tokenId, owner.id)).toBe(true);
    const tokenIds = [live.tokenId, expired.tokenId, revoked.tokenId];

    const foreign = await probeWrite(PatSystemApi.deleteEnded.qualifiedName, {
      userId: other.id,
      tokenIds,
    });
    expect(foreign.data).toEqual({ deleted: 0 });

    const result = await probeWrite(PatSystemApi.deleteEnded.qualifiedName, {
      userId: owner.id,
      tokenIds,
    });
    expect(result.data).toEqual({ deleted: 2 });
    const rows = await selectMany<{ id: string }>(stack.db, apiTokenTable, { userId: owner.id });
    expect(rows.map((row) => row.id)).toEqual([live.tokenId]);
  });

  test("issue and rekey write to the stream of the token, issue with kind, scopes and expiry", async () => {
    const actor = await newUser("stream@example.com");
    const issued = await issueOk(actor.id);
    const rekeyed = await probeWrite(PatSystemApi.rekey.qualifiedName, {
      tokenId: issued.tokenId,
      userId: actor.id,
      ttlSeconds: 3600,
    });
    expect(rekeyed.isSuccess).toBe(true);
    const events = await selectMany<{ type: string; version: number; payload: unknown }>(
      stack.db,
      eventsTable,
      { aggregateId: issued.tokenId },
      { orderBy: { col: "version" } },
    );
    expect(events.map((event) => event.type)).toEqual([
      "personal-access-tokens:event:pat-issued",
      "personal-access-tokens:event:pat-rekeyed",
    ]);
    expect(events[0]?.payload).toMatchObject({
      kind: "mcp",
      scopes: ["tokens:read"],
      expiresAt: issued.expiresAt,
    });
  });
});
