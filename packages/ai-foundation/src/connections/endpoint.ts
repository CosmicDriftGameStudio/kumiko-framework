import { lookup } from "node:dns/promises";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { HostResolutionError, resolvePublicHost } from "@cosmicdrift/kumiko-framework/http";
import { ALLOWED_PRIVATE_ENDPOINTS_ENV } from "../providers/private-endpoints.ts";
import { endpointEgressPolicy } from "../providers/provider-credentials.ts";
import { AiFoundationReasons } from "../reasons.ts";

/**
 * Whether a provider address may be called: a full http(s) URL without query string, fragment or
 * credentials (the address is shown to tenant users, so userinfo would leak a secret).
 * Provider code appends its path to the address as a string, so a `?` or `#` would swallow that
 * path and aim the call at an arbitrary path of the target. Used at write time (tenant rows) and
 * at read time (platform config), so both reject the same values.
 */
export function isValidProviderEndpoint(endpoint: string): boolean {
  if (endpoint.includes("?") || endpoint.includes("#")) return false;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (url.username !== "" || url.password !== "") return false;
    // Throws for hosts the egress guard cannot classify; the policy itself is applied at every fetch.
    endpointEgressPolicy(endpoint);
    return true;
  } catch {
    return false;
  }
}

/**
 * Rows saved before credentials were refused can still hold `https://user:pass@host`; every
 * response that shows an address to tenant users goes through this. An unparsable value is hidden
 * because it may embed the secret in a form we cannot strip.
 */
export function endpointWithoutCredentials(endpoint: string | null): string | null {
  if (endpoint === null) return null;
  try {
    const url = new URL(endpoint);
    if (url.username === "" && url.password === "" && url.search === "" && url.hash === "") {
      return endpoint;
    }
    // Query and fragment are refused on write too; older rows may carry a key there.
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Write-time twin of the egress guard, so a tenant gets a 422 on save instead of a failing call
 * later. Expects a form-valid endpoint. Every fetch re-checks, so this is feedback, not the gate.
 */
export async function isPublicProviderEndpoint(
  endpoint: string,
  lookupFn: Parameters<typeof resolvePublicHost>[1] = lookup,
): Promise<boolean> {
  if (endpointEgressPolicy(endpoint).kind === "internal") return true;
  try {
    await resolvePublicHost(new URL(endpoint), lookupFn);
    return true;
  } catch (error) {
    // An unresolvable host is no policy verdict; the fetch-time egress check runs again.
    return error instanceof HostResolutionError;
  }
}

export function assertValidProviderEndpoint(endpoint: string): void {
  if (!isValidProviderEndpoint(endpoint)) {
    throw new UnprocessableError(AiFoundationReasons.endpointInvalid, {
      message:
        "the endpoint must be a full http(s) address without credentials, query string or fragment",
    });
  }
}

export async function assertPublicProviderEndpoint(endpoint: string): Promise<void> {
  if (!(await isPublicProviderEndpoint(endpoint))) {
    throw new UnprocessableError(AiFoundationReasons.endpointNotPublic, {
      message: `the endpoint must be a public address, unless the operator lists its origin in ${ALLOWED_PRIVATE_ENDPOINTS_ENV}`,
    });
  }
}
