// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Tool turns of a proposal-effect write render the "plan changed" card; same real provider wiring as agent-layer-compact.test.tsx.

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
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { ATTACHMENT_POLICY_QN } from "../../attachments.ts";
import {
  CAPABILITY_AVAILABILITY_QN,
  PERMISSION_LIST_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import type { AgentStreamFrame, AgentTurn, ToolTurnPayload } from "../../types.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { AgentProvider } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";

const TRANSLATIONS = translationsByLocaleFromKeys(AI_AGENT_I18N);
const ROUTE: NavApi["route"] = { screenId: "inbox" };
const TOOL_CALL_ID = "call-plan-1";

function englishText(key: string): string {
  const text = AI_AGENT_I18N[key]?.en;
  if (text === undefined) throw new Error(`no English text for ${key}`);
  return text;
}

function makeDispatcher(turn: AgentTurn): Dispatcher {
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
        return { isSuccess: true, data: { enabled: false, streaming: false } };
      }
      if (type === "config:query:values") return { isSuccess: true, data: {} };
      return { isSuccess: true, data: { rows: [], turns: [] } };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore: createStore<DispatcherStatus>("online"),
    stream(): AsyncIterable<AgentStreamFrame> {
      return (async function* () {
        yield turn;
      })();
    },
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only the members above are exercised by AgentProvider/AgentLayer.
  } as unknown as Dispatcher;
  return dispatcher;
}

function toolTurn(payload: Omit<ToolTurnPayload, "kind" | "toolCallId" | "input">): AgentTurn {
  return {
    id: "turn-plan-1",
    conversationId: "conv-plan-1",
    seq: 1,
    role: "assistant",
    kind: "tool",
    payload: { kind: "tool", toolCallId: TOOL_CALL_ID, input: {}, ...payload },
  };
}

async function renderTurnInLayer(turn: AgentTurn) {
  const navigate = mock();
  const nav: NavApi = {
    route: ROUTE,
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
        <DispatcherProvider dispatcher={makeDispatcher(turn)}>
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
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  const layer = await screen.findByTestId("ai-agent-layer");
  const field = layer.querySelector<HTMLElement>("#ai-agent-message");
  if (field === null) throw new Error("message field missing");
  fireEvent.change(field, { target: { value: "adjust the plan" } });
  fireEvent.click(within(layer).getByTestId("ai-agent-send"));
  return { layer, navigate };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("proposal-effect tool turn", () => {
  test("renders the plan-changed card with the record label and opens the written record", async () => {
    const { layer, navigate } = await renderTurnInLayer(
      toolTurn({
        toolName: "adjust_plan",
        handlerQn: "plan:write:reply:adjust",
        ok: true,
        effect: "proposal",
        recordLabel: "Reply to Anna Schneider",
        writtenRecords: [{ entity: "reply-draft", id: "draft-1" }],
        data: { id: "other-1" },
      }),
    );

    const card = await within(layer).findByTestId(`ai-agent-plan-changed-${TOOL_CALL_ID}`);

    expect(card.textContent).toContain(englishText("ai-agent:ui.planChanged"));
    expect(card.textContent).toContain("Reply to Anna Schneider");
    expect(within(layer).queryByTestId(`ai-agent-tool-${TOOL_CALL_ID}`)).toBeNull();
    expect(within(card).queryByTestId(`ai-agent-tool-details-${TOOL_CALL_ID}`)).toBeNull();
    const view = within(card).getByTestId(`ai-agent-plan-changed-open-${TOOL_CALL_ID}`);
    expect(view.textContent).toBe(englishText("ai-agent:ui.planChangedView"));
    fireEvent.click(view);
    expect(navigate).toHaveBeenCalledWith({ entity: "reply-draft", id: "draft-1" });
  });

  test("falls back to the handler entity and result id when no written record is named", async () => {
    const { layer, navigate } = await renderTurnInLayer(
      toolTurn({
        toolName: "adjust_plan",
        handlerQn: "plan:write:reply:adjust",
        ok: true,
        effect: "proposal",
        data: { id: "reply-9" },
      }),
    );

    const card = await within(layer).findByTestId(`ai-agent-plan-changed-${TOOL_CALL_ID}`);
    fireEvent.click(within(card).getByTestId(`ai-agent-plan-changed-open-${TOOL_CALL_ID}`));

    expect(navigate).toHaveBeenCalledWith({ entity: "reply", id: "reply-9" });
  });

  test("names and opens the record the write result declares as changed", async () => {
    const { layer, navigate } = await renderTurnInLayer(
      toolTurn({
        toolName: "adjust_plan",
        handlerQn: "plan:write:adjust",
        ok: true,
        effect: "proposal",
        recordLabel: "Reply to Anna Schneider",
        data: {
          changedRecord: { entity: "plan-step", id: "step-1", label: "Reply to Anna Schneider" },
        },
      }),
    );

    const card = await within(layer).findByTestId(`ai-agent-plan-changed-${TOOL_CALL_ID}`);
    fireEvent.click(within(card).getByTestId(`ai-agent-plan-changed-open-${TOOL_CALL_ID}`));

    expect(card.textContent).toContain("Reply to Anna Schneider");
    expect(navigate).toHaveBeenCalledWith({ entity: "plan-step", id: "step-1" });
  });

  test("shows the text the model wrote next to the call before the card", async () => {
    const { layer } = await renderTurnInLayer(
      toolTurn({
        toolName: "adjust_plan",
        handlerQn: "plan:write:adjust",
        ok: true,
        effect: "proposal",
        leadText: "I changed the reply in the plan.",
        data: {},
      }),
    );

    const lead = await within(layer).findByTestId(`ai-agent-tool-lead-${TOOL_CALL_ID}`);
    const card = within(layer).getByTestId(`ai-agent-plan-changed-${TOOL_CALL_ID}`);

    expect(lead.textContent).toBe("I changed the reply in the plan.");
    expect(lead.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("hides the view button when the turn names no record", async () => {
    const { layer } = await renderTurnInLayer(
      toolTurn({
        toolName: "adjust_plan",
        handlerQn: "plan:write:adjust",
        ok: true,
        effect: "proposal",
        data: {},
      }),
    );

    const card = await within(layer).findByTestId(`ai-agent-plan-changed-${TOOL_CALL_ID}`);

    expect(within(card).queryByTestId(`ai-agent-plan-changed-open-${TOOL_CALL_ID}`)).toBeNull();
  });

  test("a failed proposal write keeps the normal failure row", async () => {
    const { layer } = await renderTurnInLayer(
      toolTurn({
        toolName: "adjust_plan",
        handlerQn: "plan:write:reply:adjust",
        ok: false,
        effect: "proposal",
        error: "step is gone",
      }),
    );

    const row = await within(layer).findByTestId(`ai-agent-tool-${TOOL_CALL_ID}`);

    expect(row.textContent).toContain("step is gone");
    expect(within(layer).queryByTestId(`ai-agent-plan-changed-${TOOL_CALL_ID}`)).toBeNull();
  });
});

describe("a closing answer that ends in record references", () => {
  test("shows a paragraph of nothing but record links as chips", async () => {
    const { layer } = await renderTurnInLayer({
      id: "turn-text-1",
      conversationId: "conv-plan-1",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: {
        kind: "text",
        text: "Both are on the lease.\n\n[Ticket 02/2026](record:ticket/t-1) [Lease Unit 3](record:lease/l-1)",
      },
    });

    const chips = await within(layer).findByTestId("ai-agent-record-chips");

    expect(chips.textContent).toBe("Ticket 02/2026Lease Unit 3");
  });
});
