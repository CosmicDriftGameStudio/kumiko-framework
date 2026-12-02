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
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  buildLoginCodeMailBody,
  createMailLocaleTemplates,
  EMAIL_LOGIN_CODE_TTL_SECONDS,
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
};

const ADDED_SUBJECT_KEY = "auth.passkey.mail.added.subject";
const CODE_SUBJECT_KEY = "auth.passkey.mail.code.subject";

export const PASSKEY_ADDED_MAIL_EN: Readonly<Record<string, string>> = {
  [ADDED_SUBJECT_KEY]: "A new passkey was added",
  "auth.passkey.mail.added.intro": "A new passkey was added to your account: {passkeyName}",
  "auth.passkey.mail.added.when": "Added on {addedAt}.",
  "auth.passkey.mail.added.ignore":
    "If this was not you, remove the passkey in your account security settings and change your password.",
  [CODE_SUBJECT_KEY]: "Confirm adding a passkey",
  "auth.passkey.mail.code.intro": "Use this code to add a passkey to your account:",
  "auth.passkey.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.passkey.mail.code.ignore":
    "If you did not try to add a passkey, ignore this email and consider reviewing your security settings.",
};
registerMailTranslations("en", PASSKEY_ADDED_MAIL_EN);

const templates = createMailLocaleTemplates({
  kinds: ["added", "code"],
  notificationTypes: {
    added: PASSKEY_ADDED_NOTIFICATION_TYPE,
    code: PASSKEY_CODE_NOTIFICATION_TYPE,
  },
  subjectKey: (kind) => (kind === "added" ? ADDED_SUBJECT_KEY : CODE_SUBJECT_KEY),
  subjectSlots: () => ({}),
  bodyFor: (kind, locale) =>
    kind === "added"
      ? [
          mailHeading(mailT(locale, ADDED_SUBJECT_KEY), 1),
          mailParagraph(
            mailT(locale, "auth.passkey.mail.added.intro", { passkeyName: "{passkeyName}" }),
          ),
          mailParagraph(mailT(locale, "auth.passkey.mail.added.when", { addedAt: "{addedAt}" })),
          mailParagraph(mailT(locale, "auth.passkey.mail.added.ignore")),
        ].join("")
      : buildLoginCodeMailBody({
          title: mailT(locale, CODE_SUBJECT_KEY),
          intro: mailT(locale, "auth.passkey.mail.code.intro"),
          expiry: mailT(locale, "auth.passkey.mail.code.expiry", { validFor: "{validFor}" }),
          ignore: mailT(locale, "auth.passkey.mail.code.ignore"),
        }),
});

export const passkeyAddedLocalizedTemplate = templates.localizedTemplate("added");
export const passkeyCodeLocalizedTemplate = templates.localizedTemplate("code");

// UTC with the zone shown: the mail is read elsewhere, and the account has no stored time zone.
function formatAddedAt(locale: string): string {
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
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
  },
): Promise<void> {
  // r.requires("delivery") guarantees notify; a missing one is a wiring bug, never a reason to skip the warning mail.
  if (!ctx.notify)
    throw new Error("[auth-passkey] ctx.notify is missing although delivery is required");
  const requested = resolveHandlerMailLocale(ctx, params.userLocale ?? undefined) ?? "en";
  const locale = templates.templateLocale(PASSKEY_ADDED_NOTIFICATION_TYPE, requested);
  await ctx.notify(PASSKEY_ADDED_NOTIFICATION_TYPE, {
    route: { email: params.email },
    data: { passkeyName: params.passkeyName, addedAt: formatAddedAt(locale) },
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
    data: { code: params.code, validFor: formatValidFor(locale) },
    locale,
    priority: "critical",
  });
}
