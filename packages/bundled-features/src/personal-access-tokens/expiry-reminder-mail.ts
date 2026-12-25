import { QnTypes, qn, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { mailT, registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { createMailLocaleTemplates, mailHeading, mailParagraph } from "../shared/index.ts";
import { PAT_FEATURE } from "./web/constants.ts";
import { PAT_FEATURE_I18N } from "./web/i18n.ts";

export const PAT_EXPIRY_NOTIFICATION_NAME = "expiry-reminder";
export const PAT_EXPIRY_NOTIFICATION_TYPE = qn(
  PAT_FEATURE,
  QnTypes.notify,
  PAT_EXPIRY_NOTIFICATION_NAME,
);

export const PAT_EXPIRY_MAIL_VARIABLES = {
  name: templateVariable.text({ required: true }),
  expiresOn: templateVariable.text({ required: true }),
};

const SUBJECT_KEY = "pat.mail.expiry.subject";

export const PAT_EXPIRY_MAIL_EN: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PAT_FEATURE_I18N)
    .filter(([key]) => key.startsWith("pat.mail."))
    .map(([key, text]) => [key, text.en]),
);
registerMailTranslations("en", PAT_EXPIRY_MAIL_EN);

export const patExpiryMailTemplates = createMailLocaleTemplates({
  kinds: [PAT_EXPIRY_NOTIFICATION_NAME],
  notificationTypes: { [PAT_EXPIRY_NOTIFICATION_NAME]: PAT_EXPIRY_NOTIFICATION_TYPE },
  subjectKey: () => SUBJECT_KEY,
  // `date` is a reserved template variable, so the translation slot maps to `expiresOn`.
  subjectSlots: (): Readonly<Record<string, string>> => ({
    name: "{{name}}",
    date: "{{expiresOn}}",
  }),
  // No button: the framework does not know where an app mounts its token screen.
  bodyFor: (_kind, locale) =>
    [
      mailHeading(mailT(locale, SUBJECT_KEY, { name: "{name}", date: "{expiresOn}" }), 1),
      mailParagraph(mailT(locale, "pat.mail.expiry.body")),
      mailParagraph(mailT(locale, "pat.mail.expiry.path")),
    ].join(""),
});
