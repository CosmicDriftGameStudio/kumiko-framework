import { describe, expect, test } from "bun:test";
import { getSetCookies } from "@cosmicdrift/kumiko-testing/helpers";
import type { BatchResult, Dispatcher, WriteResult } from "../../pipeline/dispatcher.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  createPreviewLoginRoutes,
  isValidPreviewLoginLink,
  PREVIEW_LOGIN_PATH,
  previewLoginSignature,
} from "../auth-routes-preview-login.ts";
import { createJwtHelper } from "../jwt.ts";
import { AUTH_COOKIE_BASE } from "../session-cookies.ts";

// Shared with kumiko-studio's preview-login signer: same key, exp and expected signature.
const LOGIN_KEY = "test-login-key";
const EXP = "1700000060";
const EXPECTED_SIG = "fc83bf82342047b1f78d041ebada71e9a016a402fc97c41ccb5686b3f4a17fa7";
const NOW = 1700000000;

function check(overrides: Partial<Parameters<typeof isValidPreviewLoginLink>[0]> = {}) {
  return isValidPreviewLoginLink({
    loginKey: LOGIN_KEY,
    exp: EXP,
    sig: EXPECTED_SIG,
    nowSeconds: NOW,
    ...overrides,
  });
}

describe("preview login link", () => {
  test("signature matches the fixed test vector", () => {
    expect(previewLoginSignature(LOGIN_KEY, EXP)).toBe(EXPECTED_SIG);
  });

  test("a valid link passes", () => {
    expect(check()).toBe(true);
  });

  test("a wrong signature fails", () => {
    expect(check({ sig: previewLoginSignature("other-key", EXP) })).toBe(false);
  });

  test("a signature for another exp fails", () => {
    expect(check({ exp: "1700000061" })).toBe(false);
  });

  test("an expired link fails", () => {
    expect(check({ nowSeconds: Number(EXP) })).toBe(false);
    expect(check({ nowSeconds: Number(EXP) + 1 })).toBe(false);
  });

  test("an exp too far ahead fails even when correctly signed", () => {
    const farExp = String(NOW + 3600);
    expect(check({ exp: farExp, sig: previewLoginSignature(LOGIN_KEY, farExp) })).toBe(false);
  });

  test("malformed exp or sig fail", () => {
    expect(check({ exp: "17e8" })).toBe(false);
    expect(check({ exp: "-1" })).toBe(false);
    expect(check({ sig: EXPECTED_SIG.slice(2) })).toBe(false);
    expect(check({ sig: `${EXPECTED_SIG.slice(0, 62)}zz` })).toBe(false);
    expect(check({ exp: undefined })).toBe(false);
    expect(check({ sig: undefined })).toBe(false);
  });

  test("an empty login key never validates", () => {
    expect(check({ loginKey: "", sig: previewLoginSignature("", EXP) })).toBe(false);
  });
});

describe("preview login route", () => {
  const jwt = createJwtHelper("preview-login-test-secret-min-32-characters");

  test("the minted session carries no signedInAt, even if the owner session has one", async () => {
    const dispatcher: Dispatcher = {
      async write(): Promise<WriteResult> {
        throw new Error("write not available in this stub");
      },
      async query(): Promise<unknown> {
        return [];
      },
      async *stream(): AsyncGenerator<unknown> {},
      async command(): Promise<void> {},
      async batch(): Promise<BatchResult> {
        return { isSuccess: true, results: [] };
      },
      async resolveAuthClaims(): Promise<Record<string, unknown>> {
        return {};
      },
      async resolveActiveMembership() {
        return { kind: "rejected", reason: "not_a_member" };
      },
      createMemberReader() {
        return async () => {
          throw new Error("createMemberReader not available in this stub");
        };
      },
    };
    const app = createPreviewLoginRoutes(dispatcher, jwt, {
      membershipQuery: "tenant:query:memberships",
      previewLogin: {
        loginKey: LOGIN_KEY,
        resolveOwnerSession: async () => ({ ...TestUsers.user, signedInAt: NOW }),
      },
    });
    const exp = String(Math.floor(Date.now() / 1000) + 30);
    const sig = previewLoginSignature(LOGIN_KEY, exp);
    if (app === undefined) throw new Error("preview login routes were not mounted");
    const res = await app.request(`${PREVIEW_LOGIN_PATH}?exp=${exp}&sig=${sig}`);
    expect(res.status).toBe(302);
    const token = getSetCookies(res).get(AUTH_COOKIE_BASE)?.value ?? "";
    expect((await jwt.verify(token)).auth_time).toBeUndefined();
  });
});
