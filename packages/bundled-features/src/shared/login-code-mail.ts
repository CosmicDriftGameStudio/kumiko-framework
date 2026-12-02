// Body of the "your sign-in code" mail, built from the shared mail blocks.
// Texts come in as parameters: the code mail is sent by several features
// (code login, e-mail MFA, app-owned logins), each owning its translations, so
// no key set is registered here. Slots `{code}` and `{validFor}` in the texts
// and the `actionUrl` link are filled by the notification's template variables.

import { type TemplateVariables, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { mailHeading, mailParagraph, mailParagraphWithLink } from "./mail-template-body.ts";

export const LOGIN_CODE_MAIL_VARIABLES: TemplateVariables = {
  code: templateVariable.text({ required: true }),
  validFor: templateVariable.text({ required: true }),
  actionUrl: templateVariable.link(),
};

export type LoginCodeMailTexts = {
  readonly intro: string;
  // Should contain the `{validFor}` slot.
  readonly expiry: string;
  readonly ignore: string;
  readonly link?: { readonly text: string; readonly label: string };
};

export function buildLoginCodeMailBody(texts: LoginCodeMailTexts): string {
  const link =
    texts.link === undefined
      ? []
      : [
          mailParagraphWithLink(texts.link.text, texts.link.label, "actionUrl", {
            showIf: "actionUrl",
          }),
        ];
  return [
    mailParagraph(texts.intro),
    mailHeading("{code}"),
    mailParagraph(texts.expiry),
    ...link,
    mailParagraph(texts.ignore),
  ].join("");
}
