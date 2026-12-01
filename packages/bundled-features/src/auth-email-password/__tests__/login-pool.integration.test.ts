// Login runs in a handler transaction and must read through it. With a pool of 2,
// three parallel logins hang if each holds a connection and waits for a second one.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature, TenantHandlers, tenantMembershipsTable } from "../../tenant/index.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature, UserHandlers, userEntity } from "../../user/index.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthHandlers } from "../web/constants.ts";

const POOL_SIZE = 2;
const PARALLEL_LOGINS = POOL_SIZE + 1;

const TENANT: TenantId = testTenantId(1);
const EMAIL = "pool@example.com";
const PASSWORD = "correct-horse-battery-staple";

// Reads through ctx.db, so the claims run on the login transaction under the saturated pool.
const membershipCountFeature = defineFeature("memberships", (r) => {
  r.authClaims(async (_user, ctx) => {
    const rows = await ctx.db.selectMany(tenantMembershipsTable);
    return { count: rows.length };
  });
});

const WHOAMI_QN = "poolprobe:query:whoami";
const READ_AS_MEMBER_QN = "poolprobe:write:read-as-member";

// Claims via ctx.queryAs run on the savepoint handle of the login transaction.
const queryAsClaimFeature = defineFeature("queryasclaim", (r) => {
  r.authClaims(async (user, ctx) => {
    const who = await ctx.queryAs(user, WHOAMI_QN, {});
    return { who: JSON.stringify(who) };
  });
});

const missingProbeTable = buildEntityTable(
  createEntity({
    name: "pool-missing-probe",
    table: "read_pool_missing_probe",
    fields: {
      note: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    },
  }),
);

// Catches its own failed statement and returns fallback claims; the aborted savepoint cannot
// be released, so the resolver drops them and logs the feature name.
const caughtSqlFeature = defineFeature("caughtsql", (r) => {
  r.authClaims(async (_user, ctx) => {
    try {
      await ctx.db.selectMany(missingProbeTable);
    } catch {
      return { fallback: "yes" };
    }
    return {};
  });
});

// A write handler that reads as a stored member through its own transaction.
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
      const result = await ctx.dispatch.queryAsMember(event.payload.userId, WHOAMI_QN, {});
      return { isSuccess: true as const, data: { who: result } };
    },
    access: { roles: ["Admin"] },
    escapeHatch: {
      reason: "test: reads as a stored member through the handler transaction",
      grants: ["systemIdentity"],
    },
  });
});

const warnCalls: { msg: string; data: Record<string, unknown> | undefined }[] = [];
const captureLogger: Logger = {
  warn: (msg: string, data?: Record<string, unknown>) => {
    warnCalls.push({ msg, data });
  },
  info: () => {},
  error: () => {},
  debug: () => {},
  child() {
    return this;
  },
};

let stack: TestStack;
let memberUserId: string;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createAuthEmailPasswordFeature(),
      membershipCountFeature,
      poolProbeFeature,
      queryAsClaimFeature,
      caughtSqlFeature,
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption, log: captureLogger },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
    dbPoolMax: POOL_SIZE,
  });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });

  await stack.http.writeOk(
    TenantHandlers.create,
    { id: TENANT, key: `t-${TENANT.slice(-8)}`, name: "Tenant" },
    TestUsers.systemAdmin,
  );
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email: EMAIL, passwordHash: await hashPassword(PASSWORD), displayName: "pool" },
    TestUsers.systemAdmin,
  );
  memberUserId = created.id;
  await seedTenantMembership(stack.db, { userId: created.id, tenantId: TENANT, roles: ["Member"] });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("parallel logins on a saturated pool", () => {
  test("every login answers with a token", async () => {
    expect(stack.dbPoolMax).toBe(POOL_SIZE);

    const responses = await Promise.all(
      Array.from({ length: PARALLEL_LOGINS }, () =>
        stack.http.raw("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD }),
      ),
    );

    for (const res of responses) {
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.token).toBeTypeOf("string");
      const payload = await stack.jwt.verify(body.token);
      expect(payload.claims).toEqual({
        "memberships:count": 1,
        "queryasclaim:who": JSON.stringify({ id: memberUserId }),
      });
    }
  });

  test("a hook that catches its own SQL error loses its claims and the drop is logged with the feature name", async () => {
    warnCalls.length = 0;
    const res = await stack.http.raw("POST", "/api/auth/login", {
      email: EMAIL,
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    const payload = await stack.jwt.verify(body.token);
    expect(payload.claims).not.toHaveProperty("caughtsql:fallback");
    expect(payload.claims).toHaveProperty("memberships:count", 1);

    const dropped = warnCalls.find(
      (w) => w.msg.includes("authClaims") && w.data?.["featureName"] === "caughtsql",
    );
    expect(dropped).toBeDefined();
  });
});

describe("queryAsMember inside a handler transaction on a saturated pool", () => {
  test("POOL_SIZE + 1 parallel writes all answer", async () => {
    const results = await Promise.all(
      Array.from({ length: PARALLEL_LOGINS }, () =>
        stack.http.writeOk<{ who: { id: string } }>(
          READ_AS_MEMBER_QN,
          { userId: memberUserId },
          TestUsers.admin,
        ),
      ),
    );
    for (const result of results) {
      expect(result.who).toEqual({ id: memberUserId });
    }
  });
});
