// @runtime test
// Seeds the AI settings screens through the real handlers: earlier trial runs on the mock model,
// three provider connections, the standard models and one prompt that runs on its own model.
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  apiQuery,
  apiWrite,
  type E2eSeededTenant,
  type ScenarioFixtures,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import { TICKET_TRIAGE_PROMPT_KEY } from "../src/ticket-ai.ts";
import {
  type ScriptedResponse,
  type ServiceDeskSeed,
  scriptAgent,
  seedServiceDeskTenantWithAdmin,
} from "./_helpers/tenant.ts";

const FOUNDATION = "ai-foundation";
const DEMO_KEY = "sk-demo-not-a-real-key";
export const CONNECTION_NAMES = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
} as const;

export const DEMO_TRANSCRIPTION_MODEL = "qwen/qwen3-asr-flash-2026-02-10";

const CONNECTIONS = [
  { name: CONNECTION_NAMES.anthropic, kind: "anthropic" },
  { name: CONNECTION_NAMES.openai, kind: "openai" },
  {
    name: CONNECTION_NAMES.openrouter,
    kind: "openai-compatible",
    endpoint: "https://openrouter.ai/api/v1",
  },
] as const;

const EXAMPLES = [
  {
    stepKey: "ticket-reply",
    description: "Drucker 3. Stock",
    input: {
      subject: "Drucker druckt nicht",
      message: "Der Drucker im 3. Stock zieht kein Papier ein.",
    },
    expectedOutput: {
      text: "Danke für Ihre Nachricht. Wir schicken heute jemanden zum Drucker im 3. Stock.",
    },
  },
  {
    stepKey: "ticket-triage",
    description: "VPN-Zugang",
    input: { subject: "Kein VPN", message: "Seit dem Update komme ich nicht mehr ins VPN." },
    expectedOutput: { text: "Zugang" },
  },
] as const;

type GoldenRow = { readonly id: string; readonly stepKey: string };

async function goldenIdOf(page: Page, stepKey: string): Promise<string> {
  const { items } = await apiQuery<{ items: readonly GoldenRow[] }>(
    page.request,
    "ai-pipeline:query:goldens",
    {},
  );
  const golden = items.find((item) => item.stepKey === stepKey);
  if (golden === undefined) throw new Error(`example for ${stepKey} missing`);
  return golden.id;
}

type DryRun = {
  readonly stepKey: string;
  readonly goldenId: string;
  readonly response: ScriptedResponse;
};

async function createGoldens(
  page: Page,
): Promise<{ readonly triage: string; readonly reply: string }> {
  for (const example of EXAMPLES) {
    await apiWrite(page.request, "ai-pipeline:write:create-golden", example);
  }
  return {
    triage: await goldenIdOf(page, "ticket-triage"),
    reply: await goldenIdOf(page, "ticket-reply"),
  };
}

async function runDryRuns(
  page: Page,
  tenant: E2eSeededTenant,
  runs: readonly DryRun[],
): Promise<void> {
  for (const run of runs) {
    await scriptAgent(tenant, [run.response]);
    await apiWrite(page.request, "ai-pipeline:write:start-dry-run", {
      stepKey: run.stepKey,
      goldenId: run.goldenId,
      variant: "live",
    });
  }
}

// The tenant's text connection is pinned to mock (_helpers/tenant.ts), so no provider is called.
async function seedTrialRuns(page: Page, tenant: E2eSeededTenant): Promise<void> {
  const { triage, reply } = await createGoldens(page);
  await runDryRuns(page, tenant, [
    { stepKey: "ticket-triage", goldenId: triage, response: { kind: "text", text: "Zugang" } },
    {
      stepKey: "ticket-reply",
      goldenId: reply,
      response: { kind: "text", text: "Danke, wir kümmern uns heute darum." },
    },
    { stepKey: "ticket-triage", goldenId: triage, response: { kind: "text", text: "Zugang" } },
  ]);
}

// Labels come from the AI calls screen's own handler translations.
const HANDLERS = {
  assistant: "ai-agent:stream:turn",
  extraction: "ai-extract:query:extract",
  triage: "ai-triage:query:triage",
  trialRun: "ai-foundation:model-settings-provider-factory",
} as const;
// Priced in ANTHROPIC_PRICING; claude-haiku-5-5 is not, so its call shows an empty cost.
const FAST_MODEL = "claude-haiku-4-5";
const STRONG_MODEL = "claude-sonnet-4-6";
const UNPRICED_MODEL = "claude-haiku-5-5";

type HistoryCall = {
  readonly daysAgo: number;
  readonly time: readonly [hour: number, minute: number];
  readonly handler: keyof typeof HANDLERS;
  readonly model: string;
  readonly tokens: readonly [input: number, output: number];
  readonly stopReason?: "max_tokens";
};

const CALL_HISTORY: readonly HistoryCall[] = [
  { daysAgo: 1, time: [16, 42], handler: "assistant", model: STRONG_MODEL, tokens: [3_410, 280] },
  { daysAgo: 1, time: [14, 5], handler: "extraction", model: FAST_MODEL, tokens: [5_200, 410] },
  { daysAgo: 1, time: [9, 18], handler: "assistant", model: UNPRICED_MODEL, tokens: [2_890, 190] },
  { daysAgo: 2, time: [17, 30], handler: "triage", model: FAST_MODEL, tokens: [640, 8] },
  { daysAgo: 2, time: [11, 2], handler: "assistant", model: STRONG_MODEL, tokens: [6_120, 950] },
  {
    daysAgo: 3,
    time: [15, 47],
    handler: "trialRun",
    model: STRONG_MODEL,
    tokens: [3_180, 420],
    stopReason: "max_tokens",
  },
  { daysAgo: 4, time: [10, 21], handler: "extraction", model: FAST_MODEL, tokens: [4_870, 388] },
  { daysAgo: 6, time: [13, 55], handler: "trialRun", model: FAST_MODEL, tokens: [780, 12] },
  { daysAgo: 8, time: [8, 40], handler: "triage", model: FAST_MODEL, tokens: [905, 19] },
];

function instantOf(daysAgo: number, [hour, minute]: readonly [number, number]): string {
  const at = new Date();
  at.setUTCDate(at.getUTCDate() - daysAgo);
  at.setUTCHours(hour, minute, 0, 0);
  return at.toISOString();
}

// Calls of several functions over the last days, one cut short by the token limit and one on a
// model without a stored price.
export async function seedAiCalls(
  page: Page,
  fixtures: ScenarioFixtures,
): Promise<ServiceDeskSeed> {
  const seeded = await seedServiceDeskTenantWithAdmin(page, fixtures);
  await seeded.tenant.seed("ai-call-history", {
    calls: CALL_HISTORY.map((call) => ({
      at: instantOf(call.daysAgo, call.time),
      handlerName: HANDLERS[call.handler],
      respondedModel: call.model,
      inputTokens: call.tokens[0],
      outputTokens: call.tokens[1],
      ...(call.stopReason !== undefined && { stopReason: call.stopReason }),
    })),
  });
  return seeded;
}

export async function ensureConnections(page: Page): Promise<Map<string, string>> {
  const existing = await apiQuery<{ rows: readonly { id: string; name: string }[] }>(
    page.request,
    `${FOUNDATION}:query:list-connections`,
    {},
  );
  const idByName = new Map(existing.rows.map((row) => [row.name, row.id]));
  for (const connection of CONNECTIONS) {
    if (idByName.has(connection.name)) continue;
    const created = await apiWrite<{ id: string }>(
      page.request,
      `${FOUNDATION}:write:ai-connection:create`,
      { ...connection, apiKey: DEMO_KEY },
    );
    idByName.set(connection.name, created.id);
  }
  return idByName;
}

async function setStandardModels(page: Page, ids: ReadonlyMap<string, string>): Promise<void> {
  const idOf = (name: string) => ids.get(name) ?? "";
  const assignments: readonly (readonly [string, string])[] = [
    ["text-connection", idOf(CONNECTION_NAMES.anthropic)],
    ["text-model", "claude-sonnet-5-5"],
    ["image-connection", idOf(CONNECTION_NAMES.openrouter)],
    ["image-model", "openai/gpt-4o"],
    ["transcription-connection", idOf(CONNECTION_NAMES.openrouter)],
    ["transcription-model", DEMO_TRANSCRIPTION_MODEL],
    ["speech-connection", idOf(CONNECTION_NAMES.openai)],
  ];
  for (const [key, value] of assignments) {
    await apiWrite(page.request, ConfigHandlers.set, {
      key: `${FOUNDATION}:config:${key}`,
      value,
      scope: "tenant",
    });
  }
}

async function setTriagePromptModel(page: Page, anthropicId: string): Promise<void> {
  await apiWrite(page.request, "prompt-store:write:edit", {
    promptKey: TICKET_TRIAGE_PROMPT_KEY,
    providerId: anthropicId,
    model: "claude-haiku-4-5",
    note: "Kleineres Modell reicht fürs Einordnen",
  });
}

export async function seedAiSettings(
  page: Page,
  fixtures: ScenarioFixtures,
): Promise<ServiceDeskSeed> {
  const seeded = await seedServiceDeskTenantWithAdmin(page, fixtures);
  await seedTrialRuns(page, seeded.tenant);
  const ids = await ensureConnections(page);
  await setStandardModels(page, ids);
  await setTriagePromptModel(page, ids.get(CONNECTION_NAMES.anthropic) ?? "");
  return seeded;
}
