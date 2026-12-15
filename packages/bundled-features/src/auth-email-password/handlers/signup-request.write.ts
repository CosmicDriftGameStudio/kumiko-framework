// Magic-link signup, step 1 (request).
//
// User enters an email → we mint an opaque random token, store it
// bidirectionally in Redis (token<->email), and send the activation mail
// via delivery (ctx.notify) — same as reset/verify. Unlike those: NO
// userId lookup and NO HMAC signing here (there'd be no subject — normally
// the user doesn't exist yet). Whether the email already has an account is
// deliberately decided by the confirm step, not this one.
//
// Resend: if a token is still live for this email, we invalidate it and
// mint a fresh one — the user gets a second mail with a NEW activation
// link, and the first link stops working. Deliberate: at most one live
// signup token per email at any time (see signup-token-store.ts).
//
// Always-200 (enumeration-safe): the response looks the same for every
// email, whether it's already registered or not. An email CAN already have
// an account (seeding or an earlier signup) — the actual gate sits
// deliberately in the confirm step: signup-confirm rejects an
// already-registered email instead of reusing the existing user. Here it
// stays always-200 + resend-idempotent so the request path leaks nothing;
// suppressing the link on the request side would be defense-in-depth, but
// with an enumeration risk of its own (separate concern).

import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import type { RateLimitOption } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import {
  findSignupHandoverProvider,
  resolveHandlerMailLocale,
  type SignupHandoverBinding,
} from "../../shared/index.ts";
import { AUTH_EMAIL_PAYLOAD_RATE_LIMITS } from "../email-rate-limits.ts";
import type { AuthMailLocale } from "../email-templates.ts";
import { AUTH_SELF_REGISTRATION_FEATURE } from "../self-registration-toggle.ts";
import { issueSignupActivation } from "../signup-activation.ts";
import {
  SIGNUP_CONSENT_SOURCES,
  type SignupConsentOptions,
  signupConsentLabelKey,
  storePendingSignupConsent,
} from "../signup-consent.ts";
import { storeSignupHandover, takeOverSignupHandoverForResend } from "../signup-token-store.ts";
import { MAX_RETURN_PATH_LENGTH } from "../web/return-path.ts";

const SignupRequestSchema = z.object({
  email: z.email(),
  // Cross-device try-first handover: see shared/signup-handover.ts for why the
  // grant is verified here and rebound to the signup token instead of the
  // client carrying it through the activation link.
  handover: z
    .object({
      entityType: z.string().min(1),
      token: z.string().min(1),
    })
    .optional(),
  // A bad returnTo must not void the signup; the mail builder drops unsafe values.
  returnTo: z.string().max(MAX_RETURN_PATH_LENGTH).optional().catch(undefined),
  // Malformed consent fields read as "no consent": a bad checkbox value must not void the signup.
  marketingConsent: z.boolean().optional().catch(undefined),
  source: z.enum(SIGNUP_CONSENT_SOURCES).optional().catch(undefined),
});

const HANDOVER_GRANT_VERIFY_REASON =
  "verifies a tenant-handover grant against its root row in the source tenant (read-only anchor lookup) before binding it to the signup token";

export type SignupRequestData =
  | { readonly kind: "signup-requested"; readonly expiresAt: string }
  | { readonly kind: "no-op" };

export type SignupRequestOptions = {
  /** TTL for the activation token. Default 24h — long enough that users
   *  can "activate tomorrow" without resend spam. */
  readonly tokenTtlMinutes?: number;
  /** App page that receives the magic-link; the handler appends `?token=…`
   *  and dispatches the activation mail via delivery (ctx.notify). Apps
   *  with language-in-path routing pass a function to pick the right page
   *  for the resolved locale; everyone else keeps a plain string. */
  readonly appUrl: string | ((locale: string) => string);
  readonly appName?: string;
  /** Static fallback mail locale for this handler instance, used only when
   *  the request itself carries no locale signal (no X-Locale header, no
   *  usable Accept-Language) — see the locale resolution below. */
  readonly locale?: AuthMailLocale;
};

// Each request mails a stranger's inbox, so one IP gets ten at once and then about one every six minutes;
// a real visitor needs one request plus a resend or two.
export const SIGNUP_REQUEST_IP_RATE_LIMIT = {
  per: "ip+handler",
  limit: 10,
  windowSeconds: 60 * 60,
} as const satisfies RateLimitOption;

export function createSignupRequestHandler(
  opts: SignupRequestOptions,
  consentOptions?: SignupConsentOptions,
) {
  return defineWriteHandler<"signup-request", typeof SignupRequestSchema, SignupRequestData>({
    name: "signup-request",
    schema: SignupRequestSchema,
    access: { roles: ["anonymous"] },
    rateLimit: SIGNUP_REQUEST_IP_RATE_LIMIT,
    additionalRateLimits: AUTH_EMAIL_PAYLOAD_RATE_LIMITS,
    agent: { expose: false },
    description:
      "Starts magic-link self-registration by mailing a fresh activation link to an address and invalidating any link still outstanding for it; the answer looks the same whether or not the address is already registered.",
    escapeHatch: { reason: HANDOVER_GRANT_VERIFY_REASON, grants: ["unsafeRaw"] },
    handler: async (event, ctx) => {
      // Silent no-op when off, matching the route's own always-200
      // anti-enumeration contract (registerTokenRequestRoute swallows every
      // handler failure into `{isSuccess:true}` regardless) — no mail goes
      // out, but the caller can't distinguish "disabled" from "unknown
      // email" either way. The client-visible signal is the `status` query
      // on auth-self-registration, which the signup page uses to hide its
      // own link/form instead of collecting input that silently no-ops.
      // Fail-open when the companion toggle feature isn't composed at all —
      // ctx.hasFeature() is fail-closed for *unregistered* names the moment
      // feature-toggles/tier-engine is wired, which silently kills
      // self-signup for every existing app that mounts auth-email-password
      // without also composing createAuthSelfRegistrationToggleFeature().
      // Only gate when the toggle actually exists.
      const gated = ctx.registry.getFeature(AUTH_SELF_REGISTRATION_FEATURE) !== undefined;
      if (gated && !(await ctx.hasFeature(AUTH_SELF_REGISTRATION_FEATURE))) {
        // No email address here — this fires on every no-op request, PII
        // must not accumulate in logs just for the "was this toggled off"
        // signal a support ticket needs.
        ctx.obs.log?.info("signup-request skipped: self-registration disabled");
        return { isSuccess: true, data: { kind: "no-op" } };
      }
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({
            message: "signup-request requires ctx.services.redis for the activation-token store",
          }),
        );
      }

      // Email normalization lives in the store (signup-token-store). The
      // handler passes the raw email through — one source, no drift
      // between lookup paths that lowercase differently (or not at all).
      const email = event.payload.email;

      // Read off the OLD token's binding before it's invalidated below — a
      // resend without a fresh `handover` in the payload (the common case:
      // the visitor just retyped their email) must still carry the earlier
      // verified grant over to the new token instead of silently dropping it.
      const priorBinding = await takeOverSignupHandoverForResend(ctx.services.redis, email);

      const locale = resolveHandlerMailLocale(ctx, opts.locale);
      const redis = ctx.services.redis;
      const proofLocale = requestContext.get()?.locale ?? locale;
      // A consent without a provable source is not recorded; without the option the field is ignored.
      const consentSource =
        consentOptions !== undefined && event.payload.marketingConsent === true
          ? event.payload.source
          : undefined;

      const issued = await issueSignupActivation({
        redis,
        notify: ctx.notify,
        email,
        appUrl: opts.appUrl,
        timeZone: ctx.tz.user,
        ...(event.payload.returnTo !== undefined && { returnTo: event.payload.returnTo }),
        ...(opts.tokenTtlMinutes !== undefined && { tokenTtlMinutes: opts.tokenTtlMinutes }),
        ...(opts.appName !== undefined && { appName: opts.appName }),
        ...(locale !== undefined && { locale }),
        ...(consentSource !== undefined && { marketingConsent: true }),
        // A handover grant in this request re-verifies and replaces the prior
        // binding; anything short of a fresh, verified grant (no provider
        // mounted, or verification failed) falls back to it instead —
        // dropping a still-live binding on a bad request would strand the
        // visitor's run. A throw here must never skip the mail, or the
        // signup itself silently breaks for a bug in a provider this handler
        // doesn't own.
        onTokenStored: async ({ token, ttlSeconds }) => {
          let binding: SignupHandoverBinding | null = priorBinding;
          if (event.payload.handover) {
            const { entityType, token: grantToken } = event.payload.handover;
            const provider = findSignupHandoverProvider(ctx.registry);
            if (!provider) {
              ctx.obs.log?.warn(
                "signup-request: handover payload present but no signupHandover provider mounted",
              );
            } else {
              try {
                const verified = await provider.verifyGrant({
                  db: ctx.db.unsafeRawAllTenants(),
                  registry: ctx.registry,
                  entityType,
                  token: grantToken,
                });
                if (verified) {
                  binding = verified;
                } else {
                  ctx.obs.log?.warn("signup-request: handover grant did not verify", {
                    entityType,
                  });
                }
              } catch {
                ctx.obs.log?.warn("signup-request: handover grant verification threw", {
                  entityType,
                });
              }
            }
          }
          if (binding) {
            await storeSignupHandover(redis, { token, binding, ttlSeconds });
          }
          if (consentOptions !== undefined && consentSource !== undefined) {
            await storePendingSignupConsent(redis, {
              token,
              consent: {
                source: consentSource,
                labelKey: signupConsentLabelKey(consentOptions),
                notificationTypes: [...consentOptions.notificationTypes],
                // The language the visitor saw the checkbox in; the mail locale is only a fallback.
                ...(proofLocale !== undefined && { locale: proofLocale }),
              },
              ttlSeconds,
            });
          }
        },
      });

      return {
        isSuccess: true,
        data: {
          kind: "signup-requested",
          expiresAt: issued.expiresAt,
        },
      };
    },
  });
}
