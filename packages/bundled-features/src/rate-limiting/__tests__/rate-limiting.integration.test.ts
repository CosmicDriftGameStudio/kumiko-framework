// The rate-limiting feature over real HTTP and the Redis resolver: the status query is registered,
// open to admins and reports the real bucket state, and several buckets on one handler apply each
// on its own. The L3 dispatcher hook and the resolver wiring are tested in framework-side suites.

import { beforeEach, describe, expect, test } from "bun:test";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { outcomeOf, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createRateLimitingFeature } from "../feature.ts";

const { admin, systemAdmin, user } = TestUsers;
const STATUS = "rate-limiting:query:status";
const PING = "rl-probe:query:ping";
const SUBMIT = "rl-probe:write:submit";
const HOUR = 3600;
const SYSADMIN_TOKEN = "kpat_rl-sysadmin";
const FOREIGN_TENANT_BUCKET = `tenant:${testTenantId(2)}`;

// Tight limits, so a few calls drain a bucket.
const probeFeature = defineFeature("rl-probe", (r) => {
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["Admin"] },
    rateLimit: { per: "user", limit: 5, windowSeconds: 60 },
  });
  r.writeHandler({
    name: "submit",
    schema: z.object({}),
    handler: async () => ({ isSuccess: true as const, data: {} }),
    access: { roles: ["Admin"] },
    rateLimit: [
      { per: "user", limit: 2, windowSeconds: HOUR },
      { per: "tenant+handler", limit: 3, windowSeconds: HOUR },
    ],
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [createRateLimitingFeature(), probeFeature],
  authConfig: {
    membershipQuery: "rl-probe:query:nonexistent",
    tokenVerifier: async (raw: string) =>
      raw === SYSADMIN_TOKEN
        ? {
            ...systemAdmin,
            pat: {
              tokenId: "00000000-0000-4000-8000-0000000000b1",
              scopes: [],
              allowedQns: [STATUS],
            },
          }
        : null,
  },
}));
beforeEach(() => stack.redis.flushNamespace());

const statusOf = (bucket: string, caller: SessionUser, limit = 5, windowSeconds = 60) =>
  stack.http.queryOk<{ remaining: number }>(STATUS, { bucket, limit, windowSeconds }, caller);

describe("status query", () => {
  test("reports a fresh bucket as fully available and the tokens left after real traffic", async () => {
    const bucket = `user:${admin.id}`;
    const fresh = { bucket, limit: 5, remaining: 5, windowSeconds: 60 };
    expect(await statusOf(bucket, admin)).toMatchObject(fresh);
    for (let call = 0; call < 3; call++) await stack.http.queryOk(PING, {}, admin);
    expect((await statusOf(bucket, admin)).remaining).toBe(2);
  });

  test("blocks with 429 once the bucket is drained", async () => {
    // The status query only *reports* state; this proves that traffic over the limit is rejected.
    for (let call = 0; call < 5; call++) await stack.http.queryOk(PING, {}, admin);
    expect((await stack.http.query(PING, {}, admin)).status).toBe(429);
  });

  test("status access requires an admin role", async () => {
    const payload = { bucket: "user:0", limit: 1, windowSeconds: 60 };
    expect((await stack.http.query(STATUS, payload, user)).status).toBe(403);
  });
});

// The bucket key is caller-supplied, so the tenant boundary has to be drawn on it server-side.
describe("bucket tenant scope", () => {
  test.each<{ bucket: string; why: string }>([
    { bucket: FOREIGN_TENANT_BUCKET, why: "another tenant" },
    { bucket: `tenant:${admin.tenantId}-other`, why: "a key that only starts with the tenant id" },
    { bucket: `user:${user.id}`, why: "another user" },
    { bucket: "l1:203.0.113.5", why: "a global IP bucket" },
    { bucket: "ip:203.0.113.5", why: "a global IP bucket" },
    { bucket: `tenant+handler:${admin.tenantId}`, why: "own subject, handler missing" },
    { bucket: `tenant:${admin.tenantId}:x`, why: "own subject, handler too much" },
    { bucket: "ip+handler:1.2.3.4:x", why: "an IP bucket of a handler" },
  ])("denies an admin $bucket: $why", async ({ bucket }) => {
    const payload = { bucket, limit: 5, windowSeconds: 60 };
    // The i18nKey, because a plain 403 could also come from tenant resolution.
    expect(await stack.http.queryErr(STATUS, payload, admin)).toMatchObject({
      code: "access_denied",
      i18nKey: "rateLimiting.errors.bucketOutsideTenant",
      httpStatus: 403,
    });
  });

  const tenantAdminOnly = createTestUser({
    id: 55,
    tenantId: admin.tenantId,
    roles: ["TenantAdmin"],
  });
  test.each<{ bucket: string; who: string; caller: SessionUser }>([
    { bucket: `tenant:${admin.tenantId}`, who: "an admin", caller: admin },
    { bucket: `user:${admin.id}`, who: "an admin", caller: admin },
    { bucket: `tenant+handler:${admin.tenantId}:${PING}`, who: "an admin", caller: admin },
    { bucket: `user+handler:${admin.id}:${PING}`, who: "an admin", caller: admin },
    { bucket: `tenant:${admin.tenantId}`, who: "a mere TenantAdmin", caller: tenantAdminOnly },
    { bucket: FOREIGN_TENANT_BUCKET, who: "a SystemAdmin", caller: systemAdmin },
  ])("allows $who $bucket", async ({ bucket, caller }) => {
    expect(await statusOf(bucket, caller)).toMatchObject({ bucket, remaining: 5 });
  });

  test("a SystemAdmin token is refused a foreign bucket like any other session bound to its tenant", async () => {
    const response = await stack.app.request("/api/query", {
      method: "POST",
      headers: { Authorization: `Bearer ${SYSADMIN_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        type: STATUS,
        payload: { bucket: FOREIGN_TENANT_BUCKET, limit: 5, windowSeconds: 60 },
      }),
    });
    expect(response.status).toBe(403);
  });
});

test("of several buckets on one handler each applies on its own, and a rejected request charges none", async () => {
  const colleague = createTestUser({ id: 2001 });
  const tenantBucket = `tenant+handler:${admin.tenantId}:${SUBMIT}`;
  const submit = (caller: SessionUser) => stack.http.write(SUBMIT, {}, caller);
  async function rejectingBucket(caller: SessionUser): Promise<string | undefined> {
    const response = await submit(caller);
    const { error }: { error: { details?: { bucket?: string } } } = await response.clone().json();
    expect(await outcomeOf(response)).toBe("429 rate_limited");
    return error.details?.bucket;
  }

  expect((await submit(admin)).status).toBe(200);
  expect((await submit(admin)).status).toBe(200);
  expect(await rejectingBucket(admin)).toBe("user");
  expect((await statusOf(tenantBucket, admin, 3, HOUR)).remaining).toBe(1);

  expect((await submit(colleague)).status).toBe(200);
  expect(await rejectingBucket(colleague)).toBe("tenant+handler");
  expect((await statusOf(`user:${colleague.id}`, colleague, 2, HOUR)).remaining).toBe(1);
  expect((await statusOf(tenantBucket, colleague, 3, HOUR)).remaining).toBe(0);
});
