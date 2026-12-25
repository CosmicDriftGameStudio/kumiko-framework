import { withoutTrailingSlashes } from "../providers/trailing-slashes.ts";
// A fetch bound to a tenant's standard-model connection, for providers whose wire format no LLMProvider
// covers (image, music, speech streams). The key stays in the closure; the address goes through egress.

import { UnconfiguredError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import * as z from "zod";
import type { AiProviderContext } from "../ai-provider-context.ts";
import { FEATURE_NAME } from "../foundation-options.ts";
import { ModelNotSelectedError } from "../providers/availability.ts";
import { endpointEgressPolicy } from "../providers/provider-credentials.ts";
import { AiFoundationReasons } from "../reasons.ts";
import { standardChoice } from "../standard-choice.ts";
import type { AiCapability } from "../web.ts";
import { connectionFetchRecorder } from "./connection-fetch-recording.ts";
import type { ProviderRouting } from "./data-policy.ts";
import { resolveConnection } from "./resolver.ts";

export type ConnectionFetch = {
  readonly connectionId: string;
  /** The standard model of the capability; undefined when unset. */
  readonly model: string | undefined;
  fetch(path: string, init: RequestInit): Promise<Response>;
};

const jsonObjectSchema = z.record(z.string(), z.unknown());

function jsonObjectBodyOf(body: RequestInit["body"]): Record<string, unknown> | undefined {
  if (typeof body !== "string") return undefined;
  try {
    const parsed = jsonObjectSchema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // skip: not JSON, treated like any other body that is no JSON object
    return undefined;
  }
}

// The connection's routing wins over whatever the caller put into `provider`.
function withProviderRouting(
  body: Record<string, unknown> | undefined,
  routing: ProviderRouting,
): string {
  if (body === undefined) {
    throw new UnprocessableError(AiFoundationReasons.euZdrRequestNotRoutable, {
      message:
        "connection fetch cannot carry the provider routing of this connection into a body that is no JSON object",
    });
  }
  const callerProvider = jsonObjectSchema.safeParse(body["provider"]);
  return JSON.stringify({
    ...body,
    provider: { ...(callerProvider.success ? callerProvider.data : {}), ...routing },
  });
}

// A path like "@evil.example/x" or "//evil.example/x" must not move the request, and with it the
// bearer key, to another host: the result has to stay on the endpoint's origin and below its path.
function urlWithinEndpoint(endpointUrl: URL, path: string): string {
  const endpointPath = withoutTrailingSlashes(endpointUrl.pathname);
  const target =
    path.startsWith("/") && !path.startsWith("//") && !path.includes("\\")
      ? new URL(`${endpointUrl.origin}${endpointPath}${path}`)
      : undefined;
  const staysInside =
    target !== undefined &&
    target.origin === endpointUrl.origin &&
    (target.pathname === endpointPath || target.pathname.startsWith(`${endpointPath}/`));
  if (!staysInside) {
    throw new UnprocessableError(AiFoundationReasons.connectionFetchPathOutsideEndpoint, {
      message: "the request path must be a path below the connection's endpoint",
    });
  }
  return target.href;
}

export async function createConnectionFetchForTenant(
  ctx: AiProviderContext,
  tenantId: string,
  capability: AiCapability,
  handlerName = "ai-foundation:connection-fetch",
): Promise<ConnectionFetch> {
  const choice = await standardChoice(ctx, tenantId, handlerName, capability);
  if (choice.connection === undefined) {
    throw new ModelNotSelectedError({
      feature: FEATURE_NAME,
      key: choice.connectionKey,
      hint: `Choose a connection in the standard models ('${choice.connectionKey}').`,
    });
  }
  if (choice.onPlatform) {
    throw new UnprocessableError(AiFoundationReasons.connectionFetchNeedsTenantConnection, {
      message:
        "platform connections are metered; choose a tenant connection for this capability or use createLLMProviderForTenant",
    });
  }
  const resolved = await resolveConnection(ctx, tenantId, choice.connection);
  if (resolved.kind !== "openai-compatible") {
    throw new UnprocessableError(AiFoundationReasons.connectionFetchNeedsCompatibleConnection, {
      message:
        "connection fetch only works with an OpenAI-compatible connection that has an address; choose one for this capability",
    });
  }
  const { apiKey, endpoint } = resolved.route;
  // A tenant connection without routing resolves to an empty object: its body stays untouched.
  const providerRouting =
    resolved.route.providerRouting !== undefined &&
    Object.keys(resolved.route.providerRouting).length > 0
      ? resolved.route.providerRouting
      : undefined;
  if (endpoint === undefined) {
    throw new UnconfiguredError({
      feature: FEATURE_NAME,
      key: choice.connectionKey,
      hint: `Connection "${resolved.connectionId}" has no endpoint; choose a connection with an address in the standard models ('${choice.connectionKey}').`,
    });
  }
  const endpointUrl = new URL(endpoint);
  // Derived from the endpoint, never from the final URL: a caller path cannot pick the policy.
  const guardedFetch = egress(endpointEgressPolicy(endpoint));
  return {
    connectionId: resolved.connectionId,
    model: choice.model,
    // ponytail: tenant connections only, unmetered (no monthly cap); every call is recorded in ai-calls with the cost the response reports.
    fetch: async (path, init) => {
      const callerBody = jsonObjectBodyOf(init.body);
      // A request without a body carries no content the routing would have to cover (GET, DELETE).
      const routed = providerRouting !== undefined && init.body != null;
      const body = routed ? withProviderRouting(callerBody, providerRouting) : init.body;
      const url = urlWithinEndpoint(endpointUrl, path);
      const headers = new Headers(init.headers);
      if (routed) headers.delete("content-length");
      // A compatible server may run keyless (local Ollama).
      if (apiKey !== undefined) headers.set("Authorization", `Bearer ${apiKey}`);
      const requestedModel = callerBody?.["model"];
      const recorder = connectionFetchRecorder(
        ctx,
        {
          tenantId,
          providerId: resolved.connectionId,
          handlerName,
          ...(typeof requestedModel === "string" && { requestedModel }),
        },
        init.body,
        callerBody,
      );
      let response: Response;
      try {
        response = await guardedFetch(url, { ...init, headers, body });
      } catch (error) {
        await recorder.recordFailure(error);
        throw error;
      }
      return recorder.recordResponse(response);
    },
  };
}
