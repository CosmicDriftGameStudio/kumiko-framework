import { describe, expect, test } from "bun:test";
import {
  defineFeature,
  defineQueryHandler,
  type SessionUser,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createNoopProvider } from "../../observability/index.ts";
import { RecordingMeter } from "../../observability/recording-meter.ts";
import { STANDARD_METRIC_DEFS } from "../../observability/standard-metrics.ts";
import { testTenantId } from "../../seeding/index.ts";

const access = { roles: ["Admin"] };
const answer = async () => ({ ok: true });
const accept = async () => ({ isSuccess: true as const, data: {} });
const perUser = { per: "user", limit: 3, windowSeconds: 60 } as const;

const tolerant = { per: "user", limit: 2, windowSeconds: 60, whenUnavailable: "allow" } as const;

const limitedFeature = defineFeature("limited", (r) => {
  const schema = z.object({});
  r.queryHandler({ name: "ping", schema, access, handler: answer, rateLimit: perUser });
  r.queryHandler({ name: "open", schema, access, handler: answer });
  r.queryHandler({ name: "tolerant-ping", schema, access, handler: answer, rateLimit: tolerant });
  for (const nested of ["tolerant-ping", "ping"]) {
    r.queryHandler({
      name: `tolerant-calls-${nested}`,
      schema,
      access,
      handler: (_query, ctx) => ctx.dispatch.query(`limited:query:${nested}`, {}),
      rateLimit: tolerant,
    });
  }
  r.queryHandler({
    name: "tolerant-shared",
    schema,
    access,
    handler: answer,
    rateLimit: [
      { per: "tenant", limit: 4, windowSeconds: 60, whenUnavailable: "allow" },
      { ...tolerant, windowSeconds: 61 },
    ],
  });
  r.queryHandler(
    defineQueryHandler({
      name: "defined-ping",
      schema,
      access,
      handler: answer,
      rateLimit: { per: "user", limit: 2, windowSeconds: 60 },
    }),
  );
  r.queryHandler({
    name: "public-ping",
    schema,
    access: { roles: ["anonymous"] },
    handler: answer,
    rateLimit: { per: "ip", limit: 3, windowSeconds: 60 },
  });
  r.writeHandler({ name: "save", schema, access, handler: accept, rateLimit: perUser });

  const items = z.array(z.string());
  r.writeHandler({
    name: "bulk",
    schema: z.object({ items: items.min(1) }),
    access,
    handler: accept,
    rateLimit: { per: "tenant+handler", limit: 20, windowSeconds: 600 },
    rateLimitCost: (payload) => payload.items.length,
  });
  for (const [name, cost, limit] of [
    ["broken-cost", Number.NaN, 20],
    ["zero-cost", 0, 2],
    ["negative-cost", -5, 2],
    ["fractional-cost", 1.2, 3],
  ] as const) {
    r.writeHandler({
      name,
      schema: z.object({ items }),
      access,
      handler: accept,
      rateLimit: { per: "tenant+handler", limit, windowSeconds: 600 },
      rateLimitCost: () => cost,
    });
  }
});

const stack = setupTestStackForSuite(() => ({
  features: [limitedFeature],
  anonymousAccess: { defaultTenantId: testTenantId(1) },
  // Without a trusted hop x-forwarded-for is ignored and every caller shares the "unknown" address.
  trustedProxyHops: 1,
  rateLimit: {
    auth: {
      path: "/api/auth/*",
      limit: 2,
      windowSeconds: 60,
      extractTarget: async (c) => {
        const body = z.object({ email: z.string() }).safeParse(await c.req.raw.clone().json());
        return body.data?.email;
      },
    },
  },
}));

// Buckets are keyed by user or tenant: a new admin per test starts with full ones.
const newAdmin = () => userOfNewTenant(["Admin"]);

async function outcomes(times: number, send: () => Promise<Response>): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < times; i++) seen.push(await outcomeOf(await send()));
  return seen;
}

describe("a handler with rateLimit", () => {
  const query = (name: string, user: SessionUser) =>
    stack.http.query(`limited:query:${name}`, {}, user);
  const LIMITED = "429 rate_limited";

  test("refuses the user above the limit; other users and unlimited handlers go on", async () => {
    const admin = newAdmin();
    expect(await outcomes(3, () => query("ping", admin))).toEqual(["200", "200", "200"]);
    const refusal = await stack.http.queryErr("limited:query:ping", {}, admin);
    expect(refusal).toMatchObject({
      httpStatus: 429,
      code: "rate_limited",
      details: { bucket: "user" },
    });
    expect(await outcomeOf(await query("ping", colleagueOf(admin, ["Admin"])))).toBe("200");
    expect(new Set(await outcomes(5, () => query("open", admin)))).toEqual(new Set(["200"]));
  });

  test("keeps its limit when it comes from defineQueryHandler", async () => {
    const admin = newAdmin();
    expect(await outcomes(2, () => query("defined-ping", admin))).toEqual(["200", "200"]);
    const refusal = await stack.http.queryErr("limited:query:defined-ping", {}, admin);
    expect(refusal).toMatchObject({ httpStatus: 429, code: "rate_limited", details: { limit: 2 } });
  });

  test.each([
    [
      "one IPv6 /64",
      ["2001:db8:1:2::1", "2001:db8:1:2:ffff::7", "2001:0db8:0001:0002:0000:0000:0000:0009"],
      "2001:db8:1:2:abcd::1",
    ],
    [
      "an IPv4 address and its IPv6-mapped form",
      ["::ffff:10.93.0.1", "10.93.0.1", "::ffff:10.93.0.1"],
      "10.93.0.1",
    ],
  ])("per ip counts %s once", async (_name, addresses, next) => {
    const ping = async (ip: string) => {
      const body = { type: "limited:query:public-ping", payload: {} };
      return outcomeOf(await stack.http.raw("POST", "/api/query", body, { "x-forwarded-for": ip }));
    };
    for (const ip of addresses) expect(await ping(ip)).toBe("200");
    expect(await ping(next)).toBe(LIMITED);
    expect(await ping("2001:db8:1:3::1")).toBe("200");
  });
});

describe("rateLimitCost", () => {
  const book = async (name: string, count: number, admin: SessionUser) => {
    const items = Array.from({ length: count }, (_, index) => `item-${index}`);
    return outcomeOf(await stack.http.write(`limited:write:${name}`, { items }, admin));
  };

  test("books one token per element, and none for a refused or invalid request", async () => {
    const admin = newAdmin();
    for (let i = 0; i < 25; i++) {
      expect(await book("bulk", 0, admin)).toBe("400 validation_error");
    }
    expect(await book("bulk", 10, admin)).toBe("200");
    expect(await book("bulk", 15, admin)).toBe("429 rate_limited");
    expect(await book("bulk", 10, admin)).toBe("200");
    expect(await book("bulk", 1, admin)).toBe("429 rate_limited");
  });

  test("NaN fails the write", async () => {
    expect(await book("broken-cost", 1, newAdmin())).toStartWith("500");
  });

  test.each([
    ["zero-cost", 2],
    ["negative-cost", 2],
    ["fractional-cost", 1],
  ])("%s rounds up to whole tokens, at least one: %i allowed", async (name, times) => {
    const admin = newAdmin();
    for (let i = 0; i < times; i++) expect(await book(name, 1, admin)).toBe("200");
    expect(await book(name, 1, admin)).toBe("429 rate_limited");
  });
});

test("the 429 of the auth endpoints names neither address nor account", async () => {
  const login = (ip: string, email: string) =>
    stack.http.raw(
      "POST",
      "/api/auth/login",
      { email, password: "wrong-password" },
      { "x-forwarded-for": ip },
    );
  const attempt = () => login("2001:db8::7", "victim@example.com");
  for (let i = 0; i < 2; i++) expect((await attempt()).status).not.toBe(429);
  const blocked = await attempt();
  expect(blocked.status).toBe(429);
  const text = await blocked.text();
  expect(JSON.parse(text)).toMatchObject({ error: { details: { bucket: "l2" } } });
  expect(text).not.toContain("victim");
  expect(text).not.toContain("2001:db8");

  // Both are part of the bucket all the same.
  expect((await login("2001:db8::7", "other@example.com")).status).not.toBe(429);
  expect((await login("2001:db8:0:1::8", "victim@example.com")).status).not.toBe(429);
});

describe("while the limit's backend is down", () => {
  const down = async (): Promise<never> => {
    throw new Error("ECONNREFUSED redis");
  };
  const failOpenLabels: unknown[] = [];
  const meter = new RecordingMeter(({ name, labels }) => {
    if (name === "kumiko_rate_limit_fail_open_total") failOpenLabels.push(labels);
  });
  for (const def of STANDARD_METRIC_DEFS) meter.registerMetric(def);
  const outageStack = setupTestStackForSuite(() => ({
    features: [limitedFeature],
    observability: { ...createNoopProvider(), meter },
    extraContext: () => ({ rateLimit: { enforce: down, check: down } }),
  }));

  test("writes and queries answer 503, not 500", async () => {
    const { http } = outageStack;
    const write = await http.write("limited:write:save", {}, newAdmin());
    expect(await outcomeOf(write)).toBe("503 rate_limit_unavailable");
    const query = await http.query("limited:query:ping", {}, newAdmin());
    expect(await outcomeOf(query)).toBe("503 rate_limit_unavailable");
  });

  test('a whenUnavailable: "allow" query answers, bounded by a per-process window', async () => {
    const admin = newAdmin();
    const send = () => outageStack.http.query("limited:query:tolerant-ping", {}, admin);
    expect(await outcomes(3, send)).toEqual(["200", "200", "429 rate_limited"]);
    expect(failOpenLabels).toEqual([{ label: "l3-handler" }, { label: "l3-handler" }]);
  });

  test.each([
    ["tolerant-ping", ["200", "200", "429 rate_limited"]],
    ["ping", ["503 rate_limit_unavailable"]],
  ])(
    "a nested %s is charged once with its caller, or refused if it does not allow",
    async (nested, expected) => {
      const admin = newAdmin();
      const send = () =>
        outageStack.http.query(`limited:query:tolerant-calls-${nested}`, {}, admin);
      expect(await outcomes(expected.length, send)).toEqual(expected);
    },
  );

  test("a caller over its own limit does not use up the bucket it shares", async () => {
    const admin = newAdmin();
    const send = (user: SessionUser) => () =>
      outageStack.http.query("limited:query:tolerant-shared", {}, user);
    expect(await outcomes(5, send(admin))).toEqual([
      "200",
      "200",
      ...Array(3).fill("429 rate_limited"),
    ]);
    expect(await outcomes(2, send(colleagueOf(admin, ["Admin"])))).toEqual(["200", "200"]);
  });
});

test.each(["writeHandler", "streamHandler"] as const)(
  'boot rejects whenUnavailable: "allow" on a %s',
  (register) => {
    const feature = defineFeature("tolerant", (r) => {
      const definition = { name: "run", schema: z.object({}), access, rateLimit: tolerant };
      if (register === "writeHandler") r.writeHandler({ ...definition, handler: accept });
      else r.streamHandler({ ...definition, handler: async function* () {} });
    });
    expect(() => validateBoot([feature])).toThrow("only query handlers");
  },
);
