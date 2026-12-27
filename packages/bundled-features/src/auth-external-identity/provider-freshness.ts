import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { freshSignInFailure } from "../shared/index.ts";
import { AUTH_EXTERNAL_IDENTITY_FEATURE } from "./constants.ts";

// Lives in the signed session token and is only written after a provider token was verified. Claim
// hooks cannot reach this name (they are prefixed per feature and this one registers none), and a
// tenant switch re-resolves claims, which drops it.
const PROVIDER_SIGNED_IN_AT_CLAIM = `${AUTH_EXTERNAL_IDENTITY_FEATURE}:providerSignedInAt`;

const PROVIDER_IDENTITY_PROVEN_CLAIM = `${AUTH_EXTERNAL_IDENTITY_FEATURE}:providerIdentityProven`;
const PROVIDER_IDENTITY_ID_CLAIM = `${AUTH_EXTERNAL_IDENTITY_FEATURE}:providerIdentityId`;

export function withProviderSignIn(
  session: SessionUser,
  identity: { readonly id: string; readonly linkedWithoutFreshSignIn: boolean },
): SessionUser {
  const signedInAt = Math.floor(Date.now() / 1000);
  return {
    ...session,
    claims: {
      ...session.claims,
      [PROVIDER_SIGNED_IN_AT_CLAIM]: signedInAt,
      [PROVIDER_IDENTITY_PROVEN_CLAIM]: !identity.linkedWithoutFreshSignIn,
      [PROVIDER_IDENTITY_ID_CLAIM]: identity.id,
    },
  };
}

// Counts for link and unlink of this feature only; every other fresh-sign-in gate ignores the claim.
export function staleForIdentityChange(user: SessionUser): WriteFailure | null {
  const providerSignedInAt = user.claims?.[PROVIDER_SIGNED_IN_AT_CLAIM];
  if (
    typeof providerSignedInAt === "number" &&
    freshSignInFailure({ ...user, signedInAt: providerSignedInAt }) === null
  ) {
    return null;
  }
  return freshSignInFailure(user);
}

/** The identity the session signed in with, if it signed in with one. */
export const signedInIdentityId = (user: SessionUser): unknown =>
  user.claims?.[PROVIDER_IDENTITY_ID_CLAIM];

// A fresh sign-in through a marked identity proves no more than the session that linked it.
export function hasProvenFreshSignIn(user: SessionUser): boolean {
  if (freshSignInFailure(user) === null) return true;
  return (
    user.claims?.[PROVIDER_IDENTITY_PROVEN_CLAIM] === true && staleForIdentityChange(user) === null
  );
}
