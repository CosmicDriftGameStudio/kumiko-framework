// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Context chips that outlive the first turn, and the slot-mounted AgentPromptBar.

import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
  UserRolesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher, DispatcherStatus } from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { ATTACHMENT_POLICY_QN } from "../../attachments.ts";
import {
  CAPABILITY_AVAILABILITY_QN,
  PERMISSION_LIST_QN,
  SLASH_COMMANDS_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import type { AgentStreamFrame, AgentTurn } from "../../types.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { AgentPromptBar } from "../agent-prompt-bar.tsx";
import { AgentProvider } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";
import { useAgentContextFocus } from "../use-agent-context.ts";
import { clickMoreAction } from "./agent-layer-harness.tsx";

const TRANSLATIONS = translationsByLocaleFromKeys(AI_AGENT_I18N);
const ROUTE: NavApi["route"] = { screenId: "inbox" };
const SUGGESTIONS = [
  { label: "Plan the handover", prompt: "Plan the handover for WE-02" },
  { label: "Summarize", prompt: "Summarize WE-02" },
];

const REPLY: AgentTurn = {
  id: "turn-reply",
  conversationId: "conv-1",
  seq: 1,
  role: "assistant",
  kind: "text",
  payload: { kind: "text", text: "Done." },
};

function makeDispatcher({ hangFirstTurn = false }: { readonly hangFirstTurn?: boolean } = {}) {
  const streamPayloads: unknown[] = [];
  const dispatcher = {
    write: async () => ({ isSuccess: true, data: { results: [] } }),
    query: async (type: string) => {
      if (type === PERMISSION_LIST_QN) return { isSuccess: true, data: { rows: [] } };
      if (type === SLASH_COMMANDS_QN) return { isSuccess: true, data: { commands: [] } };
      if (type === ATTACHMENT_POLICY_QN) {
        return {
          isSuccess: true,
          data: {
            enabled: false,
            types: [],
            maxAttachmentsPerConversation: 0,
            maxBytesPerConversation: 0,
          },
        };
      }
      if (type === SPEECH_POLICY_QN) return { isSuccess: true, data: { enabled: false } };
      if (type === CAPABILITY_AVAILABILITY_QN) {
        return { isSuccess: true, data: { capabilities: { text: { available: true } } } };
      }
      if (type === TRANSCRIBE_POLICY_QN) {
        return { isSuccess: true, data: { enabled: false, streaming: false } };
      }
      if (type === "config:query:values") return { isSuccess: true, data: {} };
      return { isSuccess: true, data: { rows: [], turns: [] } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore: createStore<DispatcherStatus>("online"),
    stream(_type: string, payload: unknown): AsyncIterable<AgentStreamFrame> {
      const firstRun = streamPayloads.length === 0;
      streamPayloads.push(payload);
      return (async function* () {
        if (firstRun && hangFirstTurn) await new Promise<never>(() => {});
        if (firstRun) yield REPLY;
      })();
    },
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only the members above are exercised by AgentProvider/AgentLayer.
  } as unknown as Dispatcher;
  return { dispatcher, streamPayloads };
}

function UnitFocus() {
  useAgentContextFocus({
    entityName: "unit",
    recordId: "unit-1",
    label: "WE-02",
    suggestions: SUGGESTIONS,
  });
  return null;
}

function renderApp(dispatcher: Dispatcher, children: ReactNode) {
  const nav: NavApi = {
    route: ROUTE,
    navigate: mock(),
    replace: mock(),
    hrefFor: () => "/",
    searchParams: {},
    setSearchParams: mock(),
  };
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, TRANSLATIONS]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <AppFeaturesProvider features={[]}>
            <UserRolesProvider roles={undefined}>
              <NavProvider value={nav}>
                <AgentProvider>{children}</AgentProvider>
              </NavProvider>
            </UserRolesProvider>
          </AppFeaturesProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("context chips", () => {
  test("stay visible after a chip click and the reply", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher();
    renderApp(
      dispatcher,
      <>
        <UnitFocus />
        <AgentTrigger />
        <AgentLayer />
      </>,
    );
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-suggestion-0"));
    await waitFor(() => expect(streamPayloads).toHaveLength(1));
    expect(streamPayloads[0]).toMatchObject({ prompt: "Plan the handover for WE-02" });
    await waitFor(() => within(layer).getByText("Done."));
    expect(within(layer).getByTestId("ai-agent-suggestion-0").textContent).toBe(
      "Plan the handover",
    );
    expect(within(layer).getByTestId("ai-agent-suggestion-1").textContent).toBe("Summarize");
  });
});

describe("AgentPromptBar", () => {
  test("a send switches an open settings view back to the chat", async () => {
    const { dispatcher } = makeDispatcher();
    renderApp(
      dispatcher,
      <>
        <AgentPromptBar suggestions={SUGGESTIONS} placeholder="Ask about this unit" />
        <AgentTrigger />
        <AgentLayer />
      </>,
    );
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await clickMoreAction(layer, "ai-agent-settings-toggle");
    await within(layer).findByTestId("ai-agent-settings-view");

    fireEvent.click(screen.getByTestId("ai-agent-prompt-bar-chip-0"));

    await waitFor(() => expect(within(layer).queryByTestId("ai-agent-settings-view")).toBeNull());
  });

  test("a chip click sends its prompt and opens the panel", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher();
    renderApp(
      dispatcher,
      <>
        <AgentPromptBar suggestions={SUGGESTIONS} placeholder="Ask about this unit" />
        <AgentLayer />
      </>,
    );
    expect(screen.queryByTestId("ai-agent-layer")).toBeNull();
    fireEvent.click(screen.getByTestId("ai-agent-prompt-bar-chip-1"));
    await waitFor(() => expect(streamPayloads).toHaveLength(1));
    expect(streamPayloads[0]).toMatchObject({ prompt: "Summarize WE-02" });
    await screen.findByTestId("ai-agent-layer");
  });

  test("chips are disabled and send nothing while a turn is streaming", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher({ hangFirstTurn: true });
    renderApp(
      dispatcher,
      <>
        <AgentPromptBar suggestions={SUGGESTIONS} placeholder="Ask about this unit" />
        <AgentLayer />
      </>,
    );
    fireEvent.click(screen.getByTestId("ai-agent-prompt-bar-chip-0"));
    await waitFor(() => expect(streamPayloads).toHaveLength(1));
    const secondChip = screen.getByTestId("ai-agent-prompt-bar-chip-1");
    await waitFor(() => expect(secondChip.hasAttribute("disabled")).toBe(true));
    fireEvent.click(secondChip);
    expect(streamPayloads).toHaveLength(1);
  });

  test("Enter in the field sends the typed prompt, opens the panel and clears the field", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher();
    renderApp(
      dispatcher,
      <>
        <AgentPromptBar suggestions={SUGGESTIONS} placeholder="Ask about this unit" />
        <AgentLayer />
      </>,
    );
    const field = screen.getByPlaceholderText("Ask about this unit") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "  what is open?  " } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(streamPayloads).toHaveLength(1));
    expect(streamPayloads[0]).toMatchObject({ prompt: "what is open?" });
    await screen.findByTestId("ai-agent-layer");
    expect(field.value).toBe("");
    expect(
      within(screen.getByTestId("ai-agent-prompt-bar")).queryByTestId("ai-agent-voice"),
    ).toBeNull();
  });
});
