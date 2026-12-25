import { AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY } from "@cosmicdrift/kumiko-ai-agent";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  apiWrite,
  applyDefaultTheme,
  DEFAULT_THEMES,
  E2E_TIMEOUT_MS,
  type E2eSeededTenant,
  runMatrix,
  type Scenario,
  type ScenarioFixtures,
} from "@cosmicdrift/kumiko-testing/e2e";
import { expect, type Page } from "@playwright/test";
import { CLOSE_TOOL, openAgent, READ_TOOL, sendPrompt } from "./_helpers/agent.ts";
import { RATE_LIMITED_BRIEFLY_HOST, RATE_LIMITED_HOST } from "./_helpers/rate-limited-hosts.ts";
import { scriptAgent, seedServiceDeskTenant } from "./_helpers/tenant.ts";
import {
  CONNECTION_NAMES,
  DEMO_TRANSCRIPTION_MODEL,
  ensureConnections,
} from "./ai-settings.seed.ts";

async function setStandardModel(page: Page, key: string, value: string): Promise<void> {
  await apiWrite(page.request, ConfigHandlers.set, {
    key: `ai-foundation:config:${key}`,
    value,
    scope: "tenant",
  });
}

async function connectionId(page: Page, name: string): Promise<string> {
  const id = (await ensureConnections(page)).get(name);
  if (id === undefined) throw new Error(`connection "${name}" missing`);
  return id;
}

async function openApp(page: Page, fixtures: ScenarioFixtures): Promise<E2eSeededTenant> {
  const tenant = await seedServiceDeskTenant(page, fixtures);
  await page.goto("/");
  return tenant;
}

async function sendToRateLimitedProvider(
  page: Page,
  fixtures: ScenarioFixtures,
  host: string,
): Promise<void> {
  await openApp(page, fixtures);
  const connection = await apiWrite<{ id: string }>(
    page.request,
    "ai-foundation:write:ai-connection:create",
    {
      name: "Rate limited",
      kind: "openai-compatible",
      endpoint: `https://${host}/v1`,
      apiKey: "sk-demo-not-a-real-key",
    },
  );
  await setStandardModel(page, "text-connection", connection.id);
  await setStandardModel(page, "text-model", "fake-model");
  await page.reload();
  await openAgent(page);
  await sendPrompt(page, "Which tickets need attention?");
}

const PRINTER_TICKET = "Printer on floor 3";
const VPN_TICKET = "VPN access";

async function ticketBySubject(
  page: Page,
  subject: string,
): Promise<{ readonly id: string; readonly version: number }> {
  const csrf = (await page.context().cookies()).find(
    (cookie) => cookie.name === "kumiko_csrf",
  )?.value;
  if (csrf === undefined) throw new Error("ticketBySubject: missing CSRF cookie");
  const response = await page.request.post("/api/query", {
    headers: { "X-CSRF-Token": csrf },
    data: { type: "service-desk:query:ticket:list", payload: { limit: 50 } },
  });
  if (!response.ok())
    throw new Error(`ticket list failed: ${response.status()} ${await response.text()}`);
  const body = (await response.json()) as {
    data?: { rows?: readonly { id?: string; version?: number; subject?: string }[] };
  };
  // The prompts name the ticket by subject; the list order is not guaranteed.
  const row = body.data?.rows?.find((candidate) => candidate.subject === subject);
  if (row?.id === undefined || row.version === undefined) {
    throw new Error(`ticketBySubject: seeded ticket "${subject}" missing`);
  }
  return { id: row.id, version: row.version };
}

export const SCENARIOS: readonly Scenario[] = [
  {
    name: "assistant-layer",
    description: "Assistant open on the service-desk list with a real app response",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      await scriptAgent(tenant, [
        { kind: "text", text: "There are three open tickets. The printer issue is the oldest." },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Which tickets need attention?");
    },
    waitFor: "text=There are three open tickets",
  },
  {
    name: "assistant-cap-exceeded",
    description: "The monthly token limit is used up: translated message with the reset date",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      await apiWrite(page.request, ConfigHandlers.set, {
        key: AI_AGENT_MONTHLY_TOKEN_LIMIT_CONFIG_KEY,
        value: 1,
        scope: "tenant",
      });
      // A round reserves its input estimate plus the output allowance before it calls the model,
      // so a limit of one token refuses the very first prompt.
      await scriptAgent(tenant, [{ kind: "text", text: "Understood." }]);
      await openAgent(page);
      await sendPrompt(page, "Which tickets need attention?");
    },
    waitFor: "[data-testid='ai-agent-cap-notice']",
  },
  {
    name: "assistant-provider-error-countdown",
    description:
      "The provider rate-limits the request: cause, running countdown, Send again locked",
    flow: async (page, fixtures) => {
      await sendToRateLimitedProvider(page, fixtures, RATE_LIMITED_HOST);
      await expect(page.getByTestId("ai-agent-layer")).toContainText("The AI is busy right now");
      await expect(page.getByTestId("ai-agent-provider-error")).not.toContainText("busy");
      await expect(page.getByTestId("ai-agent-provider-error-wait")).toBeVisible();
      await expect(page.getByTestId("ai-agent-provider-error-retry")).toBeDisabled();
      await expect(page.getByTestId("ai-agent-error-state")).toHaveCount(0);
    },
    waitFor: "[data-testid='ai-agent-provider-error-wait']",
  },
  {
    name: "assistant-provider-error-ready",
    description: "After the wait time the Send again button is active",
    flow: async (page, fixtures) => {
      await sendToRateLimitedProvider(page, fixtures, RATE_LIMITED_BRIEFLY_HOST);
      await expect(page.getByTestId("ai-agent-provider-error-retry")).toBeEnabled({
        timeout: E2E_TIMEOUT_MS.poll,
      });
      await expect(page.getByTestId("ai-agent-provider-error-wait")).toHaveCount(0);
      await expect(page.getByTestId("ai-agent-provider-error-ready")).toBeVisible();
    },
    waitFor: "[data-testid='ai-agent-provider-error-retry']",
  },
  {
    name: "assistant-clarify",
    description: "Assistant asks for a missing choice instead of guessing",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      await scriptAgent(tenant, [
        {
          kind: "tool",
          name: "ask_user",
          input: {
            question: "Which ticket should I close?",
            options: ["Printer on floor 3", "VPN access", "Billing export"],
          },
        },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Close the ticket that is fixed.");
    },
    waitFor: '[data-testid^="ai-agent-clarify-"]',
  },
  {
    name: "assistant-clarify-answered",
    description: "An answered question stays locked after a reload and shows the answer",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      await scriptAgent(tenant, [
        {
          kind: "tool",
          name: "ask_user",
          input: {
            question: "Which ticket should I close?",
            options: ["Printer on floor 3", "VPN access", "Billing export"],
          },
        },
        { kind: "text", text: "I will close the VPN ticket." },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Close the ticket that is fixed.");
      // The ticket list behind the layer also has a "VPN access" button, so scope to the question's group.
      await page
        .getByRole("group", { name: "Which ticket should I close?" })
        .getByRole("button", { name: "VPN access" })
        .click();
      await page.getByText("I will close the VPN ticket.").waitFor();
      await page.reload();
      // The open state lives in sessionStorage, so the layer reopens on its own; clicking the trigger would close it.
      await page.getByTestId("ai-agent-layer").waitFor({ state: "visible" });
      await expect(
        page
          .getByRole("group", { name: "Which ticket should I close?" })
          .getByRole("button", { name: "VPN access" }),
      ).toHaveAttribute("aria-pressed", "true");
    },
    waitFor: '[data-testid^="ai-agent-clarify-answered-"]',
  },
  {
    name: "assistant-approval",
    description: "A proposed write with an explicit human approval step",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      const ticket = await ticketBySubject(page, PRINTER_TICKET);
      await scriptAgent(tenant, [
        { kind: "tool", name: READ_TOOL, input: { id: ticket.id } },
        {
          kind: "tool",
          name: CLOSE_TOOL,
          input: { id: ticket.id, version: ticket.version, status: "closed" },
        },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Close the printer ticket.");
    },
    waitFor: '[data-testid^="ai-agent-plan-approve-"]',
  },
  {
    name: "assistant-form-review",
    description: "The proposal opens the real edit form with the proposed values",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      const ticket = await ticketBySubject(page, PRINTER_TICKET);
      await scriptAgent(tenant, [
        {
          kind: "tool",
          name: CLOSE_TOOL,
          input: { id: ticket.id, version: ticket.version, status: "closed" },
        },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Close the printer ticket.");
      await page.locator('[data-testid^="ai-agent-step-details-"]').click();
      await page.locator('[data-testid^="ai-agent-proposal-openform-"]').click();
    },
    waitFor: "[data-testid='field-status']",
  },
  {
    name: "assistant-permissions",
    description: "The assistant settings show a stored always-approval rule",
    // Approve-always also runs the close, so this scenario uses its own ticket.
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      const ticket = await ticketBySubject(page, VPN_TICKET);
      await scriptAgent(tenant, [
        {
          kind: "tool",
          name: CLOSE_TOOL,
          input: { id: ticket.id, version: ticket.version, status: "closed" },
        },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Close the VPN ticket.");
      await page.locator('[data-testid^="ai-agent-plan-approve-always-"]').click();
      await page.getByTestId("ai-agent-settings-toggle").click();
    },
    waitFor: "[data-testid='ai-agent-settings']",
  },
  {
    name: "assistant-done",
    description: "The approved write returns to the conversation as an executed action",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      const ticket = await ticketBySubject(page, PRINTER_TICKET);
      await scriptAgent(tenant, [
        {
          kind: "tool",
          name: CLOSE_TOOL,
          input: { id: ticket.id, version: ticket.version, status: "closed" },
        },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Close the printer ticket.");
      await page
        .locator(
          '[data-testid^="ai-agent-plan-approve-"]:not([data-testid^="ai-agent-plan-approve-always-"])',
        )
        .click();
    },
    waitFor: '[data-testid^="ai-agent-checklist-step-"][data-outcome="approved"]',
  },
  {
    name: "ai-settings-anthropic-model",
    description: "Standard models with Anthropic as the text connection and its model select open",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await setStandardModel(
        page,
        "text-connection",
        await connectionId(page, CONNECTION_NAMES.anthropic),
      );
      await setStandardModel(page, "text-model", "claude-opus-4-7");
      await page.getByRole("link", { name: "Standard models" }).click();
      await page.getByTestId("field-textModel").filter({ hasText: "claude-opus-4-7" }).waitFor();
      await page.getByTestId("field-textModel").getByRole("button").first().click();
    },
    waitFor: "[role='option']",
  },
  {
    name: "model-profile-form",
    description: "New model profile: capability as labelled segments, short reasoning label",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await page.getByRole("link", { name: "Model profiles" }).click();
      await page.getByRole("button", { name: "New" }).first().click();
    },
    waitFor: "text=Read aloud",
  },
  {
    name: "prompt-detail",
    description:
      "Prompt detail with its content tab and the save hint naming the revision history tab",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await page.getByRole("link", { name: "Prompts" }).click();
      await page.locator("table tbody tr").first().click();
    },
    waitFor: '[role="tablist"]',
  },
  {
    name: "assistant-floating",
    description: "The assistant opens as a floating window over the page by default",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await openAgent(page);
    },
    // The docked layer is a sheet (data-slot); the floating one is not.
    waitFor: "[data-testid='ai-agent-layer']:not([data-slot])",
  },
  {
    name: "assistant-docked",
    description: "The assistant docked to the side of the page after the user picks Dock",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await openAgent(page);
      await page.getByTestId("ai-agent-more").click();
      await page.getByTestId("ai-agent-mode-dock").click();
    },
    waitFor: "[data-testid='ai-agent-layer'][data-slot='sheet-content']",
  },
  {
    name: "assistant-minimized",
    description: "The minimized assistant as a bubble in the corner",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await openAgent(page);
      await page.getByTestId("ai-agent-minimize").click();
    },
    waitFor: "[data-testid='ai-agent-bubble']",
  },
  {
    name: "assistant-conversations",
    description: "The conversation list with two earlier conversations",
    flow: async (page, fixtures) => {
      const tenant = await openApp(page, fixtures);
      await scriptAgent(tenant, [
        { kind: "text", text: "There are three open tickets." },
        { kind: "text", text: "The VPN ticket was opened yesterday." },
      ]);
      await openAgent(page);
      await sendPrompt(page, "Which tickets need attention?");
      await page.locator("text=There are three open tickets.").waitFor();
      await page.getByTestId("ai-agent-more").click();
      await page.getByTestId("ai-agent-conversations-toggle").click();
      await page.getByTestId("ai-agent-conversation-new").click();
      await sendPrompt(page, "When was the VPN ticket opened?");
      await page.locator("text=The VPN ticket was opened yesterday.").waitFor();
      await page.getByTestId("ai-agent-more").click();
      await page.getByTestId("ai-agent-conversations-toggle").click();
      await page.locator('[data-testid^="ai-agent-conversation-open-"]').nth(1).waitFor();
    },
    waitFor: '[data-testid^="ai-agent-conversation-open-"]',
  },
  {
    name: "assistant-push-to-talk",
    description: "Holding Space records and shows the live input level",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await setStandardModel(
        page,
        "transcription-connection",
        await connectionId(page, CONNECTION_NAMES.openrouter),
      );
      await setStandardModel(page, "transcription-model", DEMO_TRANSCRIPTION_MODEL);
      await page.reload();
      await openAgent(page);
      await page.getByTestId("ai-agent-voice").waitFor();
      // Space only counts outside editable and interactive targets, so drop focus first.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.down("Space");
    },
    waitFor: "[data-testid='ai-agent-voice-level']",
  },
  {
    name: "assistant-camera",
    description: "Camera view with the live preview (fake device)",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await openAgent(page);
      await page.getByTestId("ai-agent-camera").click();
      await page.getByTestId("ai-agent-camera-shoot").waitFor();
    },
    waitFor: "[data-testid='ai-agent-camera-video']",
  },
  {
    name: "assistant-camera-still",
    description: "After Shoot: the still with Retake and Use",
    flow: async (page, fixtures) => {
      await openApp(page, fixtures);
      await openAgent(page);
      await page.getByTestId("ai-agent-camera").click();
      // Shoot right after the stream attaches would grab an empty frame.
      await page.waitForFunction(() => {
        const video = document.querySelector<HTMLVideoElement>(
          "[data-testid='ai-agent-camera-video']",
        );
        return video !== null && video.videoWidth > 0;
      });
      await page.getByTestId("ai-agent-camera-shoot").click();
    },
    waitFor: "[data-testid='ai-agent-camera-use']",
  },
];

runMatrix(SCENARIOS, {
  themes: DEFAULT_THEMES,
  applyTheme: applyDefaultTheme,
  locales: ["en"],
});
