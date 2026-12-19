import {
  access,
  type ConfigEditScreenDefinition,
  createTenantConfig,
  createTextField,
  type FeatureRegistrar,
  type NotificationLocalizedTemplate,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { hasMailTranslationKey, listMailLocales } from "@cosmicdrift/kumiko-framework/i18n";
import { mailParagraph } from "../shared/index.ts";
import { sendSenderTestWrite } from "./handlers/send-sender-test.write.ts";
import {
  SENDER_SETTINGS_SCREEN_ID,
  type SenderField,
  type SenderIssue,
  senderIssue,
} from "./sender-settings.ts";
import "./sender-test-strings.ts";
import { DeliveryHandlers } from "./web/public-names.ts";

const SENDER_TEST_VARIABLES: TemplateVariables = {
  subject: templateVariable.text({ required: true }),
  intro: templateVariable.text({ required: true }),
};

function senderTestTemplate(): NotificationLocalizedTemplate {
  const locales = [
    "en",
    ...listMailLocales().filter(
      (locale) => locale !== "en" && hasMailTranslationKey(locale, "mail.senderTest.subject"),
    ),
  ];
  return Object.fromEntries(
    locales.map((locale) => [
      locale,
      {
        body: mailParagraph("{intro}"),
        meta: { subject: "{{subject}}", category: "transactional" as const },
      },
    ]),
  );
}

const WRITE = access.withSystem(access.admin);

const ISSUE_KEYS: Readonly<Record<SenderIssue, string>> = {
  tooLong: "delivery.sender.error.tooLong",
  controlCharacter: "delivery.sender.error.controlCharacter",
  containsAddress: "delivery.sender.error.containsAddress",
  invalidAddress: "delivery.sender.error.invalidAddress",
};

function validatorFor(field: SenderField) {
  return async (value: string): Promise<void> => {
    const issue = senderIssue(field, value);
    if (issue === null) return;
    throw new ValidationError({
      fields: [{ path: "value", code: issue, i18nKey: ISSUE_KEYS[issue], params: {} }],
    });
  };
}

const senderScreen: ConfigEditScreenDefinition = {
  id: SENDER_SETTINGS_SCREEN_ID,
  type: "configEdit",
  scope: "tenant",
  compact: true,
  description: "delivery.sender.intro",
  configKeys: {
    senderName: "delivery:config:sender-name",
    replyTo: "delivery:config:reply-to",
  },
  fields: {
    senderName: createTextField({ maxLength: 80, personal: false, reason: "is_business_data" }),
    replyTo: createTextField({
      maxLength: 254,
      format: "email",
      personal: false,
      reason: "is_business_data",
    }),
  },
  fieldLabels: {
    senderName: "delivery.sender.field.senderName",
    replyTo: "delivery.sender.field.replyTo",
  },
  fieldDescriptions: {
    senderName: "delivery.sender.help.senderName",
    replyTo: "delivery.sender.help.replyTo",
  },
  layout: {
    sections: [
      {
        columns: 1,
        fields: [
          { field: "senderName", span: 1 },
          { field: "replyTo", span: 1 },
        ],
      },
    ],
  },
  preview: {
    title: "delivery.sender.preview.title",
    emptyHint: "delivery.sender.preview.empty",
    head: [{ fields: ["senderName"], emphasis: "strong" }],
    foot: [{ fields: ["replyTo"], labeled: true }],
  },
  actions: [
    {
      id: "send-test",
      handler: DeliveryHandlers.sendSenderTest,
      requiresFeature: "template-resolver",
      label: "delivery.sender.test.label",
      description: "delivery.sender.test.description",
      buttonLabel: "delivery.sender.test.button",
      afterField: "replyTo",
      successMessage: "delivery.sender.test.sent",
      successMessageWithValue: {
        resultField: "replyTo",
        message: "delivery.sender.test.sentReply",
      },
    },
  ],
  access: { roles: ["TenantAdmin", "Admin", "SystemAdmin"] },
  // Menu placement is the app's: a sub-item under the team notification settings.
  dormant: true,
};

// The Verwaltung's own sender name and reply address, the screen to set them and the test mail.
// The sender address never changes; see tenantSenderFor for which mails use these.
export function registerSenderSettings(r: FeatureRegistrar): void {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      senderName: createTenantConfig("text", {
        default: "",
        write: WRITE,
        validate: validatorFor("senderName"),
      }),
      replyTo: createTenantConfig("text", {
        default: "",
        write: WRITE,
        validate: validatorFor("replyTo"),
      }),
    },
  });
  r.screen(senderScreen);
  r.writeHandler(sendSenderTestWrite);
  r.notification({
    name: "sender-test",
    variables: SENDER_TEST_VARIABLES,
    localizedTemplate: senderTestTemplate,
    // Apps without template-resolver still boot; there the test answers that nothing went out.
    optionalTemplate: true,
  });
}
