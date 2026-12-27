import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AuthExternalIdentityHandlers } from "@cosmicdrift/kumiko-bundled-features/auth-external-identity";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  createLocalJWKSet,
  decodeJwt,
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  SignJWT,
} from "jose";
import { APPLE_AUDIENCE, GOOGLE_AUDIENCE, signInAuthConfig, signInFeatures } from "../feature.ts";

const TENANT = testTenantId(500);
const NONCE = "raw-nonce-from-the-app";

// A throwaway key stands in for Apple's and Google's, so no test talks to them.
const { publicKey, privateKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }],
});

// Stands in for appleid.apple.com; the fake code is the subject it was issued for.
const appleKey = await generateKeyPair("ES256", { extractable: true });
const revokedTokens: string[] = [];
const appleRevocation = {
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: await exportPKCS8(appleKey.privateKey),
  send: async (url: string, init: RequestInit) => {
    const form = new URLSearchParams(String(init.body));
    if (url.endsWith("/auth/revoke")) {
      revokedTokens.push(String(form.get("token")));
      return new Response(null);
    }
    const idToken = await new SignJWT({ sub: String(form.get("code")) })
      .setProtectedHeader({ alg: "ES256" })
      .sign(appleKey.privateKey);
    return Response.json({ refresh_token: `refresh-${form.get("code")}`, id_token: idToken });
  },
};

type Provider = "apple" | "google";

const PROVIDERS = {
  apple: { issuer: "https://appleid.apple.com", audience: APPLE_AUDIENCE },
  google: { issuer: "https://accounts.google.com", audience: GOOGLE_AUDIENCE },
};

function identityToken(provider: Provider, subject: string, audience?: string) {
  // The app hands Apple the hashed nonce and the server the raw one.
  const nonce = provider === "apple" ? createHash("sha256").update(NONCE).digest("hex") : undefined;
  return new SignJWT({ sub: subject, nonce })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(PROVIDERS[provider].issuer)
    .setAudience(audience ?? PROVIDERS[provider].audience)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(privateKey);
}

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: signInFeatures({ tenantId: TENANT, keys, appleRevocation }),
    jobs: { consumerLane: "worker", scheduleCronJobs: false, queueNamePrefix: "sign-in-recipe" },
    anonymousAccess: { defaultTenantId: TENANT },
    authConfig: signInAuthConfig,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function credential(provider: Provider, token: string) {
  const { sub = "" } = decodeJwt(token);
  const native = provider === "apple" && { nonce: NONCE, authorizationCode: sub };
  return { provider, identityToken: token, ...native };
}

function signIn(provider: Provider, token: string) {
  return stack.http.raw("POST", "/api/auth/session-exchange", {
    method: provider,
    payload: credential(provider, token),
  });
}

async function sessionOf(response: Response) {
  expect(response.status).toBe(200);
  return (await response.json()) as { token: string; user: { id: string } };
}

async function createGuest() {
  // The device generates this once and keeps it in its secure storage.
  const secret = randomBytes(32).toString("base64url");
  const response = await stack.http.raw("POST", "/api/write", {
    type: AuthExternalIdentityHandlers.createGuest,
    payload: { secret },
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: { email: string } };
  return { email: body.data.email, password: secret };
}

describe("sign-in with Apple and Google", () => {
  test("the first sign-in creates an account, the next one finds it again", async () => {
    const subject = randomUUID();

    const first = await sessionOf(await signIn("google", await identityToken("google", subject)));
    const second = await sessionOf(await signIn("google", await identityToken("google", subject)));

    expect(first.token).toBeTypeOf("string");
    expect(second.user.id).toBe(first.user.id);
  });

  test("a token issued for another app is refused", async () => {
    const token = await identityToken("google", randomUUID(), "com.someone.else");

    const response = await signIn("google", token);

    expect(response.status).not.toBe(200);
    expect(await response.text()).toContain("invalid_identity_token");
  });
});

describe("guest account", () => {
  test("a guest signs in with address and secret, links Apple and keeps the account", async () => {
    const guest = await sessionOf(
      await stack.http.raw("POST", "/api/auth/login", await createGuest()),
    );
    const subject = randomUUID();

    const linked = await stack.http.raw(
      "POST",
      "/api/write",
      {
        type: AuthExternalIdentityHandlers.link,
        payload: credential("apple", await identityToken("apple", subject)),
      },
      { Authorization: `Bearer ${guest.token}` },
    );
    expect(linked.status).toBe(200);

    const viaApple = await sessionOf(await signIn("apple", await identityToken("apple", subject)));
    expect(viaApple.user.id).toBe(guest.user.id);

    // Unlinking revokes at Apple by itself, like deleting the account does.
    const { id } = ((await linked.json()) as { data: { id: string } }).data;
    const unlinked = await stack.http.raw(
      "POST",
      "/api/write",
      { type: AuthExternalIdentityHandlers.unlink, payload: { id } },
      { Authorization: `Bearer ${viaApple.token}` },
    );
    expect(unlinked.status).toBe(200);
    await stack.jobRunner?.dispatch("auth-external-identity:job:revoke-apple-sign-ins", {});
    await stack.drainJobs();
    expect(revokedTokens).toEqual([`refresh-${subject}`]);
  });
});
