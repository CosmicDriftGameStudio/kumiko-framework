import type { MailDraft, MailValidation, TemplateRowView } from "../mail-types.ts";

export const t = (key: string, params?: Readonly<Record<string, unknown>>): string =>
  `${key}|${JSON.stringify(params ?? {})}`;

export const validation: MailValidation = {
  canSave: true,
  canPublish: true,
  issues: [],
  publishIssues: [],
  used: [],
  unknown: [],
  missingRequired: ["customer.name"],
  warnings: [],
  variables: {
    customer: { type: "text" },
    items: { type: "list", item: { sku: { type: "text" }, price: { type: "money" } } },
  },
  systemPlaceholders: ["brand.name", "customer"],
};

export const draft: MailDraft = {
  subject: "Hello",
  previewText: "",
  layoutSlug: "default",
  category: "",
  senderName: "",
  replyTo: "",
  headerChip: "",
  tone: "",
  footerNote: "",
  body: "<p>Hi</p>",
};

export const row = (status: string): TemplateRowView => ({
  id: "r1",
  version: 1,
  slug: "s",
  locale: "en",
  scope: "tenant",
  status,
  content: "",
  variableSchema: {},
  linkedResources: {},
  meta: {},
  modifiedAt: null,
});
