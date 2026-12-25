// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AttachmentPolicy } from "../../attachments.ts";
import {
  CONVERSATION_LIST_QN,
  CONVERSATION_TURNS_QN,
  RENAME_CONVERSATION_QN,
} from "../../constants.ts";
import type { AgentTurn } from "../../types.ts";
import { CONVERSATION_ID_STORAGE_KEY } from "../agent-provider.tsx";
import { OPEN_STORAGE_KEY } from "../window-mode.ts";
import {
  ASSISTANT_TEXT_TURN,
  clickMoreAction,
  clickSettingsToggle,
  englishText,
  makeDispatcher,
  openDrawerAndSend,
  renderAgentTree,
  resetBrowserStorage,
  uploadedFileResponse,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — conversation survives a reload", () => {
  const STORED_ID = "5b0f0a52-7d1e-4c55-9d6b-0c0f3a1b7e21";
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const restoredTurns: readonly AgentTurn[] = [
    {
      id: "turn-r-1",
      conversationId: STORED_ID,
      seq: 1,
      role: "user",
      kind: "text",
      payload: { kind: "text", text: "Earlier question" },
    },
    {
      id: "turn-r-2",
      conversationId: STORED_ID,
      seq: 2,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Earlier answer" },
    },
  ];

  test("a stored conversation id is restored and its turns load once", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher, queryCalls } = makeDispatcher({ conversationTurns: restoredTurns });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByText("Earlier answer");
    within(layer).getByText("Earlier question");

    const turnQueries = queryCalls.filter((call) => call.type === CONVERSATION_TURNS_QN);
    expect(turnQueries).toEqual([
      { type: CONVERSATION_TURNS_QN, payload: { conversationId: STORED_ID } },
    ]);
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).toBe(STORED_ID);
  });

  test("an empty answer for the stored id starts a new conversation", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    const { dispatcher, queryCalls } = makeDispatcher({ conversationTurns: [] });
    renderAgentTree(dispatcher);

    await waitFor(() => {
      const stored = window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY);
      expect(stored).not.toBe(STORED_ID);
      expect(stored).toMatch(UUID_PATTERN);
    });
    expect(queryCalls.some((call) => call.type === CONVERSATION_TURNS_QN)).toBe(true);
  });

  test("a stored value that is not a uuid is ignored without a query", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, "not-a-uuid");
    const { dispatcher, queryCalls } = makeDispatcher({});
    renderAgentTree(dispatcher);

    await waitFor(() => {
      expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).toMatch(UUID_PATTERN);
    });
    expect(queryCalls.some((call) => call.type === CONVERSATION_TURNS_QN)).toBe(false);
  });

  test("a fresh conversation stores its id and sends with it", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
    renderAgentTree(dispatcher);

    await openDrawerAndSend("hi");

    const stored = window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY);
    if (stored === null) throw new Error("no conversation id stored");
    expect(stored).toMatch(UUID_PATTERN);
    const sent = streamCalls[0];
    expect((sent?.payload as { conversationId: string } | undefined)?.conversationId).toBe(stored);
  });
});

describe("AgentLayer — conversation list", () => {
  const CONV_A = "5b0f0a52-7d1e-4c55-9d6b-0c0f3a1b7e21";
  const CONV_B = "6c1a1b63-8e2f-4d66-8e7c-1d1a4b2c8f32";
  const rows = [
    {
      id: "hdr-a",
      conversationId: CONV_A,
      title: "Contract question",
      lastActivityAt: "2026-09-01T10:00:00.000Z",
    },
    {
      id: "hdr-b",
      conversationId: CONV_B,
      title: "Invoice question",
      lastActivityAt: "2026-08-01T10:00:00.000Z",
    },
  ];
  const turnsOfB: readonly AgentTurn[] = [
    {
      id: "turn-b-1",
      conversationId: CONV_B,
      seq: 1,
      role: "user",
      kind: "text",
      payload: { kind: "text", text: "Invoice question" },
    },
    {
      id: "turn-b-2",
      conversationId: CONV_B,
      seq: 2,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Invoice answer" },
    },
  ];

  async function openList(): Promise<HTMLElement> {
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await clickMoreAction(layer, "ai-agent-conversations-toggle");
    await within(layer).findByTestId("ai-agent-conversations-view");
    return layer;
  }

  test("lists the conversations and marks the active one", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, CONV_A);
    // A stored id without turns would be replaced by a fresh one, so it needs some.
    const { dispatcher, queryCalls } = makeDispatcher({
      conversationRows: rows,
      conversationTurns: turnsOfB,
    });
    renderAgentTree(dispatcher);

    const layer = await openList();

    await within(layer).findByText("Contract question");
    within(layer).getByText("Invoice question");
    const listCall = queryCalls.find((call) => call.type === CONVERSATION_LIST_QN);
    expect(listCall?.payload).toMatchObject({
      sort: "lastActivityAt",
      sortDirection: "desc",
      limit: 50,
    });
    const activeRow = within(layer).getByTestId("ai-agent-conversation-open-hdr-a").closest("li");
    expect(activeRow?.getAttribute("aria-current")).toBe("true");
    const otherRow = within(layer).getByTestId("ai-agent-conversation-open-hdr-b").closest("li");
    expect(otherRow?.getAttribute("aria-current")).toBeNull();
  });

  test("shows the empty state without conversations", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    const layer = await openList();

    const emptyState = await within(layer).findByTestId("ai-agent-conversations-empty");
    expect(emptyState.textContent).toContain(englishText("ai-agent:ui.conversationsEmptyTitle"));
  });

  test("opening a conversation loads its turns and returns to the chat", async () => {
    const { dispatcher, queryCalls } = makeDispatcher({
      conversationRows: rows,
      conversationTurns: turnsOfB,
    });
    renderAgentTree(dispatcher);
    const layer = await openList();

    fireEvent.click(await within(layer).findByTestId("ai-agent-conversation-open-hdr-b"));

    await within(layer).findByText("Invoice answer");
    expect(within(layer).queryByTestId("ai-agent-conversations-view")).toBeNull();
    expect(
      queryCalls.filter((call) => call.type === CONVERSATION_TURNS_QN).map((call) => call.payload),
    ).toContainEqual({ conversationId: CONV_B });
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).toBe(CONV_B);
  });

  test("New conversation clears the history and stores a fresh id", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, CONV_B);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({ conversationRows: rows, conversationTurns: turnsOfB });
    renderAgentTree(dispatcher);
    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByText("Invoice answer");

    await clickMoreAction(layer, "ai-agent-conversations-toggle");
    fireEvent.click(await within(layer).findByTestId("ai-agent-conversation-new"));

    await within(layer).findByTestId("ai-agent-empty-state");
    expect(within(layer).queryByText("Invoice answer")).toBeNull();
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).not.toBe(CONV_B);
  });

  test("the header's New conversation button resets the chat and leaves the open settings view", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, CONV_B);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({ conversationRows: rows, conversationTurns: turnsOfB });
    renderAgentTree(dispatcher);
    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByText("Invoice answer");
    clickSettingsToggle(layer);
    await within(layer).findByTestId("ai-agent-settings-view");

    fireEvent.click(within(layer).getByTestId("ai-agent-new-conversation"));

    await within(layer).findByTestId("ai-agent-empty-state");
    expect(within(layer).queryByTestId("ai-agent-settings-view")).toBeNull();
    expect(within(layer).queryByText("Invoice answer")).toBeNull();
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).not.toBe(CONV_B);
  });

  test("renaming calls the mutation and refetches the list", async () => {
    const { dispatcher, writeCalls, queryCalls } = makeDispatcher({ conversationRows: rows });
    renderAgentTree(dispatcher);
    const layer = await openList();

    fireEvent.click(await within(layer).findByTestId("ai-agent-conversation-rename-hdr-b"));
    const input = within(layer).getByDisplayValue("Invoice question");
    fireEvent.change(input, { target: { value: "Renamed" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-conversation-rename-save-hdr-b"));

    await waitFor(() => {
      expect(writeCalls).toContainEqual({
        type: RENAME_CONVERSATION_QN,
        payload: { conversationId: CONV_B, title: "Renamed" },
      });
    });
    await waitFor(() => {
      expect(
        queryCalls.filter((call) => call.type === CONVERSATION_LIST_QN).length,
      ).toBeGreaterThan(1);
    });
  });
});

describe("AgentLayer — conversation load failure", () => {
  const STORED_ID = "5b0f0a52-7d1e-4c55-9d6b-0c0f3a1b7e22";

  test("a failed restore shows an error with retry instead of an empty chat, and retry loads the turns", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher, queryCalls } = makeDispatcher({
      conversationTurnsFailures: 1,
      conversationTurns: [{ ...ASSISTANT_TEXT_TURN, conversationId: STORED_ID }],
    });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    const errorState = await within(layer).findByTestId("ai-agent-load-error-state");
    expect(within(layer).queryByTestId("ai-agent-empty-state")).toBeNull();
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).toBe(STORED_ID);

    fireEvent.click(within(errorState).getByRole("button"));
    await within(layer).findByTestId(`ai-agent-turn-group-assistant`);
    expect(within(layer).queryByTestId("ai-agent-load-error-state")).toBeNull();
    expect(queryCalls.filter((call) => call.type === CONVERSATION_TURNS_QN)).toHaveLength(2);
  });
});

describe("AgentLayer — conversation switch with attachments asks first", () => {
  const PNG_POLICY: AttachmentPolicy = {
    enabled: true,
    types: [{ extension: "png", mimeType: "image/png", maxBytes: 1024, delivery: "native" }],
    maxAttachmentsPerConversation: 10,
    maxBytesPerConversation: 1024 * 1024,
  };
  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      mock(async () => uploadedFileResponse()),
      { preconnect: originalFetch.preconnect },
    );
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function attachPng(layer: HTMLElement) {
    fireEvent.click(within(layer).getByTestId("ai-agent-attach-toggle"));
    const zoneInput = await within(layer).findByTestId("ai-agent-attach-zone-input");
    Object.defineProperty(zoneInput, "files", {
      value: [new File(["x"], "a.png", { type: "image/png" })],
      configurable: true,
    });
    fireEvent.change(zoneInput);
    await waitFor(() => {
      expect(within(layer).getByTestId("ai-agent-attach-count").textContent).toBe("1");
    });
  }

  test("the header's New conversation asks too; cancel returns to the chat", async () => {
    const { dispatcher } = makeDispatcher({
      attachmentPolicy: PNG_POLICY,
      writeResult: {
        isSuccess: true,
        data: { id: "attach-png-hd", fileName: "a.png", mimeType: "image/png", size: 4 },
      },
    });
    renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await attachPng(layer);
    const idBefore = window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY);

    await clickMoreAction(layer, "ai-agent-new-conversation");
    fireEvent.click(await within(layer).findByTestId("ai-agent-switch-confirm-cancel"));
    expect(within(layer).queryByTestId("ai-agent-switch-confirm")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-conversation-new")).toBeNull();
    expect(within(layer).getByTestId("ai-agent-attach-count").textContent).toBe("1");
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).toBe(idBefore);

    await clickMoreAction(layer, "ai-agent-new-conversation");
    fireEvent.click(await within(layer).findByTestId("ai-agent-switch-confirm-yes"));
    await waitFor(() => {
      expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).not.toBe(idBefore);
    });
  });

  test("New conversation with an attachment waits for confirmation; cancel keeps everything, confirm switches", async () => {
    const { dispatcher } = makeDispatcher({
      attachmentPolicy: PNG_POLICY,
      writeResult: {
        isSuccess: true,
        data: { id: "attach-png-sw", fileName: "a.png", mimeType: "image/png", size: 4 },
      },
    });
    renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await attachPng(layer);
    const idBefore = window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY);

    await clickMoreAction(layer, "ai-agent-conversations-toggle");
    fireEvent.click(await within(layer).findByTestId("ai-agent-conversation-new"));
    await within(layer).findByTestId("ai-agent-switch-confirm");
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).toBe(idBefore);

    fireEvent.click(within(layer).getByTestId("ai-agent-switch-confirm-cancel"));
    expect(within(layer).queryByTestId("ai-agent-switch-confirm")).toBeNull();
    expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).toBe(idBefore);

    fireEvent.click(within(layer).getByTestId("ai-agent-conversation-new"));
    fireEvent.click(await within(layer).findByTestId("ai-agent-switch-confirm-yes"));
    await waitFor(() => {
      expect(window.sessionStorage.getItem(CONVERSATION_ID_STORAGE_KEY)).not.toBe(idBefore);
    });
  });
});
