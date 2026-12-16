import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne, insertOne, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAgentToolsFeature, maxRowsOfToolCall } from "../../agent-tools/index.ts";
import { accessLogTable } from "../../audit/access-log.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { createTokenAudit, notifyAdminsOfTokenAbuse, type TokenAudit } from "../../audit/index.ts";
import { AuditQueries, MCP_ROW_BUDGET_PER_DAY_KEY } from "../../audit/web/constants.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/feature.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createMcpServerFeature } from "../../mcp-server/index.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  createTenantLifecycleFeature,
  TenantLifecycleHandlers,
} from "../../tenant-lifecycle/index.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createPersonalAccessTokensFeature } from "../feature.ts";
import { PAT_REVOKED_EVENT_QN } from "../pat-revoked-event.ts";
import { apiTokenEntity, apiTokenTable } from "../schema/api-token.ts";
import { touchTokenLastUsed } from "../touch-last-used.ts";
import { MCP_TOKEN_MAX_DAYS_KEY, PatHandlers, PatQueries } from "../web/constants.ts";
import type { PatScopeConfig } from "../web/scopes.ts";

const T1 = testTenantId(51);
const T2 = testTenantId(52);
const T_REQUEST = testTenantId(53);
const T_DESTROY = testTenantId(54);
const T_TOGGLE = testTenantId(55);
const T_MANY = testTenantId(56);
const SCOPES: PatScopeConfig = {
  tokens: {
    label: "Tokens",
    read: [
      PatQueries.mine,
      PatQueries.availableScopes,
      PatQueries.adminList,
      AuditQueries.tokenAccess,
      AuditQueries.accessLog,
    ],
    write: [
      PatHandlers.revoke,
      PatHandlers.adminRevoke,
      PatHandlers.adminRevokeAll,
      PatHandlers.create,
    ],
  },
};

const ALWAYS_ON = [
  "config",
  "user",
  "tenant",
  "auth-foundation",
  "auth-email-password",
  "audit",
  "agent-tools",
  "mcp-server",
  "compliance-profiles",
  "tenant-lifecycle",
];

let stack: TestStack;
let audit: TokenAudit;
// Redis keeps the throttle counters across runs; unique ids keep a rerun from inheriting them.
const runId = Math.random().toString(36).slice(2, 10);
const retentionToken = `tok-retention-${runId}`;
const noisyToken = `tok-noisy-${runId}`;
const helpers = new Map<TenantId, ReturnType<typeof makeSessionHelpers>>();
const disabledTenants = new Set<TenantId>();
let seq = 0;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createAuthEmailPasswordFeature(),
      createAuditFeature(),
      createPersonalAccessTokensFeature({ scopes: SCOPES, kinds: ["api", "mcp"] }),
      createAgentToolsFeature(),
      createMcpServerFeature(),
      createAuthFoundationFeature(),
      createTenantLifecycleFeature(),
    ],
    extraContext: ({ registry }) => {
      const configResolver = createConfigResolver({ cipher: encryption });
      return {
        configResolver,
        configEncryption: encryption,
        // Without the accessor ctx.config is undefined and every config-driven default is ignored.
        configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
      };
    },
    jobs: { consumerLane: "worker" },
    effectiveFeatures: (tenantId) =>
      new Set(disabledTenants.has(tenantId) ? ALWAYS_ON : [...ALWAYS_ON, "personal-access-tokens"]),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures: (tenantId) =>
              new Set(disabledTenants.has(tenantId) ? [] : ["personal-access-tokens"]),
          },
          raw,
        ),
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, apiTokenEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
  for (const [i, id] of [T1, T2, T_REQUEST, T_DESTROY, T_TOGGLE, T_MANY].entries()) {
    await stack.http.writeOk(
      TenantHandlers.create,
      { id, key: `mcp-admin-${i}`, name: `mcp-admin-${i}` },
      TestUsers.systemAdmin,
    );
    helpers.set(id, makeSessionHelpers(stack, id));
  }
  audit = createTokenAudit({
    db: stack.unscopedDb,
    redis: stack.redis.redis,
    meter: stack.observability.meter,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

async function userIn(tenantId: TenantId, roles: string[] = ["User"]): Promise<SessionUser> {
  const h = helpers.get(tenantId);
  if (!h) throw new Error("no helper");
  const { userId } = await h.seedUser(`u${++seq}-${tenantId}@example.com`, "pw");
  return { id: userId, tenantId, roles };
}

async function mint(
  actor: SessionUser,
  extra: { name?: string; kind?: "api" | "mcp"; expiresInDays?: number; scopes?: string[] } = {},
): Promise<{ id: string; token: string }> {
  return stack.http.writeOk<{ id: string; token: string }>(
    PatHandlers.create,
    { name: "t", scopes: ["tokens:read"], ...extra },
    { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
  );
}

async function status(token: string): Promise<number> {
  const h = helpers.get(T1);
  if (!h) throw new Error("no helper");
  return (
    await h.authedPost("/api/query", token, { type: PatQueries.availableScopes, payload: {} })
  ).status;
}

describe("admin list paging", () => {
  type Page = { rows: { id: string; name: string }[]; nextCursor: string | null };
  const admin: SessionUser = { id: "admin-page", tenantId: T_TOGGLE, roles: ["Admin"] };
  const listPage = (payload: Record<string, unknown>) =>
    stack.http.queryOk<Page>(PatQueries.adminList, payload, admin);

  test("`cursor` walks past the cap, `nextCursor` ends the list, id and cursor narrow each other", async () => {
    const owner = await userIn(T_TOGGLE);
    const minted = [await mint(owner), await mint(owner), await mint(owner)];
    const ids = (await listPage({})).rows.map((r) => r.id);
    expect(ids.sort().reverse()).toEqual(
      minted
        .map((m) => m.id)
        .sort()
        .reverse(),
    );
    const [newest, middle, oldest] = ids.sort().reverse();

    const first = await listPage({ limit: 2 });
    expect(first.rows.map((r) => r.id)).toEqual([newest ?? "", middle ?? ""]);
    expect(first.nextCursor).toBe(middle ?? null);
    const second = await listPage({ limit: 2, cursor: first.nextCursor });
    expect(second.rows.map((r) => r.id)).toEqual([oldest ?? ""]);
    expect(second.nextCursor).toBeNull();

    const byId = (id: string | undefined, cursor: string | undefined) => listPage({ id, cursor });
    expect((await byId(oldest, middle)).rows.map((r) => r.id)).toEqual([oldest ?? ""]);
    expect((await byId(newest, middle)).rows).toHaveLength(0);
  });

  test("a search finds an old token behind more than 200 newer ones, by name and by prefix", async () => {
    const tenant = T_MANY;
    const owner = await userIn(tenant);
    const leaked = await mint(owner, { name: "Zebra automation" });
    const template = await fetchOne<Record<string, unknown>>(stack.db, apiTokenTable, {
      id: leaked.id,
    });
    for (let i = 0; i < 205; i++) {
      await insertOne(stack.db, apiTokenTable, {
        ...template,
        id: generateId(),
        name: `filler ${i}`,
        prefix: `fill${String(i).padStart(4, "0")}`,
        tokenHash: `many-${i}-${leaked.id}`,
      });
    }
    const tenantAdmin: SessionUser = { id: "admin-many", tenantId: tenant, roles: ["Admin"] };
    const query = (payload: Record<string, unknown>) =>
      stack.http.queryOk<Page>(PatQueries.adminList, payload, tenantAdmin);

    const firstPage = await query({});
    expect(firstPage.rows).toHaveLength(200);
    expect(firstPage.rows.some((r) => r.id === leaked.id)).toBe(false);
    expect(firstPage.nextCursor).not.toBeNull();

    const byName = await query({ search: "zebra" });
    expect(byName.rows.map((r) => r.id)).toEqual([leaked.id]);
    expect(byName.rows[0]?.name).toBe("Zebra automation");
    expect(byName.nextCursor).toBeNull();

    const prefix = String(template?.["prefix"]);
    expect((await query({ search: prefix.slice(0, 8) })).rows.some((r) => r.id === leaked.id)).toBe(
      true,
    );
    expect((await query({ search: "nothing-like-this" })).rows).toHaveLength(0);
    // `ids` loads just the named tokens, however old.
    expect((await query({ ids: [leaked.id] })).rows.map((r) => r.id)).toEqual([leaked.id]);
  });
});

describe("active MCP tokens per user", () => {
  test("an MCP token over the per-user limit is refused, a revoked one frees a slot, other kinds do not count", async () => {
    // The create rate limit (5 per 5 minutes) is below the cap, so the other four rows are copied in directly.
    const owner = await userIn(T2);
    const first = await mint(owner, { kind: "mcp" });
    const template = await fetchOne<Record<string, unknown>>(stack.db, apiTokenTable, {
      id: first.id,
    });
    for (let i = 0; i < 4; i++) {
      await insertOne(stack.db, apiTokenTable, {
        ...template,
        id: generateId(),
        tokenHash: `copy-${seq}-${i}`,
      });
    }
    const minted = [first];
    const refused = await stack.http.write(
      PatHandlers.create,
      { name: "t", scopes: ["tokens:read"], kind: "mcp" },
      { ...owner, signedInAt: Math.floor(Date.now() / 1000) },
    );
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain("mcp_token_limit_reached");
    const apiToken = await mint(owner, { kind: "api" });
    expect(apiToken.token.startsWith("kpat_")).toBe(true);
    const admin: SessionUser = { id: "admin-limit", tenantId: T2, roles: ["Admin"] };
    await stack.http.writeOk(PatHandlers.adminRevoke, { id: minted[0]?.id }, admin);
    expect((await mint(owner, { kind: "mcp" })).token.startsWith("kmcp_")).toBe(true);
  });
});

describe("parallel creates at the cap", () => {
  test("two parallel creates with one slot left let exactly one through", async () => {
    const owner = await userIn(T2);
    const first = await mint(owner, { kind: "mcp" });
    const template = await fetchOne<Record<string, unknown>>(stack.db, apiTokenTable, {
      id: first.id,
    });
    for (let i = 0; i < 3; i++) {
      await insertOne(stack.db, apiTokenTable, {
        ...template,
        id: generateId(),
        tokenHash: `race-${seq}-${i}`,
      });
    }
    const body = { name: "t", scopes: ["tokens:read"], kind: "mcp" };
    const results = await Promise.all([
      stack.http.write(PatHandlers.create, body, {
        ...owner,
        signedInAt: Math.floor(Date.now() / 1000),
      }),
      stack.http.write(PatHandlers.create, body, {
        ...owner,
        signedInAt: Math.floor(Date.now() / 1000),
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
  });
});

describe("admin revoke-all", () => {
  test("every token of the tenant ends, other tenants keep theirs, the list shows them", async () => {
    const a = await mint(await userIn(T1));
    const b = await mint(await userIn(T1));
    const other = await mint(await userIn(T2));
    expect(await status(a.token)).toBe(200);

    const admin: SessionUser = { id: "admin-1", tenantId: T1, roles: ["Admin"] };
    const listed = await stack.http.queryOk<{ rows: { id: string; status: string }[] }>(
      PatQueries.adminList,
      {},
      admin,
    );
    expect(listed.rows.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());

    const result = await stack.http.writeOk<{ revoked: number }>(
      PatHandlers.adminRevokeAll,
      {},
      admin,
    );
    expect(result.revoked).toBe(2);
    expect(await status(a.token)).toBe(401);
    expect(await status(b.token)).toBe(401);
    expect(await status(other.token)).toBe(200);
  });

  test("a plain user may not revoke the tenant's tokens", async () => {
    const res = await stack.http.write(PatHandlers.adminRevokeAll, {}, await userIn(T1));
    expect(res.status).toBe(403);
  });
});

describe("tokens do not manage tokens", () => {
  test("a token with the write scope and the Admin role is refused, the same admin in a session is not", async () => {
    const h = helpers.get(T2);
    if (!h) throw new Error("no helper");
    const { userId } = await h.seedUser(`admin-${++seq}@example.com`, "pw", { roles: ["Admin"] });
    const admin: SessionUser = { id: userId, tenantId: T2, roles: ["Admin"] };
    const minted = await mint(admin, { scopes: ["tokens:write", "tokens:read"] });
    const spare = await mint(admin);

    for (const [type, payload] of [
      [PatHandlers.revoke, { id: spare.id }],
      [PatHandlers.adminRevokeAll, {}],
      [PatHandlers.adminRevoke, { id: spare.id }],
      [PatHandlers.create, { name: "successor", scopes: ["tokens:read"] }],
    ] as const) {
      const res = await h.authedPost("/api/write", minted.token, { type, payload });
      expect(res.status).toBe(403);
      expect(await res.text()).toContain("token_session_manages_tokens");
    }
    for (const type of [
      PatQueries.mine,
      PatQueries.adminList,
      AuditQueries.tokenAccess,
      AuditQueries.accessLog,
    ]) {
      const res = await h.authedPost("/api/query", minted.token, { type, payload: {} });
      expect(res.status).toBe(403);
    }
    const ownList = await h.authedPost("/api/query", minted.token, {
      type: PatQueries.mine,
      payload: {},
    });
    expect(await ownList.text()).toContain("token_session_manages_tokens");
    expect(await status(spare.token)).toBe(200);
    await stack.http.queryOk(PatQueries.adminList, {}, admin);
    await stack.http.queryOk(AuditQueries.tokenAccess, {}, admin);
    await stack.http.queryOk(AuditQueries.accessLog, {}, admin);

    await stack.http.writeOk(PatHandlers.revoke, { id: spare.id }, admin);
    expect(await status(spare.token)).toBe(401);
    const all = await stack.http.writeOk<{ revoked: number }>(
      PatHandlers.adminRevokeAll,
      {},
      admin,
    );
    expect(all.revoked).toBeGreaterThanOrEqual(1);
  });
});

describe("admin revoke of one token", () => {
  const adminOf = (tenantId: TenantId): SessionUser => ({
    id: `admin-${tenantId}`,
    tenantId,
    roles: ["TenantAdmin"],
  });

  test("an admin ends one token of the tenant, the others keep working", async () => {
    const target = await mint(await userIn(T1));
    const bystander = await mint(await userIn(T1));
    expect(await status(target.token)).toBe(200);
    await stack.http.writeOk(PatHandlers.adminRevoke, { id: target.id }, adminOf(T1));
    expect(await status(target.token)).toBe(401);
    expect(await status(bystander.token)).toBe(200);
    const listed = await stack.http.queryOk<{
      rows: {
        id: string;
        userId: string;
        ownerName: string;
        status: string;
        revokedAt: unknown;
        revokedBy: string | null;
        revoked: string | null;
      }[];
    }>(PatQueries.adminList, {}, adminOf(T1));
    const revoked = listed.rows.find((row) => row.id === target.id);
    expect(revoked?.status).toBe("revoked");
    expect(revoked?.revokedBy).toBe(adminOf(T1).id);
    expect(revoked?.revokedAt).not.toBeNull();
    // One cell, two lines: when on the first, who on the second.
    const [whenLine, whoLine] = (revoked?.revoked ?? "").split("\n");
    expect(whenLine).toBeTruthy();
    expect(whoLine).toMatch(/^by .+/);
    // The revoke confirm names the owner; a user without a profile name falls back to the id.
    expect(revoked?.ownerName).toBeTruthy();
    const kept = listed.rows.find((row) => row.id === bystander.id);
    expect([kept?.revokedAt, kept?.revokedBy, kept?.revoked]).toEqual([null, null, null]);
  });

  test("a token of another tenant, an unknown id and a revoked token are refused, a plain user is 403", async () => {
    const foreign = await mint(await userIn(T2));
    const own = await mint(await userIn(T1));
    const res = await stack.http.write(PatHandlers.adminRevoke, { id: foreign.id }, adminOf(T1));
    expect(res.status).toBe(422);
    expect(
      (await stack.http.write(PatHandlers.adminRevoke, { id: crypto.randomUUID() }, adminOf(T1)))
        .status,
    ).toBe(422);
    expect(await status(foreign.token)).not.toBe(401);
    await stack.http.writeOk(PatHandlers.adminRevoke, { id: own.id }, adminOf(T1));
    expect(
      (await stack.http.write(PatHandlers.adminRevoke, { id: own.id }, adminOf(T1))).status,
    ).toBe(422);
    const plain = await stack.http.write(PatHandlers.adminRevoke, { id: own.id }, await userIn(T1));
    expect(plain.status).toBe(403);
  });
});

describe("token resolver", () => {
  const verify = (
    token: string,
    effectiveFeatures: Parameters<typeof resolveTokenVerifier>[0]["effectiveFeatures"],
  ) =>
    resolveTokenVerifier(
      { db: stack.db, redis: stack.redis.redis, registry: stack.registry, effectiveFeatures },
      token,
    );

  test("a tenant on a trial of the feature gets a working token, one without trial or feature does not", async () => {
    const { token } = await mint(await userIn(T1));
    const noFeature = () => new Set<string>();
    expect(await verify(token, noFeature)).toBeNull();
    const onTrial = Object.assign(noFeature, {
      trialGate: async (_tenantId: TenantId, featureName: string) =>
        featureName === "personal-access-tokens",
    });
    expect((await verify(token, onTrial))?.tenantId).toBe(T1);
    const otherTrial = Object.assign(() => new Set<string>(), {
      trialGate: async () => false,
    });
    expect(await verify(token, otherTrial)).toBeNull();
  });

  test("an api token that is used gets its last use stamped, like an MCP token", async () => {
    const { id, token } = await mint(await userIn(T1));
    const read = async () =>
      (await fetchOne<{ lastUsedAt: unknown }>(stack.db, apiTokenTable, { id }))?.lastUsedAt;
    expect(await read()).toBeNull();
    expect(await status(token)).toBe(200);
    expect(await read()).not.toBeNull();
  });
});

describe("token access log screen query", () => {
  const admin = (tenantId: TenantId): SessionUser => ({
    id: `viewer-${tenantId}`,
    tenantId,
    roles: ["TenantAdmin"],
  });
  type AccessPage = {
    rows: { id: string; token: string; tokenId: string; reason: string | null }[];
    nextCursor: string | null;
  };

  test("pages by cursor and nextCursor, none twice, none lost, null at the end", async () => {
    const tokenId = `tok-pages-${runId}`;
    for (let i = 0; i < 5; i++) {
      await audit.recordTokenAccess({
        tenantId: T1,
        userId: "u",
        tokenId,
        action: `list_${i}`,
        argKeys: [],
        rowCount: 1,
        durationMs: 1,
        outcome: "ok",
      });
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const res = await stack.http.queryOk<AccessPage>(
        AuditQueries.tokenAccess,
        { tokenId, limit: 2, ...(cursor !== undefined && { cursor }) },
        admin(T1),
      );
      expect(res.rows.length).toBeLessThanOrEqual(2);
      seen.push(...res.rows.map((row) => row.id));
      if (res.nextCursor === null) break;
      cursor = res.nextCursor;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  test("the reason filter keeps only refusals for the chosen reasons", async () => {
    const tokenId = `tok-reason-${runId}`;
    for (const reason of ["scope", "revoked"] as const) {
      await audit.recordTokenRejection({ tenantId: T1, tokenId, reason });
    }
    const res = await stack.http.queryOk<AccessPage>(
      AuditQueries.tokenAccess,
      { tokenId, filters: [{ field: "reason", op: "in", value: ["revoked"] }] },
      admin(T1),
    );
    expect(res.rows.map((row) => row.reason)).toEqual(["revoked"]);
  });

  test("labels come from the tokens on the page only, and the search matches the token name", async () => {
    const owner = await userIn(T1);
    const wanted = await mint(owner, { name: "Quokka sync" });
    const other = await mint(owner, { name: "Other tool" });
    for (const tokenId of [wanted.id, other.id]) {
      await audit.recordTokenAccess({
        tenantId: T1,
        userId: owner.id,
        tokenId,
        action: "list_x",
        argKeys: [],
        rowCount: 1,
        durationMs: 1,
        outcome: "ok",
      });
    }
    const all = await stack.http.queryOk<AccessPage>(AuditQueries.tokenAccess, {}, admin(T1));
    expect(all.rows.find((row) => row.tokenId === wanted.id)?.token).toContain("Quokka sync (");
    const found = await stack.http.queryOk<AccessPage>(
      AuditQueries.tokenAccess,
      { search: "quokka" },
      admin(T1),
    );
    expect(found.rows.map((row) => row.tokenId)).toEqual([wanted.id]);
  });

  test("with personal-access-tokens off for the tenant it still answers, labelling by token id", async () => {
    const tokenId = `tok-off-${runId}`;
    await audit.recordTokenAccess({
      tenantId: T_TOGGLE,
      userId: "u",
      tokenId,
      action: "list_x",
      argKeys: [],
      rowCount: 1,
      durationMs: 1,
      outcome: "ok",
    });
    disabledTenants.add(T_TOGGLE);
    try {
      const res = await stack.http.queryOk<AccessPage>(
        AuditQueries.tokenAccess,
        {},
        admin(T_TOGGLE),
      );
      expect(res.rows.find((row) => row.tokenId === tokenId)?.token).toBe(tokenId);
    } finally {
      disabledTenants.delete(T_TOGGLE);
    }
  });

  test("the search finds a token by the name or prefix the screen shows", async () => {
    const actor = await userIn(T1);
    const { id } = await stack.http.writeOk<{ id: string }>(
      PatHandlers.create,
      { name: "findable-marker", scopes: ["tokens:read"] },
      { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
    );
    await audit.recordTokenAccess({
      tenantId: T1,
      userId: actor.id,
      tokenId: id,
      action: "list_y",
      argKeys: [],
      rowCount: 1,
      durationMs: 1,
      outcome: "ok",
    });
    const hit = await stack.http.queryOk<AccessPage>(
      AuditQueries.tokenAccess,
      { search: "findable-MARKER" },
      admin(T1),
    );
    expect(hit.rows.length).toBeGreaterThan(0);
    expect(hit.rows.every((row) => row.tokenId === id)).toBe(true);
    const miss = await stack.http.queryOk<AccessPage>(
      AuditQueries.tokenAccess,
      { search: "no-such-token-name" },
      admin(T1),
    );
    expect(miss.rows).toHaveLength(0);
  });
});

describe("MCP tokens", () => {
  test("a lifetime above mcpTokenMaxDays is refused, the default fits", async () => {
    const actor = await userIn(T1);
    const res = await stack.http.write(
      PatHandlers.create,
      { name: "t", scopes: ["tokens:read"], kind: "mcp", expiresInDays: 91 },
      { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
    );
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("mcp_lifetime_too_long");
    const ok = await mint(actor, { kind: "mcp" });
    expect(ok.token.startsWith("kmcp_")).toBe(true);
  });

  test("the create form's start lifetime fits an mcp token when mcpTokenMaxDays is below the api default", async () => {
    // The key is machine-only, so the system user sets it, as an operator job would.
    const system = createSystemUser(T1);
    const set = await stack.dispatcher.write(
      ConfigHandlers.set,
      { key: MCP_TOKEN_MAX_DAYS_KEY, value: 30 },
      system,
    );
    expect(set.isSuccess).toBe(true);
    try {
      const actor = await userIn(T1);
      const form = await stack.http.queryOk<{ expiresInDays: number }>(
        PatQueries.createForm,
        {},
        actor,
      );
      expect(form.expiresInDays).toBeLessThanOrEqual(30);
      const minted = await mint(actor, { kind: "mcp", expiresInDays: form.expiresInDays });
      expect(minted.token.startsWith("kmcp_")).toBe(true);
    } finally {
      await stack.dispatcher.write(ConfigHandlers.reset, { key: MCP_TOKEN_MAX_DAYS_KEY }, system);
    }
  });

  test("the resolver delivers the kind, and the old hash path finds nothing", async () => {
    const { token } = await mint(await userIn(T1), { kind: "mcp" });
    const user = await resolveTokenVerifier(
      {
        db: stack.db,
        redis: stack.redis.redis,
        effectiveFeatures: () => new Set(["personal-access-tokens"]),
        registry: stack.registry,
      },
      token,
    );
    expect(user?.pat?.kind).toBe("mcp");
    const oldPath = await fetchOne(stack.db, apiTokenTable, {
      tokenHash: hashOpaqueTokenSync(token),
    });
    expect(oldPath ?? null).toBeNull();
  });
});

describe("feature switched off for the tenant", () => {
  test("the token answers 401 over /api/query", async () => {
    const { token } = await mint(await userIn(T_TOGGLE));
    const h = helpers.get(T_TOGGLE);
    const call = () =>
      h?.authedPost("/api/query", token, { type: PatQueries.availableScopes, payload: {} });
    expect((await call())?.status).toBe(200);
    disabledTenants.add(T_TOGGLE);
    try {
      expect((await call())?.status).toBe(401);
    } finally {
      disabledTenants.delete(T_TOGGLE);
    }
  });
});

describe("last_used_at", () => {
  test("is written on the first call and stays within five minutes", async () => {
    const { id } = await mint(await userIn(T1));
    const read = async () =>
      (
        await fetchOne<{ lastUsedAt: { epochMilliseconds: number } | null }>(
          stack.db,
          apiTokenTable,
          { id },
        )
      )?.lastUsedAt;
    expect(await read()).toBeNull();
    await touchTokenLastUsed(stack.unscopedDb, { tenantId: T1, tokenId: id });
    const first = await read();
    expect(first).not.toBeNull();
    await touchTokenLastUsed(stack.unscopedDb, { tenantId: T1, tokenId: id });
    await touchTokenLastUsed(stack.unscopedDb, { tenantId: T1, tokenId: id });
    expect((await read())?.epochMilliseconds).toBe(first?.epochMilliseconds);
  });

  test("a request refreshes a stale value and leaves a recent one alone", async () => {
    const { id, token } = await mint(await userIn(T1));
    const read = async () =>
      (
        await fetchOne<{ lastUsedAt: { epochMilliseconds: number } | null }>(
          stack.db,
          apiTokenTable,
          { id },
        )
      )?.lastUsedAt?.epochMilliseconds;
    expect(await status(token)).toBe(200);
    const first = await read();
    expect(first).toBeDefined();
    expect(await status(token)).toBe(200);
    expect(await read()).toBe(first);

    const old = getTemporal().Now.instant().subtract({ minutes: 10 });
    await updateMany(stack.db, apiTokenTable, { lastUsedAt: old }, { id });
    expect(await status(token)).toBe(200);
    expect(await read()).toBeGreaterThan(old.epochMilliseconds);
  });
});

// The alert job reads name and owner through the token list; the real lookup runs in token-alert.integration.test.ts.
const tokenFactsDispatch = (tokenId: string) => ({
  query: async () => ({
    rows: [{ id: tokenId, name: "Test token", prefix: "kmcp_test", ownerName: "Test owner" }],
  }),
});

describe("token audit", () => {
  test("a refusal is logged once per minute and cleared by retention", async () => {
    for (let i = 0; i < 100; i++) {
      await audit.recordTokenRejection({
        tenantId: T1,
        userId: "u",
        tokenId: retentionToken,
        reason: "scope",
      });
    }
    const rows = await selectMany<{ id: string; action: string; details: Record<string, unknown> }>(
      stack.db,
      accessLogTable,
      { tenantId: T1, subjectType: "api-token", subjectId: retentionToken },
    );
    // The first refusal, plus the one that trips the alert; together they stand for all 21 counted so far.
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, row) => sum + Number(row.details["repeats"]), 0)).toBe(21);
    expect(rows[0]?.action).toBe("rejected");
    expect(rows[0]?.details).toMatchObject({ outcome: "rejected", reason: "scope" });

    await updateMany(
      stack.db,
      accessLogTable,
      {
        occurredAt: getTemporal()
          .Now.instant()
          .subtract({ hours: 100 * 24 }),
      },
      { subjectId: retentionToken },
    );
    if (!stack.jobRunner) throw new Error("jobs not wired");
    await stack.jobRunner.dispatch("audit:job:access-log-retention", {});
    await stack.drainJobs();
    expect(await selectMany(stack.db, accessLogTable, { subjectId: retentionToken })).toHaveLength(
      0,
    );
  });

  test("100 refusals in one minute notify the admins once", async () => {
    for (let i = 0; i < 100; i++) {
      await audit.recordTokenRejection({
        tenantId: T2,
        userId: "u",
        tokenId: noisyToken,
        reason: "rate_limit",
      });
    }
    const sent: { type: string; key: string | undefined }[] = [];
    const ctx = {
      notify: async (type: string, opts: { idempotencyKey?: string }) => {
        sent.push({ type, key: opts.idempotencyKey });
      },
      systemUser: { ...TestUsers.systemAdmin, tenantId: T2 },
      tz: { now: () => getTemporal().Now.instant() },
      db: stack.db,
      dispatch: tokenFactsDispatch(noisyToken),
    };
    expect(await notifyAdminsOfTokenAbuse(ctx as never)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.key).toContain(noisyToken);
    // A second run inside the window asks again; the idempotency key is what stops a second message.
    await notifyAdminsOfTokenAbuse(ctx as never);
    expect(new Set(sent.map((message) => message.key)).size).toBe(1);
  });

  test("a token whose facts cannot be read still gets its warning, and the other tokens too", async () => {
    const unreadable = randomUUID();
    const readable = randomUUID();
    for (const tokenId of [unreadable, readable]) {
      for (let i = 0; i < 25; i++) {
        await audit.recordTokenRejection({
          tenantId: T_DESTROY,
          userId: "u",
          tokenId,
          reason: "scope",
        });
      }
    }
    const sent: { key: string | undefined; unknown: unknown }[] = [];
    const ctx = {
      notify: async (
        _type: string,
        opts: { idempotencyKey?: string; data?: { unknown?: unknown } },
      ) => {
        sent.push({ key: opts.idempotencyKey, unknown: opts.data?.unknown });
      },
      systemUser: { ...TestUsers.systemAdmin, tenantId: T_DESTROY },
      tz: { now: () => getTemporal().Now.instant() },
      db: stack.db,
      dispatch: {
        query: async (_qn: string, payload: { id?: string }) => {
          if (payload.id === unreadable) throw new Error("feature personal-access-tokens is off");
          return {
            rows: [{ id: readable, name: "Test token", prefix: "kmcp_test", ownerName: "Owner" }],
          };
        },
      },
    };
    expect(await notifyAdminsOfTokenAbuse(ctx as never)).toBe(2);
    expect(sent).toHaveLength(2);
    expect(sent.find((m) => m.key?.includes(unreadable))?.unknown).toBe(true);
    expect(sent.find((m) => m.key?.includes(readable))?.unknown).toBe(false);
  });

  test("the hourly refusal counter always has a TTL and later refusals do not stretch it", async () => {
    const tokenId = `tok-ttl-${runId}`;
    const counterKey = `kumiko:token-audit:hour:${T1}:${tokenId}`;
    const refuse = () =>
      audit.recordTokenRejection({ tenantId: T1, userId: "u", tokenId, reason: "scope" });
    await refuse();
    const first = await stack.redis.redis.ttl(counterKey);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(3600);
    await stack.redis.redis.expire(counterKey, 100);
    await refuse();
    const second = await stack.redis.redis.ttl(counterKey);
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThanOrEqual(100);
  });

  test("one incident hour gets one message, however many times the window sees its marker", async () => {
    const tokenId = `tok-hours-${runId}`;
    for (let i = 0; i < 25; i++) {
      await audit.recordTokenRejection({
        tenantId: T_REQUEST,
        userId: "u",
        tokenId,
        reason: "scope",
      });
    }
    const sent: (string | undefined)[] = [];
    const runAt = async (minutesLater: number) => {
      const ctx = {
        notify: async (_type: string, opts: { idempotencyKey?: string }) => {
          sent.push(opts.idempotencyKey);
        },
        systemUser: { ...TestUsers.systemAdmin, tenantId: T_REQUEST },
        tz: { now: () => getTemporal().Now.instant().add({ minutes: minutesLater }) },
        db: stack.db,
        dispatch: tokenFactsDispatch(tokenId),
      };
      return notifyAdminsOfTokenAbuse(ctx as never);
    };
    expect(await runAt(0)).toBe(1);
    expect(await runAt(61)).toBe(1);
    expect(await runAt(119)).toBe(1);
    expect(new Set(sent).size).toBe(1);
    expect(sent[0]).toContain(tokenId);
    // The marker has left the two hour window: nothing more to say.
    expect(await runAt(125)).toBe(0);
  });

  describe("row budget reservation", () => {
    const BUDGET = 10_000;
    const userFor = (name: string) => `user-${name}-${runId}`;
    const check = (userId: string, reserveRows: number, now?: Temporal.Instant) =>
      audit.checkTokenRowBudget({
        tenantId: T1,
        userId,
        reserveRows,
        ...(now !== undefined && { now }),
      });
    const reserved = async (userId: string, reserveRows: number) => {
      const result = await check(userId, reserveRows);
      if (!result.ok) throw new Error("expected the reservation to fit");
      return result.reservation;
    };

    test("two parallel checks near the budget let exactly one through", async () => {
      const userId = userFor("parallel");
      await (await reserved(userId, 9_700)).settle(9_700);
      const results = await Promise.all([check(userId, 200), check(userId, 200)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const refused = results.find((r) => !r.ok);
      expect(refused && !refused.ok && refused.resetsAt.epochMilliseconds).toBeGreaterThan(
        Date.now(),
      );
    });

    test("an app override of the daily budget applies, like every other config read", async () => {
      const overridden = createTokenAudit({
        db: stack.unscopedDb,
        redis: stack.redis.redis,
        meter: stack.observability.meter,
        config: {
          resolver: createConfigResolver({
            appOverrides: new Map([[MCP_ROW_BUDGET_PER_DAY_KEY, 100]]),
          }),
          registry: stack.registry,
        },
      });
      const reserve = (userId: string, reserveRows: number) =>
        overridden.checkTokenRowBudget({ tenantId: T1, userId, reserveRows });
      expect((await reserve(userFor("override-over"), 101)).ok).toBe(false);
      expect((await reserve(userFor("override-fits"), 100)).ok).toBe(true);
      // The same 101 rows fit under the 10,000 default without the resolver.
      expect((await check(userFor("override-default"), 101)).ok).toBe(true);
    });

    test("a call that returned fewer rows gives the rest back", async () => {
      const userId = userFor("settle");
      await (await reserved(userId, 200)).settle(5);
      expect((await check(userId, BUDGET - 5)).ok).toBe(true);
      const userId2 = userFor("settle-edge");
      await (await reserved(userId2, 200)).settle(5);
      expect((await check(userId2, BUDGET - 4)).ok).toBe(false);
    });

    test("a failed call returns the whole reservation, settling twice changes nothing", async () => {
      const userId = userFor("release");
      const reservation = await reserved(userId, BUDGET - 1);
      expect((await check(userId, 2)).ok).toBe(false);
      await reservation.settle(0);
      await reservation.settle(0);
      expect((await check(userId, BUDGET)).ok).toBe(true);
    });

    test("a missing counter is seeded from the access log once, then counted", async () => {
      const userId = userFor("seed");
      await audit.recordTokenAccess({
        tenantId: T1,
        userId,
        tokenId: "tok-seed",
        action: "list_things",
        argKeys: ["a"],
        rowCount: 9_900,
        durationMs: 5,
        outcome: "ok",
      });
      expect((await check(userId, 200)).ok).toBe(false);
      expect((await check(userId, 100)).ok).toBe(true);
      expect((await check(userId, 1)).ok).toBe(false);
    });

    test("a list call reserves the limit it runs with: 50 rows left, limit 20 passes, limit 60 is refused", async () => {
      const list = {
        kind: "server",
        op: "query",
        qn: "things:query:list",
        risk: "low",
        list: { searchableFields: [], filterableFields: [] },
      } as const;
      expect(maxRowsOfToolCall(list, { limit: 20 })).toBe(20);
      expect(maxRowsOfToolCall(list, { limit: 9_999 })).toBe(200);
      expect(maxRowsOfToolCall(list, {})).toBe(10);
      expect(maxRowsOfToolCall({ ...list, list: undefined, detail: true }, {})).toBe(1);
      const userId = userFor("limit");
      await (await reserved(userId, 9_950)).settle(9_950);
      expect((await check(userId, maxRowsOfToolCall(list, { limit: 60 }))).ok).toBe(false);
      expect((await check(userId, maxRowsOfToolCall(list, { limit: 20 }))).ok).toBe(true);
    });

    test("a new token of the same user does not bring a new budget", async () => {
      const userId = userFor("rotate");
      await audit.recordTokenAccess({
        tenantId: T1,
        userId,
        tokenId: "tok-old",
        action: "list_things",
        argKeys: [],
        rowCount: BUDGET,
        durationMs: 5,
        outcome: "ok",
      });
      // Redis lost nothing here, but the seed from the log counts the revoked token's rows too.
      expect((await check(userId, 1)).ok).toBe(false);
    });

    test("the next day starts with a fresh counter", async () => {
      const userId = userFor("tomorrow");
      await reserved(userId, BUDGET);
      expect((await check(userId, 1)).ok).toBe(false);
      const tomorrow = getTemporal().Now.instant().add({ hours: 25 });
      expect((await check(userId, BUDGET, tomorrow)).ok).toBe(true);
    });
  });
});

describe("tenant lifecycle", () => {
  test("a destruction request ends the tokens at once and tells open streams", async () => {
    const admin: SessionUser = { id: generateId(), tenantId: T_REQUEST, roles: ["TenantAdmin"] };
    await stack.http.writeOk(
      "compliance-profiles:write:set-profile",
      { profileKey: "eu-dsgvo" },
      admin,
    );
    const { id, token } = await mint(await userIn(T_REQUEST));
    const h = helpers.get(T_REQUEST);
    const call = () =>
      h?.authedPost("/api/query", token, { type: PatQueries.availableScopes, payload: {} });
    expect((await call())?.status).toBe(200);

    await stack.http.writeOk(TenantLifecycleHandlers.requestDestruction, {}, admin);
    expect((await call())?.status).toBe(401);

    const events = await selectMany<{ payload: { tokenIds?: string[] } }>(stack.db, eventsTable, {
      type: PAT_REVOKED_EVENT_QN,
    });
    expect(events.some((e) => e.payload.tokenIds?.includes(id))).toBe(true);
  });

  test("destroying the tenant deletes its token rows and keeps other tenants'", async () => {
    await mint(await userIn(T_DESTROY));
    await mint(await userIn(T_DESTROY));
    await mint(await userIn(T2));
    await seedDestroyingTenant(stack, T_DESTROY);
    expect(await driveDestructionToCompletion(stack, stack.db, T_DESTROY)).toBe("destroyed");
    expect(await selectMany(stack.db, apiTokenTable, { tenantId: T_DESTROY })).toHaveLength(0);
    expect((await selectMany(stack.db, apiTokenTable, { tenantId: T2 })).length).toBeGreaterThan(0);
  });
});
