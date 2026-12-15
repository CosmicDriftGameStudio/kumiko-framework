// Shared factory for the request-side of out-of-band token flows
// (password-reset, email-verification, account-unlock). All follow the
// same shape:
//
//   POST email
//     → resolve user (system-scoped query)
//     → skip silently if user doesn't exist / is deleted / already done
//     → mint an HMAC-signed token and mail it
//     → return { kind: <successKind> } for known and unknown addresses alike
//
// Differences between the flows are four parameters (successKind, sign fn,
// default TTL, extra skip condition) + two error codes — encoded on the
// spec rather than duplicated across two near-identical handler bodies.

import {
  createSystemUser,
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { normalizeEmail, resolveHandlerMailLocale } from "../../shared/index.ts";
import { UserQueries } from "../../user/index.ts";
import { type AuthUserRow, parseAuthUserRow } from "../auth-user-row.ts";
import { AUTH_EMAIL_PAYLOAD_RATE_LIMITS } from "../email-rate-limits.ts";
import type { AuthMailLocale } from "../email-templates.ts";
import { dispatchMagicLinkMail } from "../magic-link-mail.ts";
import { MAX_RETURN_PATH_LENGTH } from "../web/return-path.ts";

// One import site of the user feature for the sign-in handlers: the user feature depends back on
// auth-email-password through tenant, so every further import site would add a cyclic import.
export async function findAuthUser(
  ctx: HandlerContext,
  as: SessionUser,
  filter: { readonly email: string } | { readonly id: string },
): Promise<AuthUserRow | null> {
  return parseAuthUserRow(await ctx.dispatch.queryAs(as, UserQueries.findForAuth, filter));
}

// For a handler whose caller already is SYSTEM (an auth route dispatching it): no identity switch.
export async function findAuthUserAsCaller(
  ctx: HandlerContext,
  filter: { readonly id: string },
): Promise<AuthUserRow | null> {
  return parseAuthUserRow(await ctx.dispatch.query(UserQueries.findForAuth, filter));
}

const RequestTokenSchema = z.object({
  email: z.email(),
  // A bad returnTo must not void the request; the mail builder drops unsafe values.
  returnTo: z.string().max(MAX_RETURN_PATH_LENGTH).optional().catch(undefined),
});

// The result is reachable through POST /api/write, so it carries neither the
// token nor the address and has the same shape for every request.
export type TokenRequestData<K extends string> = { readonly kind: K };

export type TokenRequestSpec<TName extends string, TSuccessKind extends string> = {
  readonly handlerName: TName;
  readonly successKind: TSuccessKind;
  // Per-flow, never derived here — a shared sentence would describe the
  // mechanism instead of the flow the agent is picking between.
  readonly description: string;
  readonly defaultTtlMinutes: number;
  // Feature-specific sign function. Signature matches both signResetToken
  // and signVerificationToken (thin wrappers over signed-token.ts).
  readonly sign: (
    userId: string,
    ttlMinutes: number,
    secret: string,
  ) => { token: string; expiresAt: Temporal.Instant };
  // Error code + i18nKey returned when the feature-factory wasn't given a
  // working hmacSecret. Should never happen — feature-factory validates at
  // boot — but defensive coverage for lazy secret-providers.
  readonly notConfiguredError: string;
  readonly notConfiguredI18nKey: string;
  // Extra silent-skip predicate on top of "user doesn't exist or is
  // soft-deleted". Verification skips when emailVerified is already true;
  // password-reset has no extra condition (returns false).
  readonly extraSilentSkip: (user: AuthUserRow) => boolean;
  // Trigger-less r.notification dispatched via ctx.notify on success; the
  // recipient is an anonymous email, so route:{email} delivers directly.
  readonly notificationType: string;
  // Only flows whose landing page can continue to a page (password reset) put the request's
  // returnTo into the mail link; verification and unlock ignore it.
  readonly forwardsReturnTo: boolean;
  // Default anonymous (the request side of a public flow). A flow that mints a long-lived
  // token must not be reachable by an anonymous caller and passes a narrower access.
  readonly access?: { readonly roles: readonly string[] };
};

export type TokenRequestOptions = {
  readonly hmacSecret: string;
  readonly tokenTtlMinutes?: number;
  /** App page that receives the magic-link; the handler appends `?token=…`.
   *  Apps with language-in-path routing pass a function to pick the right
   *  page for the resolved locale; everyone else keeps a plain string. */
  readonly appUrl: string | ((locale: string) => string);
  readonly appName?: string;
  /** Static fallback mail locale, used only when the request itself
   *  carries no locale signal (no X-Locale header, no usable
   *  Accept-Language) — see the locale resolution in the handler below. */
  readonly locale?: AuthMailLocale;
};

// The requester is anonymous, so ctx.tz.user is only the tenant default; the recipient's
// own profile zone is the one the expiry should be read in.
export function recipientTimeZone(user: AuthUserRow, fallbackTimeZone: string): string {
  return user.timezone && isValidIanaTimeZone(user.timezone) ? user.timezone : fallbackTimeZone;
}

export function createTokenRequestHandler<TName extends string, TSuccessKind extends string>(
  spec: TokenRequestSpec<TName, TSuccessKind>,
  opts: TokenRequestOptions,
) {
  const ttl = opts.tokenTtlMinutes ?? spec.defaultTtlMinutes;

  return defineWriteHandler<TName, typeof RequestTokenSchema, TokenRequestData<TSuccessKind>>({
    name: spec.handlerName,
    schema: RequestTokenSchema,
    access: spec.access ?? { roles: ["anonymous"] },
    // Pre-auth flows: the caller has no session, so the agent can never run them for a user.
    agent: { expose: false },
    rateLimit: { per: "ip+handler", limit: 10, windowSeconds: 60 },
    additionalRateLimits: AUTH_EMAIL_PAYLOAD_RATE_LIMITS,
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Anonymous requester has no session — looks up the target user by email via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) to mint the out-of-band token.",
    },
    description: spec.description,
    handler: async (event, ctx) => {
      if (!opts.hmacSecret) {
        // Feature-factory guards this at boot; defensive here for lazy-
        // provided secrets that show up empty at runtime.
        return writeFailure(
          new UnprocessableError(spec.notConfiguredError, {
            i18nKey: spec.notConfiguredI18nKey,
          }),
        );
      }

      const systemUser = createSystemUser(event.user.tenantId);

      const user = parseAuthUserRow(
        await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, {
          email: event.payload.email,
        }),
      );

      // Skipped requests answer exactly like issued ones (200 / isSuccess: true,
      // same data); the token only ever leaves via the mail.
      if (!user || user.isDeleted || !user.email || spec.extraSilentSkip(user)) {
        const data: TokenRequestData<TSuccessKind> = { kind: spec.successKind };
        // skip: silent no-op — uniform response prevents user-enumeration probing
        return { isSuccess: true, data };
      }

      const { token, expiresAt } = spec.sign(user.id, ttl, opts.hmacSecret);
      const issuedAt = expiresAt.subtract({ minutes: ttl }).toString();

      const locale = resolveHandlerMailLocale(ctx, opts.locale);

      await dispatchMagicLinkMail(
        ctx.notify,
        {
          handlerName: spec.handlerName,
          notificationType: spec.notificationType,
        },
        {
          // The row is ciphertext with an active KMS; the lookup normalizes,
          // so the normalized payload is the stored address.
          email: normalizeEmail(event.payload.email),
          appUrl: opts.appUrl,
          token,
          expiresAt: expiresAt.toString(),
          issuedAt,
          timeZone: recipientTimeZone(user, ctx.tz.user),
          ...(opts.appName !== undefined && { appName: opts.appName }),
          locale,
          ...(spec.forwardsReturnTo &&
            event.payload.returnTo !== undefined && { returnTo: event.payload.returnTo }),
        },
      );

      const data: TokenRequestData<TSuccessKind> = { kind: spec.successKind };
      return { isSuccess: true, data };
    },
  });
}
