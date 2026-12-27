import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import {
  defineFeature,
  defineWriteHandler,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { postAnonymously } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { AuthExternalIdentityHandlers } from "../constants.ts";
import { adoptIdentity, linkIdentity } from "../core.ts";
import { verifyProviderCredential } from "../credential.ts";
import { invalidIdentityToken } from "../errors.ts";
import { createAuthExternalIdentityFeature } from "../feature.ts";
import { resolveExternalIdentityOptions } from "../options.ts";
import { newSecret, readIdentityRows, readUserIds, requestGuest } from "./identity-stack.ts";
import { AUDIENCE, createTestProvider, HASHED_NONCE, NONCE } from "./test-provider.ts";

const TENANT = testTenantId(3);
const DAY_SECONDS = 86_400;
const provider = await createTestProvider();
const stranger = await createTestProvider();

const options = {
  newAccountTenantId: TENANT,
  newAccountRoles: ["User"],
  guests: true,
  apple: {
    audiences: [AUDIENCE],
    keys: provider.keys,
    revocation: { off: "these tests do not remove accounts" },
  },
  google: { audiences: [AUDIENCE], keys: provider.keys },
  freshSignInToLink: { off: "shipped apps link a guest from days-old sessions" },
};
const resolved = resolveExternalIdentityOptions(options);

// The test stack signs sessions without the access-token principal, so a handler sets it.
const tokenCaller = defineFeature("token-caller", (r) => {
  r.systemScope();
  // Both in one transaction, so that neither is older than the other.
  r.writeHandler(
    defineWriteHandler({
      name: "adopt-both",
      systemScope: true,
      schema: z.object({ apple: z.string(), google: z.string() }),
      access: { roles: ["User"] },
      description: "Adopts two marked sign-ins for the caller.",
      handler: async (event, ctx) => {
        const marked = { userId: event.user.id, linkedWithoutFreshSignIn: true };
        const first = { ...marked, provider: "apple" as const, subject: event.payload.apple };
        const adopted = await adoptIdentity(ctx, first);
        if (!adopted.isSuccess) return adopted;
        const second = { ...marked, provider: "google" as const, subject: event.payload.google };
        return adoptIdentity(ctx, second);
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "link",
      systemScope: true,
      schema: z.object({ googleToken: z.string() }),
      access: { roles: ["User"] },
      description: "Links as a caller holding an access token.",
      handler: async (event, ctx) => {
        const identity = await verifyProviderCredential(
          resolved,
          { provider: "google", identityToken: event.payload.googleToken },
          ctx.obs.log,
        );
        if (!identity) return invalidIdentityToken();
        const pat = { tokenId: "token", scopes: [], allowedQns: [] };
        return linkIdentity(ctx, resolved, { user: { ...event.user, pat }, identity });
      },
    }),
  );
});

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    createAuthEmailPasswordFeature(),
    createAuthExternalIdentityFeature(options),
    tokenCaller,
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
const isMarked = async (id: string) =>
  (await identityRows()).find((row) => row.id === id)?.linkedWithoutFreshSignIn;

const sessionOf = (id: string) => createTestUser({ id, tenantId: TENANT, roles: ["User"] });

async function newGuest() {
  const before = new Set(await readUserIds(stack));
  const secret = newSecret();
  const response = await requestGuest(stack, { secret });
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as { data: { email: string } };
  const [id] = (await readUserIds(stack)).filter((candidate) => !before.has(candidate));
  if (!id) throw new Error("no guest was created");
  return { session: sessionOf(id), credentials: { email: data.email, password: secret } };
}

const newGuestSession = async (): Promise<SessionUser> => (await newGuest()).session;

async function tokenOf(path: string, payload: object): Promise<string> {
  const response = await postAnonymously(stack, path, payload);
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

// The same account at a provider: one subject, a new token with a nonce for every use.
function providerAccount(name: "apple" | "google") {
  const sub = randomUUID();
  const payload = async () => ({
    provider: name,
    identityToken: await provider.token(name, { claims: { sub, nonce: HASHED_NONCE } }),
    nonce: NONCE,
  });
  const signIn = async () =>
    tokenOf("/api/auth/session-exchange", { method: name, payload: await payload() });
  return { sub, payload, signIn };
}

async function write(token: string, type: string, payload: object): Promise<string> {
  const headers = { Authorization: `Bearer ${token}` };
  return (await stack.http.raw("POST", "/api/write", { type, payload }, headers)).text();
}

const unlinkAs = (token: string, id: string) =>
  write(token, AuthExternalIdentityHandlers.unlink, { id });

async function newestIdentity() {
  const [row] = (await identityRows()).slice(-1);
  if (!row) throw new Error("there is no identity row");
  return row;
}

const daysOld = (user: SessionUser): SessionUser => ({
  ...user,
  signedInAt: Math.floor(Date.now() / 1000) - 3 * DAY_SECONDS,
});

const link = async (user: SessionUser, payload?: object) =>
  stack.http.writeOk<{ id: string }>(
    AuthExternalIdentityHandlers.link,
    payload ?? { provider: "google", identityToken: await provider.token("google") },
    user,
  );

const linkError = async (user: SessionUser, payload: object) =>
  JSON.stringify(await stack.http.writeErr(AuthExternalIdentityHandlers.link, payload, user));

describe("freshSignInToLink off", () => {
  test("a session without signedInAt and a days-old session link", async () => {
    for (const age of [(user: SessionUser) => user, daysOld]) {
      const user = age(await newGuestSession());

      const { id } = await link(user);

      expect((await identityRows()).find((row) => row.id === id)?.userId).toBe(user.id);
      expect(await isMarked(id)).toBe(true);
    }
  });

  test("the token of the new provider is still checked in full", async () => {
    const user = await newGuestSession();
    const before = await identityRows();
    const google = (identityToken: string) => ({ provider: "google", identityToken });
    const apple = async (nonce?: string) => ({
      provider: "apple",
      identityToken: await provider.token("apple"),
      ...(nonce !== undefined && { nonce }),
    });

    for (const payload of [
      google(await stranger.token("google")),
      google(await provider.token("google", { audience: "com.someone.else" })),
      google(await provider.token("google", { issuer: "https://issuer.invalid" })),
      google(await provider.token("google", { ageSeconds: 700 })),
      google(await provider.token("google", { ageSeconds: 200, lifetimeSeconds: 100 })),
      await apple(),
      await apple(`${NONCE}-other`),
    ]) {
      expect(await linkError(user, payload)).toContain("invalid_identity_token");
    }
    expect(await identityRows()).toEqual(before);
  });

  test("an access token still cannot link", async () => {
    const before = await identityRows();

    const error = await stack.http.writeErr(
      "token-caller:write:link",
      { googleToken: await provider.token("google") },
      await newGuestSession(),
    );

    expect(JSON.stringify(error)).toContain("fresh_sign_in_required");
    expect(await identityRows()).toEqual(before);
  });

  test("unlink keeps requiring a fresh sign-in", async () => {
    const guest = await newGuestSession();
    const { id } = await link(guest);

    for (const user of [guest, daysOld(guest)]) {
      const error = await stack.http.writeErr(AuthExternalIdentityHandlers.unlink, { id }, user);
      expect(JSON.stringify(error)).toContain("fresh_sign_in_required");
    }
    expect((await identityRows()).some((row) => row.id === id)).toBe(true);
  });
});

describe("a sign-in linked without a fresh sign-in", () => {
  test("cannot remove the owner's sign-in, not even through a second link of its own", async () => {
    const owner = providerAccount("apple");
    await owner.signIn();
    const ownerRow = await newestIdentity();
    const intruder = providerAccount("google");
    await link(daysOld(sessionOf(ownerRow.userId)), await intruder.payload());

    const intruderToken = await intruder.signIn();
    expect(await unlinkAs(intruderToken, ownerRow.id)).toContain("original_sign_in_required");

    const second = providerAccount("apple");
    await write(intruderToken, AuthExternalIdentityHandlers.link, await second.payload());
    expect((await newestIdentity()).linkedWithoutFreshSignIn).toBe(true);
    expect(await unlinkAs(await second.signIn(), ownerRow.id)).toContain(
      "original_sign_in_required",
    );
    expect(await isMarked(ownerRow.id)).toBe(false);
  });

  test("is removed by the owner after a fresh sign-in of their own", async () => {
    const owner = providerAccount("apple");
    await owner.signIn();
    const ownerRow = await newestIdentity();
    const { id } = await link(
      daysOld(sessionOf(ownerRow.userId)),
      await providerAccount("google").payload(),
    );

    expect(await unlinkAs(await owner.signIn(), id)).toContain('"unlinked":true');

    expect((await identityRows()).some((row) => row.id === id)).toBe(false);
    expect((await identityRows()).some((row) => row.id === ownerRow.id)).toBe(true);
  });

  test("signs a guest in, who keeps the guest access and removes it with that", async () => {
    const guest = await newGuest();
    const apple = providerAccount("apple");
    const { id } = await link(daysOld(guest.session), await apple.payload());
    const accounts = (await readUserIds(stack)).length;

    await apple.signIn();
    expect((await readUserIds(stack)).length).toBe(accounts);

    const guestToken = await tokenOf("/api/auth/login", guest.credentials);
    expect(await unlinkAs(guestToken, id)).toContain('"unlinked":true');
  });

  test("may be removed after signing in with it", async () => {
    const guest = await newGuest();
    const apple = providerAccount("apple");
    const { id } = await link(daysOld(guest.session), await apple.payload());

    expect(await unlinkAs(await apple.signIn(), id)).toContain('"unlinked":true');
  });

  test("of an intruder cannot remove the owner's older one, which was linked the same way", async () => {
    const { session } = await newGuest();
    const owner = providerAccount("apple");
    const intruder = providerAccount("google");
    const older = await link(daysOld(session), await owner.payload());
    const later = await link(daysOld(session), await intruder.payload());

    const intruderToken = await intruder.signIn();
    expect(await unlinkAs(intruderToken, older.id)).toContain("original_sign_in_required");
    expect(await unlinkAs(await owner.signIn(), later.id)).toContain('"unlinked":true');
    expect((await identityRows()).some((row) => row.id === older.id)).toBe(true);
  });

  test("adopted together with another one removes only itself", async () => {
    const { session } = await newGuest();
    const apple = providerAccount("apple");
    const google = providerAccount("google");
    await stack.http.writeOk(
      "token-caller:write:adopt-both",
      { apple: apple.sub, google: google.sub },
      session,
    );
    const own = (await identityRows()).filter((row) => row.userId === session.id);
    expect(own).toHaveLength(2);

    const appleToken = await apple.signIn();
    const googleToken = await google.signIn();
    const [appleRow, googleRow] = ["apple", "google"].map(
      (name) => own.find((row) => row.provider === name)?.id ?? "",
    );
    expect(await unlinkAs(appleToken, googleRow ?? "")).toContain("original_sign_in_required");
    expect(await unlinkAs(googleToken, appleRow ?? "")).toContain("original_sign_in_required");
    expect(await unlinkAs(appleToken, appleRow ?? "")).toContain('"unlinked":true');
  });

  test("is not what a link from a fresh sign-in creates", async () => {
    const guest = await newGuest();
    const token = await tokenOf("/api/auth/login", guest.credentials);

    await write(
      token,
      AuthExternalIdentityHandlers.link,
      await providerAccount("google").payload(),
    );

    expect((await newestIdentity()).linkedWithoutFreshSignIn).toBe(false);
  });
});
