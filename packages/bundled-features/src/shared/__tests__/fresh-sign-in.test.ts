import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { FRESH_SIGN_IN_MAX_AGE_SECONDS, freshSignInFailure } from "../fresh-sign-in.ts";

const NOW_MS = Date.UTC(2026, 11, 16, 12, 0, 0);
const NOW_SECONDS = NOW_MS / 1000;

const baseUser: SessionUser = {
  id: "22222222-2222-4222-8222-222222222222",
  tenantId: "11111111-1111-4111-8111-111111111111",
  roles: ["TenantAdmin"],
};

describe("freshSignInFailure", () => {
  const realNow = Date.now;
  beforeEach(() => {
    Date.now = () => NOW_MS;
  });
  afterEach(() => {
    Date.now = realNow;
  });

  test("a sign-in just now is fresh", () => {
    expect(freshSignInFailure({ ...baseUser, signedInAt: NOW_SECONDS })).toBeNull();
  });

  test("the age limit itself is still fresh", () => {
    const signedInAt = NOW_SECONDS - FRESH_SIGN_IN_MAX_AGE_SECONDS;
    expect(freshSignInFailure({ ...baseUser, signedInAt })).toBeNull();
  });

  test("a sign-in 301 seconds ago is not fresh", () => {
    const failure = freshSignInFailure({ ...baseUser, signedInAt: NOW_SECONDS - 301 });
    expect(failure?.error.details).toEqual({ reason: FrameworkReasons.freshSignInRequired });
    expect(failure?.error.i18nKey).toBe("errors.freshSignInRequired");
    expect(failure?.error.httpStatus).toBe(422);
  });

  test("a session without signedInAt is not fresh", () => {
    expect(freshSignInFailure(baseUser)).not.toBeNull();
  });

  test("a sign-in in the future beyond clock skew is not fresh, within skew it is", () => {
    expect(freshSignInFailure({ ...baseUser, signedInAt: NOW_SECONDS + 61 })).not.toBeNull();
    expect(freshSignInFailure({ ...baseUser, signedInAt: NOW_SECONDS + 60 })).toBeNull();
  });

  test("a personal access token principal is never fresh", () => {
    const patUser: SessionUser = {
      ...baseUser,
      signedInAt: NOW_SECONDS,
      pat: { tokenId: "t1", scopes: [], allowedQns: [] },
    };
    expect(freshSignInFailure(patUser)).not.toBeNull();
  });
});
