import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { type FeatureWithEnvSchema, featureWithEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import * as z from "zod";
import type { AuthEmailPasswordOptions } from "./feature-options.ts";
import type { InviteRolePolicy } from "./handlers/invite-create.write.ts";
import { AUTH_EMAIL_PASSWORD_HANDLER_I18N, AUTH_EMAIL_PASSWORD_SCREEN_I18N } from "./i18n.ts";
import { sendsMagicLinkMail } from "./mail-notifications.ts";
import {
  registerAccountUnlockHandlers,
  registerCodeLoginHandlers,
  registerInviteHandlers,
  registerLoginHandlers,
  registerLoginLinkHandlers,
  registerQueries,
  registerSignupHandlers,
  registerTokenFlows,
} from "./register-flows.ts";
import { registerAuthNotifications } from "./register-notifications.ts";
import { changePasswordScreen } from "./screens.ts";
import {
  assertCodeLoginHasNoEmailMfaFactor,
  assertLoginMethodsValid,
  assertMfaStatusCheckerIsWired,
  assertPasswordlessHasNoPasswordOptions,
  assertSignedTokenSecretsLongEnough,
  assertSignupConsentTypesRequireOptIn,
} from "./validate-options.ts";
import { DEFAULT_LOGIN_METHODS } from "./web/constants.ts";
import { AUTH_EMAIL_PASSWORD_MAIL_I18N } from "./web/mail-i18n.ts";

/**
 * Env-vars contract for the `auth-email-password` feature.
 *
 * `JWT_SECRET` is read by `runProdApp` at boot to sign session JWTs.
 * Apps mount this feature via `createAuthEmailPasswordFeature(opts)` and
 * pass `jwtSecret` to `runProdApp` separately — declaring it here means
 * `composeEnvSchema({ features: [authFeature, ...] })` flags a missing
 * or short JWT_SECRET at the aggregated boot-validation stage instead of
 * letting it surface as a JWT-decode-failure on first login.
 *
 * `JWT_ISSUER` is optional (Hono-JWT pins the `iss` claim when set).
 */
export const authEmailPasswordEnvSchema = z.object({
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must be ≥32 chars (HS256 minimum)")
    .describe("Symmetric secret for signing session JWTs (HS256).")
    .meta({ kumiko: { pulumi: { generator: "openssl rand -base64 48", secret: true } } }),
  JWT_ISSUER: z
    .string()
    .min(1)
    .optional()
    .describe("Optional `iss` claim pinned on every minted JWT."),
});

export type {
  AccountLockoutOptions,
  AccountUnlockOptions,
  AuthEmailPasswordOptions,
  EmailChangeOptions,
  EmailVerificationOptions,
  InviteOptions,
  LoginLinkOptions,
  PasswordResetOptions,
  SignupOptions,
} from "./feature-options.ts";

// Auth feature — email+password login. Depends on the user feature for
// identity lookups (via ctx.dispatch.queryAs) and on the tenant feature for
// membership resolution. No direct imports of foreign tables.
export function createAuthEmailPasswordFeature(
  opts: AuthEmailPasswordOptions = {},
): FeatureWithEnvSchema<FeatureDefinition, typeof authEmailPasswordEnvSchema.shape> {
  assertSignedTokenSecretsLongEnough({
    passwordReset: opts.passwordReset,
    emailVerification: opts.emailVerification,
    accountUnlock: opts.accountUnlock,
  });

  const loginMethods = opts.loginMethods ?? DEFAULT_LOGIN_METHODS;
  assertLoginMethodsValid(loginMethods);
  assertPasswordlessHasNoPasswordOptions(loginMethods, {
    passwordReset: opts.passwordReset,
    accountLockout: opts.accountLockout,
    accountUnlock: opts.accountUnlock,
  });
  const passwordLogin = loginMethods.includes("password");
  const passwordless = !passwordLogin;
  const codeLogin = loginMethods.includes("code");

  const strictVerification =
    opts.emailVerification !== undefined && (opts.emailVerification.mode ?? "strict") === "strict";

  const feature: FeatureDefinition = defineFeature("auth-email-password", (r) => {
    r.describe(
      "Provides email+password authentication: the always-on handlers are `login`, `changePassword`, and `logout`; optional flows — password reset, email verification, magic-link self-signup, tenant invite, and account-unlock — are registered only when you pass their respective option objects (`passwordReset`, `emailVerification`, `signup`, `invite`, `accountUnlock`) to `createAuthEmailPasswordFeature(opts)`. The `loginLink` option adds a passwordless sign-in link: a system-only handler issues the URL (no mail), an anonymous handler redeems it once, and an anonymous handler mails a fresh one. Changing the own email address by a link mailed to the new one comes with `emailVerification`, or alone with the `emailChange` option. All magic-link flows dispatch their mail through the `delivery` feature via `ctx.notify`, so mounting any of them additionally requires `delivery`. Tokens are HMAC-signed (reset/verify/unlock) or opaque-random in Redis (signup/invite). `accountUnlock` is the self-service escape hatch for `accountLockout`'s monotonic failure-counter (#1266): confirming the mailed token clears the Redis lockout state without touching the user entity. Requires the `user` and `tenant` features, and declares `JWT_SECRET` (≥ 32 chars) in `authEmailPasswordEnvSchema` so a missing secret surfaces at boot validation rather than on the first login attempt.",
    );
    // kumiko-lint-ignore i18n-ui-strings uiHints labels are feature-registry metadata for the admin feature catalog, not yet wired to the i18n system
    r.uiHints({
      displayLabel: "Auth \u00b7 Email + Password",
      category: "identity",
      recommended: true,
      configurableOptions: [
        { key: "passwordReset", label: "Password-Reset-Flow", type: "boolean", default: true },
        {
          key: "emailVerification",
          label: "Email-Verification-Flow",
          type: "boolean",
          default: true,
        },
        { key: "signup", label: "Self-Signup-Flow", type: "boolean", default: false },
        { key: "invite", label: "Tenant-Invite-Flow", type: "boolean", default: false },
        { key: "accountUnlock", label: "Account-Unlock-Flow", type: "boolean", default: false },
        { key: "loginLink", label: "Login-Link-Flow", type: "boolean", default: false },
      ],
    });
    r.requires({ features: ["user", "tenant"] });
    // All five magic-link flows (reset/verify/signup/invite/unlock) dispatch
    // via ctx.notify → delivery must be mounted. Fail closed at boot instead
    // of silently dropping the mail.
    if (sendsMagicLinkMail(opts) || codeLogin) r.requires({ features: ["delivery"] });
    r.envSchema(authEmailPasswordEnvSchema);
    r.translations({ keys: AUTH_EMAIL_PASSWORD_MAIL_I18N });
    r.translations({ keys: AUTH_EMAIL_PASSWORD_HANDLER_I18N });

    registerAuthNotifications(r, codeLogin, passwordless, opts.loginLink !== undefined);
    if (codeLogin) r.bootCheck(({ features }) => assertCodeLoginHasNoEmailMfaFactor(features));
    const hasMfaStatusChecker = opts.mfaStatusChecker !== undefined;
    r.bootCheck(({ features }) => assertMfaStatusCheckerIsWired(features, hasMfaStatusChecker));
    const signupConsent = opts.signup ? opts.signupConsent : undefined;
    if (signupConsent) {
      r.bootCheck(({ features }) => assertSignupConsentTypesRequireOptIn(signupConsent, features));
    }

    const flags = { passwordLogin, passwordless, codeLogin, strictVerification };
    const handlers = registerLoginHandlers(r, opts, flags);
    if (passwordLogin) {
      r.translations({ keys: AUTH_EMAIL_PASSWORD_SCREEN_I18N });
      r.screen(changePasswordScreen);
    }
    if (codeLogin) registerCodeLoginHandlers(r, opts);
    registerTokenFlows(r, opts);
    const queries = registerQueries(r, opts);
    registerSignupHandlers(r, opts, flags);
    registerInviteHandlers(r, opts, flags);
    registerAccountUnlockHandlers(r, opts);
    registerLoginLinkHandlers(r, opts);

    // Read by features that hand out invitations themselves, so the role rules stay in one place.
    const inviteRolePolicy: InviteRolePolicy | undefined = opts.invite;
    return { handlers, queries, inviteRolePolicy };
  });
  return featureWithEnvSchema(feature, authEmailPasswordEnvSchema);
}
