import { createHash } from "node:crypto";
import { errors, type JWTVerifyGetKey, jwtVerify } from "jose";
import * as z from "zod";
import type { ExternalIdentityProvider } from "./constants.ts";

export const IDENTITY_NONCE_RULES = ["required", "when-sent"] as const;
export type IdentityNonceRule = (typeof IDENTITY_NONCE_RULES)[number];

export const DEFAULT_MAX_TOKEN_AGE_SECONDS = 300;

export type ProviderVerification = {
  readonly audiences: readonly string[];
  readonly keys: JWTVerifyGetKey;
  /** Default "required". */
  readonly nonce?: IdentityNonceRule;
  readonly maxTokenAgeSeconds?: number;
};

export type IdentityCredential = {
  readonly provider: ExternalIdentityProvider;
  readonly identityToken: string;
  readonly nonce?: string;
  /** The one-time code of Apple's native sign-in; needed to revoke the sign-in later. */
  readonly authorizationCode?: string;
};

/** What the provider signed about the account. Only `subject` is stable and always present. */
export type ProviderClaims = {
  readonly subject: string;
  readonly email?: string;
  readonly emailVerified?: boolean;
  readonly name?: string;
};

export type VerifiedIdentity =
  ({ readonly ok: true } & ProviderClaims) | { readonly ok: false; readonly reason: string };

const ISSUERS: Readonly<Record<ExternalIdentityProvider, string | string[]>> = {
  apple: "https://appleid.apple.com",
  google: ["https://accounts.google.com", "accounts.google.com"],
};

const CLOCK_TOLERANCE = "1m";

// Faults of the token itself. Anything else (key endpoint down) is an outage and must not look like a refusal.
const TOKEN_FAULT_CODE =
  /^ERR_(JWT_|JWS_|JWKS_NO_MATCHING_KEY|JWKS_MULTIPLE_MATCHING_KEYS|JOSE_ALG_NOT_ALLOWED|JOSE_NOT_SUPPORTED)/;

// The optional claims never refuse a token: a shape we do not know is simply left out.
const claimsSchema = z.object({
  sub: z.string().min(1).max(255),
  nonce: z.string().optional(),
  email: z.string().optional().catch(undefined),
  // Apple sends the flag as a string.
  email_verified: z
    .union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")])
    .optional()
    .catch(undefined),
  name: z.string().optional().catch(undefined),
});

function nonceFault(
  rule: IdentityNonceRule,
  credential: IdentityCredential,
  claimed: string | undefined,
): string | undefined {
  if (credential.nonce === undefined) {
    if (rule === "when-sent") return undefined;
    if (credential.provider === "apple") return "nonce_missing";
  }
  // The token carries the SHA-256 of the raw value only this call gets, so a token alone is useless.
  const expected =
    credential.nonce === undefined
      ? undefined
      : createHash("sha256").update(credential.nonce).digest("hex");
  return claimed === expected ? undefined : "nonce_mismatch";
}

export async function verifyIdentityToken(
  verification: ProviderVerification | undefined,
  credential: IdentityCredential,
): Promise<VerifiedIdentity> {
  // jose skips the audience check for an empty list.
  if (!verification || verification.audiences.length === 0) {
    return { ok: false, reason: "provider_off" };
  }
  try {
    const { payload } = await jwtVerify(credential.identityToken, verification.keys, {
      issuer: ISSUERS[credential.provider],
      audience: [...verification.audiences],
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "sub"],
      maxTokenAge: verification.maxTokenAgeSeconds ?? DEFAULT_MAX_TOKEN_AGE_SECONDS,
      clockTolerance: CLOCK_TOLERANCE,
    });
    const claims = claimsSchema.safeParse(payload);
    if (!claims.success) return { ok: false, reason: "bad_claims" };
    const fault = nonceFault(verification.nonce ?? "required", credential, claims.data.nonce);
    if (fault !== undefined) return { ok: false, reason: fault };
    const { sub, email, email_verified: emailVerified, name } = claims.data;
    return {
      ok: true,
      subject: sub,
      ...(email !== undefined && { email }),
      ...(emailVerified !== undefined && { emailVerified }),
      ...(name !== undefined && { name }),
    };
  } catch (error) {
    if (error instanceof errors.JOSEError && TOKEN_FAULT_CODE.test(error.code)) {
      return { ok: false, reason: error.code };
    }
    throw error;
  }
}
