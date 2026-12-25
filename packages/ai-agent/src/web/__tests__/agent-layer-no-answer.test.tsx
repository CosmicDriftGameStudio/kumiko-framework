import { beforeEach, describe, expect, test } from "bun:test";
import { screen, within } from "@testing-library/react";
import type { AgentTurn } from "../../types.ts";
import { CONVERSATION_ID_STORAGE_KEY } from "../agent-provider.tsx";
import { OPEN_STORAGE_KEY } from "../window-mode.ts";
import {
  makeDispatcher,
  openDrawerAndSend,
  renderAgentTree,
  resetBrowserStorage,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

const STORED_ID = "6c1b0a52-7d1e-4c55-9d6b-0c0f3a1b7e99";
const NOTICE_TEXT = "I did not get an answer to that. Please rephrase the question or try again.";

function turn(id: string, seq: number, role: "user" | "assistant", text: string): AgentTurn {
  return {
    id,
    conversationId: "conv",
    seq,
    role,
    kind: "text",
    payload: { kind: "text", text },
  };
}

describe("AgentLayer: a question the stream ended without answering", () => {
  test("shows one status line below the question", async () => {
    const { dispatcher } = makeDispatcher({
      streamScripts: [[turn("u1", 1, "user", "what is this?")]],
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("what is this?");
    const notice = await within(layer).findByText(NOTICE_TEXT);
    expect(notice.getAttribute("role")).toBe("status");
  });

  test("stays away when the assistant answered", async () => {
    const { dispatcher } = makeDispatcher({
      streamScripts: [[turn("u1", 1, "user", "hi"), turn("a1", 2, "assistant", "Hello.")]],
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("hi");
    await within(layer).findByText("Hello.");
    expect(within(layer).queryByText(NOTICE_TEXT)).toBeNull();
  });

  test("stays away when the answer stands next to a navigate to the page already open", async () => {
    const answered: AgentTurn = {
      id: "t1",
      conversationId: "conv",
      seq: 2,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: "call-1",
        toolName: "navigate",
        input: { screenId: "tenant-list" },
        leadText: "Here are your tenants.",
        ok: true,
        data: { kind: "navigate", screenId: "tenant-list", params: {}, alreadyOpen: true },
      },
    };
    const { dispatcher } = makeDispatcher({
      streamScripts: [[turn("u1", 1, "user", "what is this?"), answered]],
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("what is this?");
    await within(layer).findByText("Here are your tenants.");
    expect(within(layer).queryByText(NOTICE_TEXT)).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-tool-call-1")).toBeNull();
  });

  test("stays away when the stream failed", async () => {
    const { dispatcher } = makeDispatcher({
      streamScripts: [[turn("u1", 1, "user", "hi")]],
      streamFailure: new Error("boom"),
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("hi");
    await within(layer).findByTestId("ai-agent-error-state");
    expect(within(layer).queryByText(NOTICE_TEXT)).toBeNull();
  });

  test("stays away in a loaded history that ends with a question", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({
      conversationTurns: [
        { ...turn("u1", 1, "user", "still running?"), conversationId: STORED_ID },
      ],
    });
    renderAgentTree(dispatcher, []);

    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByText("still running?");
    expect(within(layer).queryByText(NOTICE_TEXT)).toBeNull();
  });
});
