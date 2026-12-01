// additionalRateLimits with scope "ip" on an anonymous query handler: the budget is
// counted per (caller IP, payload value), so one caller exhausting a case id does not
// lock the same case id for everybody else.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature, type TenantId } from "../engine/index.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const CASE_LIMIT = 3;

const lookupFeature = defineFeature("caselookup", (r) => {
  r.queryHandler({
    name: "status",
    schema: z.object({ caseId: z.string() }),
    handler: async (query) => ({ caseId: query.payload.caseId }),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 1000, windowSeconds: 60 },
    additionalRateLimits: [
      { per: { payloadField: "caseId" }, scope: "ip", limit: CASE_LIMIT, windowSeconds: 86400 },
    ],
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [lookupFeature],
    anonymousAccess: { defaultTenantId: TENANT_ID },
    trustedProxyHops: 1,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function lookup(caseId: string, ip: string): Promise<Response> {
  return stack.http.raw(
    "POST",
    "/api/query",
    { type: "caselookup:query:status", payload: { caseId } },
    { "x-forwarded-for": ip },
  );
}

test("the same case id counts per IP: the fourth try from one IP is 429, another IP and another value stay 200", async () => {
  for (let attempt = 0; attempt < CASE_LIMIT; attempt += 1) {
    expect((await lookup("case-a", "10.91.0.1")).status).toBe(200);
  }
  expect((await lookup("case-a", "10.91.0.1")).status).toBe(429);

  expect((await lookup("case-a", "10.91.0.2")).status).toBe(200);
  expect((await lookup("case-b", "10.91.0.1")).status).toBe(200);
});

test("two IPs and two values keep four separate counters", async () => {
  for (const ip of ["10.92.0.1", "10.92.0.2"]) {
    for (const caseId of ["case-x", "case-y"]) {
      for (let attempt = 0; attempt < CASE_LIMIT; attempt += 1) {
        expect((await lookup(caseId, ip)).status).toBe(200);
      }
    }
  }
  expect((await lookup("case-x", "10.92.0.1")).status).toBe(429);
  expect((await lookup("case-y", "10.92.0.2")).status).toBe(429);
});
