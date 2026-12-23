import { describe, expect, test } from "bun:test";
import { type Context, Hono } from "hono";
import { requestContext } from "../request-context.ts";
import { requestIdMiddleware } from "../request-id-middleware.ts";

type Options = Parameters<typeof requestIdMiddleware>[0];

function probeApp(handler: (c: Context) => Response | Promise<Response>, options?: Options) {
  const app = new Hono();
  app.use("/probe", requestIdMiddleware(options));
  app.get("/probe", handler);
  return app;
}

// A real Request (not string + RequestInit) so headers and AbortSignal flow as in production.
const probeRequest = (init: RequestInit) => new Request("http://test.local/probe", init);

async function seenContext(init: RequestInit, options?: Options) {
  let seen: ReturnType<typeof requestContext.get>;
  const app = probeApp((c) => {
    seen = requestContext.get();
    return c.text("ok");
  }, options);
  const res = await app.request(probeRequest(init));
  expect(res.status).toBe(200);
  return seen;
}

describe("requestIdMiddleware — signal propagation", () => {
  test("AbortSignal from c.req.raw lands in requestContext.signal", async () => {
    const ctx = await seenContext({ signal: new AbortController().signal });

    expect(ctx?.requestId).toBeDefined();
    expect(ctx?.signal).toBeInstanceOf(AbortSignal);
    expect(ctx?.signal?.aborted).toBe(false);
  });

  // abort() fires while the handler is still awaiting, which proves real propagation and
  // not just "the field exists".
  test("abort during handler execution flips ctx.signal.aborted to true", async () => {
    let captured: AbortSignal | undefined;
    const app = probeApp(async (c) => {
      captured = requestContext.get()?.signal;
      await new Promise((resolve) => setTimeout(resolve, 60));
      return c.text("ok");
    });

    const controller = new AbortController();
    const fetchPromise = app.request(probeRequest({ signal: controller.signal }));
    setTimeout(() => controller.abort(), 20);

    try {
      await fetchPromise;
    } catch {
      // node may surface the abort as a thrown AbortError on the outer
      // promise; we only care about the handler's view via captured.
    }

    expect(captured).toBeDefined();
    expect(captured?.aborted).toBe(true);
  });
});

describe("requestIdMiddleware — ip + userAgent capture (603/2)", () => {
  // With no trusted proxy, x-forwarded-for (spoofable) is ignored and the socket address is
  // used, which is "unknown" because app.request() has none. With one hop, the last entry
  // (appended by the trusted proxy) wins.
  test.each([
    ["default (trustedProxyHops=0): ignores x-forwarded-for", undefined, "unknown"],
    ["trustedProxyHops=1: takes the last x-forwarded-for entry", 1, "10.0.0.1"],
  ])("%s", async (_case, trustedProxyHops, ip) => {
    const headers = {
      "x-forwarded-for": "203.0.113.7, 10.0.0.1",
      "user-agent": "Mozilla/5.0 (probe-test)",
    };
    const options = trustedProxyHops === undefined ? undefined : { trustedProxyHops };

    const ctx = await seenContext({ headers }, options);

    expect(ctx?.ip).toBe(ip);
    expect(ctx?.userAgent).toBe("Mozilla/5.0 (probe-test)");
  });

  test("no User-Agent header → userAgent stays undefined, not an empty string", async () => {
    const ctx = await seenContext({ headers: {} });

    expect(ctx?.userAgent).toBeUndefined();
  });
});

describe("requestIdMiddleware — client-supplied id sanitization (input-validation)", () => {
  test("oversized X-Request-ID is rejected, a fresh id is generated instead", async () => {
    const junk = "x".repeat(5000);

    const ctx = await seenContext({ headers: { "X-Request-ID": junk } });

    expect(ctx?.requestId).toBeDefined();
    expect(ctx?.requestId).not.toBe(junk);
    expect(ctx?.requestId?.length).toBeLessThan(128);
  });

  test("disallowed-character X-Correlation-ID falls back to the (sanitized) requestId", async () => {
    const headers = { "X-Request-ID": "req-1", "X-Correlation-ID": "corr injected; drop table" };

    const ctx = await seenContext({ headers });

    expect(ctx?.requestId).toBe("req-1");
    expect(ctx?.correlationId).toBe("req-1");
  });

  test("a well-formed client id is preserved", async () => {
    const ctx = await seenContext({ headers: { "X-Request-ID": "trace-abc123.def" } });

    expect(ctx?.requestId).toBe("trace-abc123.def");
  });
});
