// Body of the "your sign-in code" mail, built from the shared mail blocks.
// Texts come in as parameters: the code mail is sent by several features
// (code login, e-mail MFA, app-owned logins), each owning its translations, so
// no key set is registered here. Slots `{code}` and `{validFor}` in the texts
// and the `actionUrl` link are filled by the notification's template variables.

import { type TemplateVariables, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { mailButton, mailHeading, mailParagraph } from "./mail-template-body.ts";

export const LOGIN_CODE_MAIL_VARIABLES: TemplateVariables = {
  code: templateVariable.text({ required: true }),
  validFor: templateVariable.text({ required: true }),
  actionUrl: templateVariable.link(),
};

export type LoginCodeMailTexts = {
  readonly title: string;
  readonly intro: string;
  // Should contain the `{validFor}` slot.
  readonly expiry: string;
  readonly ignore: string;
  // Lead-in sentence plus the button label; shown only when the notification carries an `actionUrl`.
  readonly link?: { readonly text: string; readonly label: string };
};

export function buildLoginCodeMailBody(texts: LoginCodeMailTexts): string {
  const link =
    texts.link === undefined
      ? []
      : [
          mailParagraph(texts.link.text, { showIf: "actionUrl" }),
          mailButton(texts.link.label, "actionUrl", { showIf: "actionUrl" }),
        ];
  return [
    mailHeading(texts.title, 1),
    mailParagraph(texts.intro),
    mailHeading("{code}"),
    mailParagraph(texts.expiry),
    ...link,
    mailParagraph(texts.ignore),
  ].join("");
}
