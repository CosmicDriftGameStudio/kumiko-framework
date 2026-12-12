import type { ReauthMfaVerifier } from "../shared/index.ts";

export type PasskeyMfaVerifier = ReauthMfaVerifier;

export type AuthPasskeyFeatureOptions = {
  readonly rpId: string;
  readonly rpName: string;
  readonly origins: readonly string[];
  // Re-auth gate for adding a passkey, same shape as personal-access-tokens' mfaVerifier; wire auth-mfa's mfaVerifierFromFeature.
  readonly mfaVerifier?: PasskeyMfaVerifier;
};

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const LOCALHOST = "localhost";
const LOCALHOST_SUFFIX = ".localhost";

// Browsers treat localhost and every *.localhost name as a secure context, so WebAuthn works over http there.
function isLocalhostHost(hostname: string): boolean {
  return hostname === LOCALHOST || hostname.endsWith(LOCALHOST_SUFFIX);
}

function fail(message: string): never {
  throw new Error(`[auth-passkey] ${message}`);
}

function isHostOrSubdomainOf(host: string, rpId: string): boolean {
  return host === rpId || host.endsWith(`.${rpId}`);
}

function parseOrigin(origin: string): URL {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return fail(`origin "${origin}" is not a valid URL`);
  }
  if (url.origin !== origin) {
    return fail(
      `origin "${origin}" must be a bare origin (scheme, host, optional port), expected "${url.origin}"`,
    );
  }
  return url;
}

export function validatePasskeyOptions(opts: AuthPasskeyFeatureOptions): AuthPasskeyFeatureOptions {
  if (!HOSTNAME_PATTERN.test(opts.rpId)) {
    fail(`rpId "${opts.rpId}" must be a lowercase hostname without scheme, port or path`);
  }
  if (opts.rpName.trim() === "") fail("rpName must not be empty");
  if (opts.origins.length === 0) fail("origins must contain at least one origin");
  for (const origin of opts.origins) {
    const url = parseOrigin(origin);
    const isLocalhost = isLocalhostHost(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhost)) {
      fail(
        `origin "${origin}" must use https (http is allowed only for localhost and *.localhost)`,
      );
    }
    if (opts.rpId === LOCALHOST && url.hostname !== LOCALHOST) {
      fail(
        `origin "${origin}": the browser rejects rpId "localhost" for another host, set rpId to "${url.hostname}"`,
      );
    }
    if (!isHostOrSubdomainOf(url.hostname, opts.rpId)) {
      fail(`origin "${origin}" host must equal rpId "${opts.rpId}" or be a subdomain of it`);
    }
  }
  return opts;
}
