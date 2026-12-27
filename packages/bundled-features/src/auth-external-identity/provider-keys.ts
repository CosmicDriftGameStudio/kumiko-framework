import { createRemoteJWKSet, type JWTVerifyGetKey } from "jose";
import type { ExternalIdentityProvider } from "./constants.ts";

const KEY_URLS: Readonly<Record<ExternalIdentityProvider, string>> = {
  apple: "https://appleid.apple.com/auth/keys",
  google: "https://www.googleapis.com/oauth2/v3/certs",
};

const KEY_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const sharedKeys = new Map<ExternalIdentityProvider, JWTVerifyGetKey>();

// One key set per provider, so that its cache serves every feature instance.
export function remoteProviderKeys(provider: ExternalIdentityProvider): JWTVerifyGetKey {
  const known = sharedKeys.get(provider);
  if (known) return known;
  // jose's ten minutes would stop new sign-ins soon after the provider's key endpoint goes down;
  // an unknown `kid` still reloads after jose's short cooldown, so a rotation does not wait for this age
  const created = createRemoteJWKSet(new URL(KEY_URLS[provider]), {
    cacheMaxAge: KEY_CACHE_MAX_AGE_MS,
  });
  sharedKeys.set(provider, created);
  return created;
}
