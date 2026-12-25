// Data-handling policy of a connection: OpenRouter provider routing (ZDR, data collection,
// fallbacks, provider order) and the "EU only + ZDR required" mark. The mark is enforced in the
// resolver, so every adapter and every request path fails closed, not only the ones that read it.

import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { AiFoundationReasons } from "../reasons.ts";

const PROVIDER_SLUG = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
const providerSlugList = z.array(z.string().regex(PROVIDER_SLUG)).min(1).max(20);

/** OpenRouter's `provider` request object, limited to the fields a connection may pin. */
export const providerRoutingSchema = z.strictObject({
  zdr: z.boolean().optional(),
  data_collection: z.enum(["allow", "deny"]).optional(),
  allow_fallbacks: z.boolean().optional(),
  order: providerSlugList.optional(),
  only: providerSlugList.optional(),
});

export type ProviderRouting = z.infer<typeof providerRoutingSchema>;

export const DEFAULT_EU_ZDR_ENDPOINTS: readonly string[] = ["https://eu.openrouter.ai"];

export type ConnectionOrigin = "tenant" | "platform" | "adapter";

export type ConnectionDataPolicy = {
  readonly connectionId: string;
  readonly origin: ConnectionOrigin;
  /**
   * true for a tenant connection marked "EU only + ZDR required": every request goes to an
   * allow-listed EU endpoint with `zdr: true` and `data_collection: "deny"`, or is refused.
   * Platform connections and adapters carry no own mark; they report true exactly when the app
   * sets `enforceEuZdr` (an adapter is then refused at resolution anyway).
   */
  readonly euZdrRequired: boolean;
  /** The routing sent with every request, including what the EU/ZDR mark forces. */
  readonly providerRouting: ProviderRouting | undefined;
};

function invalidRouting(message: string): UnprocessableError {
  return new UnprocessableError(AiFoundationReasons.providerRoutingInvalid, { message });
}

/** Parses a submitted or stored routing; null/undefined = none. Anything else malformed throws. */
export function parseProviderRouting(value: unknown): ProviderRouting | undefined {
  if (value === null || value === undefined) return undefined;
  const parsed = providerRoutingSchema.safeParse(value);
  if (!parsed.success) {
    throw invalidRouting(
      "providerRouting accepts zdr, data_collection (allow|deny), allow_fallbacks, order and only",
    );
  }
  return parsed.data;
}

function httpsOrigin(address: string): string | undefined {
  try {
    const url = new URL(address);
    return url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether an endpoint sits on one of the allow-listed EU origins. Compared by origin, so a path
 * (`/api/v1`) is free but another host, port or scheme is not. Only https entries count, except a
 * literal loopback entry the operator configured on purpose (local stand-ins in tests).
 */
export function isEuZdrEndpoint(endpoint: string, allowedEndpoints: readonly string[]): boolean {
  let origin: string;
  try {
    origin = new URL(endpoint).origin;
  } catch {
    return false;
  }
  return allowedEndpoints.some((allowed) => {
    const allowedOrigin = httpsOrigin(allowed) ?? loopbackOrigin(allowed);
    return allowedOrigin !== undefined && allowedOrigin === origin;
  });
}

function loopbackOrigin(address: string): string | undefined {
  try {
    const url = new URL(address);
    const isLoopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "http:" && isLoopback ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** The routing a request must carry: the EU/ZDR mark overrides whatever the row says. */
export function effectiveProviderRouting(
  routing: ProviderRouting | undefined,
  euZdrRequired: boolean,
): ProviderRouting | undefined {
  if (!euZdrRequired) return routing;
  return { ...routing, zdr: true, data_collection: "deny" };
}

/**
 * For adapters: throws when a route marked EU only + ZDR reaches a request path that cannot carry
 * the provider routing, so such a request is refused instead of leaving the EU/ZDR guarantee.
 */
export function refuseUnroutableEuZdrRequest(
  route: { readonly euZdrRequired?: boolean | undefined },
  requestKind: string,
): void {
  if (route.euZdrRequired === true) {
    throw new UnprocessableError(AiFoundationReasons.euZdrRequestNotRoutable, {
      message: `${requestKind} cannot carry the EU/ZDR provider routing; the connection is bound to EU only + ZDR`,
    });
  }
}

/** Throws unless a connection marked EU only + ZDR is an OpenAI-compatible one on an EU endpoint. */
export function assertEuZdrConnection(
  kind: string,
  endpoint: string | null | undefined,
  allowedEndpoints: readonly string[],
): void {
  const allowed =
    kind === "openai-compatible" &&
    endpoint !== null &&
    endpoint !== undefined &&
    isEuZdrEndpoint(endpoint, allowedEndpoints);
  if (!allowed) {
    throw new UnprocessableError(AiFoundationReasons.euZdrEndpointNotAllowed, {
      message: `a connection bound to EU only + ZDR must be openai-compatible with one of these endpoints: ${allowedEndpoints.join(", ")}`,
      details: { allowedEndpoints: [...allowedEndpoints] },
    });
  }
}
