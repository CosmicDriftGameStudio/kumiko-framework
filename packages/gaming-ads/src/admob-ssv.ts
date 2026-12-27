// AdMob server-side verification (SSV): checks that a reward callback was signed by Google.
//
// The signature covers the query string up to (excluding) `&signature=`, percent-decoded: Google's
// reference verifier (Tink RewardedAdsVerifier) reads it through java.net.URI#getQuery, which
// decodes, so `custom_data=a%3Ab` is signed as `custom_data=a:b`. Re-serializing parsed params
// would change order and bytes, so the signed content is cut out of the raw string, then decoded.
// https://developers.google.com/admob/android/ssv

import { verify } from "node:crypto";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import { GOOGLE_VERIFIER_KEYS_URL } from "./constants.ts";
import type { VerifierKeysFetcher } from "./options.ts";

const log = createFallbackLogger("ad-reward");

const KEY_CACHE_MAX_AGE_MS = 24 * 60 * 60_000;
const REFETCH_MIN_INTERVAL_MS = 60_000;
// A hung key download must not hold the callback open.
const KEY_FETCH_TIMEOUT_MS = 5_000;

const verifierKeysSchema = z.object({
  keys: z.array(z.object({ keyId: z.number(), pem: z.string(), base64: z.string() })),
});

/** `signedContent` is the decoded query Google signed; read parameters from it, never from the raw URL. */
export type AdmobSsvVerdict =
  | { readonly verdict: "valid"; readonly signedContent: string }
  | { readonly verdict: "invalid" }
  | { readonly verdict: "keys_unavailable" };

const KEY_NOT_YET_KNOWN = Symbol("key-not-yet-known");

const INVALID: AdmobSsvVerdict = { verdict: "invalid" };

export type AdmobSsvVerifier = {
  /** `requestUrl` is the full request URL; only its raw query string is read. */
  readonly verifyRequest: (requestUrl: string) => Promise<AdmobSsvVerdict>;
};

type SignedQuery = { signedContent: string; signature: string; keyId: number };

/** The callback must end in exactly `signature=...&key_id=...`; anything else is not Google's format. */
function splitSignedQuery(rawQuery: string): SignedQuery | undefined {
  const signatureStart = rawQuery.lastIndexOf("&signature=");
  if (signatureStart === -1) return undefined;
  const trailing = new URLSearchParams(rawQuery.slice(signatureStart + 1));
  const names = [...trailing.keys()];
  if (names.length !== 2 || names[0] !== "signature" || names[1] !== "key_id") return undefined;
  const signature = trailing.get("signature");
  const keyId = Number(trailing.get("key_id"));
  if (!signature || !Number.isInteger(keyId)) return undefined;
  let signedContent: string;
  try {
    signedContent = decodeURIComponent(rawQuery.slice(0, signatureStart));
  } catch {
    // malformed percent-encoding cannot be a Google-signed query
    return undefined;
  }
  return { signedContent, signature, keyId };
}

export function createAdmobSsvVerifier(options: {
  readonly fetchVerifierKeys: VerifierKeysFetcher | undefined;
}): AdmobSsvVerifier {
  const send = egress({ kind: "external" });
  const fetchVerifierKeys: VerifierKeysFetcher =
    options.fetchVerifierKeys ??
    (async () => {
      const response = await send(GOOGLE_VERIFIER_KEYS_URL, {
        signal: AbortSignal.timeout(KEY_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`verifier keys answered ${response.status}`);
      return response.json();
    });

  let keyCache: { pemByKeyId: Map<number, string>; fetchedAt: number } | undefined;
  let lastFetchAttemptAt = Number.NEGATIVE_INFINITY;
  let fetchInFlight: Promise<void> | undefined;

  async function loadKeys(): Promise<void> {
    lastFetchAttemptAt = Date.now();
    const { keys } = verifierKeysSchema.parse(await fetchVerifierKeys());
    keyCache = {
      pemByKeyId: new Map(keys.map((key) => [key.keyId, key.pem])),
      fetchedAt: Date.now(),
    };
  }

  // The async wrapper turns a synchronously throwing fetcher into a rejection, so .finally always runs.
  function refreshKeys(): Promise<void> {
    fetchInFlight ??= loadKeys().finally(() => {
      fetchInFlight = undefined;
    });
    return fetchInFlight;
  }

  // While a list is held, download attempts, also for an expired list, are spaced by
  // REFETCH_MIN_INTERVAL_MS; meanwhile the held list keeps serving, so a Google outage neither hammers the endpoint nor
  // locks out verification. A key id missing from a list that was not loaded just now is
  // "unknown_yet" (rotation), not forged. Throws only when no key list is held and none can be loaded.
  async function findPem(keyId: number): Promise<string | typeof KEY_NOT_YET_KNOWN | undefined> {
    const now = Date.now();
    const needsRefresh =
      !keyCache ||
      now - keyCache.fetchedAt > KEY_CACHE_MAX_AGE_MS ||
      !keyCache.pemByKeyId.has(keyId);
    let refreshedNow = false;
    if (needsRefresh) {
      // Without a held list every call tries: a back-off would lose each reward that arrives in it.
      if (!keyCache || fetchInFlight || now - lastFetchAttemptAt >= REFETCH_MIN_INTERVAL_MS) {
        try {
          await refreshKeys();
          refreshedNow = true;
        } catch (err) {
          if (!keyCache) throw err;
          log.warn("AdMob SSV key refresh failed, serving the held keys", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
    const pem = keyCache?.pemByKeyId.get(keyId);
    if (pem !== undefined || refreshedNow) return pem;
    return KEY_NOT_YET_KNOWN;
  }

  async function verifyRequest(requestUrl: string): Promise<AdmobSsvVerdict> {
    const queryStart = requestUrl.indexOf("?");
    if (queryStart === -1) return INVALID;
    const signed = splitSignedQuery(requestUrl.slice(queryStart + 1));
    if (!signed) return INVALID;

    let pem: Awaited<ReturnType<typeof findPem>>;
    try {
      pem = await findPem(signed.keyId);
    } catch (err) {
      log.error("AdMob SSV verifier keys unavailable", {
        error: err instanceof Error ? err.message : String(err),
      });
      return { verdict: "keys_unavailable" };
    }
    if (pem === KEY_NOT_YET_KNOWN) {
      log.warn("AdMob SSV key id not in the held key list, refresh is backed off or failed", {
        keyId: signed.keyId,
      });
      return { verdict: "keys_unavailable" };
    }
    if (!pem) return INVALID;

    try {
      const isValid = verify(
        "sha256",
        Buffer.from(signed.signedContent),
        { key: pem, dsaEncoding: "der" },
        Buffer.from(signed.signature, "base64url"),
      );
      return isValid ? { verdict: "valid", signedContent: signed.signedContent } : INVALID;
    } catch {
      // an unparsable key or signature is a failed verification, not a server error
      return INVALID;
    }
  }

  return { verifyRequest };
}
