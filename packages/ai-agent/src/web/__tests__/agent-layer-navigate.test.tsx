// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
const TRANSLATIONS = translationsByLocaleFromKeys({
  "screen:tenant-list.title": { de: "Mandanten", en: "Tenants" },
});

function navigateTurn(over: {
  readonly id?: string;
  readonly seq?: number;
  readonly conversationId?: string;
  readonly data?: Record<string, unknown>;
}): AgentTurn {
  return {
    id: over.id ?? "turn-nav",
    conversationId: over.conversationId ?? "conv",
    seq: over.seq ?? 2,
    role: "assistant",
    kind: "tool",
    payload: {
      kind: "tool",
      toolCallId: `call-${over.id ?? "turn-nav"}`,
      toolName: "navigate",
      input: { screenId: "tenant-list" },
      ok: true,
      data: over.data ?? { kind: "navigate", screenId: "tenant-list", params: {} },
    },
  };
}

const TEXT_TURN: AgentTurn = {
  id: "turn-text",
  conversationId: "conv",
  seq: 3,
  role: "assistant",
  kind: "text",
  payload: { kind: "text", text: "Done." },
};

describe("AgentLayer: navigate turns", () => {
  test("a streamed navigate turn opens the screen once and shows a row with a link to it", async () => {
    const navigate = mock();
    const { dispatcher } = makeDispatcher({
      streamScripts: [
        [
          navigateTurn({
            data: {
              kind: "navigate",
              screenId: "x:screen:tenant-list",
              params: { id: "t1", tab: "a" },
            },
          }),
        ],
        [TEXT_TURN],
      ],
    });
    renderAgentTree(dispatcher, [], { navigate, extraTranslations: TRANSLATIONS });

    const layer = await openDrawerAndSend("open tenants");
    const link = await within(layer).findByRole("button", { name: "Tenants" });
    within(layer).getByText("Opened:");
    // The row renders first; the page opens in the effect that follows that render.
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(navigate).toHaveBeenCalledWith(
      { screenId: "x:screen:tenant-list", entityId: "t1" },
      { searchParams: { tab: "a" } },
    );

    fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "thanks" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));
    await within(layer).findByText("Done.");
    expect(navigate).toHaveBeenCalledTimes(1);

    fireEvent.click(link);
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  test("a navigate with empty params opens the screen without record and filter", async () => {
    const navigate = mock();
    const { dispatcher } = makeDispatcher({ streamScripts: [[navigateTurn({})]] });
    renderAgentTree(dispatcher, [], { navigate, extraTranslations: TRANSLATIONS });

    await openDrawerAndSend("show all tenants again");
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(navigate).toHaveBeenCalledWith({ screenId: "tenant-list" }, { searchParams: {} });
  });

  test("a loaded conversation shows the row but never navigates", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const navigate = mock();
    const { dispatcher } = makeDispatcher({
      conversationTurns: [navigateTurn({ conversationId: STORED_ID })],
    });
    renderAgentTree(dispatcher, [], { navigate, extraTranslations: TRANSLATIONS });

    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByRole("button", { name: "Tenants" });
    within(layer).getByText("Opened:");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  test("a navigate to the screen already open neither navigates nor shows a row", async () => {
    const navigate = mock();
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [
        [
          navigateTurn({
            data: { kind: "navigate", screenId: "tenant-list", params: {}, alreadyOpen: true },
          }),
          { ...TEXT_TURN, seq: 3 },
        ],
      ],
    });
    renderAgentTree(dispatcher, [], { navigate });

    const layer = await openDrawerAndSend("what is this?");
    await within(layer).findByText("Done.");
    expect(streamCalls).toHaveLength(1);
    expect(within(layer).queryByText("Opened:")).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(navigate).not.toHaveBeenCalled();
  });
});
