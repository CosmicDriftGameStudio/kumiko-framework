import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import { Hono } from "hono";
import { authEndpointRateLimit, globalIpRateLimit } from "../middleware.ts";
import { createRateLimitResolver, type RateLimitResolver } from "../resolver.ts";

let testRedis: TestRedis;
let resolver: RateLimitResolver;

beforeAll(async () => {
  testRedis = await createTestRedis();
});

afterAll(async () => {
  await testRedis.cleanup();
});

beforeEach(async () => {
  await testRedis.flushNamespace();
  resolver = createRateLimitResolver({
    redis: testRedis.redis,
    keyPrefix: "test:rl:",
  });
});

type L1Options = Omit<Parameters<typeof globalIpRateLimit>[0], "resolver" | "onFailOpen">;
type L2Options = Omit<Parameters<typeof authEndpointRateLimit>[0], "resolver" | "onFailClosed">;

function l1App(options: L1Options) {
  const app = new Hono();
  app.use("/api/*", globalIpRateLimit({ resolver, onFailOpen: () => {}, ...options }));
  app.get("/api/probe", (c) => c.text("ok"));
  return app;
}

function l2App(options: L2Options, path = "/auth/*") {
  const app = new Hono();
  app.use(path, authEndpointRateLimit({ resolver, onFailClosed: () => {}, ...options }));
  return app;
}

const fromIp = (ip: string) => ({ "x-forwarded-for": ip });
const probe = (app: Hono, ip: string) => app.request("/api/probe", { headers: fromIp(ip) });
const post = (app: Hono, path: string, headers: Record<string, string>) =>
  app.request(path, { method: "POST", headers });

// Limit 3: three addresses of one /64 use it up, a fourth is blocked, another /64 is not.
async function expectSharedIpv6Bucket(
  block: string,
  status: (ip: string) => Promise<number>,
): Promise<void> {
  for (const host of ["1::1", "1::2", "1:ffff::3"]) {
    expect(await status(`${block}:${host}`)).toBe(200);
  }
  expect(await status(`${block}:1::4`)).toBe(429);
  expect(await status(`${block}:2::1`)).toBe(200);
}

describe("globalIpRateLimit (L1)", () => {
  test("addresses within one IPv6 /64 share a bucket, another /64 is independent", async () => {
    const app = l1App({ limit: 3, windowSeconds: 60, trustedProxyHops: 1 });
    await expectSharedIpv6Bucket("2001:db8:a", async (ip) => (await probe(app, ip)).status);
  });

  test("allows up to limit, blocks at limit+1, returns 429 with headers", async () => {
    // trustedProxyHops: 1 — the default hops=0 ignores x-forwarded-for outright,
    // which would collapse the bucket assertion below onto "l1:unknown".
    const app = l1App({ limit: 3, windowSeconds: 60, trustedProxyHops: 1 });

    for (let i = 0; i < 3; i++) {
      const res = await probe(app, "10.0.0.1");
      expect(res.status).toBe(200);
      // Allowed responses carry the standard headers so a polite client
      // can self-throttle without first hitting 429.
      expect(res.headers.get("X-RateLimit-Limit")).toBe("3");
      expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(2 - i));
    }
    const blocked = await probe(app, "10.0.0.1");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
    expect(blocked.headers.get("X-RateLimit-Limit")).toBe("3");
    expect(blocked.headers.get("X-RateLimit-Remaining")).toBe("0");

    const body = (await blocked.json()) as { error: { code: string; details: { bucket: string } } };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.details.bucket).toBe("l1");
  });

  test("isolates per IP — different x-forwarded-for has its own bucket", async () => {
    const app = l1App({ limit: 2, windowSeconds: 60, trustedProxyHops: 1 });

    await probe(app, "10.0.0.2");
    await probe(app, "10.0.0.2");
    expect((await probe(app, "10.0.0.2")).status).toBe(429);

    expect((await probe(app, "10.0.0.99")).status).toBe(200);
  });

  // The built-in resolver never returns undefined — no x-forwarded-for (or
  // an untrusted one at hops=0) falls back to a fixed "unknown" bucket
  // instead of skipping the middleware: skipping would fail open, letting
  // an attacker omit/rotate the header to dodge L1 entirely.
  test("no x-forwarded-for: still enforced via the shared 'unknown' bucket, never skipped", async () => {
    const app = l1App({ limit: 1, windowSeconds: 60 });

    expect((await app.request("/api/probe")).status).toBe(200);
    expect((await app.request("/api/probe")).status).toBe(429);
  });

  test("fails open when resolver throws non-RateLimit error (Redis down)", async () => {
    let onFailCalled = false;
    const down = async (): Promise<never> => {
      throw new Error("ECONNREFUSED");
    };
    const app = new Hono();
    app.use(
      "/api/*",
      globalIpRateLimit({
        resolver: { check: down, enforce: down, enforceAll: down, peek: down },
        limit: 5,
        windowSeconds: 60,
        onFailOpen: () => {
          onFailCalled = true;
        },
      }),
    );
    app.get("/api/probe", (c) => c.text("ok"));

    expect((await probe(app, "10.0.0.5")).status).toBe(200);
    expect(onFailCalled).toBe(true);
  });
});

describe("authEndpointRateLimit (L2)", () => {
  test("addresses within one IPv6 /64 share a bucket, another /64 is independent", async () => {
    const app = l2App({ limit: 3, windowSeconds: 60, trustedProxyHops: 1 });
    app.post("/auth/login", (c) => c.text("ok"));
    await expectSharedIpv6Bucket(
      "2001:db8:b",
      async (ip) => (await post(app, "/auth/login", fromIp(ip))).status,
    );
  });

  test("default bucket is ip+path: same IP on different path is independent", async () => {
    const app = l2App({ limit: 2, windowSeconds: 60 });
    app.post("/auth/login", (c) => c.text("ok"));
    app.post("/auth/register", (c) => c.text("ok"));

    const headers = fromIp("10.0.1.1");
    await post(app, "/auth/login", headers);
    await post(app, "/auth/login", headers);
    expect((await post(app, "/auth/login", headers)).status).toBe(429);

    // Different path → separate bucket — register endpoint not affected.
    expect((await post(app, "/auth/register", headers)).status).toBe(200);
  });

  test("custom extractTarget: account-aware bucketing isolates per email", async () => {
    const app = l2App(
      {
        limit: 2,
        windowSeconds: 60,
        // Real-world: parse JSON body for `email`. Tests pass the email as a header
        // (body-stream consumption mid-middleware needs a body-shim, out of scope here).
        extractTarget: async (c) => c.req.header("x-account") ?? undefined,
      },
      "/auth/login",
    );
    app.post("/auth/login", (c) => c.text("ok"));

    const login = (account: string) =>
      post(app, "/auth/login", { ...fromIp("10.0.1.5"), "x-account": account });

    await login("user-a");
    await login("user-a");
    expect((await login("user-a")).status).toBe(429);

    // Same IP, different account → fresh bucket
    expect((await login("user-b")).status).toBe(200);
  });

  test("GET /api/auth/tenants is exempt (session read), but POST on the same path is not", async () => {
    const app = l2App({ limit: 2, windowSeconds: 60 }, "/api/auth/*");
    app.get("/api/auth/tenants", (c) => c.text("ok"));
    app.post("/api/auth/tenants", (c) => c.text("ok"));
    app.post("/api/auth/login", (c) => c.text("ok"));

    const headers = fromIp("10.0.2.1");

    // 10 GETs — none consume the l2:ip:/api/auth/tenants bucket.
    for (let i = 0; i < 10; i++) {
      const res = await app.request("/api/auth/tenants", { headers });
      expect(res.status).toBe(200);
      // Exempt requests skip the resolver entirely — no rate-limit headers.
      expect(res.headers.get("X-RateLimit-Limit")).toBeNull();
    }

    // A separate credential-endpoint bucket is untouched by the above.
    await post(app, "/api/auth/login", headers);
    await post(app, "/api/auth/login", headers);
    expect((await post(app, "/api/auth/login", headers)).status).toBe(429);

    // POST on the exempt path is method-exact, not path-exact — it still
    // shares the ordinary ip+path bucket and trips at the same limit.
    await post(app, "/api/auth/tenants", headers);
    await post(app, "/api/auth/tenants", headers);
    expect((await post(app, "/api/auth/tenants", headers)).status).toBe(429);
  });
});
