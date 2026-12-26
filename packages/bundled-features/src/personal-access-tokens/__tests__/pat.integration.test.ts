// The full loop, no mocks: a user mints a token and calls the API with it over HTTP. The resolver
// reads live roles, the API boundary enforces the granted scopes.
import { afterEach, describe, expect, test } from "bun:test";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { configureBlindIndexKey, isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import {
  defineFeature,
  type SessionUser,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import {
  outcomeOf,
  resetBlindIndexKeyForTests,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { SessionQueries } from "../../sessions/constants.ts";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { USER_STATUS, UserHandlers, UserQueries } from "../../user/index.ts";
import { softDeleteUserViaEventStore, updateUserViaEventStore } from "../../user/testing.ts";
import {
  API_TOKEN_SOURCE,
  PAT_ADMIN_SCREEN_ID,
  PAT_DEFAULT_EXPIRES_IN_DAYS,
  PAT_FEATURE,
  PAT_MAX_EXPIRES_IN_DAYS,
  PAT_MINT_SCREEN_ID,
  PAT_SCREEN_ID,
  PatErrors,
  PatHandlers,
  PatQueries,
} from "../web/constants.ts";
import type { PatCreateFormData } from "../web/create-form-data.ts";
import { nowSeconds, PASSWORD, signedIn, tokenStackForSuite } from "./token-stage.ts";

const LOCKED_FALLBACK_SCREEN = "billing:screen:upgrade";

// Resolves the caller's own membership the way a sign-in style handler does; the framework runs the
// membershipQuery (a system-scope handler) for it.
const MEMBERSHIP_PROBE = "pat-membership-probe:query:own-membership";
const membershipProbeFeature = defineFeature("pat-membership-probe", (r) => {
  r.queryHandler({
    name: "own-membership",
    schema: z.object({}),
    access: { openToAll: { reason: "probe: any signed-in caller resolves its own membership" } },
    escapeHatch: {
      reason: "probe resolves the membership via ctx.auth",
      grants: ["systemIdentity"],
    },
    handler: async (_query, ctx) => {
      const membership = await ctx.auth.resolveActiveMembership(ctx.user.id, ctx.user.tenantId);
      return { resolved: membership !== null && membership !== undefined };
    },
  });
});

// Stands for an app's admin-only report: a handler a token really can call.
const REPORT_FEATURE = "pat-report-probe";
const REPORT_QUERY = "pat-report-probe:query:report";
const reportProbeFeature = defineFeature(REPORT_FEATURE, (r) => {
  r.queryHandler({
    name: "report",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: async () => ({ total: 0 }),
  });
});

const stage = tokenStackForSuite({
  // No `kinds`: the default allows only api tokens.
  tokens: {
    // SessionQueries.mine is left out on purpose: it is the call outside the scope.
    scopes: {
      tokens: { label: "Tokens", read: [PatQueries.availableScopes, MEMBERSHIP_PROBE] },
      administration: { label: "Administration", read: [REPORT_QUERY] },
    },
    createScreen: { apiOrigin: async ({ tenantId }) => `https://${tenantId}.example.test` },
    toggleable: { default: false },
    lockedFallbackScreen: LOCKED_FALLBACK_SCREEN,
  },
  features: () => [membershipProbeFeature, reportProbeFeature],
  // Low, so one test can use it up; the others stay below three calls per token.
  auth: { patRateLimiter: createInMemoryLoginRateLimiter(3, 60_000) },
  files: { storageProvider: createInMemoryFileProvider() },
});
const { stack, member, mint, statusOf, queryWith, tokensOf } = stage;

describe("calls with a token", () => {
  test("inside the granted scope 200, with an unknown token 401", async () => {
    const { token } = await mint(await member());
    expect([await statusOf(token), await statusOf("kpat_deadbeef")]).toEqual([200, 401]);
  });

  test("a token resolves its own membership, the membership query stays closed", async () => {
    const owner = await member();
    const { token } = await mint(owner);
    const probe = await queryWith(token, MEMBERSHIP_PROBE);
    expect(probe.status).toBe(200);
    expect(await probe.json()).toMatchObject({ data: { resolved: true } });
    const direct = await queryWith(token, "tenant:query:memberships", { userId: owner.id });
    expect(direct.status).toBe(403);
  });

  test("outside the scope 403, although the same user may call it in a session", async () => {
    const owner = await member();
    const { token } = await mint(owner);
    expect((await queryWith(token, SessionQueries.mine)).status).toBe(403);
    expect((await queryWith(await stack.jwt.sign(owner), SessionQueries.mine)).status).toBe(200);
  });

  test("the fourth call of a token over a limit of three is refused", async () => {
    const { token } = await mint(await member());
    for (let call = 0; call < 3; call++) expect(await statusOf(token)).toBe(200);
    const limited = await queryWith(token, PatQueries.availableScopes);
    const retryAfter = Number(limited.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(await outcomeOf(limited)).toBe("429 pat_rate_limited");
  });

  test.each<[string, (owner: SessionUser, id: string) => unknown]>([
    ["is revoked", (owner, id) => stack.http.writeOk(PatHandlers.revoke, { id }, owner)],
    ["expires", (_owner, id) => stage.expireToken(id)],
    [
      "loses its membership",
      ({ id: userId, tenantId }) => deleteMembershipViaEventStore(stack.db, { userId, tenantId }),
    ],
    [
      "belongs to a user with status Deleted",
      ({ id }) => updateUserViaEventStore(stack.db, id, { status: USER_STATUS.Deleted }),
    ],
    [
      "belongs to a soft-deleted user, status still active",
      ({ id }) => softDeleteUserViaEventStore(stack.db, id),
    ],
    ["is in a tenant without the feature", ({ tenantId }) => stage.turnTokensOff(tenantId)],
  ])("a working token answers 401 once it %s", async (_end, endToken) => {
    const owner = await member();
    const { id, token } = await mint(owner);
    expect(await statusOf(token)).toBe(200);
    await endToken(owner, id);
    expect(await statusOf(token)).toBe(401);
  });

  test("changing the password revokes every token, editing another field none", async () => {
    const owner = await member();
    const minted = [await mint(owner), await mint(owner)];
    const statuses = () => Promise.all(minted.map(({ token }) => statusOf(token)));

    const { version } = await stack.http.queryOk<{ version: number }>(UserQueries.me, {}, owner);
    const rename = { id: owner.id, version, changes: { displayName: "New Name" } };
    await stack.http.writeOk(UserHandlers.update, rename, owner);
    expect(await statuses()).toEqual([200, 200]);

    const passwords = { oldPassword: PASSWORD, newPassword: "NewPassw0rd!42" };
    await stack.http.writeOk(AuthHandlers.changePassword, passwords, owner);
    for (const { id } of minted) expect((await stage.tokenRow(id)).revokedAt).not.toBeNull();
    expect(await statuses()).toEqual([401, 401]);
  });
});

describe("only the dispatcher routes accept a token", () => {
  test("GET /api/sse is refused even with a granted scope", async () => {
    const { token } = await mint(await member());
    const response = await stage.request("GET", "/api/sse", token);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "access_denied", details: { reason: "pat_dispatcher_routes_only" } },
    });
  });

  // The session answer shows that the route is mounted and only the token is stopped before it.
  test.each([
    ["POST", "/api/files", 400],
    ["GET", "/api/files/does-not-exist", 404],
    ["GET", "/api/auth/tenants", 200],
  ])("%s %s: token 403, session %i", async (method, path, sessionStatus) => {
    const owner = await member();
    const { token } = await mint(owner);
    expect((await stage.request(method, path, token)).status).toBe(403);
    const session = await stage.request(method, path, await stack.jwt.sign(owner));
    expect(session.status).toBe(sessionStatus);
  });
});

describe("creating a token", () => {
  const payload = { name: "fresh", scopes: ["tokens:read"], kind: "api" };

  test("right after the sign-in it works and lasts about 90 days by default", async () => {
    const owner = await member();
    const created = await stack.http.writeOk(PatHandlers.create, payload, signedIn(owner));
    expect(created).toMatchObject({ token: expect.stringMatching(/^kpat_.+/) });
    const tokens = await tokensOf(owner);
    expect(tokens).toHaveLength(1);
    const expiresAt = Temporal.Instant.from(tokens[0]?.expiresAt ?? "never expires");
    const expected = Temporal.Now.instant().add({ hours: 24 * PAT_DEFAULT_EXPIRES_IN_DAYS });
    expect(Math.abs(expiresAt.since(expected).total({ unit: "hours" }))).toBeLessThan(1);
  });

  test("the answer names the API origin the app resolves for the tenant", async () => {
    const owner = await member();
    const created = await stack.http.writeOk(PatHandlers.create, payload, signedIn(owner));
    expect(created).toMatchObject({ apiOrigin: `https://${owner.tenantId}.example.test` });
  });

  test("the form offers each role only the scope levels it can call", async () => {
    const offered = async (role: string) => {
      const user = userOfNewTenant([role]);
      const form = await stack.http.queryOk<PatCreateFormData>(PatQueries.createForm, {}, user);
      return form.scopes.map(({ name, levels }) => [name, levels.map(({ level }) => level)]);
    };
    expect(await offered("User")).toEqual([["tokens", ["read"]]]);
    expect(await offered("Admin")).toEqual([
      ["tokens", ["read"]],
      ["administration", ["read"]],
    ]);
  });

  test("a token with an admin-only scope calls the handler behind it", async () => {
    const admin = await member({ roles: ["Admin"] });
    const { token } = await mint(admin, { scopes: ["administration:read"] });
    expect((await queryWith(token, REPORT_QUERY)).status).toBe(200);
  });

  test("the form drops a scope whose feature is switched off for the tenant", async () => {
    const admin = userOfNewTenant(["Admin"]);
    stage.turnFeatureOff(admin.tenantId, REPORT_FEATURE);
    const form = await stack.http.queryOk<PatCreateFormData>(PatQueries.createForm, {}, admin);
    expect(form.scopes.map(({ name }) => name)).toEqual(["tokens"]);
  });

  test("the form carries lifetimes per kind and an example query", async () => {
    const form = await stack.http.queryOk<PatCreateFormData>(
      PatQueries.createForm,
      {},
      await member(),
    );
    expect(form.kinds).toEqual([
      { kind: "api", defaultDays: PAT_DEFAULT_EXPIRES_IN_DAYS, maxDays: PAT_MAX_EXPIRES_IN_DAYS },
    ]);
    expect(form.scopes[0]?.exampleQuery).toBe(PatQueries.availableScopes);
  });

  test.each([
    ["a sign-in 301 seconds old", () => ({ signedInAt: nowSeconds() - 301 })],
    ["a session without a sign-in time", () => ({})],
  ])("%s is refused and leaves no token", async (_session, session) => {
    const owner = await member();
    const user = { ...owner, ...session() };
    const refused = await stack.http.write(PatHandlers.create, payload, user);
    expect(await outcomeOf(refused)).toBe("422 fresh_sign_in_required");
    expect(await tokensOf(owner)).toEqual([]);
  });
});

describe("a user's own tokens", () => {
  test("the list never shows the secret, however often it is read", async () => {
    const owner = await member();
    const { token } = await mint(owner);
    for (let read = 0; read < 2; read++) {
      const list = await stack.http.queryOk(PatQueries.mine, {}, owner);
      expect(JSON.stringify(list)).not.toContain(token);
    }
    const [listed] = await tokensOf(owner);
    expect(listed?.prefix).toBe(token.slice(0, 12));
  });

  test("the list says when a token was last used, empty until then", async () => {
    const owner = await member();
    const { token } = await mint(owner);
    const lastUsed = async () =>
      (
        await stack.http.queryOk<{ rows: readonly { lastUsedAt: string | null }[] }>(
          PatQueries.mine,
          {},
          owner,
        )
      ).rows[0]?.lastUsedAt;
    expect(await lastUsed()).toBeNull();
    const before = Temporal.Now.instant().subtract({ seconds: 5 });
    expect(await statusOf(token)).toBe(200);
    const used = Temporal.Instant.from((await lastUsed()) ?? "never used");
    expect(Temporal.Instant.compare(used, before)).toBeGreaterThan(0);
  });

  test("a colleague neither sees nor revokes them", async () => {
    const owner = await member();
    const colleague = await member({ tenants: [owner.tenantId] });
    const own = await mint(owner);
    const foreign = await mint(colleague);
    expect((await tokensOf(owner)).map(({ id }) => id)).toEqual([own.id]);
    expect((await tokensOf(colleague)).map(({ id }) => id)).toEqual([foreign.id]);

    const error = await stack.http.writeErr(PatHandlers.revoke, { id: own.id }, colleague);
    expect(error.details).toMatchObject({ reason: PatErrors.ownershipDenied });
    expect(await statusOf(own.token)).toBe(200);
  });

  test("the status tells active, revoked and expired apart", async () => {
    const owner = await member();
    const [active, revoked, expired] = [await mint(owner), await mint(owner), await mint(owner)];
    const statuses = async () =>
      Object.fromEntries((await tokensOf(owner)).map(({ id, status }) => [id, status]));
    const allActive = { [active.id]: "active", [revoked.id]: "active", [expired.id]: "active" };
    expect(await statuses()).toEqual(allActive);
    await stack.http.writeOk(PatHandlers.revoke, { id: revoked.id }, owner);
    await stage.expireToken(expired.id);
    const ended = { [revoked.id]: "revoked", [expired.id]: "expired" };
    expect(await statuses()).toEqual({ ...allActive, ...ended });
  });

  test("the admin list declares its source; create and revoke each send one frame", async () => {
    const sourcesOf = (type: string) => stack.registry.getQueryHandler(type)?.liveSources;
    expect(sourcesOf(PatQueries.adminList)).toEqual([API_TOKEN_SOURCE]);
    expect(sourcesOf(PatQueries.mine)).toBeUndefined();

    const owner = await member();
    const frames: string[] = [];
    stack.sseBroker.addClient(
      tenantChannel(owner.tenantId),
      (event) => {
        if (event.type === "source.changed") frames.push(String(event.data["aggregateType"]));
      },
      () => {},
    );
    const { id } = await mint(owner);
    expect(frames).toEqual([API_TOKEN_SOURCE]);
    await stack.http.writeOk(PatHandlers.revoke, { id }, owner);
    expect(frames).toEqual([API_TOKEN_SOURCE, API_TOKEN_SOURCE]);
  });
});

describe("with subject keys", () => {
  subjectKeysForEachTest();
  afterEach(() => resetBlindIndexKeyForTests());

  test("the name is ciphertext at rest and plaintext in the list, the token works", async () => {
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    const owner = await member();
    const { id, token } = await mint(owner);
    expect((await tokensOf(owner))[0]?.name).toBe("test");
    expect(isPiiCiphertext((await stage.tokenRow(id)).name)).toBe(true);
    expect(await statusOf(token)).toBe(200);
  });
});

describe("a tenant whose tier excludes tokens", () => {
  const adminWithoutTier = () => {
    const admin = userOfNewTenant(["Admin"]);
    stage.turnTokensOff(admin.tenantId);
    return admin;
  };

  test.each([
    ["query", PatQueries.availability, {}],
    ["query", PatQueries.mine, {}],
    ["query", PatQueries.availableScopes, {}],
    ["write", PatHandlers.create, { name: "x", scopes: [] }],
    ["write", PatHandlers.revoke, { id: "x" }],
  ] as const)("the server refuses the %s %s", async (kind, type, payload) => {
    const response = await stack.http[kind](type, payload, adminWithoutTier());
    expect(await outcomeOf(response)).toMatch(/^[45]\d\d feature_disabled$/);
  });

  test("the availability probe answers where the tier includes tokens", async () => {
    const response = await stack.http.query(
      PatQueries.availability,
      {},
      userOfNewTenant(["Admin"]),
    );
    expect(response.status).toBe(200);
  });

  test("the schema keeps the screens with their upgrade fallback and drops the nav", async () => {
    const token = await stack.jwt.sign(adminWithoutTier());
    const response = await stage.request("GET", "/api/schema", token);
    expect(response.status).toBe(200);
    const schema: {
      features: {
        featureName: string;
        screens: { id: string; fallback?: string }[];
        navs?: unknown;
      }[];
    } = await response.json();
    const tokens = schema.features.find(({ featureName }) => featureName === PAT_FEATURE);
    const fallbacks = tokens?.screens.map(({ id, fallback }) => [id, fallback]).sort();
    expect(fallbacks).toEqual(
      [PAT_ADMIN_SCREEN_ID, PAT_MINT_SCREEN_ID, PAT_SCREEN_ID]
        .sort()
        .map((id) => [id, LOCKED_FALLBACK_SCREEN]),
    );
    expect(tokens?.navs).toBeUndefined();
  });
});
