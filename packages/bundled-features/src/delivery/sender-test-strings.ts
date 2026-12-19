import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";

export const SENDER_TEST_MAIL_EN = {
  "mail.senderTest.subject": "Test email: this is how your emails arrive",
  "mail.senderTest.intro":
    "This is a test mail, sent only to you. The name in front of the address and the address that replies go to are the ones you saved for {workspace}. Nobody else got it.",
} as const;

registerMailTranslations("en", SENDER_TEST_MAIL_EN);
