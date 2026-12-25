// The provider route (key, endpoint, where the key came from) and the egress guard for the
// addresses providers talk to. Which key and endpoint a connection yields is decided in
// connections/resolver.ts; this module only holds the shared types and the egress policy.
//
// Server-only (pulls in the egress module). Kept out of providers/index.ts, the client-reachable
// provider barrel.

import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { type EgressPolicy, egress } from "@cosmicdrift/kumiko-framework/http";
import type { ProviderRouting } from "../connections/data-policy.ts";
import { allowedPrivateOriginOf } from "./private-endpoints.ts";

export type ProviderKeySource = "tenant" | "system" | "none";

export type ProviderRoute = {
  readonly apiKey: string | undefined;
  /** undefined = the provider's default endpoint. */
  readonly endpoint: string | undefined;
  readonly source: ProviderKeySource;
  /** OpenRouter `provider` object to send; only an adapter talking to OpenRouter uses it. */
  readonly providerRouting?: ProviderRouting | undefined;
  /**
   * The connection is marked EU only + ZDR required. The resolver already checked the endpoint;
   * an adapter that cannot send `providerRouting` on a path must refuse that path.
   */
  readonly euZdrRequired?: boolean | undefined;
  /** With `euZdrRequired`: the allow-listed endpoint origins, for the adapter's own check before egress. */
  readonly euZdrEndpoints?: readonly string[] | undefined;
};

// Secure by default: every provider address is `external`, so egress refuses private, link-local
// and loopback targets at request time. The documented self-hosted case (local Ollama / vLLM /
// faster-whisper on the same host) is an explicit operator opt-in via
// KUMIKO_AI_ALLOW_LOOPBACK_ENDPOINTS=true; then a literal loopback hostname gets `internal` with
// its own origin as the allowlist. Only literal loopback hostnames qualify, never a name that resolves to
// 127.x (DNS rebinding). Other private addresses need the operator to list their exact origin in
// KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS; that origin alone gets `internal`. An allowed name is not
// resolved or pinned, so it trusts the operator's DNS.
// allowOrigins pins scheme and port too, so a redirect to another scheme/port is rejected before
// it can receive Authorization. Same-origin redirects are still followed (the loopback target
// already holds the key); pinned by the redirect test in the openai-compat chat-http.test.ts.
export const ALLOW_LOOPBACK_ENDPOINTS_ENV = "KUMIKO_AI_ALLOW_LOOPBACK_ENDPOINTS";

function isLoopbackEndpointOptIn(): boolean {
  return process.env[ALLOW_LOOPBACK_ENDPOINTS_ENV] === "true";
}

function isLiteralLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

function endpointHostname(target: string): string {
  return new URL(target).hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
}

export function endpointEgressPolicy(target: string): EgressPolicy {
  if (isLoopbackEndpointOptIn() && isLiteralLoopbackHost(endpointHostname(target))) {
    return { kind: "internal", allowOrigins: [new URL(target).origin] };
  }
  const allowedOrigin = allowedPrivateOriginOf(target);
  return allowedOrigin === undefined
    ? { kind: "external" }
    : { kind: "internal", allowOrigins: [allowedOrigin] };
}

/** A fetch that only reaches what `endpointEgressPolicy` allows, for SDK clients that take a `fetch` option. */
export function egressFetchFor(
  endpoint: string,
  options?: { readonly timeoutMs?: number },
): typeof fetch {
  const guarded = egress(endpointEgressPolicy(endpoint));
  const timeoutMs = options?.timeoutMs;
  // @cast-boundary third-party-type-gap the SDK only ever passes a URL string; egress has no overload-compatible fetch type
  return ((input: string | URL | Request, init?: RequestInit) =>
    guarded(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      timeoutMs === undefined
        ? init
        : {
            ...init,
            signal: AbortSignal.any([
              ...(init?.signal ? [init.signal] : []),
              AbortSignal.timeout(timeoutMs),
            ]),
          },
    )) as typeof fetch;
}

export function requireProviderRoute(
  route: ProviderRoute | undefined,
  featureName: string,
): ProviderRoute {
  if (!route) {
    throw new InternalError({
      message: `${featureName}: plugin.build() needs a resolved route — build it through ai-foundation (createLLMProviderForTenant / createTranscribeProviderForTenant / createSpeechProviderForTenant), not directly`,
    });
  }
  return route;
}
