import type { AuthMailLocale } from "./email-templates.ts";
import type { InviteCreateOptions } from "./handlers/invite-create.write.ts";
import type { LoginLinkOptions as LoginLinkFlowOptions } from "./handlers/issue-login-link.write.ts";
import type { LoginHandlerOptions } from "./handlers/login.write.ts";
import type { RequestAccountUnlockOptions } from "./handlers/request-account-unlock.write.ts";
import type { LoginCodeOptions } from "./handlers/request-login-code.write.ts";
import type { SignupRequestOptions } from "./handlers/signup-request.write.ts";
import type { SignupConsentOptions } from "./signup-consent.ts";
import type { LoginMethod } from "./web/constants.ts";

// Opt-in configuration for the password-reset flow. When omitted the
// request-password-reset / reset-password handlers are not registered —
// the framework-level routes stay 404 and callers know the flow is off.
// Also gates the system-only request-initial-password handler (same secret, appUrl, mail setup).
export type PasswordResetOptions = {
  readonly hmacSecret: string;
  readonly tokenTtlMinutes?: number;
  // App page that receives the magic-link; the handler appends `?token=…` and
  // sends the mail via delivery (ctx.notify). No sendResetEmail callback — the
  // app mounts `delivery` + a mail channel instead. Apps with language-in-path
  // routing may pass a function to pick the right page for the resolved
  // locale instead of a plain string.
  readonly appUrl: string | ((locale: string) => string);
  readonly appName?: string;
  readonly locale?: AuthMailLocale;
};

// Opt-in configuration for the email-verification flow. mode="strict"
// forces login to fail with email_not_verified when the flag is false;
// "off" registers the handlers without login-gating (useful during
// rollout so existing accounts keep working). Default: strict — if you
// wire verification at all, you probably want it enforced.
export type EmailVerificationOptions = {
  readonly hmacSecret: string;
  readonly tokenTtlMinutes?: number;
  readonly mode?: "strict" | "off";
  // App page that receives the magic-link; the handler appends `?token=…` and
  // sends via delivery (ctx.notify). No sendVerificationEmail callback. Apps
  // with language-in-path routing may pass a function to pick the right page
  // for the resolved locale instead of a plain string.
  readonly appUrl: string | ((locale: string) => string);
  readonly appName?: string;
  readonly locale?: AuthMailLocale;
};

// Brute-force protection on the login handler. Omit for the defaults
// (5 failures → 15-minute lock). Set the dial knobs to override.
//
// Storage: Redis (keyed by userId). Without ctx.services.redis the handler skips
// lockout entirely — login still works, but brute-force protection falls
// back to the IP-rate-limiter. Counter is monotonic: only a successful
// login resets it, so after a lockout expires the next wrong password
// re-locks on attempt 1 (strict semantic — see lockout-store.ts for
// rationale).
export type AccountLockoutOptions = {
  readonly maxFailedAttempts?: number;
  readonly lockoutDurationMinutes?: number;
};

// Unlike reset/verify there is no hmacSecret: the signup token is opaque random
// (256 bit) and Redis is the source of truth, so tokenTtlMinutes is the only knob.
export type SignupOptions = SignupRequestOptions;

// Tenant-invite magic link. When set, the feature registers the
// invite-create and invite-accept handlers. Branches 2 and 3 (anonymous
// flows) will be added as separate handlers later. The default
// tokenTtlMinutes is 7 days (industry standard).
export type InviteOptions = InviteCreateOptions;

// Account-Unlock Magic-Link. When set, registers the
// request-account-unlock + confirm-account-unlock handlers — the
// self-service escape hatch for the monotonic lockout counter (see
// lockout-store.ts). Only meaningful paired with `accountLockout`, but
// wired independently like passwordReset/emailVerification — no implicit
// auto-enable, so apps without lockout don't get an unasked-for new
// public endpoint.
export type AccountUnlockOptions = RequestAccountUnlockOptions;

// Passwordless login link. When set, registers issue-login-link (system-only, returns the URL, no
// mail), login-with-link (anonymous; reached through POST /api/auth/session-exchange with method
// "login-link") and request-login-link (anonymous, mails a fresh link). Next to auth-mfa the link
// runs the mfaStatusChecker and is refused for an account whose second factor is due.
export type LoginLinkOptions = LoginLinkFlowOptions;

export type EmailChangeOptions = Pick<
  EmailVerificationOptions,
  "appUrl" | "tokenTtlMinutes" | "appName" | "locale"
>;

export type AuthEmailPasswordOptions = {
  // Second-factor gate. auth-mfa (if mounted) wires this in via
  // mfaStatusCheckerFromFeature() at app-composition time — see
  // LoginHandlerOptions.mfaStatusChecker for the contract it must satisfy.
  readonly mfaStatusChecker?: LoginHandlerOptions["mfaStatusChecker"];
  readonly passwordReset?: PasswordResetOptions;
  readonly emailVerification?: EmailVerificationOptions;
  /** Lets signed-in users change their own address by a link mailed to the new one. Defaults to the mail fields of `emailVerification`; set it alone to offer the change without verifying addresses at sign-up. */
  readonly emailChange?: EmailChangeOptions;
  readonly accountLockout?: AccountLockoutOptions;
  readonly signup?: SignupOptions;
  /** Adds an unticked "tips and offers by email" checkbox to the signup form (web and app). Ticking it records a consent proof and opts the new user in to `notificationTypes` once the address is confirmed. Only read together with `signup`. */
  readonly signupConsent?: SignupConsentOptions;
  readonly invite?: InviteOptions;
  readonly accountUnlock?: AccountUnlockOptions;
  /** Ways to sign in; default `["password"]`. `"code"` registers request-login-code and login-with-code. */
  readonly loginMethods?: readonly LoginMethod[];
  /** Mail link and locale for the sign-in code mail; only read when `loginMethods` has `"code"`. */
  readonly loginCode?: LoginCodeOptions;
  readonly loginLink?: LoginLinkOptions;
};
