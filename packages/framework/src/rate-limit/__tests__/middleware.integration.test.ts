import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { authEndpointRateLimit, globalIpRateLimit } from "../middleware.ts";
import { resolverForEachTest } from "./rate-limit-stage.ts";

const resolver = resolverForEachTest();

type L1Options = Partial<Parameters<typeof globalIpRateLimit>[0]>;
type L2Options = Partial<Parameters<typeof authEndpointRateLimit>[0]>;
type Send = (path: string, ip?: string, method?: string, account?: string) => Promise<Response>;

// Without a trusted hop x-forwarded-for is ignored and every caller lands in the "unknown" bucket.
const DEFAULTS = { windowSeconds: 60, trustedProxyHops: 1 };

function senderTo(app: Hono): Send {
  app.all("/api/*", (c) => c.text("ok"));
  return async (path, ip, method = "POST", account) => {
    const headers = new Headers();
    if (ip) headers.set("x-forwarded-for", ip);
    if (account) headers.set("x-account", account);
    return app.request(`/api${path}`, { method, headers });
  };
}

function l1(options: L1Options): Send {
  const app = new Hono();
  const limits = { resolver: resolver(), onFailOpen: () => {} };
  app.use("/api/*", globalIpRateLimit({ ...limits, ...DEFAULTS, ...options }));
  return senderTo(app);
}

function l2(options: L2Options): Send {
  const app = new Hono();
  const limits = { resolver: resolver(), onFailClosed: () => {} };
  app.use("/api/auth/*", authEndpointRateLimit({ ...limits, ...DEFAULTS, ...options }));
  return senderTo(app);
}

async function statuses(times: number, send: () => Promise<Response>): Promise<number[]> {
  const seen: number[] = [];
  for (let i = 0; i < times; i++) seen.push((await send()).status);
  return seen;
}

describe.each([
  ["globalIpRateLimit (L1)", l1],
  ["authEndpointRateLimit (L2)", l2],
])("%s", (_name, limited) => {
  test("one IPv6 /64 shares a bucket, another /64 has its own", async () => {
    const send = limited({ limit: 3 });
    const statusOf = async (host: string) =>
      (await send("/auth/login", `2001:db8:a:${host}`)).status;
    for (const host of ["1::1", "1::2", "1:ffff::3"]) expect(await statusOf(host)).toBe(200);
    expect(await statusOf("1::4")).toBe(429);
    expect(await statusOf("2::1")).toBe(200);
  });
});

describe("globalIpRateLimit (L1)", () => {
  test("tells the client its budget and answers 429 above the limit, per IP", async () => {
    const send = l1({ limit: 3 });
    const limitHeaders = ({ headers }: Response) => [
      headers.get("X-RateLimit-Limit"),
      headers.get("X-RateLimit-Remaining"),
    ];
    for (const left of ["2", "1", "0"]) {
      const allowed = await send("/probe", "10.0.0.1", "GET");
      expect(allowed.status).toBe(200);
      expect(limitHeaders(allowed)).toEqual(["3", left]);
    }
    const blocked = await send("/probe", "10.0.0.1", "GET");
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
    expect(limitHeaders(blocked)).toEqual(["3", "0"]);
    expect(await blocked.json()).toMatchObject({
      error: { code: "rate_limited", details: { bucket: "l1" } },
    });
    expect((await send("/probe", "10.0.0.99", "GET")).status).toBe(200);
  });

  // Skipping the limit instead would let a caller dodge it by leaving out the header.
  test("counts callers without a known address in one shared bucket", async () => {
    const send = l1({ limit: 1, trustedProxyHops: undefined });
    expect(await statuses(2, () => send("/probe"))).toEqual([200, 429]);
  });

  test("lets requests through and reports it when Redis is down", async () => {
    const down = async (): Promise<never> => {
      throw new Error("ECONNREFUSED");
    };
    let failedOpen = 0;
    const send = l1({
      resolver: { check: down, enforce: down, enforceAll: down, peek: down },
      limit: 5,
      onFailOpen: () => {
        failedOpen += 1;
      },
    });
    expect((await send("/probe", "10.0.0.5")).status).toBe(200);
    expect(failedOpen).toBe(1);
  });
});

describe("authEndpointRateLimit (L2)", () => {
  test("counts per address and path", async () => {
    const send = l2({ limit: 2, trustedProxyHops: undefined });
    expect(await statuses(3, () => send("/auth/login", "10.0.1.1"))).toEqual([200, 200, 429]);
    expect((await send("/auth/register", "10.0.1.1")).status).toBe(200);
  });

  test("extractTarget counts per account on the same address", async () => {
    const send = l2({ limit: 2, extractTarget: async (c) => c.req.header("x-account") });
    const login = (account: string) => send("/auth/login", "10.0.1.5", "POST", account);
    expect(await statuses(3, () => login("user-a"))).toEqual([200, 200, 429]);
    expect((await login("user-b")).status).toBe(200);
  });

  test("GET /api/auth/tenants is a session read and exempt, POST on it is not", async () => {
    const send = l2({ limit: 2 });
    for (let i = 0; i < 10; i++) {
      const read = await send("/auth/tenants", "10.0.2.1", "GET");
      expect(read.status).toBe(200);
      expect(read.headers.get("X-RateLimit-Limit")).toBeNull();
    }
    expect(await statuses(3, () => send("/auth/login", "10.0.2.1"))).toEqual([200, 200, 429]);
    expect(await statuses(3, () => send("/auth/tenants", "10.0.2.1"))).toEqual([200, 200, 429]);
  });
});
