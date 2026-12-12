// Unit tests for the single client-IP resolver shared by requestIdMiddleware,
// rate-limit/middleware.ts (L1/L2) and auth-routes.ts.
// No Hono/HTTP plumbing here — see request-id-middleware.test.ts,
// auth-routes-trusted-proxy.test.ts and rate-limit/__tests__/
// middleware.integration.test.ts for the end-to-end behavior.

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  consoleCallsFromNamespace,
  consoleCallsMentioning,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  assertValidTrustedProxyHops,
  type ClientIpHeaderSource,
  createClientIpResolver,
  extractSocketAddress,
  parseTrustedProxyHopsEnv,
  rateLimitKeyOfClientIp,
  UNKNOWN_CLIENT_IP,
} from "../client-ip.ts";

describe("extractSocketAddress", () => {
  test("accepts the bare string shape", () => {
    expect(extractSocketAddress("10.0.0.1")).toBe("10.0.0.1");
  });

  test("accepts the object shape used by WebSocket-upgrade requests", () => {
    expect(extractSocketAddress({ socketAddress: "10.0.0.2", server: {} })).toBe("10.0.0.2");
  });

  test("returns undefined for empty, missing or wrongly typed values", () => {
    expect(extractSocketAddress("")).toBeUndefined();
    expect(extractSocketAddress({ socketAddress: "" })).toBeUndefined();
    expect(extractSocketAddress({ socketAddress: 42 })).toBeUndefined();
    expect(extractSocketAddress({})).toBeUndefined();
    expect(extractSocketAddress(undefined)).toBeUndefined();
    expect(extractSocketAddress(null)).toBeUndefined();
  });
});

function sourceOf(headers: Record<string, string>, socketAddress?: string): ClientIpHeaderSource {
  return {
    header: (name) => headers[name],
    ...(socketAddress !== undefined ? { socketAddress } : {}),
  };
}

describe("createClientIpResolver", () => {
  describe("hops = 0 (default): trust no proxy header", () => {
    test("ignores x-forwarded-for and falls back to the socket address", () => {
      const resolver = createClientIpResolver(0);
      const ip = resolver.resolve(sourceOf({ "x-forwarded-for": "203.0.113.7" }, "10.1.1.1"));
      expect(ip).toBe("10.1.1.1");
    });

    test("falls back to 'unknown' when there's no socket address either", () => {
      const resolver = createClientIpResolver(0);
      expect(resolver.resolve(sourceOf({ "x-forwarded-for": "203.0.113.7" }))).toBe("unknown");
    });

    test("ignores x-real-ip too — hops=0 trusts nothing but the socket", () => {
      const resolver = createClientIpResolver(0);
      expect(resolver.resolve(sourceOf({ "x-real-ip": "203.0.113.7" }, "10.1.1.1"))).toBe(
        "10.1.1.1",
      );
    });

    describe("warns exactly once per resolver instance when XFF arrives", () => {
      let warnSpy: ReturnType<typeof spyOn>;

      afterEach(() => {
        warnSpy?.mockRestore();
      });

      test("logs a single console.warn across repeated requests with XFF", () => {
        warnSpy = spyOn(console, "warn").mockImplementation(() => {});
        const resolver = createClientIpResolver(0);
        resolver.resolve(sourceOf({ "x-forwarded-for": "203.0.113.7" }));
        resolver.resolve(sourceOf({ "x-forwarded-for": "203.0.113.8" }));
        resolver.resolve(sourceOf({ "x-forwarded-for": "203.0.113.9" }));
        expect(consoleCallsMentioning(warnSpy, "received X-Forwarded-For")).toHaveLength(1);
      });

      test("a fresh resolver instance warns again — the flag isn't a module singleton", () => {
        warnSpy = spyOn(console, "warn").mockImplementation(() => {});
        createClientIpResolver(0).resolve(sourceOf({ "x-forwarded-for": "203.0.113.7" }));
        createClientIpResolver(0).resolve(sourceOf({ "x-forwarded-for": "203.0.113.7" }));
        expect(consoleCallsMentioning(warnSpy, "received X-Forwarded-For")).toHaveLength(2);
      });

      test("no warning when XFF is absent or blank", () => {
        warnSpy = spyOn(console, "warn").mockImplementation(() => {});
        const resolver = createClientIpResolver(0);
        resolver.resolve(sourceOf({}));
        resolver.resolve(sourceOf({ "x-forwarded-for": "   " }));
        expect(consoleCallsFromNamespace(warnSpy, "kumiko")).toHaveLength(0);
      });
    });
  });

  describe("hops = 1: last XFF entry is the real client", () => {
    test("picks the last entry, ignoring a spoofed leading entry", () => {
      const resolver = createClientIpResolver(1);
      const ip = resolver.resolve(sourceOf({ "x-forwarded-for": "attacker-claim, 9.9.9.9" }));
      expect(ip).toBe("9.9.9.9");
    });

    test("a different spoofed leading entry doesn't change the resolved IP", () => {
      const resolver = createClientIpResolver(1);
      const first = resolver.resolve(sourceOf({ "x-forwarded-for": "1.2.3.4, 9.9.9.9" }));
      const second = resolver.resolve(sourceOf({ "x-forwarded-for": "5.6.7.8, 9.9.9.9" }));
      expect(first).toBe("9.9.9.9");
      expect(second).toBe("9.9.9.9");
    });

    test("a single-entry chain resolves to that entry directly", () => {
      const resolver = createClientIpResolver(1);
      expect(resolver.resolve(sourceOf({ "x-forwarded-for": "9.9.9.9" }))).toBe("9.9.9.9");
    });

    test("no XFF: ignores x-real-ip and uses the socket address", () => {
      const resolver = createClientIpResolver(1);
      expect(resolver.resolve(sourceOf({ "x-real-ip": "203.0.113.10" }, "10.2.2.2"))).toBe(
        "10.2.2.2",
      );
    });

    test("no XFF, x-real-ip only, no socket address: 'unknown'", () => {
      const resolver = createClientIpResolver(1);
      expect(resolver.resolve(sourceOf({ "x-real-ip": "203.0.113.10" }))).toBe("unknown");
    });

    test("no XFF: falls back to the socket address", () => {
      const resolver = createClientIpResolver(1);
      expect(resolver.resolve(sourceOf({}, "10.2.2.2"))).toBe("10.2.2.2");
    });

    test("no XFF, no socket address: falls back to 'unknown', never skips", () => {
      const resolver = createClientIpResolver(1);
      expect(resolver.resolve(sourceOf({}))).toBe("unknown");
    });

    test("empty/whitespace-only XFF is treated as absent, not as a blank entry", () => {
      const resolver = createClientIpResolver(1);
      expect(resolver.resolve(sourceOf({ "x-forwarded-for": "   " }, "10.3.3.3"))).toBe("10.3.3.3");
    });
  });

  describe("hops = 2: chain shorter than configured hops falls back", () => {
    test("a single-entry chain (shorter than 2 hops) falls back to the socket address, not x-real-ip", () => {
      const resolver = createClientIpResolver(2);
      expect(
        resolver.resolve(
          sourceOf({ "x-forwarded-for": "9.9.9.9", "x-real-ip": "203.0.113.11" }, "10.4.4.4"),
        ),
      ).toBe("10.4.4.4");
    });

    test("a two-entry chain resolves to the leftmost (first) trusted-hop entry", () => {
      const resolver = createClientIpResolver(2);
      expect(resolver.resolve(sourceOf({ "x-forwarded-for": "6.6.6.6, 7.7.7.7" }))).toBe("6.6.6.6");
    });
  });

  test("assertValidTrustedProxyHops rejects negative and non-integer values", () => {
    expect(() => assertValidTrustedProxyHops(-1, "test")).toThrow(/non-negative integer/);
    expect(() => assertValidTrustedProxyHops(1.5, "test")).toThrow(/non-negative integer/);
    expect(() => assertValidTrustedProxyHops(0, "test")).not.toThrow();
    expect(() => assertValidTrustedProxyHops(undefined, "test")).not.toThrow();
  });

  test("createClientIpResolver fails loud on an invalid trustedProxyHops instead of silently degrading", () => {
    expect(() => createClientIpResolver(-1, "test")).toThrow(/non-negative integer/);
  });
});

describe("parseTrustedProxyHopsEnv", () => {
  test("undefined -> undefined (no env set)", () => {
    expect(parseTrustedProxyHopsEnv(undefined, "test")).toBeUndefined();
  });

  test("empty string -> undefined (same as unset)", () => {
    expect(parseTrustedProxyHopsEnv("", "test")).toBeUndefined();
  });

  test("valid digits-only string -> parsed integer", () => {
    expect(parseTrustedProxyHopsEnv("1", "test")).toBe(1);
    expect(parseTrustedProxyHopsEnv("0", "test")).toBe(0);
    expect(parseTrustedProxyHopsEnv("42", "test")).toBe(42);
  });

  test("hex/exponent/negative notation throws instead of silently coercing", () => {
    expect(() => parseTrustedProxyHopsEnv("0x10", "test")).toThrow(/non-negative integer/);
    expect(() => parseTrustedProxyHopsEnv("1e3", "test")).toThrow(/non-negative integer/);
    expect(() => parseTrustedProxyHopsEnv("-1", "test")).toThrow(/non-negative integer/);
  });

  test("error message carries the context prefix and the raw value", () => {
    expect(() => parseTrustedProxyHopsEnv("x", "runProdApp")).toThrow(
      'runProdApp: KUMIKO_TRUSTED_PROXY_HOPS must be a non-negative integer, got "x".',
    );
  });
});

describe("rateLimitKeyOfClientIp", () => {
  test("addresses in the same /64 share a key, another /64 differs", () => {
    expect(rateLimitKeyOfClientIp("2001:db8:1:2::1")).toBe(
      rateLimitKeyOfClientIp("2001:db8:1:2:ffff:ffff:ffff:ffff"),
    );
    expect(rateLimitKeyOfClientIp("2001:db8:1:2::1")).not.toBe(
      rateLimitKeyOfClientIp("2001:db8:1:3::1"),
    );
  });

  test("compact and fully written forms of an address agree", () => {
    expect(rateLimitKeyOfClientIp("2001:db8::1")).toBe(
      rateLimitKeyOfClientIp("2001:0DB8:0000:0000:0000:0000:0000:0001"),
    );
    expect(rateLimitKeyOfClientIp("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
  });

  test("an IPv4-mapped address becomes the plain IPv4 in dotted and hex form", () => {
    expect(rateLimitKeyOfClientIp("::ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(rateLimitKeyOfClientIp("::ffff:102:304")).toBe("1.2.3.4");
  });

  test("IPv4 and non-IP values stay unchanged", () => {
    expect(rateLimitKeyOfClientIp("203.0.113.9")).toBe("203.0.113.9");
    expect(rateLimitKeyOfClientIp(UNKNOWN_CLIENT_IP)).toBe(UNKNOWN_CLIENT_IP);
  });

  test("a zone id is dropped before taking the prefix", () => {
    expect(rateLimitKeyOfClientIp("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  test("loopback and the unspecified address map to the all-zero prefix", () => {
    expect(rateLimitKeyOfClientIp("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitKeyOfClientIp("::")).toBe("0:0:0:0::/64");
  });
});
