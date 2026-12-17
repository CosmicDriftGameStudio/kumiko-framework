import { describe, expect, test } from "bun:test";
import {
  formatWaitTime,
  hashWithoutLoginCode,
  isPlausibleEmail,
  passwordPairIssue,
  readLoginCodeLink,
  resolveLoggedInHref,
  resolvePostAuthHref,
  retryAfterMinutes,
  searchWithoutLoginCodeLink,
} from "../auth-form-logic.ts";

describe("passwordPairIssue", () => {
  test("too_short when under min length", () => {
    expect(passwordPairIssue("short", "short")).toBe("too_short");
  });

  test("mismatch when confirm differs", () => {
    expect(passwordPairIssue("validpass1", "otherpass1")).toBe("mismatch");
  });

  test("null when both valid and matching", () => {
    expect(passwordPairIssue("validpass1", "validpass1")).toBeNull();
  });

  test("custom minLength", () => {
    expect(passwordPairIssue("123456", "123456", 6)).toBeNull();
    expect(passwordPairIssue("12345", "12345", 6)).toBe("too_short");
  });
});

describe("retryAfterMinutes", () => {
  test("undefined in → undefined out", () => {
    expect(retryAfterMinutes(undefined)).toBeUndefined();
  });

  test("ceils fractional minutes", () => {
    expect(retryAfterMinutes(1)).toBe(1);
    expect(retryAfterMinutes(60)).toBe(1);
    expect(retryAfterMinutes(61)).toBe(2);
    expect(retryAfterMinutes(540)).toBe(9);
  });
});

describe("resolveLoggedInHref", () => {
  type SignupArgs = { tenantKey: string; roles: readonly string[] };

  test("string href returned as-is", () => {
    expect(resolveLoggedInHref<SignupArgs>("/", { tenantKey: "acme", roles: ["User"] })).toBe("/");
  });

  test("function href receives tenantKey", () => {
    expect(
      resolveLoggedInHref<SignupArgs>(({ tenantKey }) => `/${tenantKey}/`, {
        tenantKey: "acme",
        roles: [],
      }),
    ).toBe("/acme/");
  });

  test("function href can route on the roles the server returned", () => {
    const byRole = ({ tenantKey, roles }: SignupArgs): string =>
      roles.includes("SystemAdmin") ? "/a/waitlist-list" : `/${tenantKey}/vehicle-start`;

    expect(resolveLoggedInHref(byRole, { tenantKey: "acme", roles: ["Dealer"] })).toBe(
      "/acme/vehicle-start",
    );
    expect(resolveLoggedInHref(byRole, { tenantKey: "acme", roles: ["SystemAdmin"] })).toBe(
      "/a/waitlist-list",
    );
  });

  test("args object shape is per-screen — invite passes tenantId", () => {
    expect(
      resolveLoggedInHref(
        ({ tenantId, roles }: { tenantId: string; roles: readonly string[] }) =>
          `/${tenantId}/${roles[0] ?? "none"}`,
        { tenantId: "t1", roles: ["Editor"] },
      ),
    ).toBe("/t1/Editor");
  });
});

describe("resolvePostAuthHref", () => {
  type SignupArgs = { tenantKey: string; roles: readonly string[] };

  test("server landingPath wins over loggedInHref", () => {
    expect(
      resolvePostAuthHref<SignupArgs>("/a/vehicle-create", "/", {
        tenantKey: "acme",
        roles: ["User"],
      }),
    ).toBe("/a/vehicle-create");
  });

  test("undefined landingPath falls back to loggedInHref (string form)", () => {
    expect(
      resolvePostAuthHref<SignupArgs>(undefined, "/fixed", { tenantKey: "acme", roles: [] }),
    ).toBe("/fixed");
  });

  test("undefined landingPath falls back to loggedInHref (function form)", () => {
    expect(
      resolvePostAuthHref<SignupArgs>(undefined, ({ tenantKey }) => `/${tenantKey}/`, {
        tenantKey: "acme",
        roles: [],
      }),
    ).toBe("/acme/");
  });
});

describe("readLoginCodeLink", () => {
  test("reads requestId and a 6-digit code", () => {
    expect(readLoginCodeLink("?requestId=abc&returnTo=%2Fa", "#code=123456")).toEqual({
      requestId: "abc",
      code: "123456",
    });
  });

  test.each([
    ["no code", "#"],
    ["a short code", "#code=12345"],
    ["a non-numeric code", "#code=12345a"],
    ["a code in the query only", ""],
  ])("keeps the requestId and drops the code for %s", (_label, hash) => {
    expect(readLoginCodeLink("?requestId=abc&code=123456", hash)).toEqual({
      requestId: "abc",
      code: null,
    });
  });

  test.each([
    ["no requestId", "?code=123456"],
    ["an empty search", ""],
  ])("null for %s", (_label, search) => {
    expect(readLoginCodeLink(search, "#code=123456")).toBeNull();
  });
});

describe("searchWithoutLoginCodeLink", () => {
  test("drops the request parameter and keeps the rest", () => {
    expect(searchWithoutLoginCodeLink("?requestId=abc&returnTo=%2Fa")).toBe("?returnTo=%2Fa");
  });

  test("empty when nothing else is left", () => {
    expect(searchWithoutLoginCodeLink("?requestId=abc")).toBe("");
  });
});

describe("hashWithoutLoginCode", () => {
  test("drops the code and keeps other fragment parameters", () => {
    expect(hashWithoutLoginCode("#code=123456&x=1")).toBe("#x=1");
    expect(hashWithoutLoginCode("#code=123456")).toBe("");
  });
});

describe("formatWaitTime", () => {
  test("seconds below a minute, m:ss from there", () => {
    expect(formatWaitTime(23)).toBe("23 s");
    expect(formatWaitTime(59)).toBe("59 s");
    expect(formatWaitTime(60)).toBe("1:00");
    expect(formatWaitTime(299)).toBe("4:59");
  });
});

describe("isPlausibleEmail", () => {
  test("accepts a trimmed address with a dotted domain", () => {
    expect(isPlausibleEmail("  anna@example.com ")).toBe(true);
    expect(isPlausibleEmail("a.b+c@sub.example.org")).toBe(true);
  });

  test("rejects missing parts and whitespace inside", () => {
    expect(isPlausibleEmail("")).toBe(false);
    expect(isPlausibleEmail("anna")).toBe(false);
    expect(isPlausibleEmail("anna@example")).toBe(false);
    expect(isPlausibleEmail("anna@@example.com")).toBe(false);
    expect(isPlausibleEmail("an na@example.com")).toBe(false);
  });

  test("rejects overlong input without scanning it", () => {
    expect(isPlausibleEmail(`${"a".repeat(250)}@x.io`)).toBe(false);
    expect(isPlausibleEmail(`x@${".".repeat(100_000)}`)).toBe(false);
  });
});
