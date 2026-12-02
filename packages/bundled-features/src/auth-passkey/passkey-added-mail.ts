// Mails of auth-passkey, registered by the feature itself (it requires delivery):
// the info mail after a passkey was added (a stolen session could add one, so the owner is told) and
// the confirmation code for an account that has neither a password nor a second factor to re-verify with.

import {
  type HandlerContext,
  QnTypes,
  qn,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { mailT, registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  buildLoginCodeMailBody,
  createMailLocaleTemplates,
  EMAIL_LOGIN_CODE_TTL_SECONDS,
  groupMailCode,
  mailHeading,
  mailParagraph,
  resolveHandlerMailLocale,
} from "../shared/index.ts";
import { AUTH_PASSKEY_FEATURE } from "./web/constants.ts";

export const PASSKEY_ADDED_NOTIFICATION_NAME = "passkey-added";
export const PASSKEY_ADDED_NOTIFICATION_TYPE = qn(
  AUTH_PASSKEY_FEATURE,
  QnTypes.notify,
  PASSKEY_ADDED_NOTIFICATION_NAME,
);

export const PASSKEY_CODE_NOTIFICATION_NAME = "passkey-confirm-code";
export const PASSKEY_CODE_NOTIFICATION_TYPE = qn(
  AUTH_PASSKEY_FEATURE,
  QnTypes.notify,
  PASSKEY_CODE_NOTIFICATION_NAME,
);

export const PASSKEY_ADDED_MAIL_VARIABLES: TemplateVariables = {
  passkeyName: templateVariable.text({ required: true }),
  addedAt: templateVariable.text({ required: true }),
  hasPassword: templateVariable.text(),
  noPassword: templateVariable.text(),
};

const ADDED_SUBJECT_KEY = "auth.passkey.mail.added.subject";
const CODE_SUBJECT_KEY = "auth.passkey.mail.code.subject";
const CODE_TITLE_KEY = "auth.passkey.mail.code.title";

export const PASSKEY_ADDED_MAIL_EN: Readonly<Record<string, string>> = {
  [ADDED_SUBJECT_KEY]: "A new passkey was added",
  "auth.passkey.mail.added.intro": "A new passkey was added to your account: {passkeyName}",
  "auth.passkey.mail.added.when": "Added on {addedAt}.",
  "auth.passkey.mail.added.ignore":
    "Not you? Sign in and check your devices and passkeys under Account & Security. Also change your password.",
  "auth.passkey.mail.added.ignoreNoPassword":
    "Not you? Sign in and check your devices and passkeys under Account & Security.",
  "auth.passkey.mail.code.subject": "{code} is your code for the passkey",
  "auth.passkey.mail.code.title": "Confirm adding a passkey",
  "auth.passkey.mail.code.intro": "Use this code to add a passkey to your account:",
  "auth.passkey.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.passkey.mail.code.ignore":
    "Not you? Sign in and check your devices and passkeys under Account & Security.",
  "auth.passkey.mail.added.footer":
    "You are getting this e-mail because a passkey was added to the account for this address.",
  "auth.passkey.mail.code.footer":
    "You are getting this e-mail because a code for adding a passkey was requested for this address.",
};
registerMailTranslations("en", PASSKEY_ADDED_MAIL_EN);

const templates = createMailLocaleTemplates({
  kinds: ["added", "code"],
  notificationTypes: {
    added: PASSKEY_ADDED_NOTIFICATION_TYPE,
    code: PASSKEY_CODE_NOTIFICATION_TYPE,
  },
  subjectKey: (kind) => (kind === "added" ? ADDED_SUBJECT_KEY : CODE_SUBJECT_KEY),
  footerNoteKey: (kind) =>
    kind === "added" ? "auth.passkey.mail.added.footer" : "auth.passkey.mail.code.footer",
  subjectSlots: (kind): Readonly<Record<string, string>> =>
    kind === "code" ? { code: "{{code}}" } : {},
  bodyFor: (kind, locale) =>
    kind === "added"
      ? [
          mailHeading(mailT(locale, ADDED_SUBJECT_KEY), 1),
          mailParagraph(
            mailT(locale, "auth.passkey.mail.added.intro", { passkeyName: "{passkeyName}" }),
          ),
          mailParagraph(mailT(locale, "auth.passkey.mail.added.when", { addedAt: "{addedAt}" })),
          mailParagraph(mailT(locale, "auth.passkey.mail.added.ignore"), { showIf: "hasPassword" }),
          mailParagraph(mailT(locale, "auth.passkey.mail.added.ignoreNoPassword"), {
            showIf: "noPassword",
          }),
        ].join("")
      : buildLoginCodeMailBody({
          title: mailT(locale, CODE_TITLE_KEY),
          groupedCode: true,
          intro: mailT(locale, "auth.passkey.mail.code.intro"),
          expiry: mailT(locale, "auth.passkey.mail.code.expiry", { validFor: "{validFor}" }),
          ignore: mailT(locale, "auth.passkey.mail.code.ignore"),
        }),
});

export const passkeyAddedLocalizedTemplate = templates.localizedTemplate("added");
export const passkeyCodeLocalizedTemplate = templates.localizedTemplate("code");

// The account's own time zone when it stored one, else UTC; the zone name is always shown.
function formatAddedAt(locale: string, timeZone: string | null | undefined): string {
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone:
      timeZone !== null && timeZone !== undefined && isValidIanaTimeZone(timeZone)
        ? timeZone
        : "UTC",
    timeZoneName: "short",
  };
  const now = Temporal.Now.instant().epochMilliseconds;
  try {
    return new Intl.DateTimeFormat(locale, options).format(now);
  } catch {
    return new Intl.DateTimeFormat("en", options).format(now);
  }
}

export async function sendPasskeyAddedMail(
  ctx: Pick<HandlerContext, "notify" | "locale">,
  params: {
    readonly email: string;
    readonly passkeyName: string;
    readonly userLocale?: string | null;
    readonly timeZone?: string | null;
    readonly hasPassword: boolean;
  },
): Promise<void> {
  // r.requires("delivery") guarantees notify; a missing one is a wiring bug, never a reason to skip the warning mail.
  if (!ctx.notify)
    throw new Error("[auth-passkey] ctx.notify is missing although delivery is required");
  const requested = resolveHandlerMailLocale(ctx, params.userLocale ?? undefined) ?? "en";
  const locale = templates.templateLocale(PASSKEY_ADDED_NOTIFICATION_TYPE, requested);
  await ctx.notify(PASSKEY_ADDED_NOTIFICATION_TYPE, {
    route: { email: params.email },
    data: {
      passkeyName: params.passkeyName,
      addedAt: formatAddedAt(locale, params.timeZone),
      ...(params.hasPassword ? { hasPassword: "yes" } : { noPassword: "yes" }),
    },
    locale,
    priority: "critical",
  });
}

function formatValidFor(locale: string): string {
  const minutes = EMAIL_LOGIN_CODE_TTL_SECONDS / 60;
  const options: Intl.NumberFormatOptions = { style: "unit", unit: "minute", unitDisplay: "long" };
  try {
    return new Intl.NumberFormat(locale, options).format(minutes);
  } catch {
    return new Intl.NumberFormat("en", options).format(minutes);
  }
}

export async function sendPasskeyConfirmCode(
  ctx: Pick<HandlerContext, "notify" | "locale">,
  params: { readonly email: string; readonly code: string; readonly userLocale?: string | null },
): Promise<void> {
  if (!ctx.notify)
    throw new Error("[auth-passkey] ctx.notify is missing although delivery is required");
  const requested = resolveHandlerMailLocale(ctx, params.userLocale ?? undefined) ?? "en";
  const locale = templates.templateLocale(PASSKEY_CODE_NOTIFICATION_TYPE, requested);
  await ctx.notify(PASSKEY_CODE_NOTIFICATION_TYPE, {
    route: { email: params.email },
    data: {
      code: params.code,
      codeGrouped: groupMailCode(params.code),
      validFor: formatValidFor(locale),
    },
    locale,
    priority: "critical",
  });
}
