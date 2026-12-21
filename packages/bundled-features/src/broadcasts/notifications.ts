import {
  type FeatureRegistrar,
  type NotificationLocalizedTemplate,
  type NotificationTemplateFn,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { listMailLocales } from "@cosmicdrift/kumiko-framework/i18n";
import { mailParagraph } from "../shared/index.ts";
import {
  BROADCAST_OPERATOR_NEWS_CATEGORY,
  BROADCAST_TTL_MINUTES,
  type BROADCASTS_FEATURE,
} from "./constants.ts";
import type { BroadcastRow } from "./tables.ts";

const IN_APP_BODY_LIMIT = 400;
const ONE_DAY_MINUTES = 24 * 60;

// The mail has one text slot: a link goes in as its own last paragraph, label then address.
export function mailTextOf(row: Pick<BroadcastRow, "text" | "linkUrl" | "linkLabel">): string {
  return row.linkUrl === null || row.linkLabel === null
    ? row.text
    : `${row.text}\n\n${row.linkLabel}: ${row.linkUrl}`;
}

const MESSAGE_VARIABLES: TemplateVariables = {
  subject: templateVariable.text({ required: true }),
  text: templateVariable.text({ required: true }),
};

// The operator writes one text in one language, so every mail locale gets the same body: the
// renderer has no locale fallback and would otherwise skip a recipient with another language.
function messageTemplate(): NotificationLocalizedTemplate {
  const body = mailParagraph("{text}");
  return Object.fromEntries(
    ["en", ...listMailLocales().filter((locale) => locale !== "en")].map((locale) => [
      locale,
      { body, meta: { subject: "{{subject}}", category: "transactional" as const } },
    ]),
  );
}

const messageInApp: NotificationTemplateFn = (data) => {
  const text = String(data["text"] ?? "");
  return {
    title: String(data["subject"] ?? ""),
    body: text.length > IN_APP_BODY_LIMIT ? `${text.slice(0, IN_APP_BODY_LIMIT)}…` : text,
  };
};

const approvalInApp: NotificationTemplateFn = (data, { t }) => ({
  title: t("broadcasts.notify.approval.title", { subject: String(data["subject"] ?? "") }),
  body: t("broadcasts.notify.approval.body"),
  target: data["target"],
});

const rejectedInApp: NotificationTemplateFn = (data, { t }) => ({
  title: t("broadcasts.notify.rejected.title", { subject: String(data["subject"] ?? "") }),
  body: String(data["note"] ?? ""),
  target: data["target"],
});

export function registerBroadcastNotifications(
  r: FeatureRegistrar<typeof BROADCASTS_FEATURE>,
): void {
  const message = {
    catalog: {
      kind: "notice",
      category: BROADCAST_OPERATOR_NEWS_CATEGORY,
      // The app entry shows for everyone; a person who switched mail off keeps that choice.
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: BROADCAST_TTL_MINUTES,
      // The operator writes it, so the mail wears the operator's look, not the recipient's administration.
      sender: "platform",
    },
    variables: MESSAGE_VARIABLES,
    localizedTemplate: messageTemplate,
    templates: { inApp: messageInApp },
  } as const;
  r.notification({ ...message, name: "message", catalog: { ...message.catalog, proof: {} } });
  // The same mail without the three-year proof: a test to the author's own address proves nothing.
  r.notification({ ...message, name: "probe" });
  r.notification({
    name: "approval-requested",
    catalog: {
      kind: "notice",
      category: BROADCAST_OPERATOR_NEWS_CATEGORY,
      channels: { inApp: "on" },
      timeToLiveMinutes: ONE_DAY_MINUTES * 7,
    },
    templates: { inApp: approvalInApp },
  });
  r.notification({
    name: "rejected",
    catalog: {
      kind: "notice",
      category: BROADCAST_OPERATOR_NEWS_CATEGORY,
      channels: { inApp: "on" },
      timeToLiveMinutes: ONE_DAY_MINUTES * 7,
    },
    templates: { inApp: rejectedInApp },
  });
}
