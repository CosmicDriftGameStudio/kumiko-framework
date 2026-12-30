import { ticketTable } from "./entities.ts";
// The server-side mount for the agent: `createAiAgentFeature()` next to the
// domain feature it should be able to drive. ai-agent needs ai-foundation
// (LLM provider host), tenant, config, secrets and cap-counter; the provider
// plugin is swappable — ai-provider-mock here, ai-provider-anthropic in
// production. ai-provider-openai-compat also serves transcription (push-to-talk)
// and read-aloud, once a provider and model are chosen in the settings hub.

import {
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
} from "@cosmicdrift/kumiko-ai-agent";
import { createAiAgentEditFeature } from "@cosmicdrift/kumiko-ai-agent/edit";
import { createTemplateRecordPreviewFeature } from "@cosmicdrift/kumiko-ai-agent/template-preview";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createAiPipelineFeature } from "@cosmicdrift/kumiko-ai-pipeline";
import { aiProviderAnthropicFeature } from "@cosmicdrift/kumiko-ai-provider-anthropic";
import { aiProviderOpenAICompatFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";
import { createBrandingFeature } from "@cosmicdrift/kumiko-bundled-features/branding";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createFileProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/file-provider-inmemory";
import { createReadinessFeature } from "@cosmicdrift/kumiko-bundled-features/readiness";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  createTemplateResolverFeature,
  DEFAULT_PDF_LAYOUT_SLUG,
  type TenantEditableTemplate,
  templateEditAccess,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createDocumentDesignerFeature } from "@cosmicdrift/kumiko-document-designer";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { z } from "zod";
import { FEATURE_NAME, TICKET_CLOSE_QN, TICKET_PURGE_QN, TICKET_REPLY_QN } from "./constants.ts";
import { demoMockProviderFeature } from "./demo-mock-provider.ts";
import { serviceDeskFeature } from "./feature.ts";
import { ticketReplyActionSchema } from "./handlers/ticket-reply.write.ts";
import { serviceDeskAiFeature, ticketStepSpecs } from "./ticket-ai.ts";
import { TICKET_MAILS } from "./ticket-mails.ts";
import {
  PDF_DOCUMENT_KIND,
  SERVICE_REPORT_SLUG,
  SLA_REPORT_SLUG,
  TICKET_SUMMARY_SLUG,
} from "./ticket-summary-template.ts";

// Template writes are SystemAdmin-only by default; the demo lets its own admins edit the ticket mails and letter.
const editorAccess = { roles: ["Admin", "TenantAdmin"] } as const;
const tenantEditableTemplates: readonly TenantEditableTemplate[] = [
  ...TICKET_MAILS.map(
    ({ name }): TenantEditableTemplate => ({
      kind: "mail",
      slug: `${FEATURE_NAME}:notify:${name}`,
      access: editorAccess,
    }),
  ),
  { kind: "pdf-layout", slug: DEFAULT_PDF_LAYOUT_SLUG, access: editorAccess },
  { kind: "mail-layout", slug: "default", access: editorAccess },
  ...[TICKET_SUMMARY_SLUG, SERVICE_REPORT_SLUG, SLA_REPORT_SLUG].map(
    (slug): TenantEditableTemplate => ({ kind: PDF_DOCUMENT_KIND, slug, access: editorAccess }),
  ),
];

const MAIL_PREVIEW_HEADING = { en: "Email to the customer", de: "E-Mail an den Kunden" } as const;
const MAIL_STEP_TITLE = {
  en: "Reply to the customer by email",
  de: "Kunden per E-Mail antworten",
} as const;

// Without these the card reads "Close ticket" and the approver has to guess which one.
const STATUS_STEP_TITLES: Readonly<Record<string, { readonly en: string; readonly de: string }>> = {
  [TICKET_CLOSE_QN]: { en: "Close", de: "Schließen:" },
  [TICKET_PURGE_QN]: { en: "Purge", de: "Endgültig löschen:" },
};
const ticketStepInputSchema = z.object({ id: z.uuid() });

export const SERVICE_DESK_MAIL_TRANSPORT = createInMemoryTransport();

// Tests and e2e pass the scriptable mock from `kumiko-ai-foundation/testing`.
export function serviceDeskServerFeatures(
  mockProviderFeature: FeatureDefinition = demoMockProviderFeature,
): readonly FeatureDefinition[] {
  return [
    createConfigFeature(),
    createTenantFeature(),
    createSecretsFeature(),
    createReadinessFeature({ nav: { workspaces: ["service-desk:workspace:main"] } }),
    createCapCounterFeature(),
    // The accent color tints the mail layout's top line and buttons.
    createBrandingFeature(),
    aiFoundationFeature,
    promptStoreFeature,
    mockProviderFeature,
    // Never selected by the demo; mounted so the settings hub shows a provider with its own model select.
    aiProviderAnthropicFeature,
    // One package serves text, voice in and read-aloud out: the latter two stay dormant until a tenant admin picks
    // the provider in the settings hub, so the demo runs unchanged without them.
    aiProviderOpenAICompatFeature,
    // Two ticket steps give the AI trial run and the prompt editor something to show.
    // The demo's tenant admin runs them on the mock model; an app on real providers keeps the SystemAdmin default.
    createAiPipelineFeature(ticketStepSpecs, {
      dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] },
    }),
    serviceDeskAiFeature,
    // Default mode is `approval`: the model may propose a write, a human
    // approves it. `editEnabled` (plus the ai-agent-edit addon) is what
    // would let an `always` rule dispatch a write unattended.
    createAiAgentFeature({
      editEnabled: true,
      resolveToolCallNotes: async (ctx, user, call) => {
        // The card is read by the approver; reply.data.locale only picks the language of the mail.
        const cardLocale = user.locale?.startsWith("de") ? "de" : "en";
        const statusStepTitle = STATUS_STEP_TITLES[call.handlerQn];
        if (statusStepTitle !== undefined) {
          const step = ticketStepInputSchema.safeParse(call.input);
          if (!step.success) return undefined;
          const [ticket] = await ctx.db.selectMany(ticketTable, { id: step.data.id }, { limit: 1 });
          if (!ticket) return undefined;
          return {
            // The card drops a title over 80 and a detail over 160 characters.
            title: `${statusStepTitle[cardLocale]} ${ticket["number"]}`.slice(0, 80),
            stepDetail: String(ticket["subject"]).slice(0, 160),
          };
        }
        if (call.handlerQn !== TICKET_REPLY_QN) return undefined;
        const reply = ticketReplyActionSchema.safeParse(call.input);
        if (!reply.success) return undefined;
        const [ticket] = await ctx.db.selectMany(ticketTable, { id: reply.data.id }, { limit: 1 });
        if (!ticket) return undefined;
        return {
          title: MAIL_STEP_TITLE[cardLocale],
          preview: {
            rows: [
              {
                heading: MAIL_PREVIEW_HEADING[cardLocale],
                // Not in the heading: that allows 80 characters, an address 320.
                body: `${ticket["customerEmail"]}\n\n${reply.data.message}`,
              },
            ],
          },
        };
      },
    }),
    createAiAgentEditFeature(),
    // Camera and file attachments; demo storage is the in-memory provider (selected via the
    // file-foundation:config:provider key).
    createFileFoundationFeature(),
    createFileProviderInMemoryFeature(),
    createFilesFeature(),
    createAiAgentAttachmentsFeature(),
    // Mail template editing: the template-resolver tools reach the agent, the editor shows the previews.
    createTemplateResolverFeature({ tenantEditable: tenantEditableTemplates }),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    // The reply handler mails through delivery into an in-memory inbox; nothing leaves the process.
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport: SERVICE_DESK_MAIL_TRANSPORT,
      resolveEmail: async () => null,
    }),
    localeDe(),
    createDocumentDesignerFeature({ access: templateEditAccess(tenantEditableTemplates) }),
    createTemplateRecordPreviewFeature(),
    serviceDeskFeature,
  ];
}
