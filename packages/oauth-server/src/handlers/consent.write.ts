import { credentialsChangedSince } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { freshSignInFailure } from "@cosmicdrift/kumiko-bundled-features/shared/fresh-sign-in";
import {
  type BeforeTransactionResult,
  defineWriteHandler,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  FrameworkReasons,
  UnprocessableError,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  type AuthorizeOutcome,
  authorizeParamsSchema,
  redirectWithParams,
  type ValidAuthorizeRequest,
  validateAuthorizeRequest,
} from "../authorize-request.ts";
import {
  CONSENT_ACCOUNT_CHANGED_I18N_KEY,
  CONSENT_REFUSAL_I18N_KEYS,
  OauthErrors,
} from "../constants.ts";
import type { ResolvedOauthOptions } from "../options.ts";
import { createAuthorizationCode } from "../token-flow.ts";

export type ConsentResult = { readonly redirectTo: string };

const CONSENT_RATE_LIMIT = { per: "user+handler", limit: 30, windowSeconds: 60 } as const;

// The client metadata fetch is external I/O, so it runs before the transaction opens.
async function validateBeforeTransaction(
  options: ResolvedOauthOptions,
  payload: Parameters<typeof validateAuthorizeRequest>[0],
): Promise<BeforeTransactionResult<ValidAuthorizeRequest>> {
  const outcome: AuthorizeOutcome = await validateAuthorizeRequest(payload, options);
  if (outcome.kind === "valid") return { isSuccess: true, data: outcome };
  return writeFailure(
    new UnprocessableError(OauthErrors.authorizeRequestInvalid, {
      details: { cause: outcome.kind === "reject-page" ? outcome.reason : outcome.error },
    }),
  );
}

// The page names a user and a tenant, but the code is bound to the session's: a switch in another tab must
// not connect an account the user did not see.
const consentGrantSchema = authorizeParamsSchema.extend({
  shownUserId: z.string().max(64),
  shownTenantId: z.string().max(64),
});

export function createConsentGrantHandler(options: ResolvedOauthOptions) {
  return defineWriteHandler({
    name: "consent-grant",
    schema: consentGrantSchema,
    access: {
      openToAll: {
        reason:
          "any signed-in user may approve a client for their own account; the code is bound to the caller's own user id and session tenant",
      },
    },
    systemScope: true,
    rateLimit: CONSENT_RATE_LIMIT,
    agent: { expose: false },
    description: `Approves an OAuth client for the signed-in user in the current tenant and returns the redirect that hands a single-use authorization code (valid ${options.codeTtlSeconds} seconds) to the client.`,
    beforeTransaction: async (event) => {
      // Taken before the client fetch: a password or MFA change during it must refuse this consent.
      const startedAtMs = Date.now();
      const stale = freshSignInFailure(event.user);
      if (stale) return stale;
      const { shownUserId, shownTenantId } = event.payload;
      if (shownUserId !== event.user.id || shownTenantId !== event.user.tenantId) {
        return writeFailure(
          new UnprocessableError(OauthErrors.consentAccountChanged, {
            i18nKey: CONSENT_ACCOUNT_CHANGED_I18N_KEY,
          }),
        );
      }
      const validated = await validateBeforeTransaction(options, event.payload);
      if (!validated.isSuccess) return validated;
      return { isSuccess: true, data: { ...validated.data, startedAtMs } };
    },
    handler: async (event, ctx) => {
      const request = event.prepared;
      const refusal = await options.mcpTokens.canIssue(ctx, {
        tenantId: event.user.tenantId,
        userId: event.user.id,
      });
      if (refusal !== null) {
        return writeFailure(
          new UnprocessableError(OauthErrors.connectionRefused, {
            i18nKey: CONSENT_REFUSAL_I18N_KEYS[refusal],
            details: { cause: refusal },
          }),
        );
      }
      // The session was checked before the client fetch, so the credentials are checked again here.
      if (await credentialsChangedSince(ctx.services.redis, event.user.id, request.startedAtMs)) {
        return writeFailure(
          new UnprocessableError(FrameworkReasons.freshSignInRequired, {
            i18nKey: "errors.freshSignInRequired",
          }),
        );
      }
      const code = await createAuthorizationCode(ctx, options, {
        clientId: request.client.clientId,
        redirectUri: request.redirectUri,
        codeChallenge: request.codeChallenge,
        userId: event.user.id,
        tenantId: event.user.tenantId,
        scopes: request.scopes,
        issuedAtMs: request.startedAtMs,
      });
      const result: ConsentResult = {
        redirectTo: redirectWithParams(request.redirectUri, options.issuer, {
          code,
          state: request.state,
        }),
      };
      return { isSuccess: true, data: result };
    },
  });
}

export function createConsentDenyHandler(options: ResolvedOauthOptions) {
  return defineWriteHandler({
    name: "consent-deny",
    schema: authorizeParamsSchema,
    access: {
      openToAll: {
        reason: "any signed-in user may decline a client; nothing is stored",
      },
    },
    rateLimit: CONSENT_RATE_LIMIT,
    agent: { expose: false },
    description:
      "Declines an OAuth client and returns the redirect that reports access_denied to it.",
    beforeTransaction: (event) => validateBeforeTransaction(options, event.payload),
    handler: async (event) => {
      const request = event.prepared;
      const result: ConsentResult = {
        redirectTo: redirectWithParams(request.redirectUri, options.issuer, {
          error: "access_denied",
          state: request.state,
        }),
      };
      return { isSuccess: true, data: result };
    },
  });
}
