// @runtime test
// Screenshots of the AI settings screens as they ship: providers, standard models, the model tab
// of a prompt and the AI trial run.
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { ReadinessQueries, ReadinessWrites } from "@cosmicdrift/kumiko-bundled-features/readiness";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  apiQuery,
  apiWrite,
  applyDefaultTheme,
  captureScreenshot,
  runMatrix,
  type ScenarioFixtures,
} from "@cosmicdrift/kumiko-testing/e2e";
import { expect, type Page, test } from "@playwright/test";
import { TICKET_REPLY_PROMPT_KEY, TICKET_TRIAGE_PROMPT_KEY } from "../src/ticket-ai.ts";
import { openAgent, sendPromptIn } from "./_helpers/agent.ts";
import { scriptAgent, seedServiceDeskTenantWithAdmin } from "./_helpers/tenant.ts";
import {
  CONNECTION_NAMES,
  ensureConnections,
  seedAiSettings as seed,
  seedAiCalls,
} from "./ai-settings.seed.ts";

const FOUNDATION = "ai-foundation";
const SETUP_NOTICE = "[data-testid='ai-agent-setup-notice']";
const OPEN_STANDARD_MODELS = "[data-testid='ai-agent-setup-open-standard-models']";

type Locale = "de" | "en";

function localeOf(fixtures: ScenarioFixtures): Locale {
  return fixtures.locale === "de" ? "de" : "en";
}

// The visible labels the flows click or wait for, as the i18n catalogs ship them.
const COPY = {
  de: {
    keyRejected: "Der Anbieter lehnt den Schlüssel ab",
    addProvider: /Anbieter hinzufügen/,
    openAiCompatible: "OpenAI-kompatibel",
    address: "Adresse",
    readAloud: "Vorlesen",
    standardModels: "Standard-Modelle",
    modelTab: "Modell",
    connection: "Verbindung",
    startTrialRun: "Probelauf starten",
    runCheck: "Check starten",
    triageStep: "Ticket einordnen",
    runPaid: /KI-Auslesen testen/,
    aiProviders: "KI-Anbieter",
    operator: "Betreiber",
    defaultEffort: "Standard-Denkaufwand",
    advanced: "Erweitert",
    platformStandardModels: "Plattform-Standardmodelle",
    platformAnthropic: "Plattform: Anthropic",
    platformOpenRouterNoKey: "Plattform: OpenRouter (kein Schlüssel)",
    platformKeyMissing: "Für die gewählte Plattform-Verbindung fehlt der API-Schlüssel.",
    streamPrompt: "Welche Tickets sind noch offen?",
    streamText:
      "Drei Tickets sind offen: Billing export, Printer on floor 3 und VPN access. Am dringendsten ist der VPN-Zugang, weil das Team ohne Verbindung nicht auf die internen Systeme zugreifen kann. Danach folgt der Drucker.",
    streamMarker: "Am dringendsten ist",
  },
  en: {
    keyRejected: "The provider rejects the key",
    addProvider: /Add provider/,
    openAiCompatible: "OpenAI-compatible",
    address: "Address",
    readAloud: "Read aloud",
    standardModels: "Standard models",
    modelTab: "Model",
    connection: "Connection",
    startTrialRun: "Start trial run",
    runCheck: "Start check",
    triageStep: "Triage a ticket",
    runPaid: /Test AI extraction/,
    aiProviders: "AI providers",
    operator: "operator",
    defaultEffort: "Default effort",
    advanced: "Advanced",
    platformStandardModels: "Platform standard models",
    platformAnthropic: "Platform: Anthropic",
    platformOpenRouterNoKey: "Platform: OpenRouter (no key)",
    platformKeyMissing: "The API key for the selected platform connection is missing.",
    streamPrompt: "Which tickets are still open?",
    streamText:
      "Three tickets are open: Billing export, Printer on floor 3 and VPN access. VPN access is the most urgent, because the team cannot reach the internal systems without a connection. The printer comes next.",
    streamMarker: "the most urgent",
  },
} as const;

type CopyKey = keyof typeof COPY.de;

// waitFor is one selector for every locale, so it accepts either language; the flows assert the
// locale-specific text.
function eitherLocale(key: CopyKey): string {
  return `:text(${JSON.stringify(COPY.de[key])}), :text(${JSON.stringify(COPY.en[key])})`;
}

function copyFor(fixtures: ScenarioFixtures) {
  return COPY[localeOf(fixtures)];
}

async function setConfig(
  page: Page,
  key: string,
  value: string,
  scope: "tenant" | "system",
): Promise<void> {
  await apiWrite(page.request, ConfigHandlers.set, {
    key: `${FOUNDATION}:config:${key}`,
    value,
    scope,
  });
}

// OpenRouter is the one platform slot no scenario provides a key for, so it stays unavailable
// however the scenarios share the server.
async function seedTenantWithoutTextConnection(page: Page, fixtures: ScenarioFixtures) {
  const seeded = await seedServiceDeskTenantWithAdmin(page, fixtures);
  await setConfig(page, "text-connection", "platform:openrouter", "tenant");
  return seeded;
}

// The tenant first chose its own model and effort; the operator runs a different model and effort.
// After the switch the screen must show the operator's values, not the tenant's.
async function switchSeededTenantToPlatform(page: Page, fixtures: ScenarioFixtures): Promise<void> {
  // No trial runs here: they need the mock model, which the operator's system-wide model replaces.
  const { tenant, shownAdmin } = await seedServiceDeskTenantWithAdmin(page, fixtures);
  const ids = await ensureConnections(page);
  await setConfig(page, "text-connection", ids.get(CONNECTION_NAMES.anthropic) ?? "", "tenant");
  await setConfig(page, "text-model", "claude-sonnet-5-5", "tenant");
  await setConfig(page, "default-effort", "low", "tenant");
  const operator = await tenant.addUser([ROLES.SystemAdmin], { displayName: "Operator" });
  await tenant.loginAs(page, operator);
  await setConfig(page, "platform-anthropic-api-key", "sk-demo-not-a-real-key", "system");
  await setConfig(page, "text-model", "claude-haiku-4-5", "system");
  await setConfig(page, "default-effort", "high", "system");
  await tenant.loginAs(page, shownAdmin);
  await setConfig(page, "text-connection", "platform:anthropic", "tenant");
  // The server removes the tenant's model and effort rows in a job after the switch.
  const modelKey = `${FOUNDATION}:config:text-model`;
  await expect
    .poll(async () => {
      const cascades = await apiQuery<
        Record<string, { levels: { source: string; hasValue: boolean }[] }>
      >(page.request, "config:query:cascade", { keys: [modelKey] });
      return cascades[modelKey]?.levels.some(
        (level) => level.source === "tenant-row" && level.hasValue,
      );
    })
    .toBe(false);
  await page.goto("/main/standard-models");
}

type CheckRow = { readonly status: string };

// The probes run as a job on the server, so the screen is opened only once the run has results.
async function runSystemCheck(page: Page): Promise<void> {
  await apiWrite(page.request, ReadinessWrites.runProbes, { includePaid: false });
  await expect
    .poll(async () => {
      const { rows } = await apiQuery<{ rows: readonly CheckRow[] }>(
        page.request,
        ReadinessQueries.latestResults,
        {},
      );
      return rows.length > 0 && rows.every((row) => row.status !== "running");
    })
    .toBe(true);
}

async function openSystemCheckAsOperator(page: Page, fixtures: ScenarioFixtures): Promise<void> {
  const { tenant } = await seed(page, fixtures);
  const operator = await tenant.addUser([ROLES.SystemAdmin], { displayName: "Operator" });
  await tenant.loginAs(page, operator);
  await runSystemCheck(page);
  await page.goto("/main/system-check");
}

const RAW_CONNECTION_ID = /platform:|[0-9a-f]{8}-[0-9a-f]{4}-/;

async function expectConnectionLabels(
  page: Page,
  expected: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [field, label] of Object.entries(expected)) {
    const select = page.getByTestId(`field-${field}`);
    await expect(select).toContainText(label);
    await expect(select).not.toContainText(RAW_CONNECTION_ID, { useInnerText: true });
  }
}

const MATRIX_OPTIONS = {
  themes: ["default-light"],
  applyTheme: applyDefaultTheme,
  locales: ["de", "en"],
} as const;

runMatrix(
  [
    {
      name: "provider-list",
      description: "AI providers as a list with an add button",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await page.goto("/main/connections");
      },
      waitFor: "text=OpenRouter",
    },
    {
      name: "provider-error-reason",
      description: "A provider that rejects its key shows the reason in plain words",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        const ids = await ensureConnections(page);
        // The fake network answers the OpenAI listing with 401.
        await apiWrite(page.request, `${FOUNDATION}:write:refresh-models`, {
          connectionId: ids.get(CONNECTION_NAMES.openai) ?? "",
        });
        await page.goto("/main/connections");
        await expect(page.getByText(copyFor(fixtures).keyRejected).first()).toBeVisible();
      },
      waitFor: eitherLocale("keyRejected"),
    },
    {
      name: "provider-new",
      description: "Add a provider: type OpenAI-compatible with address and key",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await page.goto("/main/connections");
        await page
          .getByRole("button", { name: copyFor(fixtures).addProvider })
          .first()
          .click();
        await expect(page.getByTestId("field-kind")).toBeVisible();
        await page
          .getByTestId("field-kind")
          .getByText(copyFor(fixtures).openAiCompatible, { exact: true })
          .click();
        await page.getByTestId("field-name").locator("input").fill("Mistral");
        await page.getByTestId("field-endpoint").locator("input").fill("https://api.mistral.ai/v1");
        await page.getByTestId("field-apiKey").locator("input").fill("sk-demo-not-a-real-key");
      },
      waitFor: eitherLocale("address"),
    },
    {
      name: "standard-models",
      description: "Standard models: one provider and one model per function",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await page.goto("/main/standard-models");
        await expectConnectionLabels(page, {
          imageConnection: "OpenRouter",
          transcriptionConnection: "OpenRouter",
          speechConnection: "OpenAI",
        });
      },
      waitFor: eitherLocale("readAloud"),
    },
    {
      name: "assistant-setup-admin",
      description: "Assistant without a usable text connection: setup notice with the admin button",
      flow: async (page, fixtures) => {
        await seedTenantWithoutTextConnection(page, fixtures);
        await page.goto("/");
        await openAgent(page);
        await page.waitForSelector(SETUP_NOTICE);
        await page.waitForSelector(OPEN_STANDARD_MODELS);
      },
      waitFor: SETUP_NOTICE,
    },
    {
      name: "assistant-setup-member",
      description: "Assistant without a usable text connection, seen by a member: notice only",
      flow: async (page, fixtures) => {
        const { tenant } = await seedTenantWithoutTextConnection(page, fixtures);
        const member = await tenant.addUser([ROLES.Member], { displayName: "Service Desk Member" });
        await tenant.loginAs(page, member);
        await page.goto("/");
        await openAgent(page);
        await page.waitForSelector(SETUP_NOTICE);
        await expect(page.locator(OPEN_STANDARD_MODELS)).toHaveCount(0);
      },
      waitFor: SETUP_NOTICE,
    },
    {
      name: "assistant-setup-link",
      description: "The setup notice button opens the tenant's standard models",
      flow: async (page, fixtures) => {
        await seedTenantWithoutTextConnection(page, fixtures);
        await page.goto("/");
        await openAgent(page);
        await page.locator(OPEN_STANDARD_MODELS).click();
        await expect(page).toHaveURL(/\/main\/standard-models/);
        await expect(page.getByText(copyFor(fixtures).standardModels).first()).toBeVisible();
      },
      waitFor: eitherLocale("readAloud"),
    },
    {
      name: "prompt-model",
      description: "Prompt editor, Modell tab, prompt without its own model",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await page.goto("/main/prompt-admin");
        await page.getByText(TICKET_REPLY_PROMPT_KEY, { exact: true }).first().click();
        await page.getByRole("tab", { name: copyFor(fixtures).modelTab }).click();
      },
      waitFor: eitherLocale("connection"),
    },
    {
      name: "prompt-model-own",
      description: "Prompt editor, Modell tab, prompt that runs on its own model",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await page.goto("/main/prompt-admin");
        await page.getByText(TICKET_TRIAGE_PROMPT_KEY, { exact: true }).first().click();
        await page.getByRole("tab", { name: copyFor(fixtures).modelTab }).click();
      },
      waitFor: eitherLocale("connection"),
    },
    {
      name: "trial-run-model",
      description: "KI-Probelauf form with the optional model for this run",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await page.goto("/main/trial-form");
      },
      waitFor: eitherLocale("startTrialRun"),
    },
    {
      name: "trial-run-list",
      description: "Earlier trial runs as a list",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await page.goto("/main/trial-runs");
      },
      waitFor: eitherLocale("triageStep"),
    },
    {
      name: "ai-calls",
      description: "AI calls of the tenant, newest first",
      flow: async (page, fixtures) => {
        await seedAiCalls(page, fixtures);
        await page.goto("/main/ai-calls");
      },
      waitFor: "text=claude-sonnet-4-6",
    },
    {
      name: "system-check-system-admin",
      description: "System check as the operator: the AI rows of the latest run",
      flow: async (page, fixtures) => {
        await openSystemCheckAsOperator(page, fixtures);
        await expect(page.getByRole("button", { name: copyFor(fixtures).runPaid })).toBeVisible();
      },
      waitFor: eitherLocale("aiProviders"),
    },
    {
      name: "system-check-tenant-admin",
      description: "System check as the tenant admin: the AI rows of the own tenant",
      flow: async (page, fixtures) => {
        await seed(page, fixtures);
        await runSystemCheck(page);
        await page.goto("/main/system-check");
        await expect(page.getByRole("button", { name: copyFor(fixtures).runCheck })).toBeVisible();
        await expect(page.getByRole("button", { name: copyFor(fixtures).runPaid })).toHaveCount(0);
      },
      waitFor: eitherLocale("aiProviders"),
    },
    {
      name: "assistant-reply-streaming",
      description:
        "Assistant mid-answer: the reply grows in its bubble while the model still writes",
      flow: async (page, fixtures) => {
        const copy = copyFor(fixtures);
        const { tenant } = await seedServiceDeskTenantWithAdmin(page, fixtures);
        await scriptAgent(tenant, [
          {
            kind: "text",
            text: copy.streamText,
            streamHold: { afterChars: 128, ms: 15_000 },
          },
        ]);
        await page.goto("/");
        await openAgent(page);
        await sendPromptIn(page, localeOf(fixtures), copy.streamPrompt);
        await expect(page.getByTestId("ai-agent-draft")).toContainText(copy.streamMarker);
        // The open stream keeps the runner from ever settling, so the mid-answer shot is taken here
        // (the tracker attaches after the stream started); the abort lets the runner finish.
        await captureScreenshot(page, `assistent-antwort-streamt-mitten-${localeOf(fixtures)}`);
        await page.getByTestId("ai-agent-abort").click();
      },
      waitFor: eitherLocale("streamPrompt"),
    },
  ],
  MATRIX_OPTIONS,
);

// These scenarios write system-wide rows (platform keys, the operator's model and effort, the
// system text connection) that no tenant can isolate, and two of them set the system text
// connection to different values. They run one after the other on a single worker.
test.describe("system-wide rows", () => {
  test.describe.configure({ mode: "default" });
  runMatrix(
    [
      {
        name: "standard-models-platform",
        description:
          "Standard models on a platform connection: model and effort are the operator's",
        flow: async (page, fixtures) => {
          await switchSeededTenantToPlatform(page, fixtures);
        },
        waitFor: eitherLocale("operator"),
      },
      {
        name: "standard-models-platform-advanced",
        description: "Same screen with the advanced section open: the effort is the operator's too",
        flow: async (page, fixtures) => {
          await switchSeededTenantToPlatform(page, fixtures);
          const effortLabel = page.getByText(copyFor(fixtures).defaultEffort, { exact: true });
          if (!(await effortLabel.isVisible())) {
            await page.getByText(copyFor(fixtures).advanced, { exact: true }).first().click();
          }
        },
        waitFor: eitherLocale("defaultEffort"),
      },
      {
        name: "platform-standard-models",
        description: "Platform standard models: the operator picks connections by label",
        flow: async (page, fixtures) => {
          const { tenant } = await seedServiceDeskTenantWithAdmin(page, fixtures);
          const operator = await tenant.addUser([ROLES.SystemAdmin], { displayName: "Operator" });
          await tenant.loginAs(page, operator);
          await setConfig(page, "platform-anthropic-api-key", "sk-demo-not-a-real-key", "system");
          await setConfig(page, "text-connection", "platform:anthropic", "system");
          await page.goto("/main/platform-standard-models");
          await expect(
            page.getByText(copyFor(fixtures).platformStandardModels).first(),
          ).toBeVisible();
          await expect(page.getByTestId("field-textConnection")).toContainText(
            copyFor(fixtures).platformAnthropic,
          );
          await expect(page.getByTestId("field-textConnection")).not.toContainText("platform:");
        },
        waitFor: eitherLocale("readAloud"),
      },
      {
        name: "assistant-setup-link-platform",
        description:
          "The operator's own tenant has no text connection; the system default points at a platform slot without a key",
        flow: async (page, fixtures) => {
          const { tenant } = await seedServiceDeskTenantWithAdmin(page, fixtures, {
            inheritSystemTextConnection: true,
          });
          const operator = await tenant.addUser([ROLES.SystemAdmin], { displayName: "Operator" });
          await tenant.loginAs(page, operator);
          // No tenant row: the operator's screen resolves the value from the system row.
          await setConfig(page, "text-connection", "platform:openrouter", "system");
          await page.goto("/");
          await openAgent(page);
          await expect(page.locator(SETUP_NOTICE)).toContainText(
            copyFor(fixtures).platformKeyMissing,
          );
          await page.locator(OPEN_STANDARD_MODELS).click();
          await expect(page).toHaveURL(/\/main\/platform$/);
          await page.goto("/main/platform-standard-models");
          await expect(page.getByTestId("field-textConnection")).toContainText(
            copyFor(fixtures).platformOpenRouterNoKey,
          );
          await expect(page.getByTestId("field-textConnection")).not.toContainText("platform:");
        },
        waitFor: eitherLocale("readAloud"),
      },
      {
        name: "provider-platform-error",
        description:
          "The operator sees why a platform provider is unavailable on the provider list",
        flow: async (page, fixtures) => {
          const { tenant } = await seedServiceDeskTenantWithAdmin(page, fixtures);
          const operator = await tenant.addUser([ROLES.SystemAdmin], { displayName: "Operator" });
          await tenant.loginAs(page, operator);
          await setConfig(
            page,
            "platform-openai-compat-api-key",
            "sk-demo-not-a-real-key",
            "system",
          );
          await setConfig(
            page,
            "platform-openai-compat-endpoint",
            "https://api.openai.com/v1",
            "system",
          );
          // The fake network answers the OpenAI listing with 401.
          await apiWrite(page.request, `${FOUNDATION}:write:refresh-models`, {
            connectionId: "platform:openai-compat",
          });
          await page.goto("/main/connections");
          await expect(page.getByText(copyFor(fixtures).keyRejected).first()).toBeVisible();
        },
        waitFor: eitherLocale("keyRejected"),
      },
    ],
    MATRIX_OPTIONS,
  );
});
