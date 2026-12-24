import { describe, expect, test } from "bun:test";
import { requireEnv as requireEnvFromPackageExport } from "@cosmicdrift/kumiko-server-runtime";
import { resolveRateLimit } from "../rate-limit-defaults.ts";
import { requireEnv } from "../run-prod-app.ts";
import { resolveTrustedProxyHops } from "../trusted-proxy-hops.ts";

describe("resolveRateLimit", () => {
  const global = { limit: 600, windowSeconds: 60 };
  const auth = { limit: 30, windowSeconds: 60 };

  test.each<[string, Parameters<typeof resolveRateLimit>[0], ReturnType<typeof resolveRateLimit>]>([
    ["unset uses 600/60 s for all and 30/60 s for auth", undefined, { global, auth }],
    ["false switches everything off", false, undefined],
    [
      "a partial global layer overrides only its own field",
      { global: { limit: 100 } },
      { global: { limit: 100, windowSeconds: 60 }, auth },
    ],
    [
      "a partial auth layer overrides only its own fields",
      { auth: { windowSeconds: 10, path: "/api/login/*" } },
      { global, auth: { limit: 30, windowSeconds: 10, path: "/api/login/*" } },
    ],
    ["global: false switches off only that layer", { global: false }, { auth }],
    ["auth: false switches off only that layer", { auth: false }, { global }],
  ])("%s", (_case, option, resolved) => {
    expect(resolveRateLimit(option)).toEqual(resolved);
  });
});

describe("resolveTrustedProxyHops", () => {
  const unset = { option: undefined, authOption: undefined, envValue: undefined };

  test.each<[string, Partial<Parameters<typeof resolveTrustedProxyHops>[0]>, number]>([
    ["the option first", { option: 2, authOption: 1, envValue: "3" }, 2],
    ["the auth option next", { authOption: 1, envValue: "3" }, 1],
    ["the env value last", { envValue: "3" }, 3],
    ["an explicit 0 from the env", { envValue: "0" }, 0],
    ["an explicit 0 from the option", { option: 0 }, 0],
  ])("production takes %s", (_case, sources, hops) => {
    expect(resolveTrustedProxyHops({ ...unset, nodeEnv: "production", ...sources })).toBe(hops);
  });

  test("production without any source throws and names the option and the env var", () => {
    expect(() => resolveTrustedProxyHops({ ...unset, nodeEnv: "production" })).toThrow(
      /trustedProxyHops.*KUMIKO_TRUSTED_PROXY_HOPS/,
    );
  });

  test("outside production an unset value stays undefined", () => {
    expect(resolveTrustedProxyHops({ ...unset, nodeEnv: "development" })).toBeUndefined();
    expect(resolveTrustedProxyHops({ ...unset, nodeEnv: undefined })).toBeUndefined();
  });
});

describe("requireEnv", () => {
  function messageOf(run: () => unknown): string {
    try {
      run();
    } catch (error) {
      return String(error);
    }
    return "nothing was thrown";
  }

  test("is part of the package's public export", () => {
    expect(requireEnvFromPackageExport).toBe(requireEnv);
  });

  test("the default context runProdApp gives container advice", () => {
    expect(() => requireEnv("MISSING_VAR", {})).toThrow(/container env.*Coolify secrets/);
  });

  test("runDevApp gives local .env advice and no production advice", () => {
    const message = messageOf(() => requireEnv("MISSING_VAR", {}, "runDevApp"));
    expect(message).toMatch(/\.env \/ shell before running the dev server/);
    expect(message).not.toContain("Coolify");
  });
});
