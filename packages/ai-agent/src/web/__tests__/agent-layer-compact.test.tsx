// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Compact AgentLayer variant: same real provider/stream wiring as the drawer tests,
// with a minimal dispatcher.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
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
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { ATTACHMENT_POLICY_QN } from "../../attachments.ts";
import {
  CAPABILITY_AVAILABILITY_QN,
  PERMISSION_LIST_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import type { AgentStreamFrame, AgentTurn } from "../../types.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { AgentProvider, useAgentState } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";
import { WINDOW_MODE_STORAGE_KEY } from "../window-mode.ts";

const TRANSLATIONS = translationsByLocaleFromKeys(AI_AGENT_I18N);
const SCREEN_TRANSLATIONS = translationsByLocaleFromKeys({
  "screen:inbox.title": { de: "Posteingang", en: "Inbox" },
});
const ROUTE: NavApi["route"] = { screenId: "inbox" };

function englishText(key: string): string {
  const text = AI_AGENT_I18N[key]?.en;
  if (text === undefined) throw new Error(`no English text for ${key}`);
  return text;
}

function makeDispatcher(
  options: {
    readonly transcribeEnabled?: boolean;
    readonly streamFrames?: readonly AgentTurn[];
  } = {},
) {
  const streamPayloads: unknown[] = [];
  const dispatcher = {
    write: async () => ({ isSuccess: true, data: {} }),
    query: async (type: string) => {
      if (type === PERMISSION_LIST_QN) return { isSuccess: true, data: { rows: [] } };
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
        return {
          isSuccess: true,
          data: { enabled: options.transcribeEnabled ?? false, streaming: false },
        };
      }
      if (type === "config:query:values") return { isSuccess: true, data: {} };
      return { isSuccess: true, data: { rows: [], turns: [] } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore: createStore<DispatcherStatus>("online"),
    stream(_type: string, payload: unknown): AsyncIterable<AgentStreamFrame> {
      streamPayloads.push(payload);
      return (async function* () {
        yield* options.streamFrames ?? [];
      })();
    },
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only the members above are exercised by AgentProvider/AgentLayer.
  } as unknown as Dispatcher;
  return { dispatcher, streamPayloads };
}

function DisableContext() {
  const { setContextEnabled } = useAgentState();
  return (
    <button type="button" data-testid="disable-context" onClick={() => setContextEnabled(false)} />
  );
}

function renderLayer(dispatcher: Dispatcher, layer: ReactNode) {
  const nav: NavApi = {
    route: ROUTE,
    navigate: mock(),
    replace: mock(),
    hrefFor: () => "/",
    searchParams: {},
    setSearchParams: mock(),
  };
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, TRANSLATIONS, SCREEN_TRANSLATIONS]}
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
    </LocaleProvider>
  );
  return render(
    <>
      <AgentTrigger />
      <DisableContext />
      {layer}
    </>,
    { wrapper },
  );
}

function messageField(layer: HTMLElement): HTMLElement {
  const field = layer.querySelector<HTMLElement>("#ai-agent-message");
  if (field === null) throw new Error("message field missing");
  return field;
}

async function openLayer(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  return screen.findByTestId("ai-agent-layer");
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("AgentLayer compact", () => {
  test("shows the slim header, one-line input and icon send", async () => {
    renderLayer(makeDispatcher().dispatcher, <AgentLayer compact />);
    const layer = await openLayer();

    expect(within(layer).getByTestId("ai-agent-panel-title").textContent).toBe("AI assistant");
    expect(within(layer).getByTestId("ai-agent-context-subtitle").textContent).toBe("Re: Inbox");
    for (const absent of [
      "ai-agent-context-line",
      "ai-agent-context-badge",
      "ai-agent-new-conversation",
      "ai-agent-settings-toggle",
      "ai-agent-more",
    ]) {
      expect(within(layer).queryByTestId(absent)).toBeNull();
    }
    expect(layer.querySelector("#ai-agent-read-only")).toBeNull();
    within(layer).getByTestId("ai-agent-minimize");
    within(layer).getByTestId("ai-agent-close");
    expect(messageField(layer).tagName).toBe("INPUT");
    const send = within(layer).getByTestId("ai-agent-send");
    expect(send.getAttribute("aria-label")).toBe(englishText("ai-agent:ui.send"));
    expect(send.textContent).toBe("");
  });

  test("Shift+Enter does not send from the one-line input", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher();
    renderLayer(dispatcher, <AgentLayer compact />);
    const layer = await openLayer();

    fireEvent.change(messageField(layer), { target: { value: "hello" } });
    fireEvent.keyDown(messageField(layer), { key: "Enter", shiftKey: true });
    expect(streamPayloads).toHaveLength(0);

    fireEvent.keyDown(messageField(layer), { key: "Enter" });
    await waitFor(() => expect(streamPayloads).toHaveLength(1));
  });

  test("sends the context although the context toggle was switched off, without a context label under the message", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher();
    renderLayer(dispatcher, <AgentLayer compact />);
    const layer = await openLayer();
    fireEvent.click(screen.getByTestId("disable-context"));

    fireEvent.change(messageField(layer), { target: { value: "hello" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));

    await waitFor(() => expect(streamPayloads).toHaveLength(1));
    expect(streamPayloads[0]).toMatchObject({ context: { screenId: "inbox" } });
    expect(within(layer).queryByTestId("ai-agent-turn-context")).toBeNull();
  });

  test("ignores a stored docked mode and opens floating on a wide viewport", async () => {
    window.localStorage.setItem(WINDOW_MODE_STORAGE_KEY, JSON.stringify({ openMode: "docked" }));
    renderLayer(makeDispatcher().dispatcher, <AgentLayer compact />);
    const layer = await openLayer();

    expect(layer.querySelector("[data-drag-handle]")).toBeNull();
    within(layer).getByTestId("ai-agent-panel-title");
  });

  test("is a fixed window at the bottom right, no drag handle, no resize separators, minus instead of a chevron", async () => {
    renderLayer(makeDispatcher().dispatcher, <AgentLayer compact compactAnchorRightPx={364} />);
    const layer = await openLayer();

    expect(layer.style.right).toBe("364px");
    expect(layer.style.bottom).toBe("24px");
    expect(layer.querySelector("[data-drag-handle]")).toBeNull();
    expect(layer.querySelector('[role="separator"]')).toBeNull();
    const minimize = within(layer).getByTestId("ai-agent-minimize");
    expect(minimize.querySelector("svg")).toBeNull();
    expect(minimize.querySelector("span[aria-hidden]")).not.toBeNull();
    expect(minimize.className.split(" ")).not.toContain("border");
    expect(within(layer).getByTestId("ai-agent-close").className.split(" ")).not.toContain(
      "border",
    );
  });

  test("the close button closes the compact window", async () => {
    renderLayer(makeDispatcher().dispatcher, <AgentLayer compact />);
    const layer = await openLayer();

    fireEvent.click(within(layer).getByTestId("ai-agent-close"));

    await waitFor(() => expect(screen.queryByTestId("ai-agent-layer")).toBeNull());
  });

  test("an assistant answer sits in one muted block and the conversation starts at the top", async () => {
    const answer: AgentTurn = {
      id: "turn-answer",
      conversationId: "conv-compact",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Done." },
    };
    renderLayer(makeDispatcher({ streamFrames: [answer] }).dispatcher, <AgentLayer compact />);
    const layer = await openLayer();
    fireEvent.change(messageField(layer), { target: { value: "hello" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));

    const group = await within(layer).findByTestId("ai-agent-turn-group-assistant");
    expect(group.className.split(" ")).toEqual(
      expect.arrayContaining(["bg-muted", "rounded-lg", "p-3"]),
    );
    expect(group.textContent).toContain("Done.");
    const transcript = group.parentElement?.parentElement;
    expect(transcript?.className.split(" ")).not.toContain("justify-end");
  });

  test("the default layer keeps assistant answers unframed and bottom-aligned", async () => {
    const answer: AgentTurn = {
      id: "turn-answer",
      conversationId: "conv-default",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Done." },
    };
    renderLayer(makeDispatcher({ streamFrames: [answer] }).dispatcher, <AgentLayer />);
    const layer = await openLayer();
    fireEvent.change(messageField(layer), { target: { value: "hello" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));

    const group = await within(layer).findByTestId("ai-agent-turn-group-assistant");
    expect(group.className.split(" ")).not.toContain("bg-muted");
    expect(group.parentElement?.parentElement?.className.split(" ")).toContain("justify-end");
  });

  test("the default layer keeps the chevron on its minimize button", async () => {
    renderLayer(makeDispatcher().dispatcher, <AgentLayer />);
    const layer = await openLayer();

    expect(within(layer).getByTestId("ai-agent-minimize").querySelector("svg")).not.toBeNull();
  });

  test("the default layer follows the same stored docked mode", async () => {
    window.localStorage.setItem(WINDOW_MODE_STORAGE_KEY, JSON.stringify({ openMode: "docked" }));
    renderLayer(makeDispatcher().dispatcher, <AgentLayer />);
    const layer = await openLayer();

    expect(layer.querySelector("[data-drag-handle]")).toBeNull();
  });

  test("the default layer keeps context line and textarea, with an icon send and the read-only toggle in the settings", async () => {
    renderLayer(makeDispatcher().dispatcher, <AgentLayer />);
    const layer = await openLayer();

    within(layer).getByTestId("ai-agent-context-line");
    expect(layer.querySelector("#ai-agent-read-only")).toBeNull();
    expect(messageField(layer).tagName).toBe("TEXTAREA");
    const send = within(layer).getByTestId("ai-agent-send");
    expect(send.textContent).toBe("");
    expect(send.getAttribute("aria-label")).toBe(englishText("ai-agent:ui.send"));
  });
});

describe("AgentLayer compact dictation", () => {
  beforeEach(() => {
    class MediaRecorderStub {
      ondataavailable: unknown = null;
      onstop: unknown = null;
      readonly mimeType = "audio/webm;codecs=opus";
      start(): void {}
      stop(): void {}
    }
    Object.defineProperty(globalThis, "MediaRecorder", {
      value: MediaRecorderStub,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      value: { getUserMedia: async () => ({ getTracks: () => [] }) },
      configurable: true,
      writable: true,
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "MediaRecorder");
    Reflect.deleteProperty(globalThis.navigator, "mediaDevices");
  });

  test("the mic sits inside the field and starts dictation", async () => {
    renderLayer(makeDispatcher({ transcribeEnabled: true }).dispatcher, <AgentLayer compact />);
    const layer = await openLayer();

    const mic = await within(layer).findByLabelText(englishText("ai-agent:ui.voiceToggle"));
    expect(within(layer).queryByTestId("ai-agent-voice")).toBeNull();
    await act(async () => {
      fireEvent.click(mic);
    });

    await waitFor(() => expect(mic.getAttribute("aria-pressed")).toBe("true"));
  });
});
