import type { ProviderRoute, ProviderRouting } from "@cosmicdrift/kumiko-ai-foundation";
import { assertEuZdrConnection, effectiveProviderRouting } from "@cosmicdrift/kumiko-ai-foundation";

export function isOpenRouterEndpoint(endpoint: string): boolean {
  try {
    const { protocol, hostname } = new URL(endpoint);
    return (
      protocol === "https:" && (hostname === "openrouter.ai" || hostname.endsWith(".openrouter.ai"))
    );
  } catch {
    return false;
  }
}

/** The model listing sends the key to the endpoint too, so it gets the same check before egress. */
export function assertListingAllowedUnderEuZdr(kind: string, route: ProviderRoute): void {
  if (route.euZdrRequired === true) {
    assertEuZdrConnection(kind, route.endpoint, route.euZdrEndpoints ?? []);
  }
}

/**
 * The `provider` object a chat request to `endpoint` carries. Other OpenAI-compatible servers may
 * reject unknown body fields, so it only goes to OpenRouter. Under the EU/ZDR policy the endpoint
 * is checked against the route's allow-list once more right before egress (the resolver checked it
 * already), and `zdr`/`data_collection` are forced whatever the connection says.
 */
export function chatProviderRoutingFor(
  kind: string,
  route: ProviderRoute,
  endpoint: string | undefined,
): ProviderRouting | undefined {
  if (route.euZdrRequired === true) {
    assertEuZdrConnection(kind, endpoint, route.euZdrEndpoints ?? []);
    return effectiveProviderRouting(route.providerRouting, true);
  }
  if (endpoint === undefined || !isOpenRouterEndpoint(endpoint)) return undefined;
  return route.providerRouting;
}

export type TranscriptionProviderRouting = Pick<ProviderRouting, "zdr" | "data_collection">;

/**
 * OpenRouter's STT endpoint honours only `zdr` and `data_collection` under `provider`; `order`,
 * `only` and `allow_fallbacks` do not apply there. Under the EU/ZDR policy exactly those two are
 * forced (after the allow-list check right before egress); otherwise a connection's own pins
 * for them go to OpenRouter endpoints only.
 */
export function transcriptionProviderRoutingFor(
  kind: string,
  route: ProviderRoute,
  endpoint: string | undefined,
): TranscriptionProviderRouting | undefined {
  if (route.euZdrRequired === true) {
    assertEuZdrConnection(kind, endpoint, route.euZdrEndpoints ?? []);
    return { zdr: true, data_collection: "deny" };
  }
  if (endpoint === undefined || !isOpenRouterEndpoint(endpoint)) return undefined;
  const { zdr, data_collection } = route.providerRouting ?? {};
  if (zdr === undefined && data_collection === undefined) return undefined;
  return {
    ...(zdr !== undefined && { zdr }),
    ...(data_collection !== undefined && { data_collection }),
  };
}
