import { describe, expect, test } from "bun:test";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { MIN_HMAC_SECRET_LENGTH } from "../web/constants.ts";

// A short HMAC secret makes reset/verify tokens forgeable (account takeover),
// so the factory must fail fast — same bar as the ≥32-char JWT_SECRET check.

const okSecret = "x".repeat(MIN_HMAC_SECRET_LENGTH);
const shortSecret = "x".repeat(MIN_HMAC_SECRET_LENGTH - 1);
const appUrl = "https://app.example.com/flow";

describe("createAuthEmailPasswordFeature hmacSecret validation", () => {
  test("rejects a short passwordReset.hmacSecret", () => {
    expect(() =>
      createAuthEmailPasswordFeature({ passwordReset: { hmacSecret: shortSecret, appUrl } }),
    ).toThrow(/passwordReset\.hmacSecret must be/);
  });

  test("rejects a short emailVerification.hmacSecret", () => {
    expect(() =>
      createAuthEmailPasswordFeature({ emailVerification: { hmacSecret: shortSecret, appUrl } }),
    ).toThrow(/emailVerification\.hmacSecret must be/);
  });

  test("accepts secrets at the minimum length", () => {
    expect(() =>
      createAuthEmailPasswordFeature({
        passwordReset: { hmacSecret: okSecret, appUrl },
        emailVerification: { hmacSecret: okSecret, appUrl },
      }),
    ).not.toThrow();
  });
});

describe("createAuthEmailPasswordFeature loginMethods", () => {
  function handlerNames(feature: ReturnType<typeof createAuthEmailPasswordFeature>): string[] {
    return Object.keys(feature.writeHandlers);
  }
  const named = (names: string[], name: string) =>
    names.some((registered) => registered === name || registered.endsWith(`:${name}`));

  test("default registers the password login and no code handlers", () => {
    const names = handlerNames(createAuthEmailPasswordFeature());
    expect(named(names, "login")).toBe(true);
    expect(named(names, "request-login-code")).toBe(false);
    expect(named(names, "login-with-code")).toBe(false);
  });

  test('["password"] registers no code handlers', () => {
    const names = handlerNames(createAuthEmailPasswordFeature({ loginMethods: ["password"] }));
    expect(named(names, "request-login-code")).toBe(false);
    expect(named(names, "login-with-code")).toBe(false);
  });

  test('["password", "code"] registers both ways', () => {
    const names = handlerNames(
      createAuthEmailPasswordFeature({ loginMethods: ["password", "code"] }),
    );
    expect(named(names, "login")).toBe(true);
    expect(named(names, "request-login-code")).toBe(true);
    expect(named(names, "login-with-code")).toBe(true);
  });

  test('["code"] drops the password login handler', () => {
    const names = handlerNames(createAuthEmailPasswordFeature({ loginMethods: ["code"] }));
    expect(named(names, "login")).toBe(false);
    expect(named(names, "login-with-code")).toBe(true);
  });

  test("rejects an empty list and duplicates", () => {
    expect(() => createAuthEmailPasswordFeature({ loginMethods: [] })).toThrow(/loginMethods/);
    expect(() => createAuthEmailPasswordFeature({ loginMethods: ["code", "code"] })).toThrow(
      /loginMethods/,
    );
  });
});
