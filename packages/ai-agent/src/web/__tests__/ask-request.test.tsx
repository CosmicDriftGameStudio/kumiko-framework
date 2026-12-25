import { beforeEach, describe, expect, test } from "bun:test";
import { act, screen, waitFor, within } from "@testing-library/react";
import { AI_AGENT_ASK_CLIENT_ACTION, AI_AGENT_ASK_INVALID_REQUEST_KEY } from "../../constants.ts";
import { handleAskAction } from "../ask-request.ts";
import { aiAgentClient } from "../client-plugin.ts";
import {
  ASSISTANT_TEXT_TURN,
  makeDispatcher,
  openDrawerAndSend,
  renderAgentTree,
} from "./agent-layer-harness.tsx";

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const PROMPT = "Mach mir einen Vorschlag für die Event-Lücke vom 25.01. bis 21.02.";

describe("ai-agent:ask client action", () => {
  test("is registered by the client feature under its constant", () => {
    expect(Object.keys(aiAgentClient().clientActions ?? {})).toContain(AI_AGENT_ASK_CLIENT_ACTION);
  });

  test.each([
    ["an empty payload", {}],
    ["a blank prompt", { prompt: "  " }],
    ["a non-string prompt", { prompt: 5 }],
    ["a non-boolean send", { prompt: "hi", send: "yes" }],
  ])("rejects %s with the i18n key", async (_name, payload) => {
    expect(await handleAskAction(payload)).toEqual({
      ok: false,
      message: AI_AGENT_ASK_INVALID_REQUEST_KEY,
    });
  });

  test("opens the panel and prefills the composer, keeping typed text", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
    renderAgentTree(dispatcher);

    await act(async () => {
      expect(await handleAskAction({ prompt: PROMPT })).toEqual({ ok: true });
    });

    const layer = await screen.findByTestId("ai-agent-layer");
    const field = layer.querySelector<HTMLTextAreaElement>("#ai-agent-message");
    expect(field?.value).toBe(PROMPT);
    expect(streamCalls).toHaveLength(0);
  });

  test("a request made before the panel mounts is applied on mount", async () => {
    const { dispatcher } = makeDispatcher({ streamScripts: [[]] });
    await handleAskAction({ prompt: PROMPT });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    const field = layer.querySelector<HTMLTextAreaElement>("#ai-agent-message");
    expect(field?.value).toBe(PROMPT);
  });

  test("send: true made before the panel mounts waits in the composer, the screen context is not registered yet", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
    await handleAskAction({ prompt: PROMPT, send: true });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    const field = layer.querySelector<HTMLTextAreaElement>("#ai-agent-message");
    expect(field?.value).toBe(PROMPT);
    expect(streamCalls).toHaveLength(0);
  });

  test("send: true while a turn runs keeps the question in the composer instead", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [[ASSISTANT_TEXT_TURN]],
      streamGate: new Promise<void>(() => {}),
    });
    renderAgentTree(dispatcher);
    const layer = await openDrawerAndSend("first");
    await within(layer).findByTestId("ai-agent-abort");

    await act(async () => {
      await handleAskAction({ prompt: PROMPT, send: true });
    });

    expect(streamCalls).toHaveLength(1);
    const field = layer.querySelector<HTMLTextAreaElement>("#ai-agent-message");
    expect(field?.value).toBe(PROMPT);
  });

  test("send: true sends the question right away", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
    renderAgentTree(dispatcher);

    await act(async () => {
      await handleAskAction({ prompt: PROMPT, send: true });
    });

    await screen.findByTestId("ai-agent-layer");
    await waitFor(() => expect(streamCalls).toHaveLength(1));
    expect(streamCalls[0]?.payload).toMatchObject({ prompt: PROMPT });
  });
});
