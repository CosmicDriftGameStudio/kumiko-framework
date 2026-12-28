// Rate-Limiting Showcase — End-to-end proof that all three layers stack.
//
// The boot config below is the same shape a real app would use:
//   buildServer({ ..., rateLimit: { global: ..., auth: ... } })
// L3 comes from the feature itself (handler-declared `rateLimit:`).
//
// One TestStack hosts all three layers. Each test uses a distinct
// bucket dimension (per-user vs per-IP vs per-IP+path) so the layers
// don't shadow each other; beforeEach flushes Redis so counters start
// clean. Limits are picked so the 4th/3rd/21st call is the first 429
// in each layer's test.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createRateLimitShowcaseFeature } from "../feature";

let stack: TestStack;
const admin = TestUsers.admin;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createRateLimitShowcaseFeature()],
    // The L1/L2 tests below simulate distinct client IPs via
    // X-Forwarded-For. Without a trusted proxy hop configured, the
    // client-ip resolver now ignores X-Forwarded-For by design (it can't
    // tell a real proxy from a spoofing client) and every call falls into
    // the shared "unknown" bucket — trust one hop so the showcase actually
    // demonstrates per-IP buckets, the way a real app behind one proxy would.
    trustedProxyHops: 1,
    rateLimit: {
      // L1: 20/min per IP. High enough that L3 tests (which loop 4×
      // with their own IP) don't accidentally trip L1 first.
      global: { limit: 20, windowSeconds: 60 },
      // L2: 2/min per (IP + path). Default `path: "/api/auth/*"` —
      // tight limit because login brute-force is the canonical use case.
      auth: { path: "/api/auth/*", limit: 2, windowSeconds: 60 },
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await stack.redis.flushNamespace();
});

describe("L3 — handler opt-in (per-user budget on expensive-search)", () => {
  test("4th call from same user returns 429 with user-bucket", async () => {
    for (let i = 0; i < 3; i++) {
      const ok = await stack.http.queryOk<{ q: string; hits: number }>(
        "rl-showcase:query:expensive-search",
        { q: "kumiko" },
        admin,
      );
      expect(ok.q).toBe("kumiko");
    }

    // queryOk would throw on non-2xx; query() returns the raw response so
    // the wire-shape of the 429 body is observable.
    const blocked = await stack.http.query(
      "rl-showcase:query:expensive-search",
      { q: "kumiko" },
      admin,
    );
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as {
      error: { code: string; details?: { bucket?: string } };
    };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.details?.bucket).toBe("user");
  });
});

describe("L3 — combined buckets (per-user and per-tenant budget on submit-report)", () => {
  const submitReport = "rl-showcase:write:submit-report";

  async function rejectedBucket(user: SessionUser): Promise<string | undefined> {
    const res = await stack.http.write(submitReport, {}, user);
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: { details?: { bucket?: string } } };
    return body.error.details?.bucket;
  }

  test("the user bucket rejects first; the tenant bucket only counts accepted requests", async () => {
    await stack.http.writeOk(submitReport, {}, admin);
    await stack.http.writeOk(submitReport, {}, admin);
    expect(await rejectedBucket(admin)).toBe("user");

    // The rejected third call did not touch the tenant bucket: one of its 3 tokens is left.
    await stack.http.writeOk(submitReport, {}, TestUsers.user);
    expect(await rejectedBucket(TestUsers.user)).toBe("tenant+handler");
  });

  test("a caller without Admin or User role is rejected with access_denied before any bucket is charged", async () => {
    const outsider = createTestUser({ id: 9, tenantId: admin.tenantId, roles: ["Guest"] });
    const res = await stack.http.write(submitReport, {}, outsider);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("access_denied");
  });
});

describe("L3 — payload bucket with scope ip on a query (case-status)", () => {
  const caseStatus = "rl-showcase:query:case-status";

  test("the third lookup of one case from one IP is rejected; another IP and another case still pass", async () => {
    const callerA = { "x-forwarded-for": "10.99.0.20" };
    const callerB = { "x-forwarded-for": "10.99.0.21" };

    for (let i = 0; i < 2; i++) {
      const ok = await stack.http.queryWithHeaders(caseStatus, { caseId: "c-1" }, admin, callerA);
      expect(ok.status).toBe(200);
    }
    const blocked = await stack.http.queryWithHeaders(
      caseStatus,
      { caseId: "c-1" },
      admin,
      callerA,
    );
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { error: { code: string } };
    expect(body.error.code).toBe("rate_limited");

    const otherIp = await stack.http.queryWithHeaders(
      caseStatus,
      { caseId: "c-1" },
      admin,
      callerB,
    );
    expect(otherIp.status).toBe(200);
    const otherCase = await stack.http.queryWithHeaders(
      caseStatus,
      { caseId: "c-2" },
      admin,
      callerA,
    );
    expect(otherCase.status).toBe(200);
  });
});

describe("L1 — global IP middleware (covers every /api/* request)", () => {
  test("21st request from same IP returns 429 with l1:ip bucket", async () => {
    // L1 sits ahead of auth + every /api/* route. Target an authless,
    // routeless path: pre-21st calls pass through L1 and surface a 401
    // from jwtGuard (no token attached). The response code itself
    // doesn't matter — what matters is that the bucket counter advances.
    const ipHeader = { "x-forwarded-for": "10.99.0.1" };
    for (let i = 0; i < 20; i++) {
      const res = await stack.app.request("/api/_probe", { headers: ipHeader });
      expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(19 - i));
    }
    const blocked = await stack.app.request("/api/_probe", { headers: ipHeader });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
    const body = (await blocked.json()) as {
      error: { code: string; details: { bucket: string } };
    };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.details.bucket).toBe("l1");
  });
});

describe("L2 — auth-endpoints middleware (tighter cap on /api/auth/*)", () => {
  test("3rd POST to /api/auth/login from same IP returns 429 with l2:ip:path bucket", async () => {
    const ipHeader = { "x-forwarded-for": "10.99.0.2" };

    // L2 fires before the route resolves. Without an authConfig wired
    // these POSTs would 404, but L2 still counts them — that's the
    // whole point: gate before the request body even gets parsed.
    for (let i = 0; i < 2; i++) {
      const res = await stack.app.request("/api/auth/login", {
        method: "POST",
        headers: ipHeader,
      });
      expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(1 - i));
    }
    const blocked = await stack.app.request("/api/auth/login", {
      method: "POST",
      headers: ipHeader,
    });
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as {
      error: { code: string; details: { bucket: string } };
    };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.details.bucket).toBe("l2");
  });
});

describe("L3 — cost per payload element (bulk-upload)", () => {
  const bulkUpload = "rl-showcase:write:bulk-upload";
  const files = (count: number): { files: string[] } => ({
    files: Array.from({ length: count }, (_, index) => `file-${index}.pdf`),
  });

  test("a request books one token per file; a request over the remaining budget is rejected", async () => {
    expect((await stack.http.write(bulkUpload, files(10), admin)).status).toBe(200);
    expect((await stack.http.write(bulkUpload, files(15), admin)).status).toBe(429);
    // The rejected request consumed nothing: 10 more still fit.
    expect((await stack.http.write(bulkUpload, files(10), admin)).status).toBe(200);
    const blocked = await stack.http.write(bulkUpload, files(1), admin);
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { error: { code: string } };
    expect(body.error.code).toBe("rate_limited");
  });
});

describe("ctx.visitorKey — daily pseudonym of the HTTP caller", () => {
  let visitorStack: TestStack;

  beforeAll(async () => {
    visitorStack = await setupTestStack({
      features: [createRateLimitShowcaseFeature()],
      trustedProxyHops: 1,
      now: "2026-11-17T23:30:00Z",
    });
  });

  afterAll(async () => {
    await visitorStack.cleanup();
  });

  async function visitorKeyFor(headers: Record<string, string>): Promise<string | null> {
    const res = await visitorStack.http.queryWithHeaders(
      "rl-showcase:query:visitor-key",
      {},
      admin,
      headers,
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: { visitorKey: string | null } }).data.visitorKey;
  }

  const browser = { "x-forwarded-for": "10.77.0.1", "user-agent": "RecipeBrowser/1" };

  test("same IP and User-Agent get the same key, which never contains the IP", async () => {
    const first = await visitorKeyFor(browser);
    const second = await visitorKeyFor(browser);
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toContain("10.77.0.1");
  });

  test("another IP or another User-Agent gets another key", async () => {
    const base = await visitorKeyFor(browser);
    expect(await visitorKeyFor({ ...browser, "x-forwarded-for": "10.77.0.2" })).not.toBe(base);
    expect(await visitorKeyFor({ ...browser, "user-agent": "RecipeBrowser/2" })).not.toBe(base);
  });

  test("the key changes at midnight UTC", async () => {
    const before = await visitorKeyFor(browser);
    visitorStack.clock?.advance({ hours: 1 });
    expect(await visitorKeyFor(browser)).not.toBe(before);
  });

  test("without a resolvable client IP there is no key", async () => {
    expect(await visitorKeyFor({ "user-agent": "RecipeBrowser/1" })).toBeNull();
  });
});

describe("L3 — whenUnavailable on a query (opening-hours) while the counter store is down", () => {
  let outage: TestStack;
  const down = async (): Promise<never> => {
    throw new Error("redis is down");
  };

  beforeAll(async () => {
    outage = await setupTestStack({
      features: [createRateLimitShowcaseFeature()],
      extraContext: () => ({ rateLimit: { enforce: down, check: down } }),
    });
  });
  afterAll(async () => {
    await outage.cleanup();
  });

  test("the query answers up to its limit, a query without the option is refused", async () => {
    const statusOf = async (name: string, payload: object) =>
      (await outage.http.query(`rl-showcase:query:${name}`, payload, admin)).status;

    expect(await statusOf("opening-hours", {})).toBe(200);
    expect(await statusOf("opening-hours", {})).toBe(200);
    expect(await statusOf("opening-hours", {})).toBe(429);
    expect(await statusOf("expensive-search", { q: "kumiko" })).toBe(503);
  });
});
