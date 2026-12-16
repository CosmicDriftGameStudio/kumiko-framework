import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { SessionUser } from "../../engine/types/index.ts";
import type { BatchResult, Dispatcher, WriteResult } from "../../pipeline/dispatcher.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createAuthRouteContext, type MintSessionOptions } from "../auth-routes-context.ts";
import { createJwtHelper } from "../jwt.ts";

const SIGNED_IN_AT = 1700000000;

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

async function mint(session: SessionUser, options?: MintSessionOptions) {
  const jwt = createJwtHelper("mint-session-test-secret-min-32-characters");
  const ctx = createAuthRouteContext(dispatcher, jwt, {
    membershipQuery: "tenant:query:memberships",
  });
  const app = new Hono();
  app.get("/mint", async (c) =>
    c.json({ token: await ctx.mintSessionAndRespond(c, session, options) }),
  );
  const res = await app.request("/mint");
  const body: { token: string } = await res.json();
  return jwt.verify(body.token);
}

describe("mintSessionAndRespond sign-in proof", () => {
  const appSupplied: SessionUser = {
    ...TestUsers.user,
    signedInAt: SIGNED_IN_AT,
    signInMethod: "password",
  };

  test("without options a signedInAt on the session never reaches the token", async () => {
    const payload = await mint(appSupplied);
    expect(payload.auth_time).toBeUndefined();
    expect(payload.sign_in_method).toBeUndefined();
  });

  test("signedInNow stamps the current time instead of the supplied one", async () => {
    const payload = await mint(appSupplied, { signedInNow: true, signInMethod: "passkey" });
    expect(payload.auth_time).toBeGreaterThan(SIGNED_IN_AT);
    expect(payload.sign_in_method).toBe("passkey");
  });

  test("carrySignInFrom keeps the proven time of the named session, not the supplied one", async () => {
    const payload = await mint(
      { ...TestUsers.user, signedInAt: SIGNED_IN_AT + 999 },
      {
        carrySignInFrom: { ...TestUsers.user, signedInAt: SIGNED_IN_AT, signInMethod: "password" },
      },
    );
    expect(payload.auth_time).toBe(SIGNED_IN_AT);
    expect(payload.sign_in_method).toBe("password");
  });
});
