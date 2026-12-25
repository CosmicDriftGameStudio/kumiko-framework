// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { AgentRisk } from "@cosmicdrift/kumiko-framework/engine";
import { translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { APPROVE_ALWAYS_QN, APPROVE_QN, REJECT_QN } from "../../constants.ts";
import type { AgentReason, AgentTurn, ProposedToolCall } from "../../types.ts";
import { AGENT_REASONS } from "../../types.ts";
import { CONVERSATION_ID_STORAGE_KEY, useAgentState } from "../agent-provider.tsx";
import { OPEN_STORAGE_KEY } from "../window-mode.ts";
import {
  approveAndSettle,
  englishText,
  FEATURES_WITH_EDIT,
  findChecklist,
  makeDispatcher,
  openDrawerAndSend,
  renderAgentTree,
  resetBrowserStorage,
  StartNewConversation,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — proposal approve-always gating", () => {
  const LOW_RISK_CALL: ProposedToolCall = {
    toolCallId: "call-low-risk",
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk: "low",
    input: { id: "REC-1" },
    label: "Invoice REC-1",
  };
  const LOW_RISK_TURN: AgentTurn = {
    id: "turn-proposal-low",
    conversationId: "conv-low-risk",
    seq: 1,
    role: "assistant",
    kind: "proposal",
    payload: { kind: "proposal", calls: [LOW_RISK_CALL] },
  };

  test("without the ai-agent-edit feature: approve-always is absent; approve dispatches write:approve and replaces the actions with a done state", async () => {
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[LOW_RISK_TURN]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close this invoice");
    const approveBtn = await within(layer).findByTestId(
      `ai-agent-plan-approve-${LOW_RISK_TURN.id}`,
    );
    expect(
      within(layer).queryByTestId(`ai-agent-plan-approve-always-${LOW_RISK_TURN.id}`),
    ).toBeNull();

    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    expect(writeCalls[0]?.type).toBe(APPROVE_QN);
    expect(writeCalls[0]?.payload).toEqual({
      conversationId: LOW_RISK_TURN.conversationId,
      proposalTurnId: LOW_RISK_TURN.id,
    });

    await waitFor(() => {
      expect(within(layer).queryByTestId(`ai-agent-plan-approve-${LOW_RISK_TURN.id}`)).toBeNull();
    });
    expect(
      within(layer).getByTestId(`ai-agent-checklist-step-${LOW_RISK_CALL.toolCallId}`).textContent,
    ).toContain("Executed");
  });

  test("with the ai-agent-edit feature + low risk: approve-always dispatches write:approve-always", async () => {
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[LOW_RISK_TURN]] });
    renderAgentTree(dispatcher, FEATURES_WITH_EDIT);

    const layer = await openDrawerAndSend("close this invoice");
    const alwaysBtn = await within(layer).findByTestId(
      `ai-agent-plan-approve-always-${LOW_RISK_TURN.id}`,
    );
    fireEvent.click(alwaysBtn);

    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    expect(writeCalls[0]?.type).toBe(APPROVE_ALWAYS_QN);
    expect(writeCalls[0]?.payload).toEqual({
      conversationId: LOW_RISK_TURN.conversationId,
      proposalTurnId: LOW_RISK_TURN.id,
    });
  });

  test("a typed change request locks approve and approve-always until it is sent or cleared", async () => {
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[LOW_RISK_TURN]] });
    renderAgentTree(dispatcher, FEATURES_WITH_EDIT);
    const turnId = LOW_RISK_TURN.id;

    const layer = await openDrawerAndSend("close this invoice");
    const approve = await within(layer).findByTestId(`ai-agent-plan-approve-${turnId}`);
    const always = within(layer).getByTestId(`ai-agent-plan-approve-always-${turnId}`);
    fireEvent.click(within(layer).getByTestId(`ai-agent-plan-change-${turnId}`));
    const changeInput = layer.querySelector(`#ai-agent-plan-change-${turnId}`);
    if (changeInput === null) throw new Error("test fixture: change input missing");

    fireEvent.change(changeInput, { target: { value: "only the March invoice" } });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect((always as HTMLButtonElement).disabled).toBe(true);
    expect(layer.textContent).toContain(englishText("ai-agent:ui.planChangeSendFirst"));
    fireEvent.click(approve);
    fireEvent.click(always);
    expect(writeCalls).toHaveLength(0);

    fireEvent.change(changeInput, { target: { value: "  " } });
    expect((approve as HTMLButtonElement).disabled).toBe(false);
    expect((always as HTMLButtonElement).disabled).toBe(false);
  });

  test("high risk never offers approve-always, even with the ai-agent-edit feature enabled — the client must not offer what the server would reject", async () => {
    const highRiskCall: ProposedToolCall = {
      ...LOW_RISK_CALL,
      toolCallId: "call-high-risk",
      risk: "high",
    };
    const highRiskTurn: AgentTurn = {
      ...LOW_RISK_TURN,
      id: "turn-proposal-high",
      payload: { kind: "proposal", calls: [highRiskCall] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[highRiskTurn]] });
    renderAgentTree(dispatcher, FEATURES_WITH_EDIT);

    const layer = await openDrawerAndSend("close this invoice");
    await within(layer).findByTestId(`ai-agent-plan-approve-${highRiskTurn.id}`);
    expect(
      within(layer).queryByTestId(`ai-agent-plan-approve-always-${highRiskTurn.id}`),
    ).toBeNull();
  });
});

function OpenOtherConversation({ id }: { readonly id: string }) {
  const { openConversation } = useAgentState();
  return (
    <button
      type="button"
      data-testid="open-other-conversation"
      onClick={() => openConversation(id)}
    />
  );
}

describe("AgentLayer — approve resolving after a conversation switch", () => {
  test("does not restart the run of the left conversation nor bring its turns back", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-switch",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-1" },
      label: "Invoice REC-1",
    };
    const turn: AgentTurn = {
      id: "turn-proposal-switch",
      conversationId: "conv-switch",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    let releaseWrite: () => void = () => {};
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const { dispatcher, streamCalls, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeGate,
    });
    renderAgentTree(dispatcher, [], { extra: <StartNewConversation /> });

    const layer = await openDrawerAndSend("close this invoice");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`));
    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    fireEvent.click(screen.getByTestId("start-new-conversation"));
    await act(async () => {
      releaseWrite();
      await writeGate;
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(streamCalls).toHaveLength(1);
    expect(within(layer).queryByTestId(`ai-agent-checklist-${turn.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-plan-${turn.id}`)).toBeNull();
  });

  test("opening another conversation meanwhile keeps its loaded turns and starts no run", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-open-switch",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-2" },
      label: "Invoice REC-2",
    };
    const turn: AgentTurn = {
      id: "turn-proposal-open-switch",
      conversationId: "conv-open-switch",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const otherTurn: AgentTurn = {
      id: "turn-other-1",
      conversationId: "conv-other",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Answer from the other conversation" },
    };
    let releaseWrite: () => void = () => {};
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const { dispatcher, streamCalls, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeGate,
      conversationTurns: [otherTurn],
    });
    renderAgentTree(dispatcher, [], { extra: <OpenOtherConversation id="conv-other" /> });

    const layer = await openDrawerAndSend("close this invoice");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`));
    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    fireEvent.click(screen.getByTestId("open-other-conversation"));
    await within(layer).findByText("Answer from the other conversation");
    await act(async () => {
      releaseWrite();
      await writeGate;
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(streamCalls).toHaveLength(1);
    within(layer).getByText("Answer from the other conversation");
    expect(within(layer).queryByTestId(`ai-agent-plan-${turn.id}`)).toBeNull();
  });
});

// The decision has to outlive the card: on a phone the docked drawer unmounts the transcript on
// minimize, and crossing the breakpoint swaps the floating window for the drawer.
describe("AgentLayer — a decided proposal stays decided across a remount", () => {
  const CALL: ProposedToolCall = {
    toolCallId: "call-remount",
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk: "low",
    input: { id: "REC-1" },
    label: "Rechnung Müller",
  };
  const TURN: AgentTurn = {
    id: "turn-remount",
    conversationId: "conv-remount",
    seq: 1,
    role: "assistant",
    kind: "proposal",
    payload: { kind: "proposal", calls: [CALL] },
  };

  const viewportListeners = new Set<() => void>();
  let narrowViewport = false;
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    narrowViewport = false;
    window.matchMedia = ((query: string) => ({
      matches: narrowViewport,
      media: query,
      addEventListener: (_type: string, listener: () => void) => viewportListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        viewportListeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    viewportListeners.clear();
  });

  function crossBreakpoint(narrow: boolean): void {
    act(() => {
      narrowViewport = narrow;
      for (const listener of viewportListeners) listener();
    });
  }

  async function minimizeAndReopen(layer: HTMLElement): Promise<HTMLElement> {
    fireEvent.click(within(layer).getByTestId("ai-agent-minimize"));
    fireEvent.click(await screen.findByTestId("ai-agent-bubble"));
    return screen.findByTestId("ai-agent-layer");
  }

  test("approved on a phone, minimized and reopened: the checklist shows the executed step, no approve button", async () => {
    narrowViewport = true;
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close this invoice");
    expect(layer.getAttribute("data-slot")).toBe("sheet-content");
    await approveAndSettle(layer, TURN.id, writeCalls);

    const reopened = await minimizeAndReopen(layer);

    const checklist = await findChecklist(reopened, TURN.id);
    expect(checklist.textContent).toContain("Executed");
    expect(within(reopened).queryByTestId(`ai-agent-plan-approve-${TURN.id}`)).toBeNull();
    expect(writeCalls.filter((call) => call.type === APPROVE_QN)).toHaveLength(1);
  });

  test("approved in the floating window, then the viewport narrows to the drawer: still executed, no approve button", async () => {
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close this invoice");
    expect(layer.getAttribute("data-slot")).toBeNull();
    await approveAndSettle(layer, TURN.id, writeCalls);

    crossBreakpoint(true);

    const drawer = await screen.findByTestId("ai-agent-layer");
    expect(drawer.getAttribute("data-slot")).toBe("sheet-content");
    const checklist = await findChecklist(drawer, TURN.id);
    expect(checklist.textContent).toContain("Executed");
    expect(within(drawer).queryByTestId(`ai-agent-plan-approve-${TURN.id}`)).toBeNull();
  });

  test("minimized on a phone while the approve still runs, then reopened: running rows and no buttons until the write lands", async () => {
    narrowViewport = true;
    let releaseWrite: () => void = () => undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[TURN]], writeGate });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close this invoice");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${TURN.id}`));
    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });

    const reopened = await minimizeAndReopen(layer);

    const running = await findChecklist(reopened, TURN.id);
    expect(
      within(running)
        .getByTestId(`ai-agent-checklist-step-${CALL.toolCallId}`)
        .getAttribute("data-outcome"),
    ).toBe("running");
    expect(within(reopened).queryByTestId(`ai-agent-plan-approve-${TURN.id}`)).toBeNull();
    expect(within(reopened).queryByTestId(`ai-agent-plan-${TURN.id}`)).toBeNull();

    releaseWrite();

    await waitFor(() => {
      expect(
        within(reopened)
          .getByTestId(`ai-agent-checklist-step-${CALL.toolCallId}`)
          .getAttribute("data-outcome"),
      ).toBe("approved");
    });
    expect(writeCalls.filter((call) => call.type === APPROVE_QN)).toHaveLength(1);
  });

  test("approve refused after a remount: the new card shows the error next to its buttons", async () => {
    narrowViewport = true;
    let releaseWrite: () => void = () => undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const failureMessage = "Proposal already resolved by someone else.";
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[TURN]],
      writeGate,
      writeResult: {
        isSuccess: false,
        error: {
          code: "conflict",
          httpStatus: 409,
          i18nKey: "errors.proposal_conflict_test_only",
          message: failureMessage,
        },
      },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close this invoice");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${TURN.id}`));
    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    const reopened = await minimizeAndReopen(layer);

    releaseWrite();

    const errorEl = await within(reopened).findByTestId(`ai-agent-proposal-error-${TURN.id}`);
    expect(errorEl.textContent).toBe(failureMessage);
    within(reopened).getByTestId(`ai-agent-plan-approve-${TURN.id}`);
    within(reopened).getByTestId(`ai-agent-plan-cancel-${TURN.id}`);
  });

  test("cancelled on a phone, minimized and reopened: the declined line stays, no plan card", async () => {
    narrowViewport = true;
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close this invoice");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-cancel-${TURN.id}`));
    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    await within(layer).findByTestId(`ai-agent-proposal-declined-${TURN.id}`);

    const reopened = await minimizeAndReopen(layer);

    await within(reopened).findByTestId(`ai-agent-proposal-declined-${TURN.id}`);
    expect(within(reopened).queryByTestId(`ai-agent-plan-${TURN.id}`)).toBeNull();
  });
});

describe("AgentLayer — failed steps", () => {
  const LOCKED_KEY = "agenttest:errors.locked";
  const extraTranslations = translationsByLocaleFromKeys({
    [LOCKED_KEY]: { de: "Gesperrt für {name}", en: "Locked for {name}" },
  });

  test("a failed step is named by the app's title of its call", async () => {
    const turn: AgentTurn = {
      id: "turn-final-failed-titled",
      conversationId: "conv-failed-titled",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: {
        kind: "text",
        text: "Done with the rest.",
        failedSteps: [
          {
            handlerQn: "agenttest:write:plan-visit",
            title: "Create the vehicle only",
            toolCallId: "call-failed-titled",
            error: "boom",
          },
        ],
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const step = await within(layer).findByTestId("ai-agent-failed-step-call-failed-titled");
    expect(step.textContent?.startsWith("Create the vehicle only: ")).toBe(true);
  });

  test("the closing text lists a failed step with its translated reason and hides the raw message", async () => {
    const turn: AgentTurn = {
      id: "turn-final-failed",
      conversationId: "conv-failed",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: {
        kind: "text",
        text: "Done with the rest.",
        failedSteps: [
          {
            handlerQn: "agenttest:write:plan-visit",
            toolCallId: "call-failed-1",
            error: "agenttest_error: raw framework text",
            errorI18nKey: LOCKED_KEY,
            errorParams: { name: "Ann" },
          },
        ],
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, [], { extraTranslations });

    const layer = await openDrawerAndSend("go");
    const block = await within(layer).findByTestId("ai-agent-failed-steps");
    expect(block.textContent).toContain(englishText("ai-agent:ui.failedStepsHeading"));
    const step = within(block).getByTestId("ai-agent-failed-step-call-failed-1");
    expect(step.textContent).toContain("Locked for Ann");
    expect(step.textContent).not.toContain("raw framework text");
  });

  test("a framework default message without a translation shows no second generic line next to the failed badge", async () => {
    const turn: AgentTurn = {
      id: "turn-tool-raw",
      conversationId: "conv-failed",
      seq: 1,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: "call-raw",
        toolName: "closeInvoice",
        input: {},
        ok: false,
        error: "write_failed: boom in table x",
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const card = await within(layer).findByTestId("ai-agent-tool-call-raw");
    expect(card.textContent).not.toContain("boom in table x");
    expect(card.textContent).not.toContain(englishText(AGENT_REASONS.toolFailed));
  });

  test("a handler's own readable message is kept", async () => {
    const turn: AgentTurn = {
      id: "turn-tool-own",
      conversationId: "conv-failed",
      seq: 1,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: "call-own",
        toolName: "closeInvoice",
        input: {},
        ok: false,
        error: "The invoice is already closed",
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const card = await within(layer).findByTestId("ai-agent-tool-call-own");
    expect(card.textContent).toContain("The invoice is already closed");
  });
});

describe("AgentLayer — approve failure", () => {
  test("a failed write shows the proposal error and keeps the card actionable instead of a false done state", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-fails",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-9" },
      label: "Invoice REC-9",
    };
    const turn: AgentTurn = {
      id: "turn-proposal-fails",
      conversationId: "conv-fails",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const failureMessage = "Proposal already resolved by someone else.";
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeResult: {
        isSuccess: false,
        error: {
          code: "conflict",
          httpStatus: 409,
          i18nKey: "errors.proposal_conflict_test_only",
          message: failureMessage,
        },
      },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const approveBtn = await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    const errorEl = await within(layer).findByTestId(`ai-agent-proposal-error-${turn.id}`);
    expect(errorEl.textContent).toBe(failureMessage);

    within(layer).getByTestId(`ai-agent-plan-approve-${turn.id}`);
    within(layer).getByTestId(`ai-agent-plan-cancel-${turn.id}`);
    expect(within(layer).queryByTestId(`ai-agent-checklist-${turn.id}`)).toBeNull();
  });
});

describe("AgentLayer — proposal error line is sanitized", () => {
  test("a hostile approve-error message loses its control characters before it renders next to the approve button", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-hostile-error",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-9" },
      label: "Invoice REC-9",
    };
    const turn: AgentTurn = {
      id: "turn-hostile-error",
      conversationId: "conv-hostile-error",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const { dispatcher } = makeDispatcher({
      streamScripts: [[turn]],
      writeResult: {
        isSuccess: false,
        error: {
          code: "validation",
          httpStatus: 422,
          i18nKey: "errors.not_translated_test_only",
          message: "Invalid note\n\u202e ✔ Bereits genehmigt",
        },
      },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`));

    const errorEl = await within(layer).findByTestId(`ai-agent-proposal-error-${turn.id}`);
    expect(errorEl.textContent).not.toContain("\n");
    expect(errorEl.textContent).not.toContain("\u202e");
    expect(errorEl.textContent).toContain("Bereits genehmigt");
  });
});

// A per-call dispatch failure inside an approved proposal used to
// still flip the card to the green "Executed" state, because the client
// only ever read `isSuccess` (dispatch ran) instead of each call's own
// `ok` (the write it triggered actually succeeded).
describe("AgentLayer — proposal write failure", () => {
  test("a call the server reports ok:false shows Failed instead of Executed, and offers no record link", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-547-fail",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-547" },
      label: "Invoice REC-547",
    };
    const turn: AgentTurn = {
      id: "turn-547-fail",
      conversationId: "conv-547-fail",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeResult: {
        isSuccess: true,
        data: { results: [{ toolCallId: call.toolCallId, ok: false }] },
      },
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close this invoice");
    const checklist = await approveAndSettle(layer, turn.id, writeCalls);
    const card = within(checklist).getByTestId(`ai-agent-checklist-step-${call.toolCallId}`);
    expect(card.getAttribute("data-outcome")).toBe("failed");
    expect(card.textContent).toContain("Failed");
    expect(card.textContent).not.toContain("Executed");
    expect(within(card).queryByTestId(`ai-agent-proposal-open-${call.toolCallId}`)).toBeNull();
  });

  test("two calls in one proposal turn: the failing call's checklist row shows Failed while the other stays Executed", async () => {
    const callOk: ProposedToolCall = {
      toolCallId: "call-547-multi-1",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-1" },
      label: "Invoice REC-1",
    };
    const callFail: ProposedToolCall = {
      toolCallId: "call-547-multi-2",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-2" },
      label: "Invoice REC-2",
    };
    const turn: AgentTurn = {
      id: "turn-547-multi",
      conversationId: "conv-547-multi",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [callOk, callFail] },
    };
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeResult: {
        isSuccess: true,
        data: {
          results: [
            { toolCallId: callOk.toolCallId, ok: true },
            { toolCallId: callFail.toolCallId, ok: false },
          ],
        },
      },
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close these invoices");
    const checklist = await approveAndSettle(layer, turn.id, writeCalls);

    const okCard = within(checklist).getByTestId(`ai-agent-checklist-step-${callOk.toolCallId}`);
    const failCard = within(checklist).getByTestId(
      `ai-agent-checklist-step-${callFail.toolCallId}`,
    );
    expect(okCard.textContent).toContain("Executed");
    expect(failCard.textContent).toContain("Failed");
  });

  test("a call the batch never reached (dispatch stopped at an earlier failure) shows Not executed, not Failed or Executed", async () => {
    const call1: ProposedToolCall = {
      toolCallId: "call-547-skip-1",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-1" },
      label: "Invoice REC-1",
    };
    const call2: ProposedToolCall = {
      toolCallId: "call-547-skip-2",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-2" },
      label: "Invoice REC-2",
    };
    const call3: ProposedToolCall = {
      toolCallId: "call-547-skip-3",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-3" },
      label: "Invoice REC-3",
    };
    const turn: AgentTurn = {
      id: "turn-547-skip",
      conversationId: "conv-547-skip",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call1, call2, call3] },
    };
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      // The server's dispatch loop breaks at the first failure (call2), so
      // call3 never runs and never lands in `results` at all.
      writeResult: {
        isSuccess: true,
        data: {
          results: [
            { toolCallId: call1.toolCallId, ok: true },
            { toolCallId: call2.toolCallId, ok: false },
          ],
        },
      },
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close these invoices");
    const checklist = await approveAndSettle(layer, turn.id, writeCalls);
    const skippedCard = within(checklist).getByTestId(
      `ai-agent-checklist-step-${call3.toolCallId}`,
    );
    expect(skippedCard.getAttribute("data-outcome")).toBe("skipped");
    expect(skippedCard.textContent).toContain("Not executed");
    expect(skippedCard.textContent).not.toContain("Failed");
    expect(skippedCard.textContent).not.toContain("Executed");
    expect(
      within(skippedCard).queryByTestId(`ai-agent-proposal-open-${call3.toolCallId}`),
    ).toBeNull();
  });

  test("three calls, one approve click resolves ok/failed/skipped on all three checklist rows and removes the approve button", async () => {
    const callOk: ProposedToolCall = {
      toolCallId: "call-547-three-1",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-1" },
      label: "Invoice REC-1",
    };
    const callFail: ProposedToolCall = {
      toolCallId: "call-547-three-2",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-2" },
      label: "Invoice REC-2",
    };
    const callSkipped: ProposedToolCall = {
      toolCallId: "call-547-three-3",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-3" },
      label: "Invoice REC-3",
    };
    const turn: AgentTurn = {
      id: "turn-547-three",
      conversationId: "conv-547-three",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [callOk, callFail, callSkipped] },
    };
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeResult: {
        isSuccess: true,
        data: {
          results: [
            { toolCallId: callOk.toolCallId, ok: true },
            { toolCallId: callFail.toolCallId, ok: false },
          ],
        },
      },
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close these invoices");
    const checklist = await approveAndSettle(layer, turn.id, writeCalls);

    const outcomeOf = (toolCallId: string) =>
      within(checklist).getByTestId(`ai-agent-checklist-step-${toolCallId}`);
    expect(outcomeOf(callOk.toolCallId).textContent).toContain("Executed");
    expect(outcomeOf(callFail.toolCallId).textContent).toContain("Failed");
    expect(outcomeOf(callSkipped.toolCallId).textContent).toContain("Not executed");
    expect(within(layer).queryByTestId(`ai-agent-plan-${turn.id}`)).toBeNull();
  });
});

describe("AgentLayer — proposal batch actions", () => {
  function callOf(id: string, risk: AgentRisk, handlerQn = "billing:write:invoice:close") {
    const call: ProposedToolCall = {
      toolCallId: id,
      toolName: "closeInvoice",
      handlerQn,
      risk,
      input: { id: "REC-1" },
      label: "Invoice REC-1",
    };
    return call;
  }
  function turnOf(id: string, calls: readonly ProposedToolCall[]): AgentTurn {
    return {
      id,
      conversationId: `conv-${id}`,
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls },
    };
  }

  test("one cancel click on a multi-call proposal discards every step and removes all actions", async () => {
    const calls = [callOf("rej-1", "low"), callOf("rej-2", "low"), callOf("rej-3", "low")];
    const turn = turnOf("turn-reject-batch", calls);
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close these");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-cancel-${turn.id}`));

    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    expect(writeCalls[0]?.type).toBe(REJECT_QN);
    const declined = await within(layer).findByTestId(`ai-agent-proposal-declined-${turn.id}`);
    expect(declined.textContent).toBe(englishText("ai-agent:ui.planCancelled"));
    expect(within(layer).queryByTestId(`ai-agent-plan-${turn.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-checklist-${turn.id}`)).toBeNull();
    for (const call of calls) {
      expect(within(layer).queryByTestId(`ai-agent-plan-step-${call.toolCallId}`)).toBeNull();
    }
  });

  test("a high-risk call in the batch withdraws approve-always from the whole plan, since the server writes a rule for all of them", async () => {
    const calls = [callOf("alw-low", "low"), callOf("alw-high", "high")];
    const turn = turnOf("turn-always-batch", calls);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, FEATURES_WITH_EDIT);

    const layer = await openDrawerAndSend("close these");
    await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);
    expect(within(layer).queryByTestId(`ai-agent-plan-approve-always-${turn.id}`)).toBeNull();
  });

  test("an all-low-risk batch still offers approve-always for the whole plan", async () => {
    const calls = [callOf("all-low-1", "low"), callOf("all-low-2", "low")];
    const turn = turnOf("turn-always-low-batch", calls);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, FEATURES_WITH_EDIT);

    const layer = await openDrawerAndSend("close these");
    await within(layer).findByTestId(`ai-agent-plan-approve-always-${turn.id}`);
    expect(within(layer).getAllByTestId(/^ai-agent-plan-step-/)).toHaveLength(2);
  });

  test("an approved delete proposal does not link to the record it just removed", async () => {
    const call = callOf("del-1", "mid", "billing:write:invoice:delete");
    const turn = turnOf("turn-delete", [call]);
    const navigate = mock();
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, [], { navigate });

    const layer = await openDrawerAndSend("delete the invoice");
    const checklist = await approveAndSettle(layer, turn.id, writeCalls);
    expect(within(checklist).getByTestId("ai-agent-checklist-step-del-1").textContent).toContain(
      "Executed",
    );
    expect(within(layer).queryByTestId("ai-agent-proposal-open-del-1")).toBeNull();
  });
});

describe("AgentLayer — decided proposals restored from history", () => {
  const STORED_ID = "0d6c1a8e-3f7b-4c2d-9a51-6e2b7c4d8f10";
  const CALL: ProposedToolCall = {
    toolCallId: "call-restored",
    toolName: "createContract",
    handlerQn: "billing:write:contract:create",
    risk: "mid",
    input: { name: "Nova Systems" },
    label: "Nova Systems",
  };
  const PROPOSAL_TURN: AgentTurn = {
    id: "turn-restored-proposal",
    conversationId: STORED_ID,
    seq: 2,
    role: "assistant",
    kind: "proposal",
    payload: { kind: "proposal", calls: [CALL] },
  };

  function decisionTurn(reason: AgentReason, seq: number): AgentTurn {
    return {
      id: `turn-restored-${seq}`,
      conversationId: STORED_ID,
      seq,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "stored", reason },
      answersTurnId: PROPOSAL_TURN.id,
    };
  }

  async function restore(
    turns: readonly AgentTurn[],
    expectedCardTestId: string,
  ): Promise<HTMLElement> {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({ conversationTurns: turns });
    renderAgentTree(dispatcher);
    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByTestId(expectedCardTestId);
    return layer;
  }

  test("an approved proposal shows its checklist row and open link, no actions and no claim text", async () => {
    const toolTurn: AgentTurn = {
      id: "turn-restored-4",
      conversationId: STORED_ID,
      seq: 4,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: CALL.toolCallId,
        toolName: CALL.toolName,
        handlerQn: CALL.handlerQn,
        input: CALL.input,
        ok: true,
        data: { id: "contract-9", version: 1 },
      },
      answersTurnId: PROPOSAL_TURN.id,
    };
    const layer = await restore(
      [PROPOSAL_TURN, decisionTurn(AGENT_REASONS.proposalApproved, 3), toolTurn],
      `ai-agent-checklist-${PROPOSAL_TURN.id}`,
    );

    const row = within(layer).getByTestId(`ai-agent-checklist-step-${CALL.toolCallId}`);
    expect(row.getAttribute("data-outcome")).toBe("approved");
    expect(row.textContent).toContain("Executed");
    within(layer).getByTestId(`ai-agent-proposal-open-${CALL.toolCallId}`);
    for (const testId of ["approve", "change", "approve-always", "cancel"]) {
      expect(within(layer).queryByTestId(`ai-agent-plan-${testId}-${PROPOSAL_TURN.id}`)).toBeNull();
    }
    expect(within(layer).queryByText(englishText(AGENT_REASONS.proposalApproved))).toBeNull();
  });

  test("a rejected proposal shows only the declined line, without actions or the rejection text", async () => {
    const layer = await restore(
      [PROPOSAL_TURN, decisionTurn(AGENT_REASONS.proposalRejected, 3)],
      `ai-agent-proposal-declined-${PROPOSAL_TURN.id}`,
    );

    expect(
      within(layer).getByTestId(`ai-agent-proposal-declined-${PROPOSAL_TURN.id}`).textContent,
    ).toBe(englishText("ai-agent:ui.planCancelled"));
    expect(within(layer).queryByTestId(`ai-agent-plan-${PROPOSAL_TURN.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-checklist-${PROPOSAL_TURN.id}`)).toBeNull();
    expect(within(layer).queryByText(englishText(AGENT_REASONS.proposalRejected))).toBeNull();
  });

  test("an open proposal from history still offers its actions", async () => {
    const layer = await restore([PROPOSAL_TURN], `ai-agent-plan-${PROPOSAL_TURN.id}`);

    within(layer).getByTestId(`ai-agent-plan-approve-${PROPOSAL_TURN.id}`);
  });
});
