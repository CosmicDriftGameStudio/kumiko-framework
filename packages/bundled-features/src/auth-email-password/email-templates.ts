// English texts and expiry formatting for the transactional auth mails. The
// mail bodies are built from these keys into stored templates (see
// mail-notifications.ts).
//
// English ships here. Other languages register via @cosmicdrift/kumiko-locale-*
// (localeDe() / localeEs() call registerMailTranslations).

import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { formatMailWhen, INVITE_ROLE_EXPLANATIONS_EN } from "../shared/index.ts";

export { SECURITY_MAIL_EN } from "../shared/index.ts";

export type AuthMailLocale = string;

export const AUTH_MAIL_EN: Readonly<Record<string, string>> = {
  "auth.mail.reset.subject": "Set your password",
  "auth.mail.reset.subjectApp": "Set your password for {app}",
  "auth.mail.reset.greeting": "Hi,",
  "auth.mail.reset.intro": "Click the button to set a new password.",
  "auth.mail.reset.button": "Set password",
  "auth.mail.reset.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.reset.ignore":
    "If you didn't ask for this, you can ignore this email. Your password stays the same.",
  "auth.mail.initialPassword.subject": "Your access: set your password",
  "auth.mail.initialPassword.subjectApp": "Your access to {app}: set your password",
  "auth.mail.initialPassword.appLine": "An account for you has been created for {app}.",
  "auth.mail.initialPassword.greeting": "Hi,",
  "auth.mail.initialPassword.intro": "Click the button to set your password.",
  "auth.mail.initialPassword.button": "Set password",
  "auth.mail.initialPassword.expiry":
    "The link is valid for {duration} (until {when}). After that, use “Forgot password?” on the sign-in page.",
  "auth.mail.initialPassword.ignore":
    "If you weren't expecting this account, you can ignore this email.",
  "auth.mail.verify.subject": "Verify your email",
  "auth.mail.verify.greeting": "Welcome,",
  "auth.mail.verify.intro": "please verify your email address to activate your account:",
  "auth.mail.verify.button": "Verify email",
  "auth.mail.verify.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.verify.ignore": "If you didn't create this account, you can ignore this email.",
  "auth.mail.emailChange.subject": "Confirm your new email address",
  "auth.mail.emailChange.greeting": "Hi,",
  "auth.mail.emailChange.intro":
    "this address was entered as the new email address of an account. Click the button to use it from now on.",
  "auth.mail.emailChange.button": "Use this address",
  "auth.mail.emailChange.expiry":
    "The link is valid for {duration} (until {when}). Until you open it, the old address stays in use.",
  "auth.mail.emailChange.ignore":
    "If you didn't ask for this change, do not open the link. Nothing changes then.",
  "auth.mail.emailChange.footer":
    "You are getting this e-mail because this address was entered as the new address of an account.",
  "auth.mail.emailChanged.subject": "Your email address was changed",
  "auth.mail.emailChanged.greeting": "Hi,",
  "auth.mail.emailChanged.intro":
    "your account now uses another email address. You can no longer sign in with this one.",
  "auth.mail.emailChanged.account": "Previous address: {email}",
  "auth.mail.emailChanged.when": "Changed on {changedAt}.",
  "auth.mail.emailChanged.ignore":
    "If you didn't change it, someone else has access to your account. Contact the operator of the app right away.",
  "auth.mail.emailChanged.footer":
    "You are getting this e-mail because this address belonged to an account until now.",
  "auth.mail.activation.subject": "Activate your account",
  "auth.mail.activation.greeting": "Hi,",
  "auth.mail.activation.intro":
    "click the button to activate your account. The next step is choosing your password.",
  "auth.mail.activation.introPasswordless": "click the button to confirm your account.",
  "auth.mail.activation.button": "Activate account",
  "auth.mail.activation.expiry": "The link is valid for {duration}.",
  "auth.mail.activation.consentNote":
    "You agreed to receive tips and offers by email. You can unsubscribe in any of these emails.",
  "auth.mail.activation.ignore":
    "If you didn't sign up, you can ignore this email — no account is created until you open the link.",
  "auth.mail.joinRequest.subject": "New request to join",
  "auth.mail.joinRequest.intro": "{name} would like to join.",
  "auth.mail.joinRequest.action": "Open the team page to let them in.",
  "auth.mail.invite.subject": "Workspace invitation",
  "auth.mail.invite.greeting": "Hi,",
  "auth.mail.invite.intro": "You have been invited to a workspace.",
  "auth.mail.invite.introInviter": "{inviter} has invited you to a workspace.",
  "auth.mail.invite.introCompany": "You have been invited to {company}.",
  "auth.mail.invite.introBoth": "{inviter} has invited you to {company}.",
  "auth.mail.invite.roleName": "Your role: {role}.",
  "auth.mail.invite.role.Admin": INVITE_ROLE_EXPLANATIONS_EN.Admin,
  "auth.mail.invite.role.TenantAdmin": INVITE_ROLE_EXPLANATIONS_EN.TenantAdmin,
  "auth.mail.invite.role.Editor": INVITE_ROLE_EXPLANATIONS_EN.Editor,
  "auth.mail.invite.role.User": INVITE_ROLE_EXPLANATIONS_EN.User,
  "auth.mail.invite.role.Member": INVITE_ROLE_EXPLANATIONS_EN.Member,
  "auth.mail.invite.button": "Accept invitation",
  "auth.mail.invite.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.invite.ignore": "If you weren't expecting this invitation, you can ignore this email.",
  "auth.mail.unlock.subject": "Unlock your account",
  "auth.mail.unlock.greeting": "Hi,",
  "auth.mail.unlock.intro":
    "your account was temporarily locked after several failed sign-in attempts. Click the button to unlock it immediately.",
  "auth.mail.loginCode.subject": "{code} is your sign-in code",
  "auth.mail.loginCode.title": "Your sign-in code",
  "auth.mail.loginCode.intro": "Use this code to sign in:",
  "auth.mail.loginCode.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.mail.loginCode.ignore":
    "If you did not try to sign in, you can ignore this email. Do not pass the code to anyone.",
  "auth.mail.loginCode.linkText": "Or sign in directly:",
  "auth.mail.loginCode.linkLabel": "Sign in with this code",
  "auth.mail.loginCode.footer":
    "You are getting this e-mail because a sign-in code was requested for this address.",
  "auth.mail.activation.footer":
    "You are getting this e-mail because someone signed up with this address.",
  "auth.mail.reset.footer":
    "You are getting this e-mail because a password reset was requested for this address.",
  "auth.mail.initialPassword.footer":
    "You are getting this e-mail because an account was created for this address.",
  "auth.mail.unlock.footer":
    "You are getting this e-mail because sign-in to the account with this address was locked.",
  "auth.mail.verify.footer":
    "You are getting this e-mail because this address needs to be confirmed for an account.",
  "auth.mail.invite.footer":
    "You are getting this e-mail because someone invited this address to join.",
  "auth.mail.linkFallback": "If the button does not work, copy this link into your browser:",
  "auth.mail.unlock.button": "Unlock account",
  "auth.mail.unlock.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.unlock.lockEnds": "The lock ends on its own after {lockDuration}.",
  "auth.mail.unlock.ignore":
    "Not you? Then someone entered wrong passwords for your account. To be safe, set a new password with “Forgot password?” on the sign-in page.",
  "auth.mail.loginLink.subject": "Your sign-in link",
  "auth.mail.loginLink.greeting": "Hi,",
  "auth.mail.loginLink.intro": "here is your link to sign in without a password:",
  "auth.mail.loginLink.button": "Sign in",
  "auth.mail.loginLink.expiry":
    "The link is valid for {duration} (until {when}) and works once. A newer link replaces it.",
  "auth.mail.loginLink.ignore": "If you did not expect this email, you can ignore it.",
  "auth.mail.loginLink.footer":
    "You are getting this e-mail because a sign-in link was issued for this address.",
};

registerMailTranslations("en", AUTH_MAIL_EN);

export type TokenMailTiming = {
  readonly expiresAt: string;
  /** ISO instant the token was issued; the validity duration is measured from it. Default: now. */
  readonly issuedAt?: string;
  /** IANA zone the expiry time is shown in. Default "UTC"; an invalid zone falls back to "UTC". */
  readonly timeZone?: string;
};

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

type DurationUnit = "day" | "hour" | "minute";

// Rounds to whole minutes first so a few ms between issuing and signing still
// read as "1 day"; a larger unit is only used when it divides the span exactly.
function durationParts(ms: number): { readonly amount: number; readonly unit: DurationUnit } {
  const minutes = Math.max(1, Math.round(ms / MS_PER_MINUTE));
  const minutesPerHour = MS_PER_HOUR / MS_PER_MINUTE;
  const minutesPerDay = MS_PER_DAY / MS_PER_MINUTE;
  if (minutes % minutesPerDay === 0) return { amount: minutes / minutesPerDay, unit: "day" };
  if (minutes % minutesPerHour === 0) return { amount: minutes / minutesPerHour, unit: "hour" };
  return { amount: minutes, unit: "minute" };
}

export function formatDuration(ms: number, locale: string): string {
  const { amount, unit } = durationParts(ms);
  const options: Intl.NumberFormatOptions = { style: "unit", unit, unitDisplay: "long" };
  try {
    return new Intl.NumberFormat(locale, options).format(amount);
  } catch {
    return new Intl.NumberFormat("en", options).format(amount);
  }
}

// Formatted as text here because the stored template only knows plain variables.
export function tokenMailExpiry(
  args: TokenMailTiming,
  locale: string,
): { readonly validFor: string; readonly validUntil: string } {
  try {
    const expiresAt = Temporal.Instant.from(args.expiresAt);
    const issuedAt = args.issuedAt ? Temporal.Instant.from(args.issuedAt) : Temporal.Now.instant();
    return {
      validFor: formatDuration(expiresAt.epochMilliseconds - issuedAt.epochMilliseconds, locale),
      validUntil: formatMailWhen(expiresAt, locale, args.timeZone ?? "UTC"),
    };
  } catch {
    return { validFor: args.expiresAt, validUntil: args.expiresAt };
  }
}
