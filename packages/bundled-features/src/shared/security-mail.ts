// Blocks shared by the security mails: which account a mail is about, and the
// one-click way to the screen where an unwanted change can be undone.

import { type TemplateVariables, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { mailT, registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { mailButton, mailParagraph } from "./mail-template-body.ts";

export const SECURITY_MAIL_EN: Readonly<Record<string, string>> = {
  "mail.account": "Account: {email}",
  "mail.openAccountSecurity": "Open Account & Security",
};
registerMailTranslations("en", SECURITY_MAIL_EN);

// Both optional, so stored templates and senders without them keep working.
export const SECURITY_MAIL_VARIABLES: TemplateVariables = {
  accountEmail: templateVariable.text(),
  accountSecurityUrl: templateVariable.link(),
};

export function mailAccountLine(locale: string): string {
  return mailParagraph(mailT(locale, "mail.account", { email: "{accountEmail}" }), {
    showIf: "accountEmail",
  });
}

// Shown only when the app mounts the screen and declared its public address.
export function mailAccountSecurityButton(locale: string): string {
  return mailButton(mailT(locale, "mail.openAccountSecurity"), "accountSecurityUrl", {
    showIf: "accountSecurityUrl",
  });
}
