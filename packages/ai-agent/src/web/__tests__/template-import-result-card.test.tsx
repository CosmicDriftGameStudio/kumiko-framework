// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The result card of a template import and the client action that opens the panel; same provider wiring as plan-changed-notice.test.tsx.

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
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { ATTACHMENT_POLICY_QN } from "../../attachments.ts";
import {
  CAPABILITY_AVAILABILITY_QN,
  PERMISSION_LIST_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import {
  TemplateImportDraftQueries,
  TemplateImportQueries,
} from "../../template-import/constants.ts";
import type { AgentStreamFrame, AgentTurn } from "../../types.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { AgentProvider } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";
import { handleImportTemplateAction } from "../template-import-request.ts";

const TRANSLATIONS = translationsByLocaleFromKeys(AI_AGENT_I18N);
const TOOL_CALL_ID = "call-import-1";
const ORIGINAL_BASE64 = "T1JJR0lOQUw=";
const DRAFT_BASE64 = "RFJBRlQ=";

function englishText(key: string): string {
  const text = AI_AGENT_I18N[key]?.en;
  if (text === undefined) throw new Error(`no English text for ${key}`);
  return text;
}

type ImagesByQuery = Readonly<Record<string, string | "fail">>;

function makeDispatcher(
  turns: readonly AgentTurn[],
  images: ImagesByQuery,
  queriesSeen: string[],
  sentPrompts: string[],
): Dispatcher {
  const imageOf = (base64: string) => ({ agentImages: [{ mimeType: "image/png", data: base64 }] });
  const dispatcher = {
    write: async () => ({ isSuccess: true, data: {} }),
    query: async (type: string) => {
      queriesSeen.push(type);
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
        return { isSuccess: true, data: { enabled: false, streaming: false } };
      }
      if (type === "config:query:values") return { isSuccess: true, data: {} };
      if (type === TemplateImportDraftQueries.findTemplate) {
        return {
          isSuccess: true,
          data: { slug: "invoice", locale: "de", content: "{}", meta: null, variableSchema: {} },
        };
      }
      const base64 = images[type];
      if (base64 === "fail") {
        return { isSuccess: false, error: { code: "boom", message: "boom", httpStatus: 500 } };
      }
      if (base64 !== undefined) return { isSuccess: true, data: imageOf(base64) };
      return { isSuccess: true, data: { rows: [], turns: [] } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore: createStore<DispatcherStatus>("online"),
    stream(_type: string, payload: { readonly prompt?: string }): AsyncIterable<AgentStreamFrame> {
      if (payload.prompt !== undefined) sentPrompts.push(payload.prompt);
      return (async function* () {
        for (const turn of turns) yield turn;
      })();
    },
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only the members above are exercised by AgentProvider/AgentLayer.
  } as unknown as Dispatcher;
  return dispatcher;
}

const IMPORT_TURN: AgentTurn = {
  id: "turn-import-1",
  conversationId: "conv-import-1",
  seq: 1,
  role: "assistant",
  kind: "tool",
  payload: {
    kind: "tool",
    toolCallId: TOOL_CALL_ID,
    toolName: "import_result",
    input: {},
    handlerQn: TemplateImportQueries.importResult,
    ok: true,
    data: {
      attachmentId: "att-1",
      templateId: "tpl-1",
      keptAsFixedText: ["Imprint line", "\u202eImprint line"],
      notReproducible: [],
    },
  },
};

function renderPanel(options: {
  readonly turns: readonly AgentTurn[];
  readonly images: ImagesByQuery;
}) {
  const queriesSeen: string[] = [];
  const sentPrompts: string[] = [];
  const nav: NavApi = {
    route: { screenId: "inbox" },
    navigate: mock(),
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
        <DispatcherProvider
          dispatcher={makeDispatcher(options.turns, options.images, queriesSeen, sentPrompts)}
        >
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
      <AgentLayer />
    </>,
    { wrapper },
  );
  return { queriesSeen, sentPrompts };
}

async function sendFromOpenPanel() {
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  const layer = await screen.findByTestId("ai-agent-layer");
  const field = layer.querySelector<HTMLElement>("#ai-agent-message");
  if (field === null) throw new Error("message field missing");
  fireEvent.change(field, { target: { value: "rebuild" } });
  fireEvent.click(within(layer).getByTestId("ai-agent-send"));
  return layer;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("template import result card", () => {
  test("shows both pages and the lists, and the button sends the apply prompt", async () => {
    const { sentPrompts } = renderPanel({
      turns: [IMPORT_TURN],
      images: {
        [TemplateImportQueries.attachmentPreview]: ORIGINAL_BASE64,
        [TemplateImportDraftQueries.previewPng]: DRAFT_BASE64,
      },
    });
    const layer = await sendFromOpenPanel();

    const card = await within(layer).findByTestId(
      `ai-agent-template-import-result-${TOOL_CALL_ID}`,
    );
    fireEvent.click(within(card).getByTestId("ai-agent-template-import-load-preview"));
    const original = await within(card).findByAltText(
      englishText("ai-agent:ui.templateImportOriginal"),
    );
    const draft = await within(card).findByAltText(englishText("ai-agent:ui.templateImportDraft"));
    expect(original.getAttribute("src")).toBe(`data:image/png;base64,${ORIGINAL_BASE64}`);
    expect(draft.getAttribute("src")).toBe(`data:image/png;base64,${DRAFT_BASE64}`);
    const kept = within(card).getByTestId("ai-agent-template-import-kept");
    expect(within(kept).getAllByRole("listitem")).toHaveLength(1);
    expect(within(card).queryByTestId("ai-agent-template-import-not-reproducible")).toBeNull();

    fireEvent.click(within(card).getByTestId("ai-agent-template-import-apply"));

    expect(sentPrompts.at(-1)).toBe(englishText("ai-agent:ui.templateImportApplyPrompt"));
  });

  test("loads no preview until the button is clicked, then loads both pages", async () => {
    const { queriesSeen } = renderPanel({
      turns: [IMPORT_TURN],
      images: {
        [TemplateImportQueries.attachmentPreview]: ORIGINAL_BASE64,
        [TemplateImportDraftQueries.previewPng]: DRAFT_BASE64,
      },
    });
    const layer = await sendFromOpenPanel();

    const card = await within(layer).findByTestId(
      `ai-agent-template-import-result-${TOOL_CALL_ID}`,
    );
    const previewQueries: readonly string[] = [
      TemplateImportQueries.attachmentPreview,
      TemplateImportDraftQueries.findTemplate,
      TemplateImportDraftQueries.previewPng,
    ];
    const previewCalls = () => queriesSeen.filter((type) => previewQueries.includes(type));
    expect(previewCalls()).toEqual([]);
    expect(within(card).queryByTestId("ai-agent-template-import-original")).toBeNull();

    // Intermediate commits inside the click's act() are only visible as DOM mutations.
    const observer = new MutationObserver(() => {});
    observer.observe(card, { childList: true, subtree: true });
    fireEvent.click(within(card).getByTestId("ai-agent-template-import-load-preview"));
    const addedTexts = observer
      .takeRecords()
      .flatMap((record) => [...record.addedNodes].map((node) => node.textContent ?? ""));
    observer.disconnect();

    const failedText = englishText("ai-agent:ui.templateImportFailed");
    expect(addedTexts.some((text) => text.includes(failedText))).toBe(false);
    expect(within(card).queryByText(failedText)).toBeNull();
    expect(
      within(card).getAllByText(englishText("ai-agent:ui.templateImportLoading")),
    ).toHaveLength(2);

    await within(card).findByAltText(englishText("ai-agent:ui.templateImportOriginal"));
    await within(card).findByAltText(englishText("ai-agent:ui.templateImportDraft"));
    expect(within(card).queryByTestId("ai-agent-template-import-load-preview")).toBeNull();
    expect(new Set(previewCalls())).toEqual(new Set(previewQueries));
  });

  test("a failing preview shows an error in its column only", async () => {
    renderPanel({
      turns: [IMPORT_TURN],
      images: {
        [TemplateImportQueries.attachmentPreview]: ORIGINAL_BASE64,
        [TemplateImportDraftQueries.previewPng]: "fail",
      },
    });
    const layer = await sendFromOpenPanel();

    const card = await within(layer).findByTestId(
      `ai-agent-template-import-result-${TOOL_CALL_ID}`,
    );
    fireEvent.click(within(card).getByTestId("ai-agent-template-import-load-preview"));
    const draftColumn = await within(card).findByTestId("ai-agent-template-import-draft");
    await within(draftColumn).findByText(englishText("ai-agent:ui.templateImportFailed"));
    const originalColumn = within(card).getByTestId("ai-agent-template-import-original");
    await within(originalColumn).findByRole("img");
  });
});

describe("import-template client action", () => {
  test("opens the panel and prefills the composer", async () => {
    renderPanel({ turns: [], images: {} });

    await act(async () => {
      await handleImportTemplateAction({ slug: "invoice", locale: "de", title: "Rechnung" });
    });

    const layer = await screen.findByTestId("ai-agent-layer");
    const field = layer.querySelector<HTMLTextAreaElement>("#ai-agent-message");
    expect(field?.value).toBe(
      englishText("ai-agent:ui.templateImportPrefill")
        .replace("{title}", "Rechnung")
        .replace("{slug}", "invoice")
        .replace("{locale}", "de"),
    );
  });
});
