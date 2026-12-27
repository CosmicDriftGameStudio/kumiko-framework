import { createHash, randomUUID } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import type { ExternalIdentityProvider } from "../constants.ts";

export const AUDIENCE = "com.example.app";
export const NONCE = "raw-nonce-from-the-app";
export const HASHED_NONCE = createHash("sha256").update(NONCE).digest("hex");

const ISSUER = { apple: "https://appleid.apple.com", google: "https://accounts.google.com" };

export async function createTestProvider() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({
    keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }],
  });

  function token(
    provider: ExternalIdentityProvider,
    options: {
      readonly claims?: JWTPayload;
      readonly issuer?: string;
      readonly audience?: string;
      readonly ageSeconds?: number;
      readonly lifetimeSeconds?: number;
    } = {},
  ): Promise<string> {
    const issuedAt = Math.floor(Date.now() / 1000) - (options.ageSeconds ?? 0);
    const nonce = provider === "apple" ? HASHED_NONCE : undefined;
    return new SignJWT({ sub: randomUUID(), nonce, ...options.claims })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(options.issuer ?? ISSUER[provider])
      .setAudience(options.audience ?? AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + (options.lifetimeSeconds ?? 600))
      .sign(privateKey);
  }

  return { keys, token };
}
