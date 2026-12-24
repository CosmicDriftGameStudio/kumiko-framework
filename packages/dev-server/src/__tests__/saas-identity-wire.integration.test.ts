// The way every SaaS app wires identity: identity, delivery and renderer stack booted by
// runDevApp. Proves that auth mails, sessions, invitations and MFA work together; the edge cases
// of each live in the suites of the single features.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AuthErrors, AuthHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { seedUserWithPassword } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import { AuthMfaHandlers, base32Decode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { currentTotpCode } from "@cosmicdrift/kumiko-bundled-features/auth-mfa/testing";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { SessionQueries } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetEntityFieldEncryptionCacheForTests,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as jose from "jose";
import { composeIdentityStack, composeOpsStack, composeRendererStack } from "../compose-stacks.ts";
import { devServers } from "./dev-server-stage.ts";

const PASSWORD = "wire-password-1234";
const mails = createInMemoryTransport();
const { runDev } = devServers(afterAll);
let stack: TestStack;

beforeAll(async () => {
  const secret = (use: string) => `wire-${use}-secret-at-least-32-bytes-long!!`;
  const link = (path: string) => ({
    tokenTtlMinutes: 60,
    appUrl: `https://app.example.com/${path}`,
  });
  const server = await runDev({
    features: [
      ...composeIdentityStack({
        mfa: {
          setupTokenSecret: secret("setup"),
          challengeTokenSecret: secret("challenge"),
          issuer: "Kumiko Wire",
        },
      }),
      ...composeOpsStack({ delivery: true, audit: false, jobs: true }),
      ...composeRendererStack(),
      createChannelEmailFeature({
        transport: mails,
        resolveEmail: async () => "unused@test.local",
      }),
    ],
    auth: {
      admin: {
        email: "operator@example.com",
        password: PASSWORD,
        displayName: "Operator",
        memberships: [
          {
            tenantId: testTenantId(1),
            tenantKey: "operator",
            tenantName: "Operator",
            roles: ["Admin"],
          },
        ],
      },
      signup: link("signup/complete"),
      invite: link("invite/accept"),
      passwordReset: { ...link("reset"), hmacSecret: secret("reset") },
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.emailNotVerified]: 403,
      },
      emailVerification: { ...link("verify"), hmacSecret: secret("verify"), mode: "strict" },
    },
    masterKey: createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  });
  stack = server.stack;
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(() => resetEntityFieldEncryptionCacheForTests());

async function post(path: string, body: object, token?: string) {
  const headers = token === undefined ? undefined : { Authorization: `Bearer ${token}` };
  const response = await stack.http.raw("POST", `/api/${path}`, body, headers);
  return { status: response.status, body: await response.json() };
}

const login = (email: string, password = PASSWORD) => post("auth/login", { email, password });

async function sessionTokenOf(email: string, password?: string): Promise<string> {
  const answer = await login(email, password);
  expect(answer.status).toBe(200);
  expect(answer.body.token).toBeTypeOf("string");
  return answer.body.token;
}

/** The token of the only mail this address got; a delivery job sends it after the request. */
async function mailedToken(email: string): Promise<string> {
  const receivedMails = () => mails.sent.filter(({ to }) => to === email);
  await waitFor(() => receivedMails().length > 0);
  const received = receivedMails();
  expect(received).toHaveLength(1);
  const token = received[0]?.text?.match(/[?&]token=([^&"'<\s\]]+)/)?.[1];
  if (token === undefined) throw new Error(`no token in the mail: ${received[0]?.text}`);
  return decodeURIComponent(token);
}

/** A user in a tenant of its own. */
async function member(name: string, role = "User", emailVerified = true): Promise<string> {
  const email = `${name}@example.com`;
  const { tenantId } = userOfNewTenant();
  await seedTenant(stack.db, { id: tenantId, key: name, name });
  const { id: userId } = await seedUserWithPassword(stack.db, {
    email,
    password: PASSWORD,
    displayName: name,
    emailVerified,
  });
  await seedTenantMembership(stack.db, { userId, tenantId, roles: [role] });
  return email;
}

describe("the identity stack of a SaaS app", () => {
  test("signup: the mailed link activates the account, whose login has a session", async () => {
    const email = "signup@example.com";
    expect(await post("auth/signup-request", { email })).toMatchObject({ status: 200 });
    const confirmation = { token: await mailedToken(email), password: PASSWORD };
    expect(await post("auth/signup-confirm", confirmation)).toMatchObject({ status: 200 });
    expect(jose.decodeJwt(await sessionTokenOf(email)).jti).toBeTypeOf("string");
  });

  test("password reset: only the new password logs in", async () => {
    const email = await member("reset");
    expect(await post("auth/request-password-reset", { email })).toMatchObject({ status: 200 });
    const reset = { token: await mailedToken(email), newPassword: "new-password-5678" };
    expect(await post("auth/reset-password", reset)).toMatchObject({ status: 200 });

    expect(await login(email)).toMatchObject({ status: 401 });
    await sessionTokenOf(email, reset.newPassword);
  });

  test("invitation: a new user joins through the mailed link", async () => {
    const adminToken = await sessionTokenOf(await member("inviter", "Admin"));
    const email = "invited@example.com";
    const invitation = { type: AuthHandlers.inviteCreate, payload: { email, role: "User" } };
    expect(await post("write", invitation, adminToken)).toMatchObject({ status: 200 });

    const completion = { token: await mailedToken(email), password: PASSWORD };
    expect(await post("auth/invite-signup-complete", completion)).toMatchObject({ status: 200 });
    await sessionTokenOf(email);
  });

  test("email verification: login is blocked until the mailed link was used", async () => {
    const email = await member("unverified", "User", false);
    expect(await login(email)).toMatchObject({
      status: 403,
      body: { error: { details: { reason: AuthErrors.emailNotVerified } } },
    });

    expect(await post("auth/request-email-verification", { email })).toMatchObject({ status: 200 });
    const link = { token: await mailedToken(email) };
    expect(await post("auth/verify-email", link)).toMatchObject({ status: 200 });
    await sessionTokenOf(email);
  });

  test("MFA: login asks for a code, the verified session is in the user's list", async () => {
    const email = await member("mfa");
    const token = await sessionTokenOf(email);
    const start = await post(
      "write",
      { type: AuthMfaHandlers.enableStart, payload: { accountLabel: email } },
      token,
    );
    const { setupToken, otpauthUri } = start.body.data;
    const secret = base32Decode(new URL(otpauthUri).searchParams.get("secret") ?? "");
    const confirmation = { setupToken, code: currentTotpCode(secret) };
    expect(
      await post("write", { type: AuthMfaHandlers.enableConfirm, payload: confirmation }, token),
    ).toMatchObject({ status: 200 });

    const challenge = await login(email);
    expect(challenge.body.token).toBeUndefined();
    expect(challenge).toMatchObject({ status: 200, body: { mfaRequired: true } });
    const { challengeToken } = challenge.body;
    expect(challengeToken).toBeTypeOf("string");

    const verified = await post("auth/mfa/verify", {
      challengeToken,
      code: currentTotpCode(secret),
    });
    expect(verified.status).toBe(200);
    const id = jose.decodeJwt(verified.body.token).jti;
    expect(id).toBeTypeOf("string");
    const mine = { type: SessionQueries.mine, payload: {} };
    expect((await post("query", mine, verified.body.token)).body.data.rows).toContainEqual(
      expect.objectContaining({ id }),
    );
  });
});
