import { describe, expect, test } from "bun:test";
import { createClientErrorRoute } from "../client-error-route.ts";
import { createClientIpResolver } from "../client-ip.ts";

type Resolver = Parameters<typeof createClientErrorRoute>[0]["resolver"];

/** Reports a client error from this IP and answers with the status. */
function reporter(now: () => number, resolver?: Resolver) {
  const app = createClientErrorRoute({
    resolver,
    clientIpResolver: createClientIpResolver(1, "client-error-route.test"),
    identifySession: async () => {},
    now,
  });
  return (ip: string) =>
    app.request("/client-errors", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({
        errorId: "00000000-0000-4000-8000-0000000000e1",
        kind: "render",
        message: "boom",
      }),
    });
}

const unreachable = async (): Promise<never> => {
  throw new Error("redis unreachable");
};
const failingResolver = {
  check: unreachable,
  enforce: unreachable,
  enforceAll: unreachable,
  peek: unreachable,
};

describe("client error route", () => {
  test.each([
    ["without a shared limiter", undefined],
    ["with a shared limiter that throws", failingResolver],
  ])("%s: 10 reports per minute and IP, then again after the window", async (_case, resolver) => {
    let nowMs = 1_000_000;
    const report = reporter(() => nowMs, resolver);

    for (let i = 0; i < 10; i++) expect((await report("10.0.0.1")).status).toBe(204);
    const blocked = await report("10.0.0.1");

    expect(blocked.status).toBe(429);
    expect(await blocked.text()).toContain("rate_limit");
    expect((await report("10.0.0.2")).status).toBe(204);

    nowMs += 60_000;
    expect((await report("10.0.0.1")).status).toBe(204);
  });

  test("a flood of fresh IPs does not reset the window of an actively limited IP", async () => {
    const report = reporter(() => 1_000_000);

    for (let i = 0; i < 10; i++) await report("10.0.0.1");
    expect((await report("10.0.0.1")).status).toBe(429);

    for (let round = 0; round < 41; round++) {
      await report("10.0.0.1");
      for (let host = 0; host < 250; host++) await report(`172.16.${round}.${host}`);
    }

    expect((await report("10.0.0.1")).status).toBe(429);
  });
});
