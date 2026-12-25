// @runtime test
// Screenshots of the assistant editing the ticket-reply mail template (plan card, publish
// confirmation) and of the mail editor previewing it with a real ticket, in German and English.
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  TemplateResolverHandlers,
  TemplateResolverQueries,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  apiQuery,
  apiWrite,
  applyDefaultTheme,
  type E2eSeededTenant,
  runMatrix,
  type ScenarioFixtures,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import { openAgent, sendPromptIn } from "./_helpers/agent.ts";
import type { BlocksSnapshot } from "./_helpers/document-blocks.ts";
import { scriptAgent, seedServiceDeskTenant } from "./_helpers/tenant.ts";

const TICKET_REPLY_SLUG = "service-desk:notify:ticket-reply";
const DOCUMENT_BLOCKS_TOOL = toolNameForQn(TemplateResolverQueries.documentBlocks);
const PATCH_TOOL = toolNameForQn(TemplateResolverHandlers.patchDraft);
const PUBLISH_TOOL = toolNameForQn(TemplateResolverHandlers.publish);

type Locale = "de" | "en";

const PATCH_PROMPT: Record<Locale, string> = {
  de: "Ändere den Betreff der Ticket-Antwort auf „Ihr Ticket {{number}} ist in Arbeit“ und ergänze einen Hinweis.",
  en: "Change the subject of the ticket reply to “Your ticket {{number}} is in progress” and add a note.",
};
const PATCH_SUBJECT: Record<Locale, string> = {
  de: "Ihr Ticket {{number}} ist in Arbeit",
  en: "Your ticket {{number}} is in progress",
};
const PATCH_NOTE: Record<Locale, string> = {
  de: "Wir melden uns, sobald es Neuigkeiten gibt.",
  en: "We will get back to you as soon as there is news.",
};
const PUBLISH_PROMPT: Record<Locale, string> = {
  de: "Veröffentliche die neue Version.",
  en: "Publish the new version.",
};

function localeOf(fixtures: ScenarioFixtures): Locale {
  return fixtures.locale === "de" ? "de" : "en";
}

type PatchBase = { readonly base: BlocksSnapshot["base"]; readonly noteAfter: string };

async function openApp(page: Page, fixtures: ScenarioFixtures): Promise<E2eSeededTenant> {
  const tenant = await seedServiceDeskTenant(page, fixtures);
  await page.goto("/");
  return tenant;
}

const PREVIEW_MODE_LABEL: Record<Locale, string> = { de: "Vorschau", en: "Preview" };

async function openMailPreview(page: Page, fixtures: ScenarioFixtures): Promise<void> {
  await openApp(page, fixtures);
  await page.goto(`/main/mail-editor?kind=mail&slug=${encodeURIComponent(TICKET_REPLY_SLUG)}`);
  await page
    .getByTestId("mail-mode-switch")
    .getByText(PREVIEW_MODE_LABEL[localeOf(fixtures)], { exact: true })
    .click();
  await page.getByTestId("mail-preview-iframe").waitFor();
}

function patchOps(locale: Locale, noteAfter: string): readonly unknown[] {
  return [
    { op: "setMeta", meta: { subject: PATCH_SUBJECT[locale] } },
    { op: "insertBlock", after: noteAfter, block: { type: "paragraph", text: PATCH_NOTE[locale] } },
  ];
}

async function readBase(page: Page, locale: Locale): Promise<PatchBase> {
  const blocks = await apiQuery<BlocksSnapshot>(
    page.request,
    TemplateResolverQueries.documentBlocks,
    {
      slug: TICKET_REPLY_SLUG,
      kind: "mail",
      locale,
    },
  );
  const lastParagraph = blocks.blocks.findLast((block) => block.type === "paragraph");
  if (lastParagraph === undefined) throw new Error("the ticket-reply mail has no paragraph block");
  return { base: blocks.base, noteAfter: lastParagraph.id };
}

function patchPayload(locale: Locale, { base, noteAfter }: PatchBase) {
  return { slug: TICKET_REPLY_SLUG, kind: "mail", locale, base, ops: patchOps(locale, noteAfter) };
}

runMatrix(
  [
    {
      name: "template-patch-plan",
      description:
        "The plan-changed notice after the agent edits the draft: new subject and an added note",
      flow: async (page, fixtures) => {
        const locale = localeOf(fixtures);
        const tenant = await openApp(page, fixtures);
        const base = await readBase(page, locale);
        await scriptAgent(tenant, [
          {
            kind: "tool",
            name: DOCUMENT_BLOCKS_TOOL,
            input: { slug: TICKET_REPLY_SLUG, kind: "mail", locale },
          },
          { kind: "tool", name: PATCH_TOOL, input: patchPayload(locale, base) },
        ]);
        await openAgent(page);
        await sendPromptIn(page, locale, PATCH_PROMPT[locale]);
      },
      waitFor: '[data-testid^="ai-agent-plan-changed-"]',
    },
    {
      name: "template-publish-card",
      description: "The publish confirmation: irreversible hint, subject and excerpt, edit link",
      flow: async (page, fixtures) => {
        const locale = localeOf(fixtures);
        const tenant = await openApp(page, fixtures);
        const base = await readBase(page, locale);
        const draft = await apiWrite<{ id: string }>(
          page.request,
          TemplateResolverHandlers.patchDraft,
          patchPayload(locale, base),
        );
        await scriptAgent(tenant, [{ kind: "tool", name: PUBLISH_TOOL, input: { id: draft.id } }]);
        await openAgent(page);
        await sendPromptIn(page, locale, PUBLISH_PROMPT[locale]);
        // The transcript follows its newest line, which leaves the card's title above the fold.
        const confirm = page.locator('[data-testid^="ai-agent-consequence-confirm-"]');
        await confirm.waitFor();
        await confirm.evaluate((button) =>
          button
            .closest('[data-testid^="ai-agent-consequence-"]:not([data-testid*="-confirm-"])')
            ?.scrollIntoView({ block: "start" }),
        );
      },
      waitFor: '[data-testid^="ai-agent-consequence-confirm-"]',
    },
    {
      name: "template-record-picker",
      description: "Mail editor preview: the record picker listing the tenant's tickets",
      flow: async (page, fixtures) => {
        await openMailPreview(page, fixtures);
        await page.getByTestId("mail-record-picker-open").click();
        await page.getByTestId("mail-record-picker-modal").waitFor();
        await page
          .getByTestId(/^template-record-picker-row-/)
          .first()
          .waitFor();
      },
      waitFor: '[data-testid^="template-record-picker-row-"]',
    },
    {
      name: "template-record-preview",
      description: "Mail editor preview rendered with the values of the picked ticket",
      flow: async (page, fixtures) => {
        await openMailPreview(page, fixtures);
        await page.getByTestId("mail-record-picker-open").click();
        await page
          .getByTestId(/^template-record-picker-row-/)
          .first()
          .click();
        await page.getByTestId("mail-record-picker-modal").waitFor({ state: "hidden" });
      },
      waitFor: "[data-testid='mail-preview-iframe']",
    },
  ],
  { themes: ["default-light"], applyTheme: applyDefaultTheme, locales: ["de", "en"] },
);
