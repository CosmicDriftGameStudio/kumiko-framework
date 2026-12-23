// Limits that count per route, address, verified caller or handler, over real HTTP. A server gets
// its rate-limit store only when something declares a limit, so the two kinds of routes run on
// stacks of their own where nothing else declares one.

import { beforeEach, describe, expect, test } from "bun:test";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature, SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { RateLimitError, UnprocessableError, writeFailure } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createInMemoryLoginRateLimiter } from "../auth-routes.ts";
import { signatureRoute } from "../extra-route.ts";
import {
  answerOf,
  dispatch,
  inTurn,
  newClientIp,
  probeQueryHandler,
  processLogOfEachTest,
  RATE_LIMITED,
  refusalOf,
  send,
} from "./api-stage.ts";

const { admin } = TestUsers;
const ONE_PER_MINUTE = { limit: 1, windowSeconds: 60 };
const TWO_PER_MINUTE = { limit: 2, windowSeconds: 60 };
const TWO_PER_ROUTE = { per: "ip+handler", ...TWO_PER_MINUTE } as const;

let handlerRuns = 0;
let verifyRuns = 0;
beforeEach(() => {
  handlerRuns = 0;
  verifyRuns = 0;
});
const countedHandler = () => {
  handlerRuns += 1;
  return new Response("ok");
};

const publicRoutes = [
  { path: "/limited", rateLimit: TWO_PER_ROUTE },
  { path: "/limited-too", rateLimit: TWO_PER_ROUTE },
  { path: "/unlimited" },
].map((route) => ({ ...route, method: "GET" as const, handler: countedHandler }));

const extraRouteStack = setupTestStackForSuite(() => ({
  features: [],
  trustedProxyHops: 1,
  extraRoutes: [
    ...publicRoutes.map((route) => ({ ...route, entry: "anonymous" as const })),
    signatureRoute({
      method: "POST",
      path: "/hooks/limited",
      entry: "signature",
      rateLimit: { per: "ip", ...ONE_PER_MINUTE },
      verify: async () => {
        verifyRuns += 1;
      },
      handler: countedHandler,
    }),
    signatureRoute({
      method: "POST",
      path: "/hooks/per-app",
      entry: "signature",
      verify: async (request) => request.headers["x-app-id"] ?? "none",
      verifiedRateLimit: {
        ...ONE_PER_MINUTE,
        key: (appId) => appId,
        rejectionBody: ({ retryAfterSeconds }) => ({
          type: "error",
          error: { type: "rate_limit_error", retryAfterSeconds },
        }),
      },
      handler: countedHandler,
    }),
    signatureRoute({
      method: "POST",
      path: "/hooks/default-answer",
      entry: "signature",
      verify: async () => "app",
      verifiedRateLimit: { ...ONE_PER_MINUTE, key: (appId) => appId },
      handler: countedHandler,
    }),
  ],
}));

const httpRouteStack = setupTestStackForSuite(() => ({
  trustedProxyHops: 1,
  features: [
    defineFeature("limited-routes", (r) => {
      for (const route of publicRoutes) r.httpRoute({ ...route, anonymous: true });
    }),
  ],
}));

describe.each([
  ["extraRoutes", extraRouteStack],
  ["r.httpRoute", httpRouteStack],
])("%s: rateLimit of a route", (_name, stack) => {
  const get = (path: string, forwardedFor: string) => send(stack, `GET ${path}`, { forwardedFor });

  test("the call over the limit is refused and never reaches the handler", async () => {
    const ip = newClientIp();
    const answers = await inTurn(3, () => get("/limited", ip));
    expect(answers).toEqual(["200", "200", RATE_LIMITED]);
    expect(handlerRuns).toBe(2);
  });

  test("another route and another address keep their own count", async () => {
    const ip = newClientIp();
    const answers = await inTurn(3, () => get("/limited", ip));
    expect(answers).toEqual(["200", "200", RATE_LIMITED]);
    expect((await get("/limited-too", ip)).status).toBe(200);
    expect((await get("/limited", newClientIp())).status).toBe(200);
  });

  test("a route without rateLimit is never refused", async () => {
    const ip = newClientIp();
    expect(await inTurn(5, () => get("/unlimited", ip))).toEqual(Array<string>(5).fill("200"));
  });
});

test("r.httpRoute refuses a limit of zero when the feature is defined", () => {
  const define = () =>
    defineFeature("limited-to-none", (r) =>
      r.httpRoute({
        method: "GET",
        path: "/bad",
        anonymous: true,
        rateLimit: { per: "ip", limit: 0, windowSeconds: 60 },
        handler: countedHandler,
      }),
    );
  expect(define).toThrow(/positive integer limit and windowSeconds/);
});

describe("extraRoutes: limits of a signature route", () => {
  const forwardedFor = newClientIp();
  const post = (path: string, appId = "app") =>
    send(extraRouteStack, `POST ${path}`, { forwardedFor, headers: { "x-app-id": appId } });

  test("rateLimit counts before verify() runs", async () => {
    expect(await inTurn(2, () => post("/hooks/limited"))).toEqual(["200", RATE_LIMITED]);
    expect(verifyRuns).toBe(1);
  });

  test("verifiedRateLimit counts per verified caller, answers with the route's body", async () => {
    expect((await post("/hooks/per-app", "app-a")).status).toBe(200);
    const refused = await post("/hooks/per-app", "app-a");
    expect(refused.status).toBe(429);
    const retryAfterSeconds = Number(refused.headers.get("retry-after"));
    expect(retryAfterSeconds).toBeGreaterThan(0);
    expect(await refused.json()).toEqual({
      type: "error",
      error: { type: "rate_limit_error", retryAfterSeconds },
    });
    expect((await post("/hooks/per-app", "app-b")).status).toBe(200);
    expect(handlerRuns).toBe(2);
  });

  test("without an own body the framework's refusal is the answer", async () => {
    expect(await inTurn(2, () => post("/hooks/default-answer"))).toEqual(["200", RATE_LIMITED]);
  });
});

const throwRateLimited = () => {
  throw new RateLimitError({
    ...ONE_PER_MINUTE,
    bucket: "probe",
    remaining: 0,
    retryAfterSeconds: 42,
    resetAt: "2030-01-01T00:00:00.000Z",
  });
};

const limitedHandlers = defineFeature("limited", (r) => {
  r.queryHandler({
    ...probeQueryHandler("ping", ["anonymous"]),
    rateLimit: { per: "ip", ...TWO_PER_MINUTE },
  });
  r.httpRoute({
    method: "GET",
    path: "/http-route",
    anonymous: true,
    handler: (_c, deps) =>
      answerOf(() => deps.systemQuery("limited:query:ping", {}, SYSTEM_TENANT_ID)),
  });
  r.queryHandler(probeQueryHandler("refuse", ["Admin"], throwRateLimited));
  r.writeHandler(
    probeWriteHandler("refuse", z.object({}), async () => throwRateLimited(), ["Admin"]),
  );
});
const handlerLimits: TestStackOptions = {
  features: [limitedHandlers],
  extraRoutes: [
    {
      method: "GET",
      path: "/extra-route",
      entry: "anonymous",
      handler: (_c, deps) =>
        answerOf(() => deps.systemQuery("limited:query:ping", {}, SYSTEM_TENANT_ID)),
    },
  ],
};

const behindProxy = setupTestStackForSuite(() => ({ ...handlerLimits, trustedProxyHops: 1 }));
const withoutProxy = setupTestStackForSuite(() => handlerLimits);

describe("a handler's limit per address, reached through systemQuery of a route", () => {
  const log = processLogOfEachTest();
  const PING_REFUSED = "429 rate_limited";

  test.each(["/http-route", "/extra-route"])("%s: counts per caller address", async (path) => {
    const ip = newClientIp();
    const answers = await inTurn(3, () => send(behindProxy, `GET ${path}`, { forwardedFor: ip }));
    expect(answers).toEqual(["200", "200", PING_REFUSED]);
    const other = await send(behindProxy, `GET ${path}`, { forwardedFor: newClientIp() });
    expect(other.status).toBe(200);
  });

  // Only the entry the trusted proxy appended counts, whatever the client claims before it.
  test("changing the part of X-Forwarded-For the client controls gains nothing", async () => {
    const ip = newClientIp();
    const claim = (index: number) => ({ forwardedFor: `claimed-by-client-${index}, ${ip}` });
    const answers = await inTurn(3, (index) => send(behindProxy, "GET /http-route", claim(index)));
    expect(answers).toEqual(["200", "200", PING_REFUSED]);
  });

  test("callers without a known address share one count instead of going unlimited", async () => {
    const answers = await inTurn(3, () => send(withoutProxy, "GET /http-route"));
    expect(answers).toEqual(["200", "200", PING_REFUSED]);
  });

  test("an ignored X-Forwarded-For is warned about once, not per request", async () => {
    await inTurn(2, () => send(withoutProxy, "GET /http-route", { forwardedFor: newClientIp() }));
    expect(log.linesSaying("trustedProxyHops is 0")).toHaveLength(1);
  });

  test.each([
    ["write", "limited:write:refuse"],
    ["query", "limited:query:refuse"],
  ] as const)("/api/%s passes on when a refusing handler says to retry", async (entry, type) => {
    const refused = await dispatch(behindProxy, entry, type, {}, { as: admin });
    expect(refused.headers.get("retry-after")).toBe("42");
    expect(await refusalOf(refused)).toBe(RATE_LIMITED);
  });
});

describe("the global limit on a route with anonymous: false outside /api", () => {
  const stack = setupTestStackForSuite(() => ({
    trustedProxyHops: 1,
    rateLimit: { global: TWO_PER_MINUTE },
    features: [
      defineFeature("private-route", (r) =>
        r.httpRoute({ method: "GET", path: "/private", anonymous: false, handler: countedHandler }),
      ),
    ],
  }));

  test("counts before the session is checked", async () => {
    const forwardedFor = newClientIp();
    const missingToken = "401 missing_token auth.errors.missingToken";
    const answers = await inTurn(3, () => send(stack, "GET /private", { forwardedFor }));
    expect(answers).toEqual([missingToken, missingToken, RATE_LIMITED]);
    expect(handlerRuns).toBe(0);
  });
});

// Every exchange takes a slot before it runs and a success gives its own back: people behind one
// address must not lock each other out, while failures stay capped.
describe("POST /api/auth/session-exchange", () => {
  const LIMIT = 10;
  const FAILED = "422 unprocessable errors.unprocessable (invalid_credentials)";
  const REFUSED = "429 rate_limited";
  const session = { kind: "auth-session", session: admin };

  const stack = setupTestStackForSuite(() => ({
    trustedProxyHops: 1,
    features: [
      defineFeature("exchange", (r) =>
        r.writeHandler({
          name: "exchange",
          schema: z.object({ ok: z.boolean() }),
          access: { roles: ["anonymous"] },
          rateLimit: { per: "ip", limit: 10_000, windowSeconds: 60 },
          handler: async (event) => {
            handlerRuns += 1;
            return event.payload.ok
              ? { isSuccess: true, data: session }
              : writeFailure(new UnprocessableError("invalid_credentials"));
          },
        }),
      ),
    ],
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      sessionExchangeHandlers: { probe: "exchange:write:exchange" },
      sessionExchangeRateLimit: createInMemoryLoginRateLimiter(LIMIT, 60_000),
    },
  }));

  const exchange = (forwardedFor: string, ok: boolean) =>
    send(stack, "POST /api/auth/session-exchange", {
      forwardedFor,
      body: { method: "probe", payload: { ok } },
    });
  const failures = (times: number) => Array<string>(times).fill(FAILED);

  test("successes never use the limit up", async () => {
    const ip = newClientIp();
    const answers = await inTurn(LIMIT + 5, () => exchange(ip, true));
    expect(answers).toEqual(Array<string>(LIMIT + 5).fill("200"));
  });

  test("after too many failures even a valid exchange is refused before it runs", async () => {
    const ip = newClientIp();
    expect(await inTurn(LIMIT, () => exchange(ip, false))).toEqual(failures(LIMIT));
    expect(await refusalOf(await exchange(ip, true))).toBe(REFUSED);
    expect(handlerRuns).toBe(LIMIT);
  });

  test("of parallel failures no more than the limit reach the handler", async () => {
    const ip = newClientIp();
    const burst = Array.from({ length: LIMIT * 2 }, async () =>
      refusalOf(await exchange(ip, false)),
    );
    const refused = (await Promise.all(burst)).filter((answer) => answer === REFUSED);
    expect(handlerRuns).toBeLessThanOrEqual(LIMIT);
    expect(refused.length).toBeGreaterThanOrEqual(LIMIT);
  });

  test("a success gives back only its own slot", async () => {
    const ip = newClientIp();
    expect(await inTurn(LIMIT - 1, () => exchange(ip, false))).toEqual(failures(LIMIT - 1));
    expect(await inTurn(5, () => exchange(ip, true))).toEqual(Array<string>(5).fill("200"));
    expect(await inTurn(2, () => exchange(ip, false))).toEqual([FAILED, REFUSED]);
  });

  test("addresses of one IPv6 /64 share the limit, another network does not", async () => {
    const inSubnet = (index: number) => `2001:db8:30:1::${(index + 1).toString(16)}`;
    const answers = await inTurn(LIMIT + 1, (index) => exchange(inSubnet(index), false));
    expect(answers).toEqual([...failures(LIMIT), REFUSED]);
    expect(await refusalOf(await exchange("2001:db8:30:2::1", false))).toBe(FAILED);
  });
});
