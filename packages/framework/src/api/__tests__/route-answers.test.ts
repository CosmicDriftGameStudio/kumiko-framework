// The small building blocks around a route's answer: status, rejection, readiness and version.

import { describe, expect, test } from "bun:test";
import { createBarrier } from "@cosmicdrift/kumiko-testing/helpers";
import { Hono } from "hono";
import { toContentfulStatus } from "../contentful-status.ts";
import { ExtraRouteRejection } from "../extra-route.ts";
import { createReadinessProbe, type ReadinessCheck } from "../readiness.ts";
import { registerVersionRoute } from "../route-registrars.ts";

describe("toContentfulStatus", () => {
  test.each<[string, number, number]>([
    ["409 can carry a body", 409, 409],
    ["503 can carry a body", 503, 503],
    ["204 has no body", 204, 500],
    ["99 is out of range", 99, 500],
  ])("%s", (_case, status, contentful) => {
    expect<number>(toContentfulStatus(status)).toBe(contentful);
  });
});

// retryAfterSeconds only makes sense with 503 and must render as Retry-After delta-seconds.
describe("ExtraRouteRejection retryAfterSeconds", () => {
  const reject = (status: 404 | 503, retryAfterSeconds: number) =>
    new ExtraRouteRejection(status, { error: "x" }, undefined, { retryAfterSeconds });

  test.each<[string, 404 | 503, number]>([
    ["with another status than 503", 404, 30],
    ["negative", 503, -1],
    ["not an integer", 503, 1.5],
    ["beyond the safe-integer range", 503, 1e21],
  ])("%s throws RangeError", (_case, status, seconds) => {
    expect(() => reject(status, seconds)).toThrow(RangeError);
  });

  test("0 with 503 is accepted, and without the option it stays undefined", () => {
    expect(reject(503, 0).retryAfterSeconds).toBe(0);
    expect(new ExtraRouteRejection(503, { error: "x" }).retryAfterSeconds).toBeUndefined();
  });
});

describe("createReadinessProbe", () => {
  const db: ReadinessCheck = { name: "db", run: async () => {} };
  const down: ReadinessCheck = {
    name: "redis",
    run: async () => {
      throw new Error("ECONNREFUSED");
    },
  };
  const hung: ReadinessCheck = { name: "slow", run: () => new Promise(() => {}) };
  const failed = (name: string, error: RegExp) =>
    expect.objectContaining({ name, ok: false, error: expect.stringMatching(error) });
  const passed = expect.objectContaining({ name: "db", ok: true });

  test.each<[string, ReadinessCheck[], boolean, unknown[]]>([
    ["all checks pass", [db, db], true, [passed, passed]],
    [
      "one failing check drags the probe down",
      [db, down],
      false,
      [passed, failed("redis", /ECONNREFUSED/)],
    ],
    ["a hung check fails at its timeout", [hung, db], false, [failed("slow", /timeout/i), passed]],
    ["no checks", [], true, []],
  ])("%s", async (_case, checks, ok, results) => {
    const probe = createReadinessProbe(checks, { timeoutMs: 50 });

    expect(await probe()).toMatchObject({ ok, checks: results });
  });

  // Each check waits for the others, so one after another they would run into the timeout.
  test("checks run in parallel", async () => {
    const allStarted = createBarrier({ expected: 3 });
    const waiting = { name: "waiting", run: () => allStarted.arrive() };

    expect((await createReadinessProbe([waiting, waiting, waiting])()).ok).toBe(true);
  });
});

test("GET /version exposes only version and buildTime", async () => {
  const app = new Hono();
  registerVersionRoute(app);

  const res = await app.request("/version");

  expect(res.status).toBe(200);
  const body: Record<string, unknown> = await res.json();
  expect(Object.keys(body).sort()).toEqual(["buildTime", "version"]);
});
