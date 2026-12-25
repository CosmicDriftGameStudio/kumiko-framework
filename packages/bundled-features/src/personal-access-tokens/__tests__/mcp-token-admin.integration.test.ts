// Where api and MCP tokens are both allowed: what tenant admins do with them, the limits of MCP
// tokens, their last use, and what the end of a tenant does to them.
import { describe, expect, test } from "bun:test";
import { hashOpaqueTokenSync } from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  colleagueOf,
  expectSuccess,
  outcomeOf,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { AuditQueries } from "../../audit/web/constants.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { TenantLifecycleHandlers } from "../../tenant-lifecycle/index.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { PAT_REVOKED_EVENT_QN } from "../pat-revoked-event.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { touchTokenLastUsed } from "../touch-last-used.ts";
import { MCP_TOKEN_MAX_DAYS_KEY, PatHandlers, PatQueries } from "../web/constants.ts";
import type { PatCreateFormData } from "../web/create-form-data.ts";
import { signedIn, tokenStackForSuite } from "./token-stage.ts";

const stage = tokenStackForSuite({ tokens: { kinds: ["api", "mcp"] } });
const { stack, member, mint, storeToken, statusOf, tokenRow } = stage;

type ListedToken = {
  readonly id: string;
  readonly ownerName: string;
  readonly status: string;
  readonly revokedAt: unknown;
  readonly revokedBy: string | null;
  readonly revoked: string | null;
};
type TokenPage = { readonly rows: readonly ListedToken[]; readonly nextCursor: string | null };

const adminList = (admin: SessionUser, payload: object = {}) =>
  stack.http.queryOk<TokenPage>(PatQueries.adminList, payload, admin);
const listedIds = async (admin: SessionUser, payload?: object) => {
  const { rows, nextCursor } = await adminList(admin, payload);
  return { ids: rows.map(({ id }) => id), nextCursor };
};

const revokeAsAdmin = async (admin: SessionUser, id: string) =>
  outcomeOf(await stack.http.write(PatHandlers.adminRevoke, { id }, admin));
const revokeAll = (admin: SessionUser) =>
  stack.http.writeOk<{ revoked: number }>(PatHandlers.adminRevokeAll, {}, admin);

const createMcp = (user: SessionUser, extra: object = {}) =>
  stack.http.write(
    PatHandlers.create,
    { name: "t", scopes: ["tokens:read"], kind: "mcp", ...extra },
    user,
  );

describe("the admin list", () => {
  test("`cursor` pages newest first to a null end, id and cursor narrow each other", async () => {
    const owner = await member();
    const admin = colleagueOf(owner);
    const minted = [await mint(owner), await mint(owner), await mint(owner)];
    const [oldest = "", middle = "", newest = ""] = minted.map(({ id }) => id).sort();

    expect((await listedIds(admin)).ids).toEqual([newest, middle, oldest]);
    expect(await listedIds(admin, { limit: 2 })).toEqual({
      ids: [newest, middle],
      nextCursor: middle,
    });
    expect(await listedIds(admin, { limit: 2, cursor: middle })).toEqual({
      ids: [oldest],
      nextCursor: null,
    });
    expect((await listedIds(admin, { id: oldest, cursor: middle })).ids).toEqual([oldest]);
    expect((await listedIds(admin, { id: newest, cursor: middle })).ids).toEqual([]);
  });

  test("a search finds an old token behind more than 200 newer ones", async () => {
    const owner = await member();
    const admin = colleagueOf(owner);
    const leaked = await mint(owner, { name: "Zebra automation" });
    for (let i = 0; i < 205; i++) await storeToken(owner, { kind: "mcp" });

    const firstPage = await listedIds(admin);
    expect(firstPage.ids).toHaveLength(200);
    expect(firstPage.ids).not.toContain(leaked.id);
    expect(firstPage.nextCursor).not.toBeNull();

    const byName = await adminList(admin, { search: "zebra" });
    expect(byName).toMatchObject({
      rows: [{ id: leaked.id, name: "Zebra automation" }],
      nextCursor: null,
    });
    const byPrefix = await listedIds(admin, { search: leaked.prefix.slice(0, 8) });
    expect(byPrefix.ids).toEqual([leaked.id]);
    expect((await listedIds(admin, { search: "nothing-like-this" })).ids).toEqual([]);
    // `ids` loads just the named tokens, however old.
    expect((await listedIds(admin, { ids: [leaked.id] })).ids).toEqual([leaked.id]);
  });
});

describe("an admin ends tokens", () => {
  test("all of the tenant at once; other tenants keep theirs, a plain user may not", async () => {
    const owner = await member();
    const colleague = await member({ tenants: [owner.tenantId] });
    const minted = [await mint(owner), await mint(colleague)];
    const elsewhere = await mint(await member());
    const statuses = () => Promise.all([...minted, elsewhere].map(({ token }) => statusOf(token)));
    expect(await statuses()).toEqual([200, 200, 200]);

    const admin = colleagueOf(owner, ["Admin"]);
    const { ids } = await listedIds(admin);
    expect(ids.sort()).toEqual(minted.map(({ id }) => id).sort());

    const refused = await stack.http.write(PatHandlers.adminRevokeAll, {}, owner);
    expect(refused.status).toBe(403);
    expect(await revokeAll(admin)).toMatchObject({ revoked: 2 });
    expect(await statuses()).toEqual([401, 401, 200]);
  });

  test("one of the tenant; the list says when and by whom, the others keep working", async () => {
    const owner = await member();
    const admin = colleagueOf(owner);
    const target = await mint(owner);
    const bystander = await mint(await member({ tenants: [owner.tenantId] }));
    expect(await statusOf(target.token)).toBe(200);
    expect(await revokeAsAdmin(admin, target.id)).toBe("200");
    expect([await statusOf(target.token), await statusOf(bystander.token)]).toEqual([401, 200]);

    const { rows } = await adminList(admin);
    const revoked = rows.find(({ id }) => id === target.id);
    expect(revoked).toMatchObject({ status: "revoked", revokedBy: admin.id });
    expect(revoked?.revokedAt).toBeTruthy();
    // One cell, two lines: when on the first, who on the second.
    expect(revoked?.revoked).toMatch(/^.+\nby .+/);
    // The revoke confirm names the owner.
    expect(revoked?.ownerName).toBe("Max Member");
    expect(rows.find(({ id }) => id === bystander.id)).toMatchObject({
      revokedAt: null,
      revokedBy: null,
      revoked: null,
    });
  });

  test("not one of another tenant, an unknown or a revoked one; a plain user never", async () => {
    const owner = await member();
    const admin = colleagueOf(owner);
    const own = await mint(owner);
    const foreign = await mint(await member());
    expect(await revokeAsAdmin(admin, foreign.id)).toMatch(/^422 /);
    expect(await revokeAsAdmin(admin, crypto.randomUUID())).toMatch(/^422 /);
    expect(await statusOf(foreign.token)).toBe(200);
    expect(await revokeAsAdmin(admin, own.id)).toBe("200");
    expect(await revokeAsAdmin(admin, own.id)).toMatch(/^422 /);
    expect(await revokeAsAdmin(owner, own.id)).toMatch(/^403 /);
  });

  test("not with a token, even with the write scope and the Admin role", async () => {
    const admin = await member({ roles: ["Admin"] });
    const { token } = await mint(admin, { scopes: ["tokens:write", "tokens:read"] });
    const spare = await mint(admin);

    for (const [type, payload] of [
      [PatHandlers.revoke, { id: spare.id }],
      [PatHandlers.adminRevokeAll, {}],
      [PatHandlers.adminRevoke, { id: spare.id }],
      [PatHandlers.create, { name: "successor", scopes: ["tokens:read"] }],
    ] as const) {
      const refused = await stage.writeWith(token, type, payload);
      expect(await outcomeOf(refused)).toBe("403 token_session_manages_tokens");
    }
    for (const [type, reason] of [
      [PatQueries.mine, "token_session_manages_tokens"],
      [PatQueries.adminList, "token_session_manages_tokens"],
      [AuditQueries.tokenAccess, "token_session_tenant_bound"],
      [AuditQueries.accessLog, "token_session_tenant_bound"],
    ] as const) {
      expect(await outcomeOf(await stage.queryWith(token, type))).toBe(`403 ${reason}`);
    }
    expect(await stage.tokensOf(admin)).toHaveLength(2);
    expect(await statusOf(spare.token)).toBe(200);

    // The same admin in a session may do all of it.
    for (const type of [PatQueries.adminList, AuditQueries.tokenAccess, AuditQueries.accessLog]) {
      await stack.http.queryOk(type, {}, admin);
    }
    await stack.http.writeOk(PatHandlers.revoke, { id: spare.id }, admin);
    expect(await statusOf(spare.token)).toBe(401);
    expect(await revokeAll(admin)).toMatchObject({ revoked: 1 });
  });
});

describe("MCP tokens", () => {
  test("over the limit refused; a revoked one frees a slot, api tokens do not count", async () => {
    const owner = await member();
    const first = await mint(owner, { kind: "mcp" });
    // The create rate limit (5 per 5 minutes) is below the cap, so the other four are stored.
    for (let i = 0; i < 4; i++) await storeToken(owner, { kind: "mcp" });
    const refused = await createMcp(signedIn(owner));
    expect(await outcomeOf(refused)).toBe("422 mcp_token_limit_reached");
    expect((await mint(owner, { kind: "api" })).token).toStartWith("kpat_");
    expect(await revokeAsAdmin(colleagueOf(owner, ["Admin"]), first.id)).toBe("200");
    expect((await mint(owner, { kind: "mcp" })).token).toStartWith("kmcp_");
  });

  test("two parallel creates with one slot left let exactly one through", async () => {
    const owner = await member();
    for (let i = 0; i < 4; i++) await storeToken(owner, { kind: "mcp" });
    const user = signedIn(owner);
    const results = await Promise.all([createMcp(user), createMcp(user)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 422]);
  });

  test("a too long lifetime is refused before the sign-in check, the default fits", async () => {
    const owner = await member();
    for (const user of [signedIn(owner), owner]) {
      const refused = await createMcp(user, { expiresInDays: 91 });
      expect(await outcomeOf(refused)).toBe("422 mcp_lifetime_too_long");
    }
    expect((await mint(owner, { kind: "mcp" })).token).toStartWith("kmcp_");
  });

  test("the create form offers mcp a lifetime within a lowered mcpTokenMaxDays", async () => {
    const owner = await member();
    // The key is machine-only, so the system user sets it, as an operator job would.
    const system = createSystemUser(owner.tenantId);
    const key = MCP_TOKEN_MAX_DAYS_KEY;
    expectSuccess(await stack.dispatcher.write(ConfigHandlers.set, { key, value: 30 }, system));
    try {
      const { kinds } = await stack.http.queryOk<PatCreateFormData>(
        PatQueries.createForm,
        {},
        owner,
      );
      const mcp = kinds.find(({ kind }) => kind === "mcp");
      expect(mcp?.maxDays).toBe(30);
      expect(mcp?.defaultDays).toBeLessThanOrEqual(30);
      const lifetime = { kind: "mcp", expiresInDays: mcp?.defaultDays };
      expect((await mint(owner, lifetime)).token).toStartWith("kmcp_");
    } finally {
      await stack.dispatcher.write(ConfigHandlers.reset, { key }, system);
    }
  });

  test("the resolver delivers the kind, and the old hash path finds nothing", async () => {
    const { token } = await mint(await member(), { kind: "mcp" });
    expect((await stage.verifyToken(token))?.pat?.kind).toBe("mcp");
    const tokenHash = hashOpaqueTokenSync(token);
    expect((await fetchOne(stack.db, apiTokenTable, { tokenHash })) ?? null).toBeNull();
  });
});

test("a trial of the feature makes the token work, no or another trial does not", async () => {
  const owner = await member();
  const { token } = await mint(owner);
  const noFeature = () => new Set<string>();
  const trialOf = (trial: string) =>
    Object.assign(() => new Set<string>(), {
      trialGate: async (_tenantId: string, featureName: string) => featureName === trial,
    });
  expect(await stage.verifyToken(token, noFeature)).toBeNull();
  const onTrial = await stage.verifyToken(token, trialOf("personal-access-tokens"));
  expect(onTrial?.tenantId).toBe(owner.tenantId);
  expect(await stage.verifyToken(token, trialOf("another-feature"))).toBeNull();
});

describe("the last use", () => {
  const lastUse = async (id: string) => (await tokenRow(id)).lastUsedAt?.epochMilliseconds;

  test("is written on the first touch and stays within five minutes", async () => {
    const owner = await member();
    const { id: tokenId } = await mint(owner);
    const touch = () => touchTokenLastUsed(stack.unscopedDb, { tenantId: owner.tenantId, tokenId });
    expect(await lastUse(tokenId)).toBeUndefined();
    await touch();
    const first = await lastUse(tokenId);
    expect(first).toBeGreaterThan(0);
    await touch();
    await touch();
    expect(await lastUse(tokenId)).toBe(first);
  });

  test("a request stamps an api token, keeps a recent stamp, refreshes a stale one", async () => {
    const { id, token } = await mint(await member());
    expect(await lastUse(id)).toBeUndefined();
    expect(await statusOf(token)).toBe(200);
    const first = await lastUse(id);
    expect(first).toBeGreaterThan(0);
    expect(await statusOf(token)).toBe(200);
    expect(await lastUse(id)).toBe(first);

    const stale = getTemporal().Now.instant().subtract({ minutes: 10 });
    await updateMany(stack.db, apiTokenTable, { lastUsedAt: stale }, { id });
    expect(await statusOf(token)).toBe(200);
    expect(await lastUse(id)).toBeGreaterThan(stale.epochMilliseconds);
  });
});

describe("the end of a tenant", () => {
  test("a destruction request ends the tokens at once and tells open streams", async () => {
    const tenantId = await stage.newTenant();
    const admin: SessionUser = { id: generateId(), tenantId, roles: ["TenantAdmin"] };
    const profile = { profileKey: "eu-dsgvo" };
    await stack.http.writeOk("compliance-profiles:write:set-profile", profile, admin);
    const { id, token } = await mint(await member({ tenants: [tenantId] }));
    expect(await statusOf(token)).toBe(200);

    await stack.http.writeOk(TenantLifecycleHandlers.requestDestruction, {}, admin);
    expect(await statusOf(token)).toBe(401);
    const revocations = await storedEvents(stack.db, { type: PAT_REVOKED_EVENT_QN });
    expect(revocations.flatMap(({ payload }) => payload["tokenIds"])).toContain(id);
  });

  test("destroying it deletes its token rows and keeps other tenants'", async () => {
    const tenantId = await stage.newTenant();
    await mint(await member({ tenants: [tenantId] }));
    await mint(await member({ tenants: [tenantId] }));
    const elsewhere = await member();
    await mint(elsewhere);
    await seedDestroyingTenant(stack, tenantId);
    expect(await driveDestructionToCompletion(stack, stack.db, tenantId)).toBe("destroyed");
    const rowsOf = (id: string) => selectMany(stack.db, apiTokenTable, { tenantId: id });
    expect(await rowsOf(tenantId)).toHaveLength(0);
    expect(await rowsOf(elsewhere.tenantId)).toHaveLength(1);
  });
});
