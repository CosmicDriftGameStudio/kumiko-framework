// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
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
  SLASH_COMMANDS_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import type { AvailableSlashCommand } from "../../slash-command-types.ts";
import type { AgentStreamFrame } from "../../types.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { AgentProvider } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";

const FORM_SCREEN_ID = "visits:screen:handover-form";
const DETAIL_SCREEN_ID = "visits:screen:visit-detail";
const LIST_SCREEN_ID = "visits:screen:visit-list";

const COMMANDS: readonly AvailableSlashCommand[] = [
  {
    id: "handover",
    label: "visits:slash.handover",
    description: "Termin mit Mieter anlegen",
    target: { kind: "open_form", screenId: FORM_SCREEN_ID, prefill: { kind: "handover" } },
  },
  {
    id: "last-visit",
    label: "Letzter Besuch",
    target: { kind: "navigate", screenId: DETAIL_SCREEN_ID, entityId: "v-7" },
  },
  {
    id: "open-visits",
    label: "Offene Besuche",
    target: { kind: "navigate", screenId: LIST_SCREEN_ID, params: { status: "open" } },
  },
];

const TRANSLATIONS = translationsByLocaleFromKeys({
  ...AI_AGENT_I18N,
  "visits:slash.handover": { de: "Übergabe planen", en: "Übergabe planen" },
});

function makeDispatcher(slashCommands: readonly AvailableSlashCommand[] | null) {
  const streamPayloads: unknown[] = [];
  const dispatcher = {
    write: async () => ({ isSuccess: true, data: {} }),
    query: async (type: string) => {
      if (type === SLASH_COMMANDS_QN) {
        return { isSuccess: true, data: { commands: slashCommands ?? [] } };
      }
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
      if (type === TRANSCRIBE_POLICY_QN) {
        return { isSuccess: true, data: { enabled: false, streaming: false } };
      }
      if (type === CAPABILITY_AVAILABILITY_QN) {
        return { isSuccess: true, data: { capabilities: { text: { available: true } } } };
      }
      if (type === "config:query:values") return { isSuccess: true, data: {} };
      return { isSuccess: true, data: { rows: [], turns: [] } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore: createStore<DispatcherStatus>("online"),
    stream(_type: string, payload: unknown): AsyncIterable<AgentStreamFrame> {
      streamPayloads.push(payload);
      return (async function* () {})();
    },
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only the members above are exercised by AgentProvider/AgentLayer.
  } as unknown as Dispatcher;
  return { dispatcher, streamPayloads };
}

function renderLayer(dispatcher: Dispatcher, layer: ReactNode) {
  const navigate = mock();
  const nav: NavApi = {
    route: { screenId: "inbox" },
    navigate,
    replace: mock(),
    hrefFor: () => "/",
    searchParams: {},
    setSearchParams: mock(),
  };
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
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
    </LocaleProvider>
  );
  render(
    <>
      <AgentTrigger />
      {layer}
    </>,
    { wrapper },
  );
  return { navigate };
}

async function openInput(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  const layer = await screen.findByTestId("ai-agent-layer");
  const input = layer.querySelector<HTMLElement>("#ai-agent-message");
  if (input === null) throw new Error("message field missing");
  input.focus();
  return input;
}

function type(input: HTMLElement, value: string): void {
  fireEvent.change(input, { target: { value } });
}

async function commandList(): Promise<HTMLElement> {
  return screen.findByTestId("ai-agent-slash-commands");
}

function activeCommandId(list: HTMLElement): string | undefined {
  return within(list)
    .getAllByRole("button")
    .find((button) => button.getAttribute("aria-pressed") === "true")
    ?.getAttribute("data-testid")
    ?.replace("ai-agent-slash-command-", "");
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("slash commands in the composer", () => {
  test('"/" lists every command with label and description, the first one active', async () => {
    renderLayer(makeDispatcher(COMMANDS).dispatcher, <AgentLayer defaultMode="floating" />);
    const input = await openInput();
    type(input, "/");

    const list = await commandList();
    expect(within(list).getAllByRole("button")).toHaveLength(3);
    expect(list.textContent).toContain("/Übergabe planen");
    expect(list.textContent).toContain("Termin mit Mieter anlegen");
    expect(activeCommandId(list)).toBe("handover");
  });

  test("a row shows the command left and its description as a separate element to the right", async () => {
    renderLayer(makeDispatcher(COMMANDS).dispatcher, <AgentLayer defaultMode="floating" />);
    const input = await openInput();
    type(input, "/");

    const row = within(await commandList()).getByTestId("ai-agent-slash-command-handover");
    const label = within(row).getByText("/Übergabe planen");
    const description = within(row).getByText("Termin mit Mieter anlegen");
    expect(label).not.toBe(description);
    expect(label.parentElement).toBe(description.parentElement);
    expect(label.parentElement?.className).toContain("justify-between");
    expect(
      label.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("typing further filters by label, ignoring case and umlauts", async () => {
    renderLayer(makeDispatcher(COMMANDS).dispatcher, <AgentLayer defaultMode="floating" />);
    const input = await openInput();
    type(input, "/ubergabe");

    const list = await commandList();
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["/Übergabe planenTermin mit Mieter anlegen"]);
  });

  test("Enter runs the active open_form command without sending a prompt and clears the input", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher(COMMANDS);
    const { navigate } = renderLayer(dispatcher, <AgentLayer defaultMode="floating" />);
    const input = await openInput();
    type(input, "/");
    await commandList();

    fireEvent.keyDown(input, { key: "Enter" });

    expect(navigate).toHaveBeenCalledWith({ screenId: FORM_SCREEN_ID });
    expect(streamPayloads).toEqual([]);
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.queryByTestId("ai-agent-slash-commands")).toBeNull();
  });

  test("arrow keys move the selection and wrap; Enter opens the chosen record", async () => {
    const { navigate } = renderLayer(
      makeDispatcher(COMMANDS).dispatcher,
      <AgentLayer defaultMode="floating" />,
    );
    const input = await openInput();
    type(input, "/");
    const list = await commandList();

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(activeCommandId(list)).toBe("open-visits");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(activeCommandId(list)).toBe("last-visit");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(navigate).toHaveBeenCalledWith(
      { screenId: DETAIL_SCREEN_ID, entityId: "v-7" },
      undefined,
    );
  });

  test("a click runs the command and carries its search params", async () => {
    const { navigate } = renderLayer(
      makeDispatcher(COMMANDS).dispatcher,
      <AgentLayer defaultMode="floating" />,
    );
    const input = await openInput();
    type(input, "/offen");
    fireEvent.click(await screen.findByTestId("ai-agent-slash-command-open-visits"));

    expect(navigate).toHaveBeenCalledWith(
      { screenId: LIST_SCREEN_ID },
      { searchParams: { status: "open" } },
    );
  });

  test.each(["floating", "docked"] as const)(
    "Escape closes the list but keeps the %s panel open; typing reopens it",
    async (mode) => {
      renderLayer(makeDispatcher(COMMANDS).dispatcher, <AgentLayer defaultMode={mode} />);
      const input = await openInput();
      type(input, "/");
      await commandList();

      fireEvent.keyDown(input, { key: "Escape" });

      expect(screen.queryByTestId("ai-agent-slash-commands")).toBeNull();
      expect(screen.queryByTestId("ai-agent-bubble")).toBeNull();
      screen.getByTestId("ai-agent-panel-body");
      type(input, "/l");
      expect(await commandList()).toBeTruthy();
    },
  );

  test("a slash typed again after Escape and clearing the input opens the list again", async () => {
    renderLayer(makeDispatcher(COMMANDS).dispatcher, <AgentLayer defaultMode="floating" />);
    const input = await openInput();
    type(input, "/");
    await commandList();
    fireEvent.keyDown(input, { key: "Escape" });

    type(input, "");
    type(input, "/");

    expect(await commandList()).toBeTruthy();
  });

  test("text that matches no command goes to the agent as a normal prompt", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher(COMMANDS);
    const { navigate } = renderLayer(dispatcher, <AgentLayer defaultMode="floating" />);
    const input = await openInput();
    type(input, "/übergabe planen 01.12. 10 Uhr");

    expect(screen.queryByTestId("ai-agent-slash-commands")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(streamPayloads).toHaveLength(1));
    expect(navigate).not.toHaveBeenCalled();
  });

  test("without commands from the server a slash stays plain text", async () => {
    const { dispatcher, streamPayloads } = makeDispatcher(null);
    renderLayer(dispatcher, <AgentLayer defaultMode="floating" />);
    const input = await openInput();
    type(input, "/");

    expect(screen.queryByTestId("ai-agent-slash-commands")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(streamPayloads).toHaveLength(1));
  });

  test("the compact window offers the same list", async () => {
    const { navigate } = renderLayer(makeDispatcher(COMMANDS).dispatcher, <AgentLayer compact />);
    const input = await openInput();
    type(input, "/letzter");
    await commandList();
    fireEvent.keyDown(input, { key: "Enter" });

    expect(navigate).toHaveBeenCalledWith(
      { screenId: DETAIL_SCREEN_ID, entityId: "v-7" },
      undefined,
    );
  });
});
