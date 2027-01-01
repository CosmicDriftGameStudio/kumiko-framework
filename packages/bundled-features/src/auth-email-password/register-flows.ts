import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import type { AuthEmailPasswordOptions } from "./feature-options.ts";
import { changePasswordWrite } from "./handlers/change-password.write.ts";
import { createConfirmAccountUnlockHandler } from "./handlers/confirm-account-unlock.write.ts";
import { createConfirmEmailChangeHandler } from "./handlers/confirm-email-change.write.ts";
import { createInviteAcceptHandler } from "./handlers/invite-accept.write.ts";
import { createInviteAcceptWithLoginHandler } from "./handlers/invite-accept-with-login.write.ts";
import {
  createInviteCreateHandler,
  createSystemInviteCreateHandler,
} from "./handlers/invite-create.write.ts";
import { inviteInfoQuery } from "./handlers/invite-info.query.ts";
import { createInviteSignupCompleteHandler } from "./handlers/invite-signup-complete.write.ts";
import { createIssueLoginLinkHandler } from "./handlers/issue-login-link.write.ts";
import { createLoginHandler } from "./handlers/login.write.ts";
import { createLoginLinkInfoQuery } from "./handlers/login-link-info.query.ts";
import { createLoginOptionsQuery } from "./handlers/login-options.query.ts";
import { createLoginWithCodeHandler } from "./handlers/login-with-code.write.ts";
import { createLoginWithLinkHandler } from "./handlers/login-with-link.write.ts";
import { logoutWrite } from "./handlers/logout.write.ts";
import { createRecordSignupConsentHandler } from "./handlers/record-signup-consent.write.ts";
import { createRequestAccountUnlockHandler } from "./handlers/request-account-unlock.write.ts";
import { createRequestEmailChangeHandler } from "./handlers/request-email-change.write.ts";
import { createRequestEmailVerificationHandler } from "./handlers/request-email-verification.write.ts";
import { createRequestInitialPasswordHandler } from "./handlers/request-initial-password.write.ts";
import { createRequestLoginCodeHandler } from "./handlers/request-login-code.write.ts";
import { createRequestLoginLinkHandler } from "./handlers/request-login-link.write.ts";
import { createRequestPasswordResetHandler } from "./handlers/request-password-reset.write.ts";
import { createResetPasswordHandler } from "./handlers/reset-password.write.ts";
import { createSelfRegistrationStatusQuery } from "./handlers/self-registration-status.query.ts";
import { createSignupConfirmHandler } from "./handlers/signup-confirm.write.ts";
import { signupLinkInfoQuery } from "./handlers/signup-link-info.query.ts";
import { createSignupRequestHandler } from "./handlers/signup-request.write.ts";
import { createSwitchTenantMfaGateHandler } from "./handlers/switch-tenant-mfa-gate.write.ts";
import { createVerifyEmailHandler } from "./handlers/verify-email.write.ts";

import {
  LOGIN_LINK_REQUESTED_EVENT_SHORT,
  loginLinkRequestedSchema,
} from "./login-link-requested-event.ts";
import { SIGNUP_CONSENT_EVENT_SHORT, signupConsentEventSchema } from "./signup-consent.ts";
import { AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES, DEFAULT_LOGIN_METHODS } from "./web/constants.ts";

type AuthRegistrar = FeatureRegistrar<"auth-email-password">;

export type LoginFlags = {
  readonly passwordLogin: boolean;
  readonly passwordless: boolean;
  readonly codeLogin: boolean;
  readonly strictVerification: boolean;
};

export function registerLoginHandlers(
  r: AuthRegistrar,
  opts: AuthEmailPasswordOptions,
  flags: LoginFlags,
) {
  const { passwordLogin, strictVerification } = flags;
  const handlers = {
    ...(passwordLogin && {
      login: r.writeHandler(
        createLoginHandler({
          strictEmailVerification: strictVerification,
          accountLockout: opts.accountLockout,
          mfaStatusChecker: opts.mfaStatusChecker,
        }),
      ),
    }),
    ...(passwordLogin && { changePassword: r.writeHandler(changePasswordWrite) }),
    logout: r.writeHandler(logoutWrite),
  };
  return handlers;
}

export function registerCodeLoginHandlers(r: AuthRegistrar, opts: AuthEmailPasswordOptions): void {
  r.writeHandler(createRequestLoginCodeHandler(opts.loginCode));
  r.writeHandler(createLoginWithCodeHandler({ mfaStatusChecker: opts.mfaStatusChecker }));
}

export function registerLoginLinkHandlers(r: AuthRegistrar, opts: AuthEmailPasswordOptions): void {
  if (!opts.loginLink) return;
  r.writeHandler(createIssueLoginLinkHandler(opts.loginLink));
  r.writeHandler(createLoginWithLinkHandler({ mfaStatusChecker: opts.mfaStatusChecker }));
  const requestedEvent = r.defineEvent(LOGIN_LINK_REQUESTED_EVENT_SHORT, loginLinkRequestedSchema, {
    piiFields: "none",
  });
  r.writeHandler(createRequestLoginLinkHandler(opts.loginLink, requestedEvent));
  r.queryHandler(createLoginLinkInfoQuery(opts.loginLink));
}

export function registerTokenFlows(r: AuthRegistrar, opts: AuthEmailPasswordOptions): void {
  if (opts.mfaStatusChecker) {
    r.writeHandler(createSwitchTenantMfaGateHandler({ mfaStatusChecker: opts.mfaStatusChecker }));
  }
  if (opts.passwordReset) {
    r.writeHandler(createRequestPasswordResetHandler(opts.passwordReset));
    r.writeHandler(createResetPasswordHandler(opts.passwordReset));
    r.writeHandler(createRequestInitialPasswordHandler(opts.passwordReset));
  }
  if (opts.emailVerification) {
    r.writeHandler(createRequestEmailVerificationHandler(opts.emailVerification));
    r.writeHandler(createVerifyEmailHandler(opts.emailVerification));
  }
  const emailChange = opts.emailChange ?? opts.emailVerification;
  if (emailChange) {
    r.writeHandler(createRequestEmailChangeHandler(emailChange));
    r.writeHandler(createConfirmEmailChangeHandler(emailChange));
  }
}

export function registerAccountUnlockHandlers(
  r: AuthRegistrar,
  opts: AuthEmailPasswordOptions,
): void {
  if (!opts.accountUnlock) return;
  r.writeHandler(
    createRequestAccountUnlockHandler(
      opts.accountUnlock,
      opts.accountLockout?.lockoutDurationMinutes ?? AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES,
    ),
  );
  r.writeHandler(createConfirmAccountUnlockHandler(opts.accountUnlock));
}

export function registerQueries(r: AuthRegistrar, opts: AuthEmailPasswordOptions) {
  return {
    loginOptions: r.queryHandler(
      createLoginOptionsQuery(opts.loginMethods ?? DEFAULT_LOGIN_METHODS),
    ),
    ...(opts.signup && {
      signupRegistrationStatus: r.queryHandler(
        createSelfRegistrationStatusQuery(opts.signupConsent),
      ),
      signupLinkInfo: r.queryHandler(signupLinkInfoQuery),
    }),
    ...(opts.invite && {
      inviteInfo: r.queryHandler(inviteInfoQuery),
    }),
  };
}

export function registerSignupHandlers(
  r: AuthRegistrar,
  opts: AuthEmailPasswordOptions,
  flags: LoginFlags,
): void {
  if (!opts.signup) return;
  const consentOptions = opts.signupConsent;
  const consentEvent =
    consentOptions &&
    r.defineEvent(SIGNUP_CONSENT_EVENT_SHORT, signupConsentEventSchema, { piiFields: "none" });
  r.writeHandler(createSignupRequestHandler(opts.signup, consentOptions));
  if (consentOptions && consentEvent)
    r.writeHandler(createRecordSignupConsentHandler(consentEvent));
  r.writeHandler(
    createSignupConfirmHandler({
      mfaStatusChecker: opts.mfaStatusChecker,
      passwordless: flags.passwordless,
      ...(consentOptions && { consent: consentOptions }),
    }),
  );
}

export function registerInviteHandlers(
  r: AuthRegistrar,
  opts: AuthEmailPasswordOptions,
  flags: LoginFlags,
): void {
  if (!opts.invite) return;
  // With the code login on, the mail link is proof enough: invited people set no password.
  r.writeHandler(createInviteCreateHandler(opts.invite));
  r.writeHandler(createSystemInviteCreateHandler(opts.invite));
  r.writeHandler(createInviteAcceptHandler());
  // Same gates as the `login` handler (lockout, password,
  // email-verified, account-status, MFA) — see invite-accept-with-login.write.ts.
  r.writeHandler(
    createInviteAcceptWithLoginHandler({
      mfaStatusChecker: opts.mfaStatusChecker,
      accountLockout: opts.accountLockout,
      strictEmailVerification: flags.strictVerification,
      codeLogin: flags.codeLogin,
      passwordLogin: flags.passwordLogin,
    }),
  );
  r.writeHandler(
    createInviteSignupCompleteHandler({
      mfaStatusChecker: opts.mfaStatusChecker,
      passwordless: flags.codeLogin,
    }),
  );
}
