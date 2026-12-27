// An app whose clients never call link/unlink and that does both, and more, from handlers of its own.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { exportPKCS8, generateKeyPair, SignJWT } from "jose";
import { postAnonymously } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import {
  AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS,
  AuthHandlers,
} from "../../auth-email-password/web/constants.ts";
import type { AppleSend } from "../apple-client.ts";
import { AuthExternalIdentityHandlers, AuthExternalIdentityQueries } from "../constants.ts";
import { createAuthExternalIdentityFeature } from "../feature.ts";
import { resolveExternalIdentityOptions } from "../options.ts";
import { createGuestId, newSecret, readIdentityRows, readUserIds } from "./identity-stack.ts";
import { createOwnHandlersApp } from "./own-handlers-app.ts";
import { AUDIENCE, createTestProvider, HASHED_NONCE } from "./test-provider.ts";

const TENANT = testTenantId(4);
const DAY_SECONDS = 86_400;
const JOB = "auth-external-identity:job:revoke-apple-sign-ins";
const provider = await createTestProvider();
const { privateKey } = await generateKeyPair("ES256", { extractable: true });

const revoked: string[] = [];
// Stands in for appleid.apple.com: the code is "subject|refreshToken".
const fakeApple: AppleSend = async (url, init) => {
  const form = Object.fromEntries(new URLSearchParams(String(init.body)));
  if (new URL(url).pathname !== "/auth/token") {
    revoked.push(String(form["token"]));
    return new Response(null, { status: 200 });
  }
  const [subject, refreshToken] = String(form["code"]).split("|");
  const idToken = await new SignJWT({ sub: subject })
    .setProtectedHeader({ alg: "ES256" })
    .sign(privateKey);
  return Response.json({ refresh_token: refreshToken, id_token: idToken });
};

const options = {
  newAccountTenantId: TENANT,
  newAccountRoles: ["User"],
  guests: true,
  clientLinkHandlers: false,
  apple: {
    audiences: [AUDIENCE],
    keys: provider.keys,
    revocation: {
      teamId: "TEAM123456",
      keyId: "KEY1234567",
      privateKey: await exportPKCS8(privateKey),
      send: fakeApple,
      authorizationCode: "when-sent" as const,
    },
  },
  google: { audiences: [AUDIENCE], keys: provider.keys },
};
const resolved = resolveExternalIdentityOptions(options);

// An account of the app's former mapping table, by subject.
const formerAccounts = new Map<string, string>();
const resolvedWithFormer = resolveExternalIdentityOptions({
  ...options,
  findExistingUser: async (_ctx, { subject }) => {
    const userId = formerAccounts.get(subject);
    return userId === undefined ? undefined : { userId, linkedWithoutFreshSignIn: true };
  },
});

const { plain, own } = createOwnHandlersApp(resolved, resolvedWithFormer);

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    createAuthEmailPasswordFeature(),
    createAuthExternalIdentityFeature(options),
    plain,
    own,
  ],
  anonymousAccess: { defaultTenantId: TENANT },
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
    sessionExchangeHandlers: { own: "own:write:sign-in" },
  },
  jobs: { consumerLane: "worker", scheduleCronJobs: false, queueNamePrefix: "own-handlers" },
}));
subjectKeysForEachTest();

beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterAll(() => resetBlindIndexKeyForTests());
beforeEach(() => {
  revoked.length = 0;
});

const admin = createTestUser({ roles: ["SystemAdmin"], tenantId: TENANT });
const outsider = createTestUser({ roles: ["SystemAdmin"], tenantId: testTenantId(5) });
const daysOld = (id: string): SessionUser => ({
  ...createTestUser({ id, tenantId: TENANT, roles: ["User"] }),
  signedInAt: Math.floor(Date.now() / 1000) - 3 * DAY_SECONDS,
});

const identityRowsOf = (userId: string) => readIdentityRows(stack, { userId });
const userIds = () => readUserIds(stack);

async function newGuest() {
  const password = newSecret();
  const id = await createGuestId(stack, password);
  return { id, password, session: daysOld(id) };
}

const googleToken = (sub: string) =>
  provider.token("google", { claims: { sub, nonce: HASHED_NONCE } });
const linkPayload = async (subject: string, password: string) => ({
  googleToken: await googleToken(subject),
  password,
});
const refusal = async (user: SessionUser, type: string, payload: object) =>
  JSON.stringify(await stack.http.writeErr(type, payload, user));

describe("clientLinkHandlers: false", () => {
  test("answers 404 to clients for link and unlink, list stays", async () => {
    const guest = await newGuest();
    for (const [type, payload] of [
      [AuthExternalIdentityHandlers.link, { provider: "google", identityToken: "x" }],
      [AuthExternalIdentityHandlers.unlink, { id: randomUUID() }],
    ] as const) {
      const response = await stack.http.write(type, payload, guest.session);
      expect(response.status).toBe(404);
    }
    await stack.http.queryOk(AuthExternalIdentityQueries.list, {}, guest.session);
  });
});

describe("linking with the account's own password", () => {
  test("proves a days-old session and leaves the link unmarked", async () => {
    const guest = await newGuest();
    const subject = randomUUID();

    await stack.http.writeOk(
      "own:write:link",
      await linkPayload(subject, guest.password),
      guest.session,
    );

    const [row] = await identityRowsOf(guest.id);
    expect(row?.linkedWithoutFreshSignIn).toBe(false);
  });

  test("refuses a wrong password, another account's one and an access token", async () => {
    const guest = await newGuest();
    const other = await newGuest();

    for (const password of ["wrong", other.password]) {
      const payload = await linkPayload(randomUUID(), password);
      expect(await refusal(guest.session, "own:write:link", payload)).toContain(
        "invalid_credentials",
      );
    }
    const asToken = { ...(await linkPayload(randomUUID(), guest.password)), asToken: true };
    expect(await refusal(guest.session, "own:write:link", asToken)).toContain(
      "fresh_sign_in_required",
    );
    expect(await identityRowsOf(guest.id)).toEqual([]);
  });

  test("locks after the login's number of wrong guesses, then refuses the right one too", async () => {
    const guest = await newGuest();

    for (let attempt = 0; attempt < AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS; attempt++) {
      await refusal(guest.session, "own:write:link", await linkPayload(randomUUID(), "wrong"));
    }

    const right = await linkPayload(randomUUID(), guest.password);
    expect(await refusal(guest.session, "own:write:link", right)).toContain("account_locked");
    expect(await identityRowsOf(guest.id)).toEqual([]);
  });
});

describe("server helpers from a handler without systemScope", () => {
  test("find the account of a subject, only for members of the passed tenant", async () => {
    const guest = await newGuest();
    const subject = randomUUID();
    await stack.http.writeOk(
      "own:write:link",
      await linkPayload(subject, guest.password),
      guest.session,
    );
    const payload = { userId: guest.id, subject };

    expect(await stack.http.queryOk<object>("plain:query:who", payload, admin)).toEqual({
      userId: guest.id,
      owns: true,
      subjects: [subject],
    });
    expect(await stack.http.queryOk<object>("plain:query:who", payload, outsider)).toEqual({
      userId: null,
      owns: false,
      subjects: [],
    });
  });
});

describe("adoptIdentity and the own list", () => {
  test("shows which sign-in was added without a fresh sign-in", async () => {
    const guest = await newGuest();
    for (const marked of [true, false]) {
      await stack.http.writeOk(
        "own:write:adopt",
        { userId: guest.id, subject: randomUUID(), marked },
        admin,
      );
    }

    const { rows } = await stack.http.queryOk<{ rows: { linkedWithoutFreshSignIn: boolean }[] }>(
      AuthExternalIdentityQueries.list,
      {},
      guest.session,
    );

    expect(rows.map((row) => row.linkedWithoutFreshSignIn).sort()).toEqual([false, true]);
  });
});

describe("an authorization code sent after the sign-in", () => {
  const keep = (user: SessionUser, authorizationCode: string) =>
    stack.http.writeOk<{ kept: boolean }>("own:write:apple:keep", { authorizationCode }, user);

  test("is kept for the caller's own Apple sign-in only", async () => {
    const owner = await newGuest();
    const stranger = await newGuest();
    const subject = randomUUID();
    await stack.http.writeOk(
      "own:write:adopt",
      { userId: owner.id, subject, marked: false },
      admin,
    );

    expect(await keep(stranger.session, `${subject}|stolen`)).toEqual({ kept: false });
    expect(await keep(owner.session, `${randomUUID()}|unlinked`)).toEqual({ kept: false });
    expect((await identityRowsOf(owner.id))[0]?.appleRefreshToken).toBeNull();
    expect(await identityRowsOf(stranger.id)).toEqual([]);

    expect(await keep(owner.session, `${subject}|refresh-late`)).toEqual({ kept: true });
    const stored = (await identityRowsOf(owner.id))[0]?.appleRefreshToken;
    expect(stored).toStartWith("kumiko-pii:");
    expect(stored).not.toContain("refresh-late");
  });
});

describe("queueAppleRevocation", () => {
  test("revokes a token the app held itself", async () => {
    await stack.http.writeOk("own:write:queue", { refreshToken: "refresh-old" }, admin);

    await stack.jobRunner?.dispatch(JOB, {});
    await stack.drainJobs();

    expect(revoked).toContain("refresh-old");
  });
});

describe("signing in and creating accounts from a handler without systemScope", () => {
  const signIn = async (subject: string) =>
    postAnonymously(stack, "/api/auth/session-exchange", {
      method: "own",
      payload: { googleToken: await googleToken(subject) },
    });

  test("creates the account of a new subject and signs a known one in", async () => {
    const subject = randomUUID();
    const before = await userIds();

    expect((await signIn(subject)).status).toBe(200);
    const [created] = (await userIds()).filter((id) => !before.includes(id));
    expect((await signIn(subject)).status).toBe(200);

    expect(await userIds()).toHaveLength(before.length + 1);
    expect(
      (await identityRowsOf(created ?? "")).map((row) => row.linkedWithoutFreshSignIn),
    ).toEqual([false]);
  });

  test("marks the mapping findExistingUser names as of unknown origin", async () => {
    const guest = await newGuest();
    const subject = randomUUID();
    formerAccounts.set(subject, guest.id);

    expect((await signIn(subject)).status).toBe(200);

    expect((await identityRowsOf(guest.id)).map((row) => row.linkedWithoutFreshSignIn)).toEqual([
      true,
    ]);
  });

  test("creates a guest", async () => {
    const before = await userIds();

    await stack.http.writeOk("own:write:new-guest", { secret: randomUUID() }, admin);

    expect(await userIds()).toHaveLength(before.length + 1);
  });

  test("keeps the step that lends the rights closed to players and admins", async () => {
    const player = createTestUser({ id: 7, roles: ["User"], tenantId: TENANT });

    for (const caller of [player, admin]) {
      const response = await stack.http.write(
        "auth-external-identity:write:run-server-step",
        { ticket: randomUUID() },
        caller,
      );
      expect(response.status).toBe(404);
    }
  });
});
