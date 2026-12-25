// Shared dispatch for the magic-link mails (password-reset, email-verification,
// account-unlock, signup-activation, invite). All follow the same delivery
// shape: append the token to the app page and notify the recipient email
// directly (route:{email} skips preferences — the recipient may not have a user
// account yet — and critical priority keeps a security mail non-unsubscribable).
// Each mail type is a trigger-less r.notification whose stored template renders
// from the variables passed here.

import type { NotifyFn } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { mailT, resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import { type InviteSender, inviteIntroPart, isExplainedInviteRole } from "../shared/index.ts";
import { type AuthMailLocale, formatDuration, tokenMailExpiry } from "./email-templates.ts";
import { authMailTemplateLocale } from "./mail-notifications.ts";
import { isSafeReturnPath, RETURN_TO_QUERY_PARAM } from "./web/return-path.ts";

// Per-flow constants: which notification type to dispatch. fallbackAppName
// replaces the translated default when the flow has no app name of its own.
export type MagicLinkMailSpec = {
  readonly handlerName: string;
  readonly notificationType: string;
  readonly fallbackAppName?: string;
};

// Per-request values: the recipient + the app page that receives the token, plus
// optional presentation. appUrl is the bare page URL; the token is appended here.
// appUrl as a function lets apps with language-in-path routing (/de/activate,
// /en/activate) pick the right page for `locale` — the mail is the only
// channel that survives a device switch (signup on desktop, open on mobile),
// so this is the last point where the language can still reach the link.
export type MagicLinkMailParams = {
  readonly email: string;
  readonly appUrl: string | ((locale: string) => string);
  readonly token: string;
  readonly expiresAt: string;
  readonly appName?: string;
  readonly locale?: AuthMailLocale;
  readonly issuedAt?: string;
  readonly timeZone?: string;
  // Invite mails name the role the recipient is invited as, and who invites into which company.
  readonly role?: string;
  /** The role's translated name in the mail's locale; without one the mail names no role. */
  readonly roleName?: (locale: string) => string | undefined;
  readonly inviterName?: string;
  readonly companyName?: string;
  /** Page the landing page should lead to afterwards; an unsafe value is left out of the link. */
  readonly returnTo?: string;
  /** Signup activation only: fills the template's consent note. */
  readonly marketingConsent?: boolean;
  readonly lockoutDurationMinutes?: number;
};

export function resolveAppUrl(
  appUrl: string | ((locale: string) => string),
  locale: string,
): string {
  return typeof appUrl === "function" ? appUrl(locale) : appUrl;
}

export function appendTokenAndReturnTo(
  appUrl: string,
  token: string,
  returnTo: string | undefined,
): string {
  const query = new URLSearchParams({ token });
  if (isSafeReturnPath(returnTo)) query.set(RETURN_TO_QUERY_PARAM, returnTo);
  const sep = appUrl.includes("?") ? "&" : "?";
  return `${appUrl}${sep}${query.toString()}`;
}

function inviteMailSentences(
  locale: string,
  role: string,
  roleName: string | undefined,
  sender: InviteSender,
): Record<string, string> {
  const intro = mailT(locale, `auth.mail.invite.${inviteIntroPart(sender)}`, {
    ...(sender.inviterName !== undefined && { inviter: sender.inviterName }),
    ...(sender.companyName !== undefined && { company: sender.companyName }),
  });
  return {
    // Only stored app templates still use the bare role.
    role: roleName ?? role,
    inviteIntro:
      roleName === undefined
        ? intro
        : `${intro} ${mailT(locale, "auth.mail.invite.roleName", { role: roleName })}`,
    ...(isExplainedInviteRole(role) && {
      roleExplanation: mailT(locale, `auth.mail.invite.role.${role}`),
    }),
  };
}

export async function dispatchMagicLinkMail(
  notify: NotifyFn | undefined,
  spec: MagicLinkMailSpec,
  params: MagicLinkMailParams,
): Promise<void> {
  // delivery is a hard requirement when a magic-link flow is mounted (see
  // feature.ts r.requires), so notify is always wired — this guard is a
  // defensive boot-invariant, not a runtime branch.
  if (!notify) {
    throw new InternalError({
      message: `${spec.handlerName}: ctx.notify unavailable — the delivery feature must be mounted`,
    });
  }
  const locale = params.locale ?? "en";
  // mailT already root-falls-back; appUrl must use the same negotiated tag
  // or language-in-path apps 404 on e.g. /de-AT/activate.
  const urlLocale = resolveMailLocale(locale);
  // Template, expiry formatting and app-name fallback must share one locale,
  // otherwise an English template shows e.g. French "3 heures".
  const templateLocale = authMailTemplateLocale(spec.notificationType, locale);
  const { validFor, validUntil } = tokenMailExpiry(
    {
      expiresAt: params.expiresAt,
      ...(params.issuedAt !== undefined && { issuedAt: params.issuedAt }),
      ...(params.timeZone !== undefined && { timeZone: params.timeZone }),
    },
    templateLocale,
  );
  const invite =
    params.role === undefined
      ? {}
      : inviteMailSentences(templateLocale, params.role, params.roleName?.(templateLocale), {
          inviterName: params.inviterName,
          companyName: params.companyName,
        });
  await notify(spec.notificationType, {
    route: { email: params.email },
    data: {
      // Without a name the render fills it from the tenant brand (or the platform brand).
      ...((params.appName ?? spec.fallbackAppName) !== undefined && {
        appName: params.appName ?? spec.fallbackAppName,
      }),
      actionUrl: appendTokenAndReturnTo(
        resolveAppUrl(params.appUrl, urlLocale),
        params.token,
        params.returnTo,
      ),
      validFor,
      validUntil,
      accountEmail: params.email,
      ...(params.lockoutDurationMinutes !== undefined && {
        lockDuration: formatDuration(params.lockoutDurationMinutes * 60_000, templateLocale),
      }),
      ...invite,
      ...(params.marketingConsent === true && {
        consentNote: mailT(templateLocale, "auth.mail.activation.consentNote"),
      }),
    },
    locale: templateLocale,
    priority: "critical",
  });
}
