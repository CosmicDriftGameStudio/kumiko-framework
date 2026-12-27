import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { EXT_USER_DATA, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { postAnonymously } from "../../__tests__/account-stage.ts";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { readableEventsOf } from "../../shared/__tests__/readable-events.ts";
import { markCredentialsChanged } from "../../shared/index.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { AuthExternalIdentityHandlers } from "../constants.ts";
import { createAuthExternalIdentityFeature } from "../feature.ts";
import { externalIdentityTable } from "../schema/external-identity.ts";
import { externalIdentityDeleteHook } from "../user-data.ts";
import {
  freshUser,
  newSecret,
  readIdentityRows,
  requestGuest,
  systemDbOf,
} from "./identity-stack.ts";
import { AUDIENCE, createTestProvider, NONCE } from "./test-provider.ts";

const TENANT = testTenantId(1);
const provider = await createTestProvider();
const providerOptions = { audiences: [AUDIENCE], keys: provider.keys };
const appleOptions = { ...providerOptions, revocation: { off: "covered by the revocation test" } };
const options = { newAccountTenantId: TENANT, newAccountRoles: ["User"] };

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    ...userDataRightsFeatures(),
    createAuthEmailPasswordFeature(),
    createAuthExternalIdentityFeature({
      ...options,
      apple: appleOptions,
      google: providerOptions,
      guests: true,
    }),
  ],
  anonymousAccess: { defaultTenantId: TENANT },
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
    sessionExchangeHandlers: {
      apple: AuthExternalIdentityHandlers.signIn,
      google: AuthExternalIdentityHandlers.signIn,
    },
  },
}));
subjectKeysForEachTest();

beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterAll(() => resetBlindIndexKeyForTests());

const identityRows = () => readIdentityRows(stack);
const userRows = () =>
  systemDbOf(stack).global(userTable).selectMany<{ id: string; passwordHash: string | null }>({});

const signIn = (identityToken: string, providerName: "apple" | "google" = "google") =>
  postAnonymously(stack, "/api/auth/session-exchange", {
    method: providerName,
    payload: {
      provider: providerName,
      identityToken,
      ...(providerName === "apple" && { nonce: NONCE }),
    },
  });

async function createGuest(): Promise<{ email: string; password: string }> {
  const secret = newSecret();
  const response = await requestGuest(stack, { secret });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: { email: string } };
  return { email: body.data.email, password: secret };
}

async function loggedInGuest(): Promise<string> {
  const response = await postAnonymously(stack, "/api/auth/login", await createGuest());
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

async function providerSession(): Promise<{ token: string; row: { id: string; userId: string } }> {
  const response = await signIn(await provider.token("apple"), "apple");
  expect(response.status).toBe(200);
  const { token } = (await response.json()) as { token: string };
  const [row] = (await identityRows()).slice(-1);
  if (!row) throw new Error("sign-in created no identity row");
  return { token, row };
}

async function write(token: string, type: string, payload: object): Promise<string> {
  const response = await stack.http.raw(
    "POST",
    "/api/write",
    { type, payload },
    { Authorization: `Bearer ${token}` },
  );
  return response.text();
}

describe("sign-in", () => {
  test("creates one account on first use and reuses it", async () => {
    const identityToken = await provider.token("apple", { claims: { email: "a@example.com" } });
    const before = (await userRows()).length;

    expect((await signIn(identityToken, "apple")).status).toBe(200);
    expect((await signIn(identityToken, "apple")).status).toBe(200);

    expect((await userRows()).length).toBe(before + 1);
    expect(await identityRows()).toHaveLength(1);
  });

  test("never merges two identities that carry the same e-mail", async () => {
    const claims = { email: "same@example.com", email_verified: true };
    const before = (await userRows()).length;
    await signIn(await provider.token("apple", { claims }), "apple");
    await signIn(await provider.token("google", { claims }));
    expect((await userRows()).length).toBe(before + 2);
  });

  test("the generic write route does not reach sign-in, so no requestId can cache its answer", async () => {
    const response = await postAnonymously(stack, "/api/write", {
      type: AuthExternalIdentityHandlers.signIn,
      payload: { provider: "google", identityToken: await provider.token("google") },
      requestId: "external-identity-sign-in",
    });
    expect(response.status).toBe(404);
  });

  test("without a start-data schema, sent start data creates no account", async () => {
    const before = (await userRows()).length;
    const response = await postAnonymously(stack, "/api/auth/session-exchange", {
      method: "google",
      payload: {
        provider: "google",
        identityToken: await provider.token("google"),
        startData: { coins: 1 },
      },
    });
    expect(response.status).toBe(400);
    expect((await userRows()).length).toBe(before);
  });

  test("without onSignedIn the answer carries only the session", async () => {
    const response = await signIn(await provider.token("google"));
    expect(Object.keys((await response.json()) as object).sort()).toEqual([
      "isSuccess",
      "token",
      "user",
    ]);
  });

  test("a refused token yields no session and no account", async () => {
    const before = (await userRows()).length;
    const response = await signIn(await provider.token("google", { audience: "other" }));
    const body = await response.text();
    expect(response.status).not.toBe(200);
    expect(body).toContain("invalid_identity_token");
    expect(body).not.toContain("audience");
    expect((await userRows()).length).toBe(before);
  });
});

describe("sign-in after a credential change", () => {
  test("a sign-in that began before the change gets no session", async () => {
    const identityToken = await provider.token("google");
    expect((await signIn(identityToken)).status).toBe(200);
    const [row] = (await identityRows()).slice(-1);
    // A marker ahead of the clock counts every sign-in as begun before the change.
    await markCredentialsChanged(stack.redis.redis, String(row?.userId), Date.now() + 60_000);

    const response = await signIn(identityToken);

    expect(response.status).not.toBe(200);
    expect(await response.text()).toContain("invalid_identity_token");
  });

  test("a link whose proof began before the change adds no sign-in method", async () => {
    const { row } = await providerSession();
    const before = await identityRows();
    // A marker ahead of the clock counts every proof as begun before the change.
    await markCredentialsChanged(stack.redis.redis, row.userId, Date.now() + 60_000);

    const refused = await stack.http.writeErr(
      AuthExternalIdentityHandlers.link,
      { provider: "google", identityToken: await provider.token("google") },
      freshUser(TENANT, row.userId),
    );

    expect(JSON.stringify(refused)).toContain("invalid_identity_token");
    expect(await identityRows()).toEqual(before);
  });
});

describe("guest, link and unlink", () => {
  test("the guest secret is neither returned nor stored, only its hash", async () => {
    const secret = newSecret();
    const before = new Set((await userRows()).map((user) => user.id));

    const response = await requestGuest(stack, { secret });
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toContain(secret);

    const [user] = (await userRows()).filter((row) => !before.has(row.id));
    expect(user?.passwordHash).toStartWith("$argon2");
    expect(user?.passwordHash).not.toContain(secret);
    expect(await readableEventsOf(stack.db, String(user?.id))).not.toContain(secret);
  });

  test("a secret that is too short creates no account and is not echoed", async () => {
    const secret = "a".repeat(31);
    const before = (await userRows()).length;
    const response = await requestGuest(stack, { secret });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(secret);
    expect((await userRows()).length).toBe(before);
  });

  test("a guest logs in with the address and the own secret", async () => {
    const login = await postAnonymously(stack, "/api/auth/login", await createGuest());
    expect(login.status).toBe(200);
  });

  test("linking a taken identity answers identity_taken without the owner's data", async () => {
    const identityToken = await provider.token("google");
    const payload = { provider: "google", identityToken };
    const owner = await loggedInGuest();
    expect(await write(owner, AuthExternalIdentityHandlers.link, payload)).toContain(
      '"isSuccess":true',
    );
    const [row] = (await identityRows()).slice(-1);

    const other = await write(await loggedInGuest(), AuthExternalIdentityHandlers.link, payload);

    expect(other).toContain("identity_taken");
    expect(other).not.toContain(String(row?.userId));
    expect(other).not.toContain(String(row?.id));
  });

  test("unlink ends the user's other sessions and keeps the calling one", async () => {
    const identityToken = await provider.token("google");
    await write(await loggedInGuest(), AuthExternalIdentityHandlers.link, {
      provider: "google",
      identityToken,
    });
    const [row] = (await identityRows()).slice(-1);
    const userId = String(row?.userId);
    const sessions = createSessionCallbacks({ db: stack.db });
    const user = freshUser(TENANT, userId);
    const meta = { ip: "127.0.0.1", userAgent: "test" };
    const current = await sessions.sessionCreator(user, meta);
    const other = await sessions.sessionCreator(user, meta);

    await stack.http.writeOk(
      AuthExternalIdentityHandlers.unlink,
      { id: String(row?.id) },
      { ...user, sid: current },
    );

    const status = async (sid: string) => {
      const result = await sessions.sessionChecker(sid, userId);
      return typeof result === "string" ? result : result.status;
    };
    expect(await status(current)).toBe("live");
    expect(await status(other)).toBe("revoked");
  });

  test("a session that just came from a provider token can add and remove an identity", async () => {
    const { token, row } = await providerSession();

    const linked = await write(token, AuthExternalIdentityHandlers.link, {
      provider: "google",
      identityToken: await provider.token("google"),
    });
    const marks = (
      await systemDbOf(stack)
        .global(externalIdentityTable)
        .selectMany<{ linkedWithoutFreshSignIn: boolean }>({ userId: row.userId })
    ).map((identity) => identity.linkedWithoutFreshSignIn);
    expect(marks).toEqual([false, false]);
    const unlinked = await write(token, AuthExternalIdentityHandlers.unlink, { id: row.id });

    expect(linked).toContain('"isSuccess":true');
    expect(unlinked).toContain('"isSuccess":true');
  });

  test("without a fresh sign-in or an old provider proof neither link nor unlink works", async () => {
    const { row } = await providerSession();
    const before = await identityRows();
    const plain = createTestUser({ id: row.userId, tenantId: TENANT, roles: ["User"] });
    const old = {
      ...plain,
      claims: {
        "auth-external-identity:providerSignedInAt": Math.floor(Date.now() / 1000) - 301,
      },
    };

    const daysOld = { ...plain, signedInAt: Math.floor(Date.now() / 1000) - 3 * 86_400 };

    for (const user of [plain, old, daysOld]) {
      const linked = await stack.http.writeErr(
        AuthExternalIdentityHandlers.link,
        { provider: "google", identityToken: await provider.token("google") },
        user,
      );
      const unlinked = await stack.http.writeErr(
        AuthExternalIdentityHandlers.unlink,
        { id: row.id },
        user,
      );
      expect(JSON.stringify(linked)).toContain("fresh_sign_in_required");
      expect(JSON.stringify(unlinked)).toContain("fresh_sign_in_required");
    }
    expect(await identityRows()).toEqual(before);
  });

  test("the only identity of an account without a password stays", async () => {
    const { row } = await providerSession();
    const before = await identityRows();

    const error = await stack.http.writeErr(
      AuthExternalIdentityHandlers.unlink,
      { id: row.id },
      freshUser(TENANT, row.userId),
    );

    expect(JSON.stringify(error)).toContain("last_sign_in_method");
    expect(await identityRows()).toEqual(before);
  });

  test("an account with an unconfirmed address cannot link, so no stranger pre-attaches a sign-in", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      UserHandlers.create,
      { email: "victim@example.com", displayName: "Squatter" },
      createTestUser({ roles: ["SystemAdmin"], tenantId: TENANT }),
    );
    const before = await identityRows();

    const error = await stack.http.writeErr(
      AuthExternalIdentityHandlers.link,
      { provider: "google", identityToken: await provider.token("google") },
      freshUser(TENANT, id),
    );

    expect(JSON.stringify(error)).toContain("email_not_verified");
    expect(await identityRows()).toEqual(before);
  });

  test("account deletion removes the mappings", async () => {
    await signIn(await provider.token("google"));
    const [row] = (await identityRows()).slice(-1);
    const userId = String(row?.userId);

    await externalIdentityDeleteHook(
      { db: systemDbOf(stack), registry: stack.registry, tenantId: SYSTEM_TENANT_ID, userId },
      "delete",
    );

    expect((await identityRows()).some((r) => r.userId === userId)).toBe(false);
    expect(
      stack.registry.getExtensionUsages(EXT_USER_DATA).map((usage) => usage.entityName),
    ).toContain("external-identity");
  });
});

describe("wiring", () => {
  test("without the guests option there is no guest handler", () => {
    expect(
      createAuthExternalIdentityFeature(options).writeHandlers["create-guest"],
    ).toBeUndefined();
    expect(
      createAuthExternalIdentityFeature({ ...options, guests: true }).writeHandlers["create-guest"],
    ).toBeDefined();
  });
});
