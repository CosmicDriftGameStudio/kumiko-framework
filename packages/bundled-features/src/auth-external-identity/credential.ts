import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { decodeJwt } from "jose";
import * as z from "zod";
import { type AppleGrant, logAppleSignInIrrevocable } from "./apple-client.ts";
import {
  AUTH_EXTERNAL_IDENTITY_FEATURE,
  EXTERNAL_IDENTITY_PROVIDERS,
  type ExternalIdentityProvider,
} from "./constants.ts";
import type { ResolvedExternalIdentityOptions } from "./options.ts";
import {
  type IdentityCredential,
  type ProviderClaims,
  verifyIdentityToken,
} from "./verify-identity-token.ts";

// Flat on purpose: boot collects the input keys of a write handler from an object schema.
export const credentialSchema = z.object({
  provider: z.enum(EXTERNAL_IDENTITY_PROVIDERS),
  identityToken: z.string().min(1).max(8192),
  nonce: z.string().min(1).max(256).optional(),
  authorizationCode: z.string().min(1).max(2048).optional(),
});

// The private field makes the type nominal and only the type is exported from the feature, so the
// core functions cannot be handed a subject that no token check produced.
export class VerifiedProviderIdentity {
  readonly #claims: ProviderClaims;
  readonly #appleGrant: AppleGrant | undefined;
  readonly provider: ExternalIdentityProvider;
  /** The token carried the hash of a nonce the app sent, so a captured token alone does not do. */
  readonly nonceBound: boolean;
  /** When the check began: credentials changed after this refuse the sign-in. */
  readonly startedAtMs: number;

  constructor(
    provider: ExternalIdentityProvider,
    claims: ProviderClaims,
    nonceBound: boolean,
    startedAtMs: number,
    appleGrant?: AppleGrant,
  ) {
    this.#appleGrant = appleGrant;
    this.provider = provider;
    this.#claims = claims;
    this.nonceBound = nonceBound;
    this.startedAtMs = startedAtMs;
  }

  get claims(): ProviderClaims {
    return this.#claims;
  }

  get appleGrant(): AppleGrant | undefined {
    return this.#appleGrant;
  }
}

/**
 * The verified identity, or undefined. The reason of a refusal goes to the log only. With Apple
 * revocation on this asks Apple, so a handler calls it in `beforeTransaction`.
 */
export async function verifyProviderCredential(
  options: ResolvedExternalIdentityOptions,
  credential: IdentityCredential,
  logger: Parameters<typeof createFallbackLogger>[1],
): Promise<VerifiedProviderIdentity | undefined> {
  const startedAtMs = Date.now();
  const { provider, authorizationCode } = credential;
  const refuse = (reason: string) => {
    createFallbackLogger(AUTH_EXTERNAL_IDENTITY_FEATURE, logger).info?.("identity token refused", {
      provider,
      reason,
    });
    return undefined;
  };
  const verified = await verifyIdentityToken(options.providers[provider], credential);
  if (!verified.ok) return refuse(verified.reason);
  const { ok: _ok, ...claims } = verified;
  const revocation = provider === "apple" ? options.appleRevocation : undefined;
  if (revocation?.codeRequired && authorizationCode === undefined) {
    return refuse("authorization_code_missing");
  }
  // The token is verified, so its audience is one of ours: the client id the code was issued to.
  const clientId = [decodeJwt(credential.identityToken).aud]
    .flat()
    .find((aud) => aud !== undefined && options.providers[provider].audiences.includes(aud));
  const appleGrant =
    revocation && authorizationCode !== undefined && clientId !== undefined
      ? await revocation.client.exchange(authorizationCode, clientId, claims.subject)
      : undefined;
  if (revocation && authorizationCode !== undefined && !appleGrant) logAppleSignInIrrevocable();
  // A sent nonce was checked against the token in every mode.
  const nonceBound = credential.nonce !== undefined;
  return new VerifiedProviderIdentity(provider, claims, nonceBound, startedAtMs, appleGrant);
}
