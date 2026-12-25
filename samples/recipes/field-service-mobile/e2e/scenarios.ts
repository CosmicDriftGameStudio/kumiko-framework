import {
  applyDefaultTheme,
  DEFAULT_THEMES,
  runMatrix,
  type Scenario,
  type ScenarioFixtures,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import {
  enableTranscription,
  fakeLiveTranscription,
  openAssistant,
  PLAN_APPROVE_SELECTOR,
  PLAN_LAST_STEP_INDEX,
  PLAN_STEP_CHECK_SELECTOR,
  PRESENTED_EMAIL,
  type SeededFieldService,
  scriptAgent,
  scriptSiteReportPlan,
  sendPrompt,
  signInAndSeed,
  TENANT_OPTIONS,
} from "./_helpers/field-service.ts";

const isGerman = (fixtures: ScenarioFixtures): boolean =>
  fixtures.locale?.startsWith("de") === true;

const OVERDUE_ORDER = "WO-2041";
const WORKING_ORDER = "WO-2046";

async function seedAndOpen(
  page: Page,
  fixtures: ScenarioFixtures,
  path = "/",
  withTranscription = false,
): Promise<SeededFieldService> {
  const tenant = await fixtures.seedTenant(TENANT_OPTIONS);
  const seeded = await signInAndSeed(page, tenant, isGerman(fixtures));
  fixtures.presentIdentities([{ from: seeded.email, to: PRESENTED_EMAIL }]);
  if (withTranscription) await enableTranscription(page);
  await page.goto(path);
  return seeded;
}

const fileOf = async (seeded: SeededFieldService, number: string): Promise<string> =>
  `/main/work-order-file/${(await seeded.order(number)).id}`;

async function openFile(
  page: Page,
  fixtures: ScenarioFixtures,
  number: string,
  withTranscription = false,
): Promise<SeededFieldService> {
  const seeded = await seedAndOpen(page, fixtures, "/", withTranscription);
  await page.goto(await fileOf(seeded, number));
  return seeded;
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: "today",
    description: "Start page: briefing, counts and the jobs that need the technician now",
    flow: async (page, fixtures) => {
      await seedAndOpen(page, fixtures);
    },
    waitFor: "[data-testid='dashboard-panel-now']",
  },
  {
    name: "work-order-list",
    description: "All open jobs with the next action per row, cards on the phone",
    flow: async (page, fixtures) => {
      await seedAndOpen(page, fixtures, "/main/work-orders");
    },
    waitFor: "text=WO-2041",
  },
  {
    name: "work-order-detail",
    description: "An overdue job: banner, next steps, key figures and tabs",
    flow: async (page, fixtures) => {
      await openFile(page, fixtures, OVERDUE_ORDER);
    },
    waitFor: "[data-testid='kumiko-screen-projection-detail-title']",
  },
  {
    name: "assistant-chips",
    description: "The assistant on an open job offers suggestions derived from the record",
    flow: async (page, fixtures) => {
      await openFile(page, fixtures, WORKING_ORDER, true);
      await openAssistant(page, { focused: true });
    },
    waitFor: "[data-testid='ai-agent-suggestion-0']",
  },
  {
    name: "assistant-slash-commands",
    description: "Typing a slash lists the shortcuts that open a screen or a form",
    flow: async (page, fixtures) => {
      await seedAndOpen(page, fixtures, "/", true);
      await openAssistant(page, { focused: false });
      await page.getByTestId("ai-agent-layer").getByRole("textbox").fill("/");
    },
    waitFor: "[data-testid='ai-agent-slash-commands']",
  },
  {
    name: "assistant-answer",
    description: "A scripted answer in the assistant about the open job",
    flow: async (page, fixtures) => {
      const seeded = await openFile(page, fixtures, WORKING_ORDER, true);
      await scriptAgent(seeded.tenant, [
        {
          kind: "text",
          text: isGerman(fixtures)
            ? "Die Dichtung ist getauscht, die Pumpe läuft wieder ruhig. Offen ist nur noch der Bericht."
            : "The seal is replaced and the pump runs quietly again. Only the report is left.",
        },
      ]);
      await openAssistant(page, { focused: true });
      await sendPrompt(page, isGerman(fixtures) ? "Stand?" : "Where are we?");
    },
    waitFor: "[data-testid='ai-agent-turn-group-assistant']",
  },
  {
    name: "assistant-plan-approval",
    description: "The assistant proposes three steps, one is switched off before approving",
    flow: async (page, fixtures) => {
      const seeded = await openFile(page, fixtures, WORKING_ORDER, true);
      const order = await seeded.order(WORKING_ORDER);
      await scriptSiteReportPlan(seeded.tenant, order.id, isGerman(fixtures));
      await openAssistant(page, { focused: true });
      await sendPrompt(page, isGerman(fixtures) ? "Bericht zum Einsatz" : "Report on the visit");
      await page.locator(PLAN_STEP_CHECK_SELECTOR).nth(PLAN_LAST_STEP_INDEX).click();
    },
    waitFor: `${PLAN_APPROVE_SELECTOR}:not([disabled])`,
  },
  {
    name: "new-entry-sheet",
    description: "The New sheet on the start page: speak, photograph or write",
    flow: async (page, fixtures) => {
      await seedAndOpen(page, fixtures, "/", true);
      await page.getByTestId("new-entry-button").click();
    },
    waitFor: "[data-testid='new-entry-speak']",
  },
  {
    name: "new-entry-write",
    description: "New note on the open job, typed",
    flow: async (page, fixtures) => {
      await openFile(page, fixtures, WORKING_ORDER, true);
      await page.getByTestId("new-entry-button").click();
      await page.getByTestId("new-entry-write").click();
      await page
        .locator("#new-entry-text")
        .fill(
          isGerman(fixtures)
            ? "Kunde möchte den Wartungsvertrag verlängern."
            : "Customer wants to extend the service contract.",
        );
    },
    waitFor: "[data-testid='new-entry-submit']",
  },
  {
    name: "new-entry-photo",
    description: "New note on the open job, with the camera (fake device)",
    flow: async (page, fixtures) => {
      await openFile(page, fixtures, WORKING_ORDER, true);
      await page.getByTestId("new-entry-button").click();
      await page.getByTestId("new-entry-photo").click();
    },
    waitFor: "[data-testid='ai-agent-camera-video']",
  },
  {
    name: "new-entry-voice",
    description:
      "Full-screen dictation opened from the New sheet, the spoken text appears while recording",
    flow: async (page, fixtures) => {
      await fixtures.seedTenant(TENANT_OPTIONS).then(async (tenant) => {
        const seeded = await signInAndSeed(page, tenant, isGerman(fixtures));
        fixtures.presentIdentities([{ from: seeded.email, to: PRESENTED_EMAIL }]);
        await enableTranscription(page);
        await page.goto(await fileOf(seeded, WORKING_ORDER));
      });
      await page.getByTestId("new-entry-button").click();
      await fakeLiveTranscription(
        page,
        isGerman(fixtures)
          ? "Pumpe P-12 bei Weidenhof, Dichtung getauscht, Dichtring der Ersatzpumpe fehlt"
          : "Pump P-12 at Weidenhof, seal replaced, the spare pump is missing its gasket",
      );
      await page.getByTestId("new-entry-speak").click();
      await page.getByTestId("ai-agent-voice-capture-mic").click();
    },
    waitFor: "[data-testid='ai-agent-voice-capture-live']",
  },
  {
    name: "new-entry-plan",
    description: "A typed note becomes a plan of three steps on the open job",
    flow: async (page, fixtures) => {
      const seeded = await openFile(page, fixtures, WORKING_ORDER, true);
      const order = await seeded.order(WORKING_ORDER);
      await scriptSiteReportPlan(seeded.tenant, order.id, isGerman(fixtures));
      await page.getByTestId("new-entry-button").click();
      await page.getByTestId("new-entry-write").click();
      await page
        .locator("#new-entry-text")
        .fill(
          isGerman(fixtures)
            ? "Dichtung getauscht, Dichtring der Ersatzpumpe fehlt, Kunde Bescheid geben."
            : "Seal replaced, the spare pump needs a gasket, tell the customer.",
        );
      await page.getByTestId("new-entry-submit").click();
    },
    waitFor: PLAN_APPROVE_SELECTOR,
  },
  {
    name: "install-hint",
    description: "The install hint of the PWA on the start page",
    flow: async (page, fixtures) => {
      await seedAndOpen(page, fixtures);
      await page.evaluate(() => {
        const event = new Event("beforeinstallprompt");
        Object.assign(event, { prompt: () => Promise.resolve() });
        window.dispatchEvent(event);
      });
    },
    // The framework keeps an empty offline status region mounted; the hint is the one with a button.
    waitFor: "[role='status']:has(button)",
  },
];

runMatrix(SCENARIOS, {
  themes: DEFAULT_THEMES,
  applyTheme: applyDefaultTheme,
  locales: ["en", "de"],
});
