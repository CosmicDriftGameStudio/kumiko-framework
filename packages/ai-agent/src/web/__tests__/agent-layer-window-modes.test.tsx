import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AgentTurn, ProposedToolCall } from "../../types.ts";
import {
  FLOATING_GEOMETRY_STORAGE_KEY,
  OPEN_STORAGE_KEY,
  WINDOW_MODE_STORAGE_KEY,
} from "../window-mode.ts";
import {
  clickMoreAction,
  clickSettingsToggle,
  englishText,
  expectMoreAction,
  findPlanCard,
  MENU_PROBE_TEST_ID,
  makeDispatcher,
  openDrawerAndSend,
  openMoreMenu,
  renderAgentTree,
  resetBrowserStorage,
  type StreamCall,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

function renderIdleLayer(options?: Parameters<typeof renderAgentTree>[2]) {
  return renderAgentTree(makeDispatcher({}).dispatcher, [], options);
}

async function expectNoMoreAction(layer: HTMLElement, testId: string): Promise<void> {
  openMoreMenu(layer);
  await screen.findByTestId(MENU_PROBE_TEST_ID);
  expect(screen.queryByTestId(testId)).toBeNull();
}

describe("AgentLayer — window modes", () => {
  const ASSISTANT_TEXT: AgentTurn = {
    id: "turn-mode-1",
    conversationId: "conv-mode",
    seq: 1,
    role: "assistant",
    kind: "text",
    payload: { kind: "text", text: "Hello from the assistant" },
  };

  async function openLayer(): Promise<HTMLElement> {
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    return screen.findByTestId("ai-agent-layer");
  }

  function stubNarrowViewport(): void {
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  }
  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  test("floating by default: a chat-sized window above the page, clear of the window edges", async () => {
    renderIdleLayer();

    const layer = await openLayer();

    expect(layer.getAttribute("data-slot")).toBeNull();
    expect(layer.getAttribute("role")).toBe("dialog");
    expect(layer.style.width).toBe("480px");
    expect(layer.style.height).toBe(`${Math.min(720, window.innerHeight - 88 - 40)}px`);
    expect(layer.style.left).toBe(`${window.innerWidth - 480 - 40}px`);
    expect(layer.style.top).toBe("88px");
    await expectMoreAction(layer, "ai-agent-mode-dock");
    await expectNoMoreAction(layer, "ai-agent-mode-float");
  });

  test("a narrow viewport keeps the docked drawer as its default", async () => {
    stubNarrowViewport();
    renderIdleLayer();

    const layer = await openLayer();

    expect(layer.getAttribute("data-slot")).toBe("sheet-content");
  });

  test("a narrow viewport still honours the user's floating choice", async () => {
    stubNarrowViewport();
    window.localStorage.setItem(WINDOW_MODE_STORAGE_KEY, '{"openMode":"floating"}');
    renderIdleLayer();

    const layer = await openLayer();

    expect(layer.getAttribute("data-slot")).toBeNull();
    expect(layer.getAttribute("role")).toBe("dialog");
  });

  test("the user's docked choice wins over the floating default", async () => {
    window.localStorage.setItem(WINDOW_MODE_STORAGE_KEY, '{"openMode":"docked"}');
    renderIdleLayer();

    const layer = await openLayer();

    expect(layer.getAttribute("data-slot")).toBe("sheet-content");
    await expectMoreAction(layer, "ai-agent-mode-float");
  });

  test("defaultMode docked: a drawer next to the page, without a blocking overlay", async () => {
    renderIdleLayer({ defaultMode: "docked" });

    const layer = await openLayer();

    expect(layer.getAttribute("data-slot")).toBe("sheet-content");
    expect(document.querySelector('[data-slot="sheet-overlay"]')).toBeNull();
    await expectMoreAction(layer, "ai-agent-mode-float");
    await expectNoMoreAction(layer, "ai-agent-mode-dock");
  });

  test("float switches to the floating panel, dock switches back", async () => {
    renderIdleLayer({ defaultMode: "docked" });

    const docked = await openLayer();
    await clickMoreAction(docked, "ai-agent-mode-float");
    const floating = await screen.findByRole("dialog", { hidden: true });
    expect(floating.getAttribute("data-testid")).toBe("ai-agent-layer");
    expect(floating.getAttribute("data-slot")).toBeNull();

    await clickMoreAction(floating, "ai-agent-mode-dock");
    await waitFor(() => {
      expect(screen.getByTestId("ai-agent-layer").getAttribute("data-slot")).toBe("sheet-content");
    });
  });

  test("defaultMode floating opens the floating panel until the user picks a mode", async () => {
    renderIdleLayer({ defaultMode: "floating" });

    const layer = await openLayer();

    expect(layer.getAttribute("data-slot")).toBeNull();
    await expectMoreAction(layer, "ai-agent-mode-dock");
  });

  test("minimize shows the bubble, a click restores the last opened mode", async () => {
    renderIdleLayer({ defaultMode: "floating" });

    const layer = await openLayer();
    fireEvent.click(within(layer).getByTestId("ai-agent-minimize"));

    const bubble = await screen.findByTestId("ai-agent-bubble");
    expect(screen.getByTestId("ai-agent-layer").contains(bubble)).toBe(true);
    expect(screen.queryByTestId("ai-agent-panel-body")).toBeNull();

    fireEvent.click(bubble);
    const restored = await screen.findByTestId("ai-agent-layer");
    await expectMoreAction(restored, "ai-agent-mode-dock");
  });

  test("the bubble previews the running assistant answer while streaming", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { dispatcher } = makeDispatcher({});
    const longText = `${"a".repeat(100)} tail`;
    dispatcher.stream = async function* () {
      yield { ...ASSISTANT_TEXT, payload: { kind: "text", text: longText } } satisfies AgentTurn;
      await gate;
    } as Dispatcher["stream"];
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hi");
    await within(layer).findByText(longText);
    fireEvent.click(within(layer).getByTestId("ai-agent-minimize"));

    const bubble = await screen.findByTestId("ai-agent-bubble");
    expect(bubble.textContent).toBe(`${"a".repeat(80)}…`);
    release();
    await waitFor(() => {
      expect(screen.getByTestId("ai-agent-bubble").textContent).toBe("");
    });
  });

  test("the mode and the minimized state survive an unmount and remount", async () => {
    const { dispatcher } = makeDispatcher({});
    const first = renderAgentTree(dispatcher, [], { defaultMode: "docked" });
    const layer = await openLayer();
    await clickMoreAction(layer, "ai-agent-mode-float");
    fireEvent.click(await screen.findByTestId("ai-agent-minimize"));
    await screen.findByTestId("ai-agent-bubble");
    first.unmount();

    renderAgentTree(dispatcher, [], { defaultMode: "docked" });
    const bubble = await screen.findByTestId("ai-agent-bubble");
    expect(screen.queryByTestId("ai-agent-panel-body")).toBeNull();
    fireEvent.click(bubble);

    const restored = await screen.findByTestId("ai-agent-layer");
    expect(restored.getAttribute("data-slot")).toBeNull();
    await expectMoreAction(restored, "ai-agent-mode-dock");
  });

  test("a corrupt stored mode falls back to the default", async () => {
    window.localStorage.setItem(
      WINDOW_MODE_STORAGE_KEY,
      '{"openMode":"sideways","minimized":"yes"}',
    );
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    renderIdleLayer();

    const layer = await screen.findByTestId("ai-agent-layer");

    expect(layer.getAttribute("data-slot")).toBeNull();
    expect(screen.queryByTestId("ai-agent-bubble")).toBeNull();
    await expectMoreAction(layer, "ai-agent-mode-dock");
  });

  test("unparseable stored mode also falls back to the default", async () => {
    window.localStorage.setItem(WINDOW_MODE_STORAGE_KEY, "not json");
    renderIdleLayer({ defaultMode: "docked" });

    const layer = await openLayer();

    expect(layer.getAttribute("data-slot")).toBe("sheet-content");
  });

  test("open survives a reload in the same tab", async () => {
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    renderIdleLayer();

    await screen.findByTestId("ai-agent-layer");
  });

  test("storage that throws on access leaves the defaults and does not crash", async () => {
    const throwingStorage = {
      get() {
        throw new DOMException("denied", "SecurityError");
      },
      configurable: true,
    };
    const originalLocal = Object.getOwnPropertyDescriptor(window, "localStorage");
    const originalSession = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    Object.defineProperty(window, "localStorage", throwingStorage);
    Object.defineProperty(window, "sessionStorage", throwingStorage);
    try {
      renderIdleLayer({ defaultMode: "floating" });

      const layer = await openLayer();

      expect(layer.getAttribute("data-slot")).toBeNull();
      fireEvent.click(within(layer).getByTestId("ai-agent-minimize"));
      await screen.findByTestId("ai-agent-bubble");
    } finally {
      if (originalLocal) Object.defineProperty(window, "localStorage", originalLocal);
      if (originalSession) Object.defineProperty(window, "sessionStorage", originalSession);
    }
  });

  test("Escape with focus inside the panel minimizes instead of closing", async () => {
    renderIdleLayer({ defaultMode: "floating" });

    const layer = await openLayer();
    const input = within(layer).getByRole("textbox");
    input.focus();
    fireEvent.keyDown(input, { key: "Escape" });

    await screen.findByTestId("ai-agent-bubble");
  });

  test("Escape with focus outside the panel leaves it open", async () => {
    renderIdleLayer({ defaultMode: "floating" });

    await openLayer();
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.queryByTestId("ai-agent-bubble")).toBeNull();
    screen.getByTestId("ai-agent-panel-body");
  });

  test("Cmd+K opens, minimizes-to-expand, then closes", async () => {
    renderIdleLayer();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-minimize"));
    await screen.findByTestId("ai-agent-bubble");

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await screen.findByTestId("ai-agent-panel-body");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => {
      expect(screen.queryByTestId("ai-agent-layer")).toBeNull();
    });
  });

  test("a half-typed message survives switching the mode", async () => {
    renderIdleLayer({ defaultMode: "docked" });

    const layer = await openLayer();
    fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "draft text" } });
    await clickMoreAction(layer, "ai-agent-mode-float");

    const floating = await screen.findByRole("dialog", { hidden: true });
    expect((within(floating).getByRole("textbox") as HTMLTextAreaElement).value).toBe("draft text");
  });

  test("the floating panel geometry key is the documented one", () => {
    expect(FLOATING_GEOMETRY_STORAGE_KEY).toBe("kumiko.ai-agent.floating-geometry");
  });
});

describe("AgentLayer — pop-out (Document Picture-in-Picture)", () => {
  type FakeWindow = EventTarget & { document: Document; close: () => void };
  let pipDocument: Document;
  let pipWindow: FakeWindow;
  let requested: { width: number; height: number }[] = [];
  const styleMarker = document.createElement("style");

  function installPip(): void {
    requested = [];
    pipDocument = document.implementation.createHTMLDocument("pip");
    const events = new EventTarget();
    pipWindow = Object.assign(events, {
      document: pipDocument,
      close: () => events.dispatchEvent(new Event("pagehide")),
    });
    // Elements rendered into the PiP document find their window through it.
    Object.defineProperty(pipDocument, "defaultView", { value: pipWindow });
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      writable: true,
      value: {
        requestWindow: async (request: { width: number; height: number }) => {
          requested.push(request);
          return pipWindow;
        },
      },
    });
  }

  beforeEach(() => {
    styleMarker.textContent = ".pip-marker { color: red }";
    document.head.appendChild(styleMarker);
    document.documentElement.setAttribute("data-theme", "night");
  });
  afterEach(() => {
    styleMarker.remove();
    document.documentElement.removeAttribute("data-theme");
    Reflect.deleteProperty(window, "documentPictureInPicture");
  });

  test("without the API there is no pop-out button", async () => {
    renderIdleLayer();
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await expectNoMoreAction(layer, "ai-agent-popout");
  });

  test("pop-out portals the panel into the PiP document with the page's theme, and pagehide restores it", async () => {
    installPip();
    renderIdleLayer();
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");

    await clickMoreAction(layer, "ai-agent-popout");

    await waitFor(() => {
      within(pipDocument.body).getByTestId("ai-agent-panel-body");
    });
    expect(requested).toHaveLength(1);
    expect(pipDocument.head.textContent).toContain(".pip-marker");
    expect(pipDocument.documentElement.getAttribute("data-theme")).toBe("night");
    const bubble = await screen.findByTestId("ai-agent-popped-out");
    expect(bubble.textContent).toBe(englishText("ai-agent:ui.poppedOut"));
    expect(screen.queryByTestId("ai-agent-panel-body")).toBeNull();

    act(() => pipWindow.close());
    await waitFor(() => {
      screen.getByTestId("ai-agent-panel-body");
    });
    expect(screen.queryByTestId("ai-agent-popped-out")).toBeNull();
    // The pop-out is not persisted: the stored window mode carries no trace of it.
    expect(window.localStorage.getItem("kumiko.ai-agent.window-mode") ?? "").not.toContain(
      "popout",
    );
  });

  test("the popped-out header offers no dock or float switch", async () => {
    installPip();
    renderIdleLayer();
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    await clickMoreAction(await screen.findByTestId("ai-agent-layer"), "ai-agent-popout");
    await waitFor(() => {
      within(pipDocument.body).getByTestId("ai-agent-conversations-toggle");
    });

    expect(within(pipDocument.body).queryByTestId("ai-agent-mode-float")).toBeNull();
    expect(within(pipDocument.body).queryByTestId("ai-agent-mode-dock")).toBeNull();
  });

  test("from the docked panel the popped-out header keeps its rare actions as buttons", async () => {
    installPip();
    renderIdleLayer({ layerProps: { presentation: "docked" } });
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    await clickMoreAction(await screen.findByTestId("ai-agent-layer"), "ai-agent-popout");
    await waitFor(() => {
      within(pipDocument.body).getByTestId("ai-agent-settings-toggle");
    });
    within(pipDocument.body).getByTestId("ai-agent-conversations-toggle");
    expect(within(pipDocument.body).getByTestId("ai-agent-new-conversation").textContent).toContain(
      englishText("ai-agent:ui.conversationNew"),
    );
    expect(within(pipDocument.body).queryByTestId("ai-agent-more")).toBeNull();
  });

  test("picking a slash command with an argument focuses the field of the PiP window", async () => {
    installPip();
    // fireEvent and waitFor take their constructors from the window of the target element.
    Object.assign(pipWindow, { Event, MouseEvent, MutationObserver });
    const { dispatcher } = makeDispatcher({
      slashCommands: [
        {
          id: "plan-visit",
          label: "plan visit",
          description: "Compose with an argument",
          target: { kind: "compose" },
        },
      ],
    });
    renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    await clickMoreAction(await screen.findByTestId("ai-agent-layer"), "ai-agent-popout");
    const field = await waitFor(() => {
      const found = pipDocument.getElementById("ai-agent-message");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });

    fireEvent.change(field, { target: { value: "/" } });
    fireEvent.click(
      await within(pipDocument.body).findByTestId("ai-agent-slash-command-plan-visit"),
    );

    expect(pipDocument.activeElement?.id).toBe("ai-agent-message");
  });

  test("Escape pressed inside the PiP window brings the panel back", async () => {
    installPip();
    renderIdleLayer();
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    await clickMoreAction(await screen.findByTestId("ai-agent-layer"), "ai-agent-popout");
    await screen.findByTestId("ai-agent-popped-out");
    // The Escape listener is a passive effect of the pop-out state; flush it before pressing the key.
    await act(async () => {});

    act(() => {
      pipWindow.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    await waitFor(() => {
      screen.getByTestId("ai-agent-panel-body");
    });
    expect(screen.queryByTestId("ai-agent-popped-out")).toBeNull();
  });

  test("clicking the bubble in the main window brings the panel back", async () => {
    installPip();
    renderIdleLayer();
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    await clickMoreAction(await screen.findByTestId("ai-agent-layer"), "ai-agent-popout");

    fireEvent.click(await screen.findByTestId("ai-agent-popped-out"));
    await waitFor(() => {
      screen.getByTestId("ai-agent-panel-body");
    });
  });
});

describe("AgentLayer — assistant look (docked panel)", () => {
  const TOOL_TURN: AgentTurn = {
    id: "turn-look-tool",
    conversationId: "conv-look",
    seq: 1,
    role: "assistant",
    kind: "tool",
    payload: {
      kind: "tool",
      toolCallId: "call-look",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      input: { id: "REC-1" },
      ok: true,
      data: {},
    },
  };
  const MID_RISK_CALL: ProposedToolCall = {
    toolCallId: "call-look-risk",
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk: "mid",
    input: { id: "REC-1" },
    label: "Invoice REC-1",
  };

  test("tool details stay closed until the toggle is pressed and then show the payload", async () => {
    const { dispatcher } = makeDispatcher({ streamScripts: [[TOOL_TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await within(layer).findByTestId("ai-agent-tool-call-look");
    const toggle = within(card).getByTestId("ai-agent-tool-details-call-look");

    expect(card.querySelector("pre")).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(card.querySelector("pre")?.textContent).toContain("REC-1");
    fireEvent.click(toggle);
    expect(card.querySelector("pre")).toBeNull();
  });

  test("a failed tool step without error text still exposes the failure as accessible text", async () => {
    const failedTurn: AgentTurn = {
      ...TOOL_TURN,
      id: "turn-look-tool-failed",
      payload: {
        kind: "tool",
        toolCallId: "call-look-failed",
        toolName: "getInvoice",
        input: { id: "REC-1" },
        ok: false,
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[failedTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await within(layer).findByTestId("ai-agent-tool-call-look-failed");
    expect(card.textContent).toContain(englishText("ai-agent:ui.toolFailed"));
    expect(card.textContent).not.toContain(englishText("ai-agent:ui.toolOk"));
  });

  test("the open-record link sits in the tool step row next to the details toggle", async () => {
    const openableTurn: AgentTurn = {
      ...TOOL_TURN,
      id: "turn-look-tool-open",
      payload: {
        kind: "tool",
        toolCallId: "call-look-open",
        toolName: "getInvoice",
        handlerQn: "billing:write:invoice:update",
        input: { id: "REC-1" },
        ok: true,
        data: { id: "REC-1" },
      },
    };
    const navigate = mock();
    const { dispatcher } = makeDispatcher({ streamScripts: [[openableTurn]] });
    renderAgentTree(dispatcher, [], { navigate });

    const layer = await openDrawerAndSend("show it");
    const card = await within(layer).findByTestId("ai-agent-tool-call-look-open");
    const link = within(card).getByTestId("ai-agent-tool-open-call-look-open");
    const toggle = within(card).getByTestId("ai-agent-tool-details-call-look-open");

    expect(link.parentElement).toBe(toggle.parentElement);
    fireEvent.click(link);
    expect(navigate).toHaveBeenCalledWith({ entity: "invoice", id: "REC-1" });
  });

  test("the details toggle announces its expanded state", async () => {
    const { dispatcher } = makeDispatcher({ streamScripts: [[TOOL_TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await within(layer).findByTestId("ai-agent-tool-call-look");
    const toggle = within(card).getByTestId("ai-agent-tool-details-call-look");

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  test("an assistant text answer renders as plain text without a bubble", async () => {
    const textTurn: AgentTurn = {
      id: "turn-look-text",
      conversationId: "conv-look",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "All done" },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[textTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hi");
    const answer = (await within(layer).findByText("All done")).closest(
      "[data-testid^='ai-agent-turn-group']",
    )?.lastElementChild;
    expect(answer?.className).not.toContain("bg-muted");
    expect(answer?.className).not.toContain("rounded");
  });

  test("an open proposal shows the plan with its actions and no risk label", async () => {
    const turn: AgentTurn = {
      id: "turn-look-proposal",
      conversationId: "conv-look",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [MID_RISK_CALL] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await findPlanCard(layer, turn.id);

    expect(card.textContent).not.toContain("Risk");
    within(card).getByText(englishText("ai-agent:ui.planApply"));
    within(card).getByText(englishText("ai-agent:ui.planCancel"));
  });

  test("the read-only switch lives in the settings, not under the input, and sends the turn read-only", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const body = within(layer).getByTestId("ai-agent-panel-body");
    expect(within(body).queryByLabelText("Read only")).toBeNull();

    clickSettingsToggle(layer);
    const settings = await within(layer).findByTestId("ai-agent-settings");
    within(settings).getByText("The assistant then proposes no changes.");
    fireEvent.click(within(settings).getByLabelText("Read only"));
    fireEvent.click(within(layer).getByTestId("ai-agent-settings-back"));

    fireEvent.change(within(layer).getByRole("textbox"), {
      target: { value: "look" },
    });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));
    await waitFor(() => expect(streamCalls).toHaveLength(1));
    expect((streamCalls[0] as StreamCall).payload).toMatchObject({ modeOverride: "read-only" });
  });
});
