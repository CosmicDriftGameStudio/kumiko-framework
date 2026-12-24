import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import * as apiBarrel from "../index.ts";
import { requestContext } from "../request-context.ts";
import { requestIdMiddleware } from "../request-id-middleware.ts";

type RequestContextData = NonNullable<ReturnType<typeof requestContext.get>>;

/** The request context a handler sees; `during` runs while that handler is still working. */
async function seenContext(
  init: RequestInit,
  options?: Parameters<typeof requestIdMiddleware>[0],
  during: () => void = () => {},
): Promise<RequestContextData> {
  const seen: RequestContextData[] = [];
  const app = new Hono();
  app.use("/probe", requestIdMiddleware(options));
  app.get("/probe", (c) => {
    const current = requestContext.get();
    if (current) seen.push(current);
    during();
    return c.text("ok");
  });
  // A real Request (not string + RequestInit) so headers and signal flow as in production.
  const res = await app.request(new Request("http://test.local/probe", init));
  expect(res.status).toBe(200);
  const [context] = seen;
  if (!context) throw new Error("the handler ran without a request context");
  return context;
}

describe("signal", () => {
  test("the request's signal lands in the context and is not aborted", async () => {
    const context = await seenContext({ signal: new AbortController().signal });

    expect(context.requestId).toBeDefined();
    expect(context.signal).toBeInstanceOf(AbortSignal);
    expect(context.signal?.aborted).toBe(false);
  });

  test("an abort while the handler runs reaches the context's signal", async () => {
    const client = new AbortController();
    const context = await seenContext({ signal: client.signal }, undefined, () => client.abort());

    expect(context.signal?.aborted).toBe(true);
  });
});

describe("ip and userAgent", () => {
  // With no trusted proxy, x-forwarded-for (spoofable) is ignored and the socket address is
  // used, which is "unknown" because app.request() has none. With one hop, the last entry
  // (appended by the trusted proxy) wins.
  test.each([
    ["no trusted proxy (default): ignores x-forwarded-for", undefined, "unknown"],
    ["trustedProxyHops=1: the last x-forwarded-for entry", { trustedProxyHops: 1 }, "10.0.0.1"],
  ])("%s", async (_case, options, ip) => {
    const userAgent = "Mozilla/5.0 (probe-test)";
    const headers = { "x-forwarded-for": "203.0.113.7, 10.0.0.1", "user-agent": userAgent };

    expect(await seenContext({ headers }, options)).toMatchObject({ ip, userAgent });
  });

  test("without a User-Agent header, userAgent is undefined, not an empty string", async () => {
    expect((await seenContext({ headers: {} })).userAgent).toBeUndefined();
  });
});

describe("client-supplied ids", () => {
  const FRESH = expect.stringMatching(/^[\w-]{1,127}$/);

  test.each<[string, Record<string, string>, object]>([
    [
      "a well-formed id is preserved",
      { "X-Request-ID": "trace-abc123.def" },
      { requestId: "trace-abc123.def" },
    ],
    [
      "an oversized id is replaced by a fresh one",
      { "X-Request-ID": "x".repeat(5000) },
      { requestId: FRESH },
    ],
    [
      "a correlation id with disallowed characters falls back to the request id",
      { "X-Request-ID": "req-1", "X-Correlation-ID": "corr injected; drop table" },
      { requestId: "req-1", correlationId: "req-1" },
    ],
  ])("%s", async (_case, headers, ids) => {
    expect(await seenContext({ headers })).toMatchObject(ids);
  });
});

test("the /api barrel exposes the request context for reading only", () => {
  expect(apiBarrel).not.toHaveProperty("runAsAgentToolCallEntry");
  expect(apiBarrel).not.toHaveProperty("run");
  expect(apiBarrel.requestContext.get).toBeFunction();
  expect(apiBarrel.requestContext).not.toHaveProperty("run");
});
