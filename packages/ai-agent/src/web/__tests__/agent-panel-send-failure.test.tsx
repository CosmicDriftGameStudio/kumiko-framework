// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The provider error banner belongs to one failure, not to the last turn: a retry that fails without
// persisting a turn must not be explained by the previous error turn, and a retry whose new error
// turn repeats the old turn's id must still restart the wait countdown. Same real
// useStreamHandler/AgentProvider wiring as the AgentLayer tests, against a stub dispatcher.

import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
  NavProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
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
  PROVIDER_ERROR_CODES,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import {
  AGENT_REASONS,
  type AgentReason,
  type AgentStreamFrame,
  type AgentTurn,
} from "../../types.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { AgentPromptBar } from "../agent-prompt-bar.tsx";
import { AgentProvider } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";

const RATE_LIMIT_TEXT = "The AI is busy right now. Please try again shortly.";
const WAIT_SECONDS = 3;

type ScriptedStream = {
  readonly turns: readonly AgentStreamFrame[];
  readonly failure: Error;
};

function rateLimitFailure(): Error {
  return Object.assign(new Error("provider failed"), {
    code: PROVIDER_ERROR_CODES.rate_limited,
    httpStatus: 429,
    i18nKey: AGENT_REASONS.providerRateLimited satisfies AgentReason,
  });
}

function rateLimitTurn(): AgentTurn {
  return {
    id: "turn-provider-error",
    conversationId: "conv-send-failure",
    seq: 2,
    role: "assistant",
    kind: "error",
    payload: {
      kind: "error",
      reason: AGENT_REASONS.providerRateLimited,
      message: "The AI provider failed.",
      retryAfterSeconds: WAIT_SECONDS,
    },
  };
}

function stubDispatcher(streams: readonly ScriptedStream[]): {
  readonly dispatcher: Dispatcher;
  readonly streamCalls: unknown[];
} {
  const streamCalls: unknown[] = [];
  const answers: Record<string, unknown> = {
    [PERMISSION_LIST_QN]: { rows: [] },
    [ATTACHMENT_POLICY_QN]: {
      enabled: false,
      types: [],
      maxAttachmentsPerConversation: 0,
      maxBytesPerConversation: 0,
    },
    [SPEECH_POLICY_QN]: { enabled: false },
    [CAPABILITY_AVAILABILITY_QN]: { capabilities: { text: { available: true } } },
    [TRANSCRIBE_POLICY_QN]: { enabled: false, streaming: false },
    "config:query:values": {},
  };
  const dispatcher = {
    write: async () => ({ isSuccess: true, data: {} }),
    query: async (type: string) => ({ isSuccess: true, data: answers[type] ?? { rows: [] } }),
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore: createStore<DispatcherStatus>("online"),
    async *stream(_type: string, payload: unknown) {
      streamCalls.push(payload);
      const script = streams[streamCalls.length - 1];
      if (script === undefined) throw new Error("unexpected stream call");
      yield* script.turns;
      throw script.failure;
    },
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only write/query/batch/statusStore/stream are used by the agent layer.
  } as unknown as Dispatcher;
  return { dispatcher, streamCalls };
}

function renderAgent(dispatcher: Dispatcher, extra?: ReactNode): void {
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, translationsByLocaleFromKeys(AI_AGENT_I18N)]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <NavProvider
            value={{
              route: undefined,
              navigate: mock(),
              replace: mock(),
              hrefFor: () => "/",
              searchParams: {},
              setSearchParams: mock(),
            }}
          >
            <AgentProvider>{children}</AgentProvider>
          </NavProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
  render(
    <>
      <AgentTrigger />
      <AgentLayer />
      {extra}
    </>,
    { wrapper },
  );
}

async function openDrawerAndSend(prompt: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  const layer = await screen.findByTestId("ai-agent-layer");
  fireEvent.change(within(layer).getByRole("textbox"), { target: { value: prompt } });
  fireEvent.click(within(layer).getByTestId("ai-agent-send"));
  return layer;
}

const retryButton = (layer: HTMLElement) =>
  within(layer).getByTestId("ai-agent-provider-error-retry") as HTMLButtonElement;
const banner = (layer: HTMLElement) => within(layer).getByTestId("ai-agent-provider-error");

async function failFirstSendAndWaitOutTheCountdown(layer: HTMLElement): Promise<void> {
  expect((await within(layer).findByTestId("ai-agent-provider-error")).textContent).toContain(
    `You can try again in ${WAIT_SECONDS} s.`,
  );
  setSystemTime(new Date(Date.now() + WAIT_SECONDS * 1000));
  await waitFor(() => {
    expect(retryButton(layer).disabled).toBe(false);
  });
  expect(banner(layer).textContent).toContain("You can send the message again now.");
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  setSystemTime();
});

describe("provider error banner across a failed retry", () => {
  test("retry resends a prompt that was sent from the prompt bar", async () => {
    const { dispatcher, streamCalls } = stubDispatcher([
      { turns: [rateLimitTurn()], failure: rateLimitFailure() },
      { turns: [], failure: rateLimitFailure() },
    ]);
    renderAgent(
      dispatcher,
      <AgentPromptBar
        suggestions={[{ label: "Summarize", prompt: "Summarize this" }]}
        placeholder="Ask"
      />,
    );

    fireEvent.click(screen.getByTestId("ai-agent-prompt-bar-chip-0"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await failFirstSendAndWaitOutTheCountdown(layer);
    fireEvent.click(retryButton(layer));
    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    expect(streamCalls[1]).toMatchObject({ prompt: "Summarize this" });
  });

  test("a retry that fails again without a new turn shows its own cause, not the old turn's wait", async () => {
    const { dispatcher, streamCalls } = stubDispatcher([
      { turns: [rateLimitTurn()], failure: rateLimitFailure() },
      { turns: [], failure: rateLimitFailure() },
    ]);
    renderAgent(dispatcher);

    const layer = await openDrawerAndSend("hello");
    await failFirstSendAndWaitOutTheCountdown(layer);
    fireEvent.click(retryButton(layer));
    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });

    await waitFor(() => {
      expect(banner(layer).textContent).toContain(RATE_LIMIT_TEXT);
    });
    expect(banner(layer).textContent).not.toContain("You can try again in");
    expect(banner(layer).textContent).not.toContain("You can send the message again now.");
  });

  test("a retry whose new error turn repeats the old turn's id restarts the countdown", async () => {
    const { dispatcher, streamCalls } = stubDispatcher([
      { turns: [rateLimitTurn()], failure: rateLimitFailure() },
      { turns: [rateLimitTurn()], failure: rateLimitFailure() },
    ]);
    renderAgent(dispatcher);

    const layer = await openDrawerAndSend("hello");
    await failFirstSendAndWaitOutTheCountdown(layer);
    fireEvent.click(retryButton(layer));
    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });

    await waitFor(() => {
      expect(banner(layer).textContent).toContain(`You can try again in ${WAIT_SECONDS} s.`);
    });
    expect(retryButton(layer).disabled).toBe(true);
  });
});
