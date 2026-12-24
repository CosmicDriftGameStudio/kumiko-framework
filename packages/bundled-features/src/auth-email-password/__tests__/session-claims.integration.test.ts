import { beforeEach, describe, expect, test } from "bun:test";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { AuthClaimsFn } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/index.ts";
import { authStackForSuite } from "./auth-stage.ts";

type Hooks = Readonly<Record<string, AuthClaimsFn>>;
const hooksOfTenant = new Map<TenantId, Hooks>();

/** A feature whose claims each test chooses for its own tenant. */
const claimsFeature = (name: string, declaredKey?: string) =>
  defineFeature(name, (r) => {
    if (declaredKey) r.claimKey({ name: declaredKey, type: "string" });
    r.authClaims(async (user, ctx) => hooksOfTenant.get(user.tenantId)?.[name]?.(user, ctx) ?? {});
  });

const WHOAMI = "poolprobe:query:whoami";
const poolProbeFeature = defineFeature("poolprobe", (r) => {
  r.queryHandler({
    name: "whoami",
    schema: z.object({}),
    handler: async (query) => ({ id: query.user.id }),
    access: { openToAll: { reason: "test probe returning the caller identity" } },
  });
  r.writeHandler({
    name: "read-as-member",
    schema: z.object({ userId: z.string() }),
    handler: async (event, ctx) => {
      const who = await ctx.dispatch.queryAsMember(event.payload.userId, WHOAMI, {});
      return { isSuccess: true as const, data: { who } };
    },
    access: { roles: ["Admin"] },
    escapeHatch: {
      reason: "test: reads as a stored member through the handler transaction",
      grants: ["systemIdentity"],
    },
  });
});

const missingTable = buildEntityTable(
  createEntity({
    name: "missing-claims-probe",
    table: "read_missing_claims_probe",
    fields: {
      note: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    },
  }),
);

const warnings: { readonly msg: string; readonly data?: Record<string, unknown> }[] = [];
const log: Logger = {
  warn: (msg: string, data: Record<string, unknown> = {}) => void warnings.push({ msg, data }),
  info: () => {},
  error: () => {},
  debug: () => {},
  child() {
    return this;
  },
};

const POOL_SIZE = 2;
const PARALLEL = Array.from({ length: POOL_SIZE + 1 });

const { stack, signIn, switchTenant } = authStackForSuite({
  identity: [...tenantLifecycleFeatures(), createUserFeature()],
  features: [
    claimsFeature("profile"),
    claimsFeature("billing"),
    claimsFeature("alpha", "teamId"),
    claimsFeature("beta", "plan"),
    poolProbeFeature,
  ],
  context: { log },
  dbPoolMax: POOL_SIZE,
});

beforeEach(() => {
  warnings.length = 0;
});

async function tenantWith(hooks: Hooks): Promise<TenantId> {
  const tenantId = await storedTenant(stack);
  hooksOfTenant.set(tenantId, hooks);
  return tenantId;
}
const memberWith = async (hooks: Hooks) =>
  storedAccount(stack, { tenants: [await tenantWith(hooks)] });
const claimsWith = async (hooks: Hooks) => (await signIn(await memberWith(hooks))).claims.claims;

const countMemberships: AuthClaimsFn = async (_user, ctx) => ({
  count: (await ctx.db.selectMany(tenantMembershipsTable)).length,
});

describe("the claims features add to a session", () => {
  test("carry the name of their feature and are absent when no feature adds any", async () => {
    const hooks: Hooks = {
      profile: async () => ({ segment: "premium" }),
      billing: async () => ({ plan: "pro" }),
    };
    expect(await claimsWith(hooks)).toEqual({
      "profile:segment": "premium",
      "billing:plan": "pro",
    });
    expect(await claimsWith({})).toBeUndefined();
  });

  test("are computed anew for the tenant switched to", async () => {
    const segment =
      (name: string): AuthClaimsFn =>
      async ({ id }) => ({ segment: `${name} of ${id}` });
    const first = { profile: segment("premium"), billing: async () => ({ plan: "pro" }) };
    const second = { profile: segment("starter"), billing: async () => ({ plan: "free" }) };
    const member = await memberWith(first);
    const other = await tenantWith(second);
    const silent = await tenantWith({});
    for (const tenantId of [other, silent]) {
      await seedTenantMembership(stack.db, { userId: member.id, tenantId, roles: ["Admin"] });
    }

    const { token, claims } = await signIn(member);
    expect(claims.tenantId).toBe(member.tenantId);
    expect(claims.claims).toEqual({
      "profile:segment": `premium of ${member.id}`,
      "billing:plan": "pro",
    });

    const switched = async (tenantId: TenantId) => {
      const response = await switchTenant(token, tenantId);
      expect(response.status).toBe(200);
      return stack.jwt.verify((await response.json()).token);
    };
    const inOther = await switched(other);
    expect(inOther).toMatchObject({ tenantId: other, roles: ["Admin"] });
    expect(inOther.claims).toEqual({
      "profile:segment": `starter of ${member.id}`,
      "billing:plan": "free",
    });
    expect((await switched(silent)).claims).toBeUndefined();
  });

  test("lose only the key that names another feature", async () => {
    const claims = await claimsWith({
      profile: async () => ({ "other:teamId": "injected", legitKey: "ok" }),
      billing: async () => ({ mood: "tidy" }),
    });
    expect(claims).toEqual({ "profile:legitKey": "ok", "billing:mood": "tidy" });
  });

  test("are reported per feature and key when they were not declared", async () => {
    await claimsWith({
      alpha: async () => ({ teamId: "t1", stray: "drift-a" }),
      beta: async () => ({ plan: "pro", extra: "drift-b" }),
    });
    const drifts = warnings.filter(({ msg }) => msg.includes("not declared via r.claimKey()"));
    const reported = drifts.map(
      ({ data }) => `${data?.["featureName"]}:${data?.["undeclaredKey"]}`,
    );
    expect(reported.toSorted()).toEqual(["alpha:stray", "beta:extra"]);
  });
});

describe("a broken claims hook does not break the login", () => {
  test("when it throws, which is logged with its feature and message", async () => {
    const claims = await claimsWith({
      profile: async () => {
        throw new Error("pretend the DB exploded");
      },
      billing: async () => ({ teamId: "t-42" }),
    });
    expect(claims).toEqual({ "billing:teamId": "t-42" });
    const thrown = warnings.find(({ msg }) => msg.includes("hook threw"));
    expect(thrown?.data).toMatchObject({ featureName: "profile", err: "pretend the DB exploded" });
  });

  test("when its SQL fails", async () => {
    const claims = await claimsWith({
      profile: async (_user, ctx) => {
        await ctx.db.selectMany(missingTable);
        return { never: "reached" };
      },
      billing: countMemberships,
    });
    expect(claims).toEqual({ "billing:count": 1 });
  });

  test("when it catches its own SQL error: its claims are dropped and that is logged", async () => {
    const claims = await claimsWith({
      profile: (_user, ctx) =>
        ctx.db.selectMany(missingTable).then(
          () => ({}),
          () => ({ fallback: "yes" }),
        ),
      billing: countMemberships,
    });
    expect(claims).toEqual({ "billing:count": 1 });
    const dropped = warnings.filter(({ msg }) => msg.includes("authClaims"));
    expect(dropped.map(({ data }) => data?.["featureName"])).toContain("profile");
  });
});

// Each call holds a connection of the pool: one that waits for a second connection hangs forever.
describe("more parallel calls than the pool has connections", () => {
  const memberReadingClaims = () =>
    memberWith({
      billing: countMemberships,
      profile: async (user, ctx) => ({ who: JSON.stringify(await ctx.queryAs(user, WHOAMI, {})) }),
    });

  test("all sign in with claims read on the login's transaction", async () => {
    expect(stack.dbPoolMax).toBe(POOL_SIZE);
    const member = await memberReadingClaims();
    const who = JSON.stringify({ id: member.id });
    for (const { claims } of await Promise.all(PARALLEL.map(() => signIn(member)))) {
      expect(claims.claims).toEqual({ "billing:count": 1, "profile:who": who });
    }
  });

  test("all read as a stored member inside a write", async () => {
    const { id: userId, tenantId } = await memberReadingClaims();
    const admin = { ...TestUsers.admin, tenantId };
    const read = () => stack.http.writeOk("poolprobe:write:read-as-member", { userId }, admin);
    const answer = { who: { id: userId } };
    expect(await Promise.all(PARALLEL.map(read))).toEqual(PARALLEL.map(() => answer));
  });
});
