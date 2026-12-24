// The client-IP resolver shared by requestIdMiddleware, the rate limits and the auth routes.
// End to end: request-id-middleware.test.ts, auth-routes-mfa.test.ts and
// rate-limit/__tests__/middleware.integration.test.ts.

import { describe, expect, spyOn, test } from "bun:test";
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
  test.each<[string, unknown, string | undefined]>([
    ["the bare string shape", "10.0.0.1", "10.0.0.1"],
    ["the shape of WebSocket upgrades", { socketAddress: "10.0.0.2", server: {} }, "10.0.0.2"],
    ["an empty string", "", undefined],
    ["an empty address", { socketAddress: "" }, undefined],
    ["an address of the wrong type", { socketAddress: 42 }, undefined],
    ["an object without address", {}, undefined],
    ["undefined", undefined, undefined],
    ["null", null, undefined],
  ])("%s", (_case, value, address) => {
    expect(extractSocketAddress(value)).toBe(address);
  });
});

type Source = { xff?: string; realIp?: string; socket?: string };

const sourceOf = ({ xff, realIp, socket }: Source): ClientIpHeaderSource => ({
  header: (name) => ({ "x-forwarded-for": xff, "x-real-ip": realIp })[name],
  ...(socket !== undefined && { socketAddress: socket }),
});

describe("createClientIpResolver", () => {
  // 0 hops trust nothing but the socket; n hops take the n-th entry from the right, which the
  // trusted proxy wrote, and never one the client sent. x-real-ip is never trusted.
  test.each<[string, number, Source, string]>([
    ["0 hops: ignores XFF", 0, { xff: "203.0.113.7", socket: "10.1.1.1" }, "10.1.1.1"],
    ["0 hops: XFF without a socket address", 0, { xff: "203.0.113.7" }, "unknown"],
    ["0 hops: ignores x-real-ip", 0, { realIp: "203.0.113.7", socket: "10.1.1.1" }, "10.1.1.1"],
    ["1 hop: last entry behind a spoofed name", 1, { xff: "attacker-claim, 9.9.9.9" }, "9.9.9.9"],
    ["1 hop: last entry behind a spoofed address", 1, { xff: "1.2.3.4, 9.9.9.9" }, "9.9.9.9"],
    ["1 hop: another spoofed address, same result", 1, { xff: "5.6.7.8, 9.9.9.9" }, "9.9.9.9"],
    ["1 hop: a single entry", 1, { xff: "9.9.9.9" }, "9.9.9.9"],
    ["1 hop: ignores x-real-ip", 1, { realIp: "203.0.113.10", socket: "10.2.2.2" }, "10.2.2.2"],
    ["1 hop: x-real-ip only", 1, { realIp: "203.0.113.10" }, "unknown"],
    ["1 hop: socket address only", 1, { socket: "10.2.2.2" }, "10.2.2.2"],
    ["1 hop: nothing at all", 1, {}, "unknown"],
    ["1 hop: a blank XFF counts as absent", 1, { xff: "   ", socket: "10.3.3.3" }, "10.3.3.3"],
    [
      "2 hops: a chain that is too short falls back to the socket",
      2,
      { xff: "9.9.9.9", realIp: "203.0.113.11", socket: "10.4.4.4" },
      "10.4.4.4",
    ],
    ["2 hops: the first of two entries", 2, { xff: "6.6.6.6, 7.7.7.7" }, "6.6.6.6"],
  ])("%s", (_case, hops, source, ip) => {
    using _warn = spyOn(console, "warn").mockImplementation(() => {});

    expect(createClientIpResolver(hops).resolve(sourceOf(source))).toBe(ip);
  });

  test("0 hops warn once per resolver when XFF arrives, not once per process", () => {
    using warn = spyOn(console, "warn").mockImplementation(() => {});
    const resolver = createClientIpResolver(0);

    for (const xff of ["203.0.113.7", "203.0.113.8", "203.0.113.9"]) {
      resolver.resolve(sourceOf({ xff }));
    }
    expect(consoleCallsMentioning(warn, "received X-Forwarded-For")).toHaveLength(1);

    createClientIpResolver(0).resolve(sourceOf({ xff: "203.0.113.7" }));
    expect(consoleCallsMentioning(warn, "received X-Forwarded-For")).toHaveLength(2);
  });

  test("0 hops do not warn when XFF is absent or blank", () => {
    using warn = spyOn(console, "warn").mockImplementation(() => {});
    const resolver = createClientIpResolver(0);

    resolver.resolve(sourceOf({}));
    resolver.resolve(sourceOf({ xff: "   " }));

    expect(consoleCallsFromNamespace(warn, "kumiko")).toHaveLength(0);
  });
});

describe("trusted proxy hops", () => {
  test.each<[string, () => unknown]>([
    ["a negative number", () => assertValidTrustedProxyHops(-1, "test")],
    ["a fraction", () => assertValidTrustedProxyHops(1.5, "test")],
    ["a negative number at the resolver", () => createClientIpResolver(-1, "test")],
    ["hex notation", () => parseTrustedProxyHopsEnv("0x10", "test")],
    ["exponent notation", () => parseTrustedProxyHopsEnv("1e3", "test")],
    ["a negative string", () => parseTrustedProxyHopsEnv("-1", "test")],
  ])("%s is rejected", (_case, configure) => {
    expect(configure).toThrow(/non-negative integer/);
  });

  test.each([0, undefined])("%p is a valid number of hops", (hops) => {
    expect(() => assertValidTrustedProxyHops(hops, "test")).not.toThrow();
  });

  test.each<[string | undefined, number | undefined]>([
    [undefined, undefined],
    ["", undefined],
    ["1", 1],
    ["0", 0],
    ["42", 42],
  ])("the variable %p parses to %p", (raw, hops) => {
    expect(parseTrustedProxyHopsEnv(raw, "test")).toBe(hops);
  });

  test("the error message carries the context prefix and the raw value", () => {
    expect(() => parseTrustedProxyHopsEnv("x", "runProdApp")).toThrow(
      'runProdApp: KUMIKO_TRUSTED_PROXY_HOPS must be a non-negative integer, got "x".',
    );
  });
});

describe("rateLimitKeyOfClientIp", () => {
  test.each([
    ["an IPv6 address is keyed by its /64", "2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["the last address of that /64", "2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"],
    ["another /64", "2001:db8:1:3::1", "2001:db8:1:3::/64"],
    ["a compact address", "2001:db8::1", "2001:db8:0:0::/64"],
    ["it fully written", "2001:0DB8:0000:0000:0000:0000:0000:0001", "2001:db8:0:0::/64"],
    ["an IPv4-mapped address, dotted", "::ffff:1.2.3.4", "1.2.3.4"],
    ["an IPv4-mapped address, hex", "::ffff:102:304", "1.2.3.4"],
    ["IPv4", "203.0.113.9", "203.0.113.9"],
    ["no IP at all", UNKNOWN_CLIENT_IP, UNKNOWN_CLIENT_IP],
    ["a zone id is dropped", "fe80::1%eth0", "fe80:0:0:0::/64"],
    ["loopback", "::1", "0:0:0:0::/64"],
    ["the unspecified address", "::", "0:0:0:0::/64"],
  ])("%s", (_case, ip, key) => {
    expect(rateLimitKeyOfClientIp(ip)).toBe(key);
  });
});
