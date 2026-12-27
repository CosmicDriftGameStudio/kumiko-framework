import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createAuthEmailPasswordFeature } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  AuthExternalIdentityHandlers,
  AuthExternalIdentityQueries,
  createAuthExternalIdentityFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-external-identity";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { APPLE_AUDIENCE, GOOGLE_AUDIENCE, signInAuthConfig } from "../feature.ts";
import { type GameData, ownAccountOptions, ownHandlerFeature } from "../own-accounts.ts";

const TENANT = testTenantId(501);
const { publicKey, privateKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }],
});
const game: GameData = { saveGames: new Map(), oldAccounts: new Map() };
const options = ownAccountOptions(
  TENANT,
  game,
  { off: "the test signs in with Google only" },
  keys,
);

const googleToken = (subject: string) =>
  new SignJWT({ sub: subject })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer("https://accounts.google.com")
    .setAudience(GOOGLE_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(privateKey);

const NONCE = "raw-nonce-from-the-app";

async function appleCredential(subject: string) {
  const nonce = createHash("sha256").update(NONCE).digest("hex");
  const identityToken = await new SignJWT({ sub: subject, nonce })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer("https://appleid.apple.com")
    .setAudience(APPLE_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(privateKey);
  return { provider: "apple", identityToken, nonce: NONCE };
}

let stack: TestStack;

async function signInWithApple(subject: string) {
  const response = await stack.http.raw("POST", "/api/auth/session-exchange", {
    method: "apple",
    payload: await appleCredential(subject),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

async function guestToken() {
  const secret = randomBytes(32).toString("base64url");
  const created = await stack.http.raw("POST", "/api/write", {
    type: AuthExternalIdentityHandlers.createGuest,
    payload: { secret },
  });
  const { data } = (await created.json()) as { data: { email: string } };
  const response = await stack.http.raw("POST", "/api/auth/login", {
    email: data.email,
    password: secret,
  });
  return ((await response.json()) as { token: string }).token;
}

const write = (type: string, payload: unknown, token: string) =>
  stack.http.raw("POST", "/api/write", { type, payload }, { Authorization: `Bearer ${token}` });

async function unlinkOnlyIdentity(token: string) {
  const listed = await stack.http.raw(
    "POST",
    "/api/query",
    { type: AuthExternalIdentityQueries.list, payload: {} },
    { Authorization: `Bearer ${token}` },
  );
  const { data } = (await listed.json()) as { data: { rows: { id: string }[] } };
  return write(AuthExternalIdentityHandlers.unlink, { id: data.rows[0]?.id }, token);
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createAuthExternalIdentityFeature(options),
      ownHandlerFeature(options),
    ],
    anonymousAccess: { defaultTenantId: TENANT },
    authConfig: {
      ...signInAuthConfig,
      sessionExchangeHandlers: {
        ...signInAuthConfig.sessionExchangeHandlers,
        "old-google": "own-sign-in:write:google",
      },
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("own accounts", () => {
  test("the old request format creates the account together with its save game", async () => {
    const response = await stack.http.raw("POST", "/api/auth/session-exchange", {
      method: "old-google",
      payload: { idToken: await googleToken(randomUUID()) },
    });

    expect(response.status).toBe(200);
    const { user, appData } = (await response.json()) as {
      user: { id: string };
      appData: unknown;
    };
    expect(game.saveGames.has(user.id)).toBe(true);
    expect(appData).toEqual({ isNewAccount: true });
  });

  test("an account with only Apple cannot unlink it", async () => {
    const response = await unlinkOnlyIdentity(await signInWithApple(randomUUID()));

    expect(await response.text()).toContain("last_sign_in_method");
  });

  test("a guest, who also has a password, can unlink Apple", async () => {
    const guest = await guestToken();
    const credential = await appleCredential(randomUUID());
    await write(AuthExternalIdentityHandlers.link, credential, guest);

    expect((await unlinkOnlyIdentity(guest)).status).toBe(200);
  });
});
