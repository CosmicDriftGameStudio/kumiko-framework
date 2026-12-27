import { beforeAll, describe, expect, test } from "bun:test";
import { SignJWT, UnsecuredJWT } from "jose";
import { type IdentityCredential, verifyIdentityToken } from "../verify-identity-token.ts";
import { AUDIENCE, createTestProvider, HASHED_NONCE, NONCE } from "./test-provider.ts";

let provider: Awaited<ReturnType<typeof createTestProvider>>;
beforeAll(async () => {
  provider = await createTestProvider();
});

const verify = (credential: IdentityCredential, audiences: readonly string[] = [AUDIENCE]) =>
  verifyIdentityToken({ audiences, keys: provider.keys }, credential);
const apple = (identityToken: string, nonce = NONCE) =>
  verify({ provider: "apple", identityToken, nonce });
const google = (identityToken: string, nonce?: string) =>
  verify({ provider: "google", identityToken, nonce });

const claims = () => {
  const now = Math.floor(Date.now() / 1000);
  return { sub: "s", iss: "https://accounts.google.com", aud: AUDIENCE, iat: now, exp: now + 600 };
};

describe("verifyIdentityToken", () => {
  test("accepts a valid Apple and Google token and returns the subject", async () => {
    const claimed = { claims: { sub: "subject-1" } };
    expect(await apple(await provider.token("apple", claimed))).toEqual({
      ok: true,
      subject: "subject-1",
    });
    expect(await google(await provider.token("google", claimed))).toEqual({
      ok: true,
      subject: "subject-1",
    });
  });

  test("refuses a foreign audience", async () => {
    const token = await provider.token("google", { audience: "com.example.other" });
    expect((await google(token)).ok).toBe(false);
  });

  test("refuses a foreign issuer", async () => {
    const token = await provider.token("google", { issuer: "https://evil.example" });
    expect((await google(token)).ok).toBe(false);
  });

  test("refuses an expired token", async () => {
    const token = await provider.token("google", { ageSeconds: 180, lifetimeSeconds: 60 });
    expect((await google(token)).ok).toBe(false);
  });

  test("refuses a token issued too long ago", async () => {
    const token = await provider.token("google", { ageSeconds: 600, lifetimeSeconds: 3600 });
    expect((await google(token)).ok).toBe(false);
  });

  test("refuses a wrong nonce", async () => {
    expect((await apple(await provider.token("apple"), "another-nonce")).ok).toBe(false);
  });

  test("refuses an Apple token without nonce claim", async () => {
    const token = await provider.token("apple", { claims: { nonce: undefined } });
    expect((await apple(token)).ok).toBe(false);
  });

  test("a Google token with a nonce needs the matching raw value", async () => {
    const token = await provider.token("google", { claims: { nonce: HASHED_NONCE } });
    expect((await google(token, NONCE)).ok).toBe(true);
    expect((await google(token)).ok).toBe(false);
    expect((await google(token, "another-nonce")).ok).toBe(false);
    // What an interceptor can read out of the token is not the raw value.
    expect((await google(token, HASHED_NONCE)).ok).toBe(false);
  });

  test("a Google token without a nonce is accepted only without a raw value", async () => {
    const token = await provider.token("google");
    expect((await google(token)).ok).toBe(true);
    expect((await google(token, NONCE)).ok).toBe(false);
  });

  test("refuses a token signed by a foreign key", async () => {
    const stranger = await createTestProvider();
    expect((await google(await stranger.token("google"))).ok).toBe(false);
  });

  test("refuses alg none", async () => {
    expect((await google(new UnsecuredJWT(claims()).encode())).ok).toBe(false);
  });

  test("refuses alg HS256", async () => {
    const token = await new SignJWT(claims())
      .setProtectedHeader({ alg: "HS256", kid: "test" })
      .sign(new TextEncoder().encode("a-shared-secret-of-sufficient-length!!"));
    expect((await google(token)).ok).toBe(false);
  });

  test("a provider without audiences is off", async () => {
    const identityToken = await provider.token("google");
    expect((await verify({ provider: "google", identityToken }, [])).ok).toBe(false);
  });

  test('"when-sent" accepts a token nonce without a raw value, but never a wrong one', async () => {
    const relaxed = { audiences: [AUDIENCE], keys: provider.keys, nonce: "when-sent" as const };
    const token = await provider.token("apple");
    const check = (nonce?: string) =>
      verifyIdentityToken(relaxed, { provider: "apple", identityToken: token, nonce });
    expect((await check()).ok).toBe(true);
    expect((await check(NONCE)).ok).toBe(true);
    expect((await check("another-nonce")).ok).toBe(false);
  });

  test("the maximum token age is configurable", async () => {
    const token = await provider.token("google", { ageSeconds: 600, lifetimeSeconds: 3600 });
    const result = await verifyIdentityToken(
      { audiences: [AUDIENCE], keys: provider.keys, maxTokenAgeSeconds: 900 },
      { provider: "google", identityToken: token },
    );
    expect(result.ok).toBe(true);
  });

  test("returns the signed profile claims, reading Apple's string flag", async () => {
    const token = await provider.token("apple", {
      claims: { sub: "s", email: "a@example.com", email_verified: "true", name: 7 },
    });
    expect(await apple(token)).toStrictEqual({
      ok: true,
      subject: "s",
      email: "a@example.com",
      emailVerified: true,
    });
  });
});
