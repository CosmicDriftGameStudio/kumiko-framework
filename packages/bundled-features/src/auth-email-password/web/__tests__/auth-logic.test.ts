import { describe, expect, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { localeEsBundle } from "@cosmicdrift/kumiko-locale-es";
import { localeFrBundle } from "@cosmicdrift/kumiko-locale-fr";
import { localeItBundle } from "@cosmicdrift/kumiko-locale-it";
import * as authErrors from "../../errors.ts";
import type { CurrentUserProfile } from "../auth-client.ts";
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
import { emailPasswordClient } from "../client-plugin.ts";
import { defaultTranslations } from "../i18n.ts";
import { computeActiveRoles, hasLikelyAuthSession } from "../session.tsx";
import { retryDelayMs } from "../session-bootstrap-error.tsx";

type SignupArgs = { tenantKey: string; roles: readonly string[] };

describe("form logic", () => {
  test.each<[string, string, number | undefined, ReturnType<typeof passwordPairIssue>]>([
    ["short", "short", undefined, "too_short"],
    ["validpass1", "otherpass1", undefined, "mismatch"],
    ["validpass1", "validpass1", undefined, null],
    ["123456", "123456", 6, null],
    ["12345", "12345", 6, "too_short"],
  ])("passwordPairIssue(%j, %j, %p) → %j", (password, confirmation, minLength, issue) => {
    expect(passwordPairIssue(password, confirmation, minLength)).toBe(issue);
  });

  test.each<[number | undefined, number | undefined]>([
    [undefined, undefined],
    [1, 1],
    [60, 1],
    [61, 2],
    [540, 9],
  ])("retryAfterMinutes(%p) rounds up to %p", (seconds, minutes) => {
    expect(retryAfterMinutes(seconds)).toBe(minutes);
  });

  test.each([
    [23, "23 s"],
    [59, "59 s"],
    [60, "1:00"],
    [299, "4:59"],
  ])("formatWaitTime(%p) → %s", (seconds, text) => {
    expect(formatWaitTime(seconds)).toBe(text);
  });

  test.each(["  anna@example.com ", "a.b+c@sub.example.org"])(
    "isPlausibleEmail accepts %j",
    (email) => {
      expect(isPlausibleEmail(email)).toBe(true);
    },
  );

  test.each([
    ["nothing", ""],
    ["no at sign", "anna"],
    ["no dotted domain", "anna@example"],
    ["two at signs", "anna@@example.com"],
    ["whitespace inside", "an na@example.com"],
    ["an overlong local part", `${"a".repeat(250)}@x.io`],
    ["an overlong domain, without scanning it", `x@${".".repeat(100_000)}`],
  ])("isPlausibleEmail rejects %s", (_label, email) => {
    expect(isPlausibleEmail(email)).toBe(false);
  });
});

describe("where a signed-in user lands", () => {
  const acme: SignupArgs = { tenantKey: "acme", roles: ["User"] };
  const byTenant = ({ tenantKey }: SignupArgs): string => `/${tenantKey}/`;
  const byRole = ({ tenantKey, roles }: SignupArgs): string =>
    roles.includes("SystemAdmin") ? "/a/waitlist-list" : `/${tenantKey}/vehicle-start`;

  test("a string href is returned as-is", () => {
    expect(resolveLoggedInHref<SignupArgs>("/", acme)).toBe("/");
  });

  test("a function href receives the tenantKey", () => {
    expect(resolveLoggedInHref<SignupArgs>(byTenant, acme)).toBe("/acme/");
  });

  test.each([
    ["Dealer", "/acme/vehicle-start"],
    ["SystemAdmin", "/a/waitlist-list"],
  ])("a function href can route on the server's role %s", (role, href) => {
    expect(resolveLoggedInHref(byRole, { tenantKey: "acme", roles: [role] })).toBe(href);
  });

  test("the args object shape is per screen: invite passes tenantId", () => {
    expect(
      resolveLoggedInHref(
        ({ tenantId, roles }: { tenantId: string; roles: readonly string[] }) =>
          `/${tenantId}/${roles[0] ?? "none"}`,
        { tenantId: "t1", roles: ["Editor"] },
      ),
    ).toBe("/t1/Editor");
  });

  test("the server landingPath wins over loggedInHref, which is the fallback", () => {
    expect(resolvePostAuthHref<SignupArgs>("/a/vehicle-create", "/", acme)).toBe(
      "/a/vehicle-create",
    );
    expect(resolvePostAuthHref<SignupArgs>(undefined, "/fixed", acme)).toBe("/fixed");
    expect(resolvePostAuthHref<SignupArgs>(undefined, byTenant, acme)).toBe("/acme/");
  });
});

describe("login code link", () => {
  test.each<[string, string, string | null]>([
    ["reads a 6-digit code", "#code=123456", "123456"],
    ["drops a missing code", "#", null],
    ["drops a short code", "#code=12345", null],
    ["drops a non-numeric code", "#code=12345a", null],
    ["ignores a code in the query only", "", null],
  ])("keeps the requestId and %s", (_label, hash, code) => {
    const search = "?requestId=abc&code=123456&returnTo=%2Fa";
    expect(readLoginCodeLink(search, hash)).toEqual({ requestId: "abc", code });
  });

  test.each([
    ["no requestId", "?code=123456"],
    ["an empty search", ""],
  ])("null for %s", (_label, search) => {
    expect(readLoginCodeLink(search, "#code=123456")).toBeNull();
  });

  test("the cleaned URL keeps every other parameter", () => {
    expect(searchWithoutLoginCodeLink("?requestId=abc&returnTo=%2Fa")).toBe("?returnTo=%2Fa");
    expect(searchWithoutLoginCodeLink("?requestId=abc")).toBe("");
    expect(hashWithoutLoginCode("#code=123456&x=1")).toBe("#x=1");
    expect(hashWithoutLoginCode("#code=123456")).toBe("");
  });
});

// Must match the server-side merge in auth-routes.ts (switch-tenant) and login.write.ts: with
// different roles the UI would show something that is not allowed, or hide something that is.
describe("computeActiveRoles", () => {
  const userWith = (globalRoles: readonly string[]): CurrentUserProfile => ({
    id: "u1",
    email: "u@e.com",
    displayName: "U",
    globalRoles,
  });

  test.each<[string, readonly string[] | null, string | null, readonly string[], string[]]>([
    ["no user", null, "tenant-1", ["Admin"], []],
    ["merges", ["SystemAdmin"], "tenant-1", ["Admin"], ["Admin", "SystemAdmin"]],
    [
      "a role that is both global and tenant counts once",
      ["Admin", "SystemAdmin"],
      "tenant-1",
      ["Admin", "User"],
      ["Admin", "SystemAdmin", "User"],
    ],
    ["no active tenant", ["SystemAdmin"], null, ["Admin"], ["SystemAdmin"]],
    ["an unknown active tenant", ["SystemAdmin"], "tenant-2", ["Admin"], ["SystemAdmin"]],
    ["no global roles", [], "tenant-1", ["Admin"], ["Admin"]],
  ])("%s", (_label, globalRoles, activeTenantId, tenantRoles, expected) => {
    const user = globalRoles && userWith(globalRoles);
    const roles = computeActiveRoles(user, activeTenantId, [
      { tenantId: "tenant-1", roles: tenantRoles },
    ]);
    expect([...roles].sort()).toEqual(expected);
  });
});

describe("session bootstrap", () => {
  test.each<[string, number, number | null, number, number]>([
    ["Retry-After not yet elapsed → remaining delay", 429, 11, 3000, 9000],
    ["Retry-After already elapsed → 0, never negative", 429, 11, 20_000, 0],
    ["no Retry-After → 0, retry immediately", 500, null, 1000, 0],
  ])("retryDelayMs: %s", (_label, httpStatus, retryAfterSeconds, now, delay) => {
    const failure = { httpStatus, retryAfterSeconds, failedAtEpochMs: 1000 };
    expect(retryDelayMs(failure, now)).toBe(delay);
  });

  test("only the kumiko_csrf cookie hints at a session", () => {
    expect(hasLikelyAuthSession("theme=dark")).toBe(false);
    expect(hasLikelyAuthSession("kumiko_csrf=abc-123")).toBe(true);
  });

  test("the client registers SessionAuthGate as gate, not SessionProvider as provider", () => {
    const feature = emailPasswordClient();
    expect(feature.providers.map((provider) => provider.name)).toEqual(["WelcomeToastProvider"]);
    expect(feature.gates.map((gate) => gate.name)).toEqual([
      "DefaultAuthPagesGate",
      "SessionAuthGate",
    ]);
  });
});

describe("AuthErrors i18n keys", () => {
  const errorFactories: readonly (() => { readonly error: { readonly i18nKey?: string } })[] =
    Object.values(authErrors).map((factory) => () => factory(1));
  const i18nKeys = errorFactories.map((make) => make().error.i18nKey ?? "");

  test("every errors.ts factory carries an auth.errors key", () => {
    expect(i18nKeys.length).toBeGreaterThan(0);
    expect(i18nKeys.filter((key) => !key.startsWith("auth.errors."))).toEqual([]);
  });

  test.each<[string, Readonly<Record<string, unknown>>]>([
    ["en", defaultTranslations["en"] ?? {}],
    ["de", localeDeBundle],
    ["es", localeEsBundle],
    ["fr", localeFrBundle],
    ["it", localeItBundle],
  ])("%s translates every key", (_locale, bundle) => {
    expect(i18nKeys.filter((key) => bundle[key] === undefined)).toEqual([]);
  });
});
