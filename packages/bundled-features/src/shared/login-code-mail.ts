// Body of the "your sign-in code" mail, built from the shared mail blocks.
// Texts come in as parameters: the code mail is sent by several features
// (code login, e-mail MFA, app-owned logins), each owning its translations, so
// no key set is registered here. Slots `{code}` and `{validFor}` in the texts
// and the `actionUrl` link are filled by the notification's template variables.

import { type TemplateVariables, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { mailButton, mailHeading, mailParagraph } from "./mail-template-body.ts";

export const LOGIN_CODE_MAIL_VARIABLES: TemplateVariables = {
  code: templateVariable.text({ required: true }),
  codeGrouped: templateVariable.text(),
  appName: templateVariable.text(),
  validFor: templateVariable.text({ required: true }),
  actionUrl: templateVariable.link(),
};

export type LoginCodeMailTexts = {
  readonly title: string;
  readonly intro: string;
  // Should contain the `{validFor}` slot.
  readonly expiry: string;
  readonly ignore: string;
  // Shows the code as `{codeGrouped}` (e.g. "457 297"): the sender must then pass `groupMailCode(code)`.
  readonly groupedCode?: boolean;
  // Lead-in sentence, button label and the text under the button (with an `{actionUrl}` slot); shown only when the notification carries an `actionUrl`.
  readonly link?: { readonly text: string; readonly label: string; readonly fallback: string };
};

export function groupMailCode(code: string): string {
  const half = Math.ceil(code.length / 2);
  return code.length < 6 ? code : `${code.slice(0, half)} ${code.slice(half)}`;
}

export function buildLoginCodeMailBody(texts: LoginCodeMailTexts): string {
  const link =
    texts.link === undefined
      ? []
      : [
          mailParagraph(texts.link.text, { showIf: "actionUrl" }),
          mailButton(texts.link.label, "actionUrl", {
            showIf: "actionUrl",
            fallbackText: texts.link.fallback,
          }),
        ];
  return [
    mailHeading(texts.title, 1),
    mailParagraph(texts.intro),
    mailHeading(texts.groupedCode === true ? "{codeGrouped}" : "{code}"),
    mailParagraph(texts.expiry),
    ...link,
    mailParagraph(texts.ignore),
  ].join("");
}
