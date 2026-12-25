import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { authorizeParamsSchema, validateAuthorizeRequest } from "../authorize-request.ts";
import type { ConnectionRefusal } from "../constants.ts";
import { clientHostOf, type ResolvedOauthOptions } from "../options.ts";
import { isLoopbackHost, redirectHostOf } from "../redirect-uri.ts";

export type ConsentContext =
  | {
      readonly kind: "ready";
      /** Host of the client id: the verified sender, unlike the name the client calls itself. */
      readonly clientHost: string;
      /** What the lists call the client: the app's label for a known client id, else its host. */
      readonly clientLabel: string;
      readonly clientName: string;
      readonly redirectHost: string;
      readonly isLoopbackOnly: boolean;
      readonly tenantId: string;
      readonly scopes: readonly string[];
      /** Days without use after which a connection asks again, and its fixed maximum: the page names both. */
      readonly refreshIdleDays: number;
      readonly connectionMaxDays: number;
      /** Set when allowing would fail: the page says why instead of offering to connect. */
      readonly refusal?: ConnectionRefusal;
    }
  | { readonly kind: "rejected"; readonly reason: string };

// Each call may fetch an external metadata document, so it is limited like the decisions.
const CONSENT_CONTEXT_RATE_LIMIT = { per: "user+handler", limit: 30, windowSeconds: 60 } as const;

export function createConsentContextQuery(options: ResolvedOauthOptions) {
  return defineQueryHandler({
    name: "consent-context",
    schema: authorizeParamsSchema,
    access: {
      openToAll: {
        reason:
          "any signed-in user may see what a client asks for before deciding; the result contains only data the client itself published plus the caller's own session tenant",
      },
    },
    rateLimit: CONSENT_CONTEXT_RATE_LIMIT,
    agent: { expose: false },
    description:
      "Describes an authorization request for the consent page: client name, the host the result is sent to, the tenant the token will be bound to and the requested scopes.",
    handler: async (event, ctx): Promise<ConsentContext> => {
      const outcome = await validateAuthorizeRequest(event.payload, options);
      if (outcome.kind === "reject-page") return { kind: "rejected", reason: outcome.reason };
      if (outcome.kind === "redirect-error") {
        return { kind: "rejected", reason: outcome.error };
      }
      const redirectHost = redirectHostOf(outcome.redirectUri);
      const refusal = await options.mcpTokens.canIssue(ctx, {
        tenantId: ctx.user.tenantId,
        userId: ctx.user.id,
      });
      return {
        kind: "ready",
        clientHost: clientHostOf(outcome.client.clientId),
        clientLabel: options.clientLabelFor(outcome.client.clientId),
        clientName: outcome.client.clientName,
        redirectHost,
        isLoopbackOnly: isLoopbackHost(redirectHost),
        tenantId: ctx.user.tenantId,
        scopes: outcome.scopes,
        refreshIdleDays: options.refreshIdleDays,
        connectionMaxDays: options.connectionMaxDays,
        ...(refusal !== null && { refusal }),
      };
    },
  });
}
