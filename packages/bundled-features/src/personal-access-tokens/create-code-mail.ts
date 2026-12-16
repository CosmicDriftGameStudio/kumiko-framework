import { type HandlerContext, QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { mailT, registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import {
  buildLoginCodeMailBody,
  createMailLocaleTemplates,
  formatLoginCodeValidFor,
  groupMailCode,
  resolveHandlerMailLocale,
} from "../shared/index.ts";
import { PAT_FEATURE } from "./web/constants.ts";

export const PAT_CODE_NOTIFICATION_NAME = "create-code";
export const PAT_CODE_NOTIFICATION_TYPE = qn(
  PAT_FEATURE,
  QnTypes.notify,
  PAT_CODE_NOTIFICATION_NAME,
);

const SUBJECT_KEY = "pat.mail.code.subject";

export const PAT_CODE_MAIL_EN: Readonly<Record<string, string>> = {
  [SUBJECT_KEY]: "{code} is your code for the access token",
  "pat.mail.code.title": "Confirm creating an access token",
  "pat.mail.code.intro": "Use this code to create an access token:",
  "pat.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "pat.mail.code.ignore":
    "Not you? Sign in and check your access tokens under Account & Security. Also change your password.",
  "pat.mail.code.footer":
    "You are getting this e-mail because a code for creating an access token was requested for this address.",
};
registerMailTranslations("en", PAT_CODE_MAIL_EN);

const templates = createMailLocaleTemplates({
  kinds: ["code"],
  notificationTypes: { code: PAT_CODE_NOTIFICATION_TYPE },
  subjectKey: () => SUBJECT_KEY,
  footerNoteKey: () => "pat.mail.code.footer",
  subjectSlots: () => ({ code: "{{code}}" }),
  bodyFor: (_kind, locale) =>
    buildLoginCodeMailBody({
      title: mailT(locale, "pat.mail.code.title"),
      groupedCode: true,
      intro: mailT(locale, "pat.mail.code.intro"),
      expiry: mailT(locale, "pat.mail.code.expiry", { validFor: "{validFor}" }),
      ignore: mailT(locale, "pat.mail.code.ignore"),
    }),
});

export const patCodeLocalizedTemplate = templates.localizedTemplate("code");

// Delivery is optional for this feature: the handler checks ctx.notify first and answers
// "unsupported", so an app without mail keeps its old behaviour.
export async function sendPatCreateCode(
  ctx: Pick<HandlerContext, "notify" | "locale">,
  params: { readonly email: string; readonly code: string; readonly userLocale?: string | null },
): Promise<void> {
  if (!ctx.notify) throw new Error("[personal-access-tokens] ctx.notify is missing");
  const requested = resolveHandlerMailLocale(ctx, params.userLocale ?? undefined) ?? "en";
  const locale = templates.templateLocale(PAT_CODE_NOTIFICATION_TYPE, requested);
  await ctx.notify(PAT_CODE_NOTIFICATION_TYPE, {
    route: { email: params.email },
    data: {
      code: params.code,
      codeGrouped: groupMailCode(params.code),
      validFor: formatLoginCodeValidFor(locale),
    },
    locale,
    priority: "critical",
  });
}
