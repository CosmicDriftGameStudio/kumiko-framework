// IP-keyed handler limits count IPv6 clients per /64 and treat IPv4-mapped IPv6 like the
// plain IPv4, so rotating the interface half of an address does not dodge the limit.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature, type TenantId } from "../../engine/index.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const LIMIT = 3;

const pingFeature = defineFeature("ipv6ping", (r) => {
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: LIMIT, windowSeconds: 60 },
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [pingFeature],
    anonymousAccess: { defaultTenantId: TENANT_ID },
    trustedProxyHops: 1,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function ping(ip: string): Promise<Response> {
  return stack.http.raw(
    "POST",
    "/api/query",
    { type: "ipv6ping:query:ping", payload: {} },
    { "x-forwarded-for": ip },
  );
}

test("addresses in the same /64 share one limit, another /64 stays free", async () => {
  expect((await ping("2001:db8:1:2::1")).status).toBe(200);
  expect((await ping("2001:db8:1:2:ffff::7")).status).toBe(200);
  expect((await ping("2001:0db8:0001:0002:0000:0000:0000:0009")).status).toBe(200);
  expect((await ping("2001:db8:1:2:abcd::1")).status).toBe(429);

  expect((await ping("2001:db8:1:3::1")).status).toBe(200);
});

test("an IPv4-mapped IPv6 address shares the limit with the plain IPv4", async () => {
  expect((await ping("::ffff:10.93.0.1")).status).toBe(200);
  expect((await ping("10.93.0.1")).status).toBe(200);
  expect((await ping("::ffff:10.93.0.1")).status).toBe(200);
  expect((await ping("10.93.0.1")).status).toBe(429);
});
