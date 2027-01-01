// English UI copy for this feature. emailPasswordClient() mounts it as a
// LocaleProvider fallback. Apps override keys via
// `emailPasswordClient({ translations })`. German/Spanish ship in
// localeDeClient() / localeEsClient(), not in this bundle.
//
// Keys: `auth.<area>.<slug>` — `auth.login.*` for the form,
// `auth.errors.*` for login-handler reason codes (mirrors AuthErrors).

import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import { INVITE_ROLE_EXPLANATIONS_EN } from "../../shared/web/index.ts";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "auth.errors.invalidLoginLink": "This sign-in link is no longer valid.",
    "auth.loginLink.title": "Sign in",
    "auth.loginLink.confirmBody": "Click the button to finish signing in.",
    "auth.loginLink.confirm": "Sign in",
    "auth.loginLink.signingIn": "Signing you in…",
    "auth.loginLink.oneMoment": "One moment…",
    "auth.loginLink.expiredTitle": "This link is no longer valid",
    "auth.loginLink.intro":
      "The link has expired or was already used. Enter your email address and we will send a new one.",
    "auth.loginLink.email": "Email",
    "auth.loginLink.submit": "Send new link",
    "auth.loginLink.submitting": "Sending…",
    "auth.loginLink.successTitle": "Check your inbox",
    "auth.loginLink.successBody":
      "If an account exists for this address, a new sign-in link is on its way.",
    "auth.loginLink.requestTitle": "Sign in by email",
    "auth.loginLink.requestIntro":
      "Enter your email address and we will send you a link to sign in. No password needed.",
    "auth.loginLink.requestSubmit": "Send link",
    "auth.loginLink.requestSuccessBody":
      "If an account exists for this address, the sign-in link is on its way.",
    "auth.loginLink.backToLogin": "Back to sign-in",
    "auth.loginLink.reason": "You opened the sign-in link from your email.",
    "auth.loginLink.signingInAs": "You are signing in as {name}",
    "auth.loginLink.enter": "Sign in",
    "auth.loginLink.passwordless": "No password needed",
    "auth.loginLink.validUntil": "The link works once, until {until}.",
    "auth.loginLink.endedBody":
      "This link no longer works. For your security it works once and for a limited time.",
    "auth.loginLink.sendNew": "Email me a new link",
    "auth.loginLink.sentTo": "We sent it to {email}; check your spam folder too.",
    "auth.login.title": "Sign in",
    "auth.login.email": "Email",
    "auth.login.password": "Password",
    "auth.login.submit": "Sign in",
    "auth.login.submitting": "…",
    "auth.login.forgotPassword": "Forgot password?",
    "auth.login.firstTime": "First time here? Set your password",
    "auth.login.unlockAccount": "Account locked?",
    "auth.login.codeStart": "Email me a sign-in code",
    "auth.login.codeStartHint": "No password needed, by code to your email",
    "auth.login.or": "or",
    "auth.login.codeSend": "Send code",
    "auth.login.codeSendIn": "Send code ({wait})",
    "auth.login.codeSent":
      "We sent a code to {email} if there is an account for it. It is valid for 10 minutes.",
    "auth.login.codeEnter":
      "You opened the link on another device. For security, enter the code from the email.",
    "auth.login.codeResend": "Send a new code",
    "auth.login.codeResendIn": "Send a new code ({seconds} s)",
    "auth.login.codeSpamHint": "No email? Check your spam folder too.",
    "auth.login.codeFromLink": "Code taken over from your email.",
    "auth.login.codeLabel": "Code",
    "auth.login.codeSubmit": "Sign in",
    "auth.login.codeOtherEmail": "Use a different address",
    "auth.confirm.title": "Confirm it is you",
    "auth.confirm.subtitle":
      "Your last sign-in was a while ago. We ask so that nobody at your unattended computer can act in your name. You are signed in as {email}.",
    "auth.confirm.passkeyHint": "Your device asks for your fingerprint, face or PIN.",
    "auth.confirm.submit": "Confirm and continue",
    "auth.confirm.passkey": "Confirm with passkey",
    "auth.confirm.passkeyInstead": "Use fingerprint, face or PIN instead",
    "auth.confirm.otherWay": "Sign in another way",
    "auth.confirm.failed": "That did not work. Please try again.",
    "auth.login.codeUsePassword": "Sign in with password instead",
    "auth.login.passkeyHint": "Sign in with your fingerprint, face or device PIN.",
    "auth.login.codeIncomplete": "Please enter all 6 digits.",
    "auth.login.passkeySignIn": "Sign in with a passkey",
    "auth.login.passkeyFailed": "Passkey sign-in failed.",
    "auth.signupComplete.introPasswordless":
      "One last click for security. You don't need a password.",
    "auth.signupComplete.welcome": "Welcome! Your account is active.",
    "auth.login.sessionEnded": "Your session has ended. Please sign in again.",
    "auth.login.resendVerification": "Send verification email again",
    "auth.login.resendSuccess": "We've sent you a new verification email.",
    "auth.login.resendRateLimited": "Please wait a moment and try again.",
    "auth.login.resendError": "Could not send. Please try again.",
    "auth.errors.invalidCredentials": "Invalid email or password.",
    "auth.errors.invalidInviteToken":
      "This invitation has expired, was withdrawn or was already used. Ask the person who invited you for a new invitation.",
    "auth.errors.inviteEmailMismatch": "This invitation was sent to a different email address.",
    "auth.errors.inviteAlreadyAccepted": "This invitation has already been accepted.",
    "auth.errors.invalidJoinLink": "This link no longer works. Please ask for a new one.",
    "auth.errors.joinLinkAdminRole": "A link for everyone cannot give administrator rights.",
    "auth.errors.joinRequestsFull":
      "Too many requests are waiting right now. Please try again later.",
    "auth.errors.passwordRejected":
      "This password was rejected. Use at least 8 characters and avoid common passwords.",
    "auth.errors.noMembership": "This account has no tenant access.",
    "auth.errors.accountLocked": "Account temporarily locked.",
    "auth.errors.accountLockedRetry": "Account locked. Try again in {minutes} minutes.",
    "auth.errors.rateLimitedRetry": "Too many requests. Try again in {minutes} minutes.",
    "auth.errors.rateLimitedWait": "Too many attempts. Please wait {minutes} minutes.",
    "auth.errors.rateLimitedCountdown":
      "Too many attempts. Please wait until you can request a code again.",
    "auth.errors.emailNotVerified": "Email address not yet verified.",
    "auth.errors.accountRestricted":
      "Account paused (GDPR Art. 18). Please lift the restriction to sign in again.",
    "auth.errors.rateLimited": "Too many login attempts. Please wait briefly.",
    "auth.errors.invalidBody": "Invalid input.",
    "auth.errors.loginFailed": "Login failed.",
    "auth.errors.mfaNotSupported":
      "This app doesn't support two-step verification. Please contact support.",
    "auth.errors.mfaSetupRequired":
      "Two-step verification required. Please contact your administrator.",
    "auth.errors.invalidResetToken":
      "The link to set your password has expired or was already used.",
    "auth.errors.invalidLoginCode":
      "The code is wrong or has expired. Check the digits or request a new code.",
    "auth.errors.invalidVerificationToken": "Verification link is invalid or expired.",
    "auth.errors.invalidUnlockToken":
      "Unlock link is invalid or expired. Please request a new one.",
    "auth.errors.invalidSignupToken": "This activation link has expired or was already used.",
    "auth.errors.signupEmailAlreadyRegistered":
      "An account already exists for this email. Please sign in or reset your password.",
    "auth.errors.unknownError": "Something went wrong. Please try again.",
    "auth.errors.tooManyRequests": "Too many requests. Please wait briefly.",
    "auth.errors.originNotAllowed": "Requests from this origin are not allowed.",
    "auth.errors.tenantMismatch":
      "In another tab you are now working in a different workspace, so nothing was loaded or saved here. Switch back there and you can continue here. Reloading opens the other workspace and discards unsaved input.",
    "auth.errors.tenantMismatchNamed":
      "This tab belongs to {current}. In another tab you are now working in a different workspace, so nothing was loaded or saved here. Switch back to {current} there and you can continue here with what you entered. Reloading this page discards it.",
    "auth.forgotPassword.title": "Reset password",
    "auth.forgotPassword.intro":
      "Enter your email. If an account exists, we'll send you a reset link.",
    "auth.forgotPassword.firstTitle": "Set your password",
    "auth.forgotPassword.firstIntro":
      "Enter your email. If an account exists, we'll send you a link to set your password.",
    "auth.forgotPassword.firstSuccessBody":
      "If your email exists in our system, a link to set your password is on its way. Please check your inbox.",
    "auth.forgotPassword.email": "Email",
    "auth.forgotPassword.submit": "Request link",
    "auth.forgotPassword.submitting": "…",
    "auth.forgotPassword.successTitle": "Email sent",
    "auth.forgotPassword.successBody":
      "If your email exists in our system, a reset link is on its way. Please check your inbox.",
    "auth.forgotPassword.backToLogin": "Back to sign in",
    "auth.resetPassword.title": "Set new password",
    "auth.resetPassword.intro": "Choose a new password (at least 8 characters).",
    "auth.resetPassword.newPassword": "New password",
    "auth.resetPassword.tooShort": "Password must be at least 8 characters.",
    "auth.resetPassword.submit": "Save password",
    "auth.resetPassword.submitting": "…",
    "auth.resetPassword.successTitle": "Password set",
    "auth.resetPassword.successBody": "You can now sign in with your new password.",
    "auth.resetPassword.goToLogin": "Go to sign in",
    "auth.confirmEmailChange.continue": "Continue",
    "auth.confirmEmailChange.errorBody":
      "This link has expired or was already used. Your old address stays valid. Request the change again in your account.",
    "auth.confirmEmailChange.retry": "Try again",
    "auth.confirmEmailChange.retryBody":
      "The connection dropped or the server did not answer. The link may still be valid, so you can try again.",
    "auth.confirmEmailChange.retryTitle": "Email address not confirmed yet",
    "auth.confirmEmailChange.signIn": "Sign in",
    "auth.confirmEmailChange.signInBody":
      "Sign in to the account whose email address you want to change, still with the old address. After that the new one applies.",
    "auth.confirmEmailChange.signInTitle": "One more step: sign in",
    "auth.confirmEmailChange.successBody":
      "You are signed in. From now on you sign in with {email}.",
    "auth.confirmEmailChange.successTitle": "Your new email address applies",
    "auth.verifyEmail.verifying": "Verifying email …",
    "auth.verifyEmail.successTitle": "Email verified",
    "auth.verifyEmail.successBody": "Your email address is confirmed. You are not signed in yet.",
    "auth.verifyEmail.errorBody":
      "This link has expired or was already used. Sign in, and we will offer you a new one.",
    "auth.verifyEmail.goToLogin": "Go to sign in",
    "auth.verifyEmail.incompleteTitle": "This link is incomplete",
    "auth.verifyEmail.incompleteIntro":
      "Open it again from the email. Or enter your address and we will send you a new one.",
    "auth.verifyEmail.sendNewLink": "Send a new link",
    "auth.verifyEmail.newLinkSent":
      "If the address is not confirmed yet, a new link will arrive in your inbox shortly.",
    "auth.requestUnlock.title": "Unlock account",
    "auth.requestUnlock.intro":
      "Enter your email address. If your account is locked, we'll send you an unlock link. The lock also ends on its own. You can set a new password with “Forgot password?” on the sign-in page.",
    "auth.requestUnlock.email": "Email",
    "auth.requestUnlock.submit": "Request link",
    "auth.requestUnlock.submitting": "…",
    "auth.requestUnlock.successTitle": "Email sent",
    "auth.requestUnlock.successBody":
      "If that email exists in our system and is locked, a message with an unlock link is on its way. Please check your inbox.",
    "auth.requestUnlock.backToLogin": "Back to sign in",
    "auth.requestUnlock.rateLimited": "Too many requests. Try again in {minutes} minutes.",
    "auth.unlockAccount.verifying": "Unlocking account …",
    "auth.unlockAccount.successTitle": "Account unlocked",
    "auth.unlockAccount.successBody": "Your account is unlocked again. You can sign in now.",
    "auth.unlockAccount.errorBody":
      "This link has expired or was already used. On the sign-in page you can request a new one.",
    "auth.unlockAccount.goToLogin": "Go to sign in",
    "auth.signup.title": "Create account",
    "auth.signup.intro":
      "Enter your email. We'll send you an activation link to set your password.",
    "auth.signup.closed": "Sign-up is currently by invitation only.",
    "auth.signup.email": "Email",
    "auth.signup.submit": "Send activation link",
    "auth.signup.submitting": "…",
    "auth.signup.successTitle": "Email sent",
    "auth.signup.successBody":
      "We've sent an activation link to {email}. Click it to set your password and sign in.",
    "auth.signup.marketingConsent": "Tips and offers by email (optional, unsubscribe any time)",
    "auth.signup.resend": "Send email again",
    "auth.signup.haveAccount": "Already have an account? Sign in",
    "auth.signup.haveAccountPrompt": "Already have an account?",
    "auth.signup.haveAccountLink": "Sign in",
    "auth.signupComplete.title": "Set password",
    "auth.signupComplete.titlePasswordless": "Activate account",
    "auth.signup.introPasswordless":
      "Enter your email. We'll send you a link to confirm your account.",
    "auth.signup.successBodyPasswordless":
      "We've sent a link to {email}. Click it to confirm your account and sign in.",
    "auth.signupComplete.intro": "Choose a password (at least 8 characters) for your new account.",
    "auth.signupComplete.password": "Password",
    "auth.signupComplete.tooShort": "Password must be at least 8 characters.",
    "auth.signupComplete.submit": "Activate account",
    "auth.signupComplete.submitting": "…",
    "auth.signupComplete.activatedMfaPending":
      "Your account is active. Sign in to set up two-step verification.",
    "auth.signupComplete.activatedTitle": "Account activated",
    "auth.signupComplete.activated": "Your account is active and you're signed in.",
    "auth.signupComplete.continue": "Continue",
    "auth.password.rule": "At least 8 characters.",
    "auth.linkUnusable.title": "This link no longer works",
    "auth.linkUnusable.incompleteTitle": "This link is incomplete",
    "auth.linkUnusable.incomplete":
      "A piece of it is missing. Click the button in the email instead of copying the link.",
    "auth.linkUnusable.newLink": "Request a new link",
    "auth.signupComplete.forAddress": "Your account: {email}",
    "auth.inviteAccept.incomplete":
      "A piece of it is missing. Click the button in the email instead of copying the link. If that does not work, ask the person who invited you for a new invitation.",
    "auth.inviteAccept.introInviter": "{inviter} has invited you to a workspace.",
    "auth.inviteAccept.introCompany": "You have been invited to {company}.",
    "auth.inviteAccept.introBoth": "{inviter} has invited you to {company}.",
    "auth.inviteAccept.roleName": "Your role: {role}.",
    "auth.inviteAccept.role.Admin": INVITE_ROLE_EXPLANATIONS_EN.Admin,
    "auth.inviteAccept.role.TenantAdmin": INVITE_ROLE_EXPLANATIONS_EN.TenantAdmin,
    "auth.inviteAccept.role.Editor": INVITE_ROLE_EXPLANATIONS_EN.Editor,
    "auth.inviteAccept.role.User": INVITE_ROLE_EXPLANATIONS_EN.User,
    "auth.inviteAccept.role.Member": INVITE_ROLE_EXPLANATIONS_EN.Member,
    "auth.inviteAccept.newHint":
      "We create an account for you. You only choose a password with at least 8 characters.",
    "auth.inviteAccept.newHintPasswordless":
      "Click 'Accept invitation' to create your account. You do not need a password.",
    "auth.inviteAccept.existingHint": "Enter the password you already sign in with.",
    "auth.inviteAccept.existingHintPasswordless": "We email you a code to sign in with.",
    "auth.inviteAccept.newPassword": "New password",
    "auth.inviteAccept.submitNew": "Accept invitation",
    "auth.inviteAccept.failed":
      "That did not work. Check your entries, or choose the other option below.",
    "auth.inviteAccept.title": "Accept invitation",
    "auth.join.title": "Ask to join",
    "auth.join.intro": "Ask to join {company}.",
    "auth.join.name": "Name",
    "auth.join.email": "Email",
    "auth.join.submit": "Send request",
    "auth.join.done":
      "Thank you. Once {company} lets you in, you will get an email with your access.",
    "auth.join.toLogin": "Go to sign in",
    "auth.joinLink.requests": "Waiting for you",
    "auth.joinLink.admit": "Let in",
    "auth.joinLink.decline": "Decline",
    "auth.joinLink.admitted": "{name} gets an email now.",
    "auth.joinLink.alreadyMember": "{name} is already part of the team.",
    "auth.joinLink.title": "One link for everyone",
    "auth.joinLink.hint": "Whoever opens it asks to join. You decide who gets in.",
    "auth.joinLink.create": "Create link",
    "auth.joinLink.role": "Role",
    "auth.joinLink.roleIs": "Role: {role}",
    "auth.joinLink.copy": "Copy link",
    "auth.joinLink.copied": "Copied",
    "auth.joinLink.whatsapp": "Send on WhatsApp",
    "auth.joinLink.shareText": "Enter your name here and I will let you in: {url}",
    "auth.joinLink.renew": "New link",
    "auth.joinLink.disable": "Switch off",
    "auth.joinLink.oldStops": "The link you have shared will stop working.",
    "auth.inviteAccept.intro": "You have been invited to a workspace.",
    "auth.inviteAccept.loggedInAs": "Signed in as {email}",
    "auth.inviteAccept.email": "Email",
    "auth.inviteAccept.password": "Password",
    "auth.inviteAccept.acceptButton": "Accept",
    "auth.inviteAccept.submit": "Sign in and accept",
    "auth.inviteAccept.submitting": "…",
    "auth.inviteAccept.useOtherAccount": "Sign in with a different account",
    "auth.inviteAccept.toggleNew": "I don't have an account yet",
    "auth.inviteAccept.toggleExisting": "I already have an account",
    "auth.sessionBootstrap.errorTitle": "Couldn't load your session",
    "auth.sessionBootstrap.errorBody":
      "The server could not be reached or returned an error. Please try again.",
    "auth.sessionBootstrap.rateLimitedBody":
      "Too many requests in a short time. Please wait a moment and try again.",
    "auth.sessionBootstrap.retry": "Try again",
    "auth.sessionBootstrap.retrying": "Retrying…",
    "auth.sessionBootstrap.signOut": "Sign out",
    "auth.linkedTenant.title": "This page belongs to {target}",
    "auth.linkedTenant.titleUnnamed": "This page belongs to another workspace",
    "auth.linkedTenant.body":
      "You are currently working in {current}. To open it, switch workspaces.",
    "auth.linkedTenant.bodyUnnamed": "To open it, switch workspaces.",
    "auth.linkedTenant.switch": "Switch to {target}",
    "auth.linkedTenant.switchUnnamed": "Switch workspace",
    "auth.linkedTenant.stay": "Stay in {current}",
    "auth.linkedTenant.stayUnnamed": "Stay here",
    "auth.linkedTenant.switchFailed": "The switch did not work. Please try again.",
    "auth.user.menu.label": "Account",
    "auth.user.menu.logout": "Sign out",
    "auth.tenant.switcher.label": "Tenant",
    "auth.tenant.switcher.none": "No tenant",
  },
};

// The canonical implementation lives in the renderer (next to
// TranslationsByLocale); the re-export keeps the existing import surface
// (auth-email-password/web) stable.
export { mergeTranslations } from "@cosmicdrift/kumiko-renderer";
