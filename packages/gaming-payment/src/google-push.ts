// A Pub/Sub push with authentication carries an OpenID token Google signed for the service
// account of the subscription. The body itself is not signed.
// https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions

import { ExtraRouteRejection } from "@cosmicdrift/kumiko-framework/api";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { createRemoteJWKSet, customFetch, errors, type JWTVerifyGetKey, jwtVerify } from "jose";

export type GooglePushVerification =
  | {
      /** The audience set on the push subscription; unset there, it is the push endpoint URL. */
      readonly audience: string;
      /** The service account the subscription signs its pushes with. */
      readonly serviceAccountEmail: string;
      /** Replaces the download of Google's public keys, for tests. */
      readonly keys?: JWTVerifyGetKey | undefined;
    }
  | {
      /** No authenticated push yet: every push is refused, so Google keeps it and sends it again. */
      readonly notConfigured: { readonly reason: string };
    }
  | {
      /** Unsafe: anyone who knows the path can make the server query Google Play. */
      readonly unverified: { readonly reason: string };
    };

export type GooglePushCheck = (authorization: string | undefined) => Promise<void>;

const GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const BEARER = "Bearer ";
// jose also reloads for an unknown key id, so a rotated key does not wait this long.
const KEY_CACHE_MAX_AGE_MS = 24 * 60 * 60_000;

const log = createFallbackLogger("gaming-payment:google-push");

const rejected = (status: 401 | 403 | 503) =>
  new ExtraRouteRejection(status, {
    error: {
      code: status === 503 ? "store_notification_not_checked" : "store_notification_unverified",
    },
  });

// jose throws its base error when the key download fails, a specific one for a bad sign-in.
const isKeyDownloadFailure = (error: unknown) =>
  !(error instanceof errors.JOSEError) ||
  error.code === errors.JOSEError.code ||
  error instanceof errors.JWKSTimeout;

/** Throws at setup on an incomplete declaration, so an unchecked route is always a stated choice. */
export function createGooglePushCheck(
  verification: GooglePushVerification | undefined,
): GooglePushCheck {
  if (verification === undefined) {
    throw new Error(
      "Store refunds: googlePush is required with Google Play: set audience and serviceAccountEmail of the authenticated push subscription",
    );
  }
  if ("unverified" in verification) {
    if (!verification.unverified.reason.trim()) {
      throw new Error("Store refunds: googlePush.unverified needs a reason");
    }
    return async () => {};
  }
  if ("notConfigured" in verification) {
    const { reason } = verification.notConfigured;
    if (!reason.trim()) throw new Error("Store refunds: googlePush.notConfigured needs a reason");
    return async () => {
      log.error("Refused a Google Play push: the authenticated push is not set up yet", { reason });
      throw rejected(503);
    };
  }
  const { audience, serviceAccountEmail } = verification;
  if (!audience || !serviceAccountEmail) {
    throw new Error("Store refunds: googlePush needs both audience and serviceAccountEmail");
  }
  const keys =
    verification.keys ??
    createRemoteJWKSet(new URL(GOOGLE_KEYS_URL), {
      [customFetch]: egress({ kind: "external" }),
      cacheMaxAge: KEY_CACHE_MAX_AGE_MS,
    });

  return async (authorization) => {
    if (!authorization?.startsWith(BEARER)) throw rejected(401);
    let claims: Record<string, unknown>;
    try {
      const verified = await jwtVerify(authorization.slice(BEARER.length), keys, {
        issuer: GOOGLE_ISSUERS,
        audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp"],
      });
      claims = verified.payload;
    } catch (error) {
      // Only the class of the failure: a message could quote what was sent.
      const code = error instanceof errors.JOSEError ? error.code : "key_download_failed";
      log.warn("Pub/Sub push sign-in not accepted", { code });
      throw rejected(isKeyDownloadFailure(error) ? 503 : 403);
    }
    if (claims["email"] !== serviceAccountEmail || claims["email_verified"] !== true) {
      log.warn("Pub/Sub push signed by another service account");
      throw rejected(403);
    }
  };
}
