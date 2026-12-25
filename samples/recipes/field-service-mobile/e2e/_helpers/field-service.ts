// @runtime test

import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  apiQuery,
  apiWrite,
  type E2eSeededTenant,
  type E2eSeedTenantOptions,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Page } from "@playwright/test";
import { seedFieldService } from "../../src/app/seed-data.ts";
import { Qn } from "../../src/constants.ts";

export const TENANT_OPTIONS = {
  name: "Kaltwerk Service",
  admin: { displayName: "Lena Brandt" },
} satisfies E2eSeedTenantOptions;

export const PRESENTED_EMAIL = "lena.brandt@kaltwerk-service.example";
export const PHONE_WIDTH_LIMIT_PX = 768;
// Must match the model the preloaded fake provider network lists; that file patches fetch and dns, so tests never import it.
const TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";
const TRANSCRIPTION_ENDPOINT = "https://stt.example.test/v1";

export type ScriptedResponse =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "tool";
      readonly name: string;
      readonly input: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: "plan";
      readonly calls: readonly {
        readonly name: string;
        readonly input: Readonly<Record<string, unknown>>;
      }[];
    }
  | { readonly kind: "reset" };

type BoardRow = { readonly id: string; readonly version: number; readonly number: string };

export type SeededFieldService = {
  readonly tenant: E2eSeededTenant;
  readonly email: string;
  readonly order: (number: string) => Promise<BoardRow>;
};

// Every scenario seeds its own tenant: orders, notes, the mock LLM queue and the tenant config
// are all tenant-scoped, so parallel scenarios cannot see each other's state.
export async function signInAndSeed(
  page: Page,
  tenant: E2eSeededTenant,
  german = false,
): Promise<SeededFieldService> {
  const user = await tenant.addUser([ROLES.TenantAdmin], {
    displayName: TENANT_OPTIONS.admin.displayName,
  });
  await tenant.loginAs(page, user);
  await seedFieldService(
    (qn, payload) => apiWrite<{ id: string }>(page.request, qn, payload),
    german,
  );
  await apiWrite(page.request, ConfigHandlers.set, {
    key: "ai-foundation:config:text-connection",
    value: "mock",
    scope: "tenant",
  });
  return {
    tenant,
    email: user.email,
    order: async (number) => {
      const board = await apiQuery<{ rows: readonly BoardRow[] }>(page.request, Qn.workOrderBoard, {
        limit: 50,
      });
      const row = board.rows.find((candidate) => candidate.number === number);
      if (row === undefined) throw new Error(`work order ${number} missing from the seed`);
      return row;
    },
  };
}

export async function scriptAgent(
  tenant: E2eSeededTenant,
  responses: readonly ScriptedResponse[],
): Promise<void> {
  await tenant.seed("agent-script", { responses });
}

export async function enableTranscription(page: Page): Promise<void> {
  const connection = await apiWrite<{ id: string }>(
    page.request,
    "ai-foundation:write:ai-connection:create",
    {
      name: "Speech to text",
      kind: "openai-compatible",
      endpoint: TRANSCRIPTION_ENDPOINT,
      apiKey: "sk-demo-not-a-real-key",
    },
  );
  await apiWrite(page.request, "ai-provider-openai-compat:write:model-profile:create", {
    modality: "transcription",
    model: TRANSCRIPTION_MODEL,
    connectionId: connection.id,
    streaming: true,
    audioInputMimeTypes: ["audio/webm"],
  });
  for (const [key, value] of [
    ["transcription-connection", connection.id],
    ["transcription-model", TRANSCRIPTION_MODEL],
  ] as const) {
    await apiWrite(page.request, ConfigHandlers.set, {
      key: `ai-foundation:config:${key}`,
      value,
      scope: "tenant",
    });
  }
}

const isPhone = (page: Page): boolean =>
  (page.viewportSize()?.width ?? Number.POSITIVE_INFINITY) < PHONE_WIDTH_LIMIT_PX;

// Focused screens move the trigger into the phone's top bar; elsewhere the pinned header trigger is visible directly.
export async function openAssistant(page: Page, options: { focused: boolean }): Promise<void> {
  if (options.focused && isPhone(page)) {
    await page.getByTestId("mobile-top-bar").getByTestId("ai-agent-trigger").click();
  } else {
    await page.getByTestId("ai-agent-trigger").filter({ visible: true }).first().click();
  }
  await page.getByTestId("ai-agent-layer").waitFor({ state: "visible" });
}

export async function sendPrompt(page: Page, prompt: string): Promise<void> {
  const composer = page.getByTestId("ai-agent-layer").getByRole("textbox");
  await composer.fill(prompt);
  await composer.press("Enter");
}

export const PLAN_APPROVE_SELECTOR =
  '[data-testid^="ai-agent-plan-approve-"]:not([data-testid^="ai-agent-plan-approve-always-"])';
export const PLAN_STEP_CHECK_SELECTOR = '[role="checkbox"][id^="ai-agent-plan-step-check-"]';
export const PLAN_LAST_STEP_INDEX = 2;

// The three steps a dictated site report turns into: note, spare part, message to the customer.
export async function scriptSiteReportPlan(
  tenant: E2eSeededTenant,
  orderId: string,
  german: boolean,
): Promise<void> {
  await scriptAgent(tenant, [
    {
      kind: "plan",
      calls: [
        {
          name: toolNameForQn(Qn.fieldNoteCreate),
          input: {
            workOrderId: orderId,
            source: "voice",
            text: german
              ? "Pumpendichtung getauscht, Dichtring der Ersatzpumpe fehlt."
              : "Pump seal replaced, the spare pump is missing its gasket.",
          },
        },
        {
          name: toolNameForQn(Qn.partOrderCreate),
          input: {
            workOrderId: orderId,
            part: german ? "Dichtring für Pumpe P-12" : "Gasket for pump P-12",
          },
        },
        {
          name: toolNameForQn(Qn.customerNoticeCreate),
          input: {
            workOrderId: orderId,
            message: german
              ? "Die Pumpe läuft wieder. Ein Ersatzteil ist bestellt, wir melden uns mit dem Termin."
              : "The pump runs again. A spare part is ordered, we will call with the date.",
          },
        },
      ],
    },
  ]);
}

const LIVE_TRANSCRIBE_SOCKET = /\/api\/ws\/ai-agent\/transcribe/;

// The browser side runs the real live-dictation code; only the server socket behind it is faked,
// since no provider is reachable from the test server.
export async function fakeLiveTranscription(page: Page, spokenText: string): Promise<void> {
  await page.routeWebSocket(LIVE_TRANSCRIBE_SOCKET, (socket) => {
    let answered = false;
    socket.send(JSON.stringify({ type: "ready" }));
    socket.onMessage(() => {
      if (answered) return;
      answered = true;
      socket.send(JSON.stringify({ type: "partial", text: spokenText }));
    });
  });
}
