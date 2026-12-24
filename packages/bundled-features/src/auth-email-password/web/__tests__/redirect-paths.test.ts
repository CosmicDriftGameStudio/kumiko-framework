import { describe, expect, mock, test } from "bun:test";
import * as returnPathSubpath from "@cosmicdrift/kumiko-bundled-features/auth-email-password/return-path";
import {
  assertNavigableUrl,
  buildLoginRedirectUrl,
  followNextAfterLogin,
  followNextOrLandingAfterLogin,
  isSafeNextPath,
  readNextFromSearch,
} from "../auth-redirect.ts";
import {
  isSafeReturnPath,
  MAX_RETURN_PATH_LENGTH,
  readReturnToFromSearch,
} from "../return-path.ts";

function locationAt(pathname: string, search: string) {
  const replace = mock((_url: string): void => {});
  return { location: { pathname, search, replace }, replace };
}

describe("isSafeNextPath", () => {
  test.each(["/", "/a", "/a/dashboard?tab=2#section", "/a/path%2F..%2Fx"])(
    "accepts same-origin path %s",
    (path) => {
      expect(isSafeNextPath(path)).toBe(true);
    },
  );

  test.each([
    "//evil.example",
    "//evil.example/path",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/ /evil.example",
    "/./\\evil.example",
    "https://evil.example",
    "http://evil.example/a",
    "javascript:alert(1)",
    "data:text/html,x",
    "a/relative",
    "",
  ])("rejects %j", (candidate) => {
    expect(isSafeNextPath(candidate)).toBe(false);
  });

  test("rejects non-strings", () => {
    expect(isSafeNextPath(undefined)).toBe(false);
    expect(isSafeNextPath(null)).toBe(false);
    expect(isSafeNextPath(42)).toBe(false);
  });
});

test.each<[string, string | null]>([
  ["?next=%2Fa%2Fsettings%3Ftab%3D1", "/a/settings?tab=1"],
  ["?next=%2F%2Fevil.example", null],
  ["?next=https%3A%2F%2Fevil.example", null],
  ["?next=javascript%3Aalert(1)", null],
  ["?next=%2F%5Cevil.example", null],
  ["?other=1", null],
  ["", null],
])("readNextFromSearch(%j) → %j", (search, next) => {
  expect(readNextFromSearch(search)).toBe(next);
});

describe("assertNavigableUrl", () => {
  test.each(["/login", "https://example.com/login", "http://localhost:3000/login"])(
    "accepts %s",
    (url) => {
      expect(() => assertNavigableUrl(url, "loginUrl")).not.toThrow();
    },
  );

  test.each(["javascript:alert(1)", "data:text/html,x", "//evil.example", "login", ""])(
    "rejects %j",
    (url) => {
      expect(() => assertNavigableUrl(url, "loginUrl")).toThrow(/loginUrl must be/);
    },
  );
});

test.each([
  ["appends next as a relative URL", "/login", "/a/dash?x=1", "/login?next=%2Fa%2Fdash%3Fx%3D1"],
  [
    "keeps existing query params of an external login URL",
    "https://example.com/login?lang=de",
    "/a",
    "https://example.com/login?lang=de&next=%2Fa",
  ],
  ["never forwards an unsafe return path", "/login", "//evil.example", "/login"],
])("buildLoginRedirectUrl %s", (_label, loginUrl, returnPath, expected) => {
  expect(buildLoginRedirectUrl(loginUrl, returnPath, "https://app.example")).toBe(expected);
});

describe("followNextAfterLogin", () => {
  test("follows a safe next", () => {
    const { location, replace } = locationAt("/login", "?next=%2Fa%2Fsettings%3Ftab%3D2");

    expect(followNextAfterLogin(location)).toBe(true);
    expect(replace).toHaveBeenCalledWith("/a/settings?tab=2");
  });

  test.each([
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash host", "/\\evil.example"],
    ["an absolute URL", "https://evil.example"],
    ["a script URL", "javascript:alert(1)"],
    ["a tab before the host", "/\t/evil.example"],
    ["a control character", "/a\u0000b"],
    ["the login page itself", "/login?x=1"],
  ])("does not navigate to %s", (_label, candidate) => {
    const { location, replace } = locationAt("/login", `?next=${encodeURIComponent(candidate)}`);

    expect(followNextAfterLogin(location)).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  test("does not navigate without a next", () => {
    const { location, replace } = locationAt("/login", "");

    expect(followNextAfterLogin(location)).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("followNextOrLandingAfterLogin", () => {
  test.each([
    ["the server landingPath without a next", "", "/a/vehicle-create"],
    ["an explicit next over the landingPath", "?next=%2Fa%2Fsettings", "/a/settings"],
  ])("follows %s", (_label, search, target) => {
    const { location, replace } = locationAt("/login", search);

    expect(followNextOrLandingAfterLogin("/a/vehicle-create", location)).toBe(true);
    expect(replace.mock.calls).toEqual([[target]]);
  });

  test.each<[string, string | undefined]>([
    ["no landingPath", undefined],
    ["an absolute URL", "https://evil.example"],
    ["a protocol-relative URL", "//evil.example"],
    ["the current page", "/login"],
  ])("does not navigate for %s", (_label, landingPath) => {
    const { location, replace } = locationAt("/login", "");

    expect(followNextOrLandingAfterLogin(landingPath, location)).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("isSafeReturnPath", () => {
  test.each([
    "/",
    "/a",
    "/a?x=1#h",
    "/a/path%2F..%2Fx",
    "/a?next=/../b#/./c",
    `/${"a".repeat(MAX_RETURN_PATH_LENGTH - 1)}`,
  ])("accepts %j", (path) => {
    expect(isSafeReturnPath(path)).toBe(true);
  });

  test.each([
    "//evil",
    "https://evil",
    "/\\evil",
    "javascript:alert(1)",
    "/\t/evil",
    "/a\u0000b",
    "/a\u0085b",
    "/.//evil",
    "/%2e%2e/x",
    "/%2E./x",
    "/a/../b",
    "/a/./b",
    "/a/%2e",
    "",
    `/${"a".repeat(MAX_RETURN_PATH_LENGTH)}`,
  ])("rejects %j", (candidate) => {
    expect(isSafeReturnPath(candidate)).toBe(false);
  });

  test("rejects non-strings", () => {
    expect(isSafeReturnPath(undefined)).toBe(false);
    expect(isSafeReturnPath(null)).toBe(false);
    expect(isSafeReturnPath(42)).toBe(false);
  });
});

test.each<[string, string | null]>([
  ["?token=t&returnTo=%2Fa%2Fsettings", "/a/settings"],
  ["?returnTo=%2F%2Fevil", null],
  ["?returnTo=https%3A%2F%2Fevil", null],
  ["?other=1", null],
  ["", null],
])("readReturnToFromSearch(%j) → %j", (search, returnTo) => {
  expect(readReturnToFromSearch(search)).toBe(returnTo);
});

test("the return-path subpath exposes exactly the module, without the web barrel", () => {
  expect(Object.keys(returnPathSubpath).sort()).toEqual([
    "MAX_RETURN_PATH_LENGTH",
    "RETURN_TO_QUERY_PARAM",
    "isSafeReturnPath",
    "readReturnToFromSearch",
  ]);
  expect(returnPathSubpath.isSafeReturnPath).toBe(isSafeReturnPath);
});
