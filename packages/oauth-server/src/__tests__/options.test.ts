import { describe, expect, test } from "bun:test";
import { OAUTH_PATHS } from "../constants.ts";
import { createOauthServerFeature } from "../feature.ts";
import { clientHostOf, resolveOauthOptions } from "../options.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";

const base = {
  issuer: "https://app.example.test",
  scopes: ["tokens:read", "tokens:write"],
  mcpTokens: createInMemoryMcpTokenPort().port,
  clientResolver: async () => ({ ok: false as const, reason: "fetch_failed" as const }),
};

describe("option validation at boot", () => {
  test.each([0, -1, 601, 1.5])("codeTtlSeconds %p is refused", (codeTtlSeconds) => {
    expect(() => resolveOauthOptions({ ...base, codeTtlSeconds })).toThrow(/codeTtlSeconds/);
  });

  test.each([1, 60, 600])("codeTtlSeconds %p is accepted", (codeTtlSeconds) => {
    expect(resolveOauthOptions({ ...base, codeTtlSeconds }).codeTtlSeconds).toBe(codeTtlSeconds);
  });

  test.each([0, -1, 1.5])("grantRateLimitPerMinute %p is refused", (grantRateLimitPerMinute) => {
    expect(() => resolveOauthOptions({ ...base, grantRateLimitPerMinute })).toThrow(
      /grantRateLimitPerMinute/,
    );
  });

  test.each([
    [undefined, 600],
    [5, 5],
  ])("grantRateLimitPerMinute %p limits token and revocation to %p", (configured, limit) => {
    const feature = createOauthServerFeature({
      ...base,
      ...(configured !== undefined && { grantRateLimitPerMinute: configured }),
    });
    const limits = Object.values(feature.httpRoutes)
      .filter((route) => route.path === OAUTH_PATHS.token || route.path === OAUTH_PATHS.revoke)
      .map((route) => route.rateLimit?.limit);
    expect(limits).toEqual([limit, limit]);
  });

  test("default scopes must be offered scopes and default to all of them", () => {
    expect(resolveOauthOptions(base).defaultScopes).toEqual(["tokens:read", "tokens:write"]);
    expect(resolveOauthOptions({ ...base, defaultScopes: ["tokens:read"] }).defaultScopes).toEqual([
      "tokens:read",
    ]);
    expect(() => resolveOauthOptions({ ...base, defaultScopes: ["admin"] })).toThrow(
      /default scope/,
    );
  });

  test("a label exists only for known client ids, otherwise it is the host", () => {
    const options = resolveOauthOptions({
      ...base,
      clientLabels: { "https://claude.ai/oauth/client.json": "Claude" },
    });
    expect(options.clientLabelFor("https://claude.ai/oauth/client.json")).toBe("Claude");
    expect(options.clientLabelFor("https://evil.example/c.json")).toBe("evil.example");
    expect(clientHostOf("https://evil.example/c.json")).toBe("evil.example");
  });
});
