// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Docked presentation, risk labels and the dark trigger: same real provider/stream wiring as
// agent-layer-compact.test.tsx, with a minimal dispatcher.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  type FeatureSchema,
  type NavApi,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { APPROVE_QN } from "../../constants.ts";
import type { AvailableSlashCommand } from "../../slash-command-types.ts";
import type { AgentTurn, ProposedToolCall } from "../../types.ts";
import type { AgentLayerProps } from "../agent-layer.tsx";
import type { AgentTriggerAppearance } from "../agent-trigger.tsx";
import { useAgentContextFocus } from "../use-agent-context.ts";
import { WINDOW_MODE_STORAGE_KEY } from "../window-mode.ts";
import {
  makeDispatcher as baseDispatcher,
  englishText,
  expectMoreAction,
  FEATURES_WITH_EDIT,
  installVoiceStubs,
  removeVoiceStubs,
  renderAgentTree,
  resetBrowserStorage,
} from "./agent-layer-harness.tsx";

const SCREEN_TRANSLATIONS = translationsByLocaleFromKeys({
  "screen:inbox.title": { de: "Posteingang", en: "Inbox" },
});
const ROUTE: NavApi["route"] = { screenId: "inbox" };

const SLASH_COMMANDS: readonly AvailableSlashCommand[] = [
  {
    id: "handover",
    label: "handover plan",
    description: "Appointment, invitation, protocol",
    target: { kind: "open_form", screenId: "visits:screen:handover-form" },
  },
  {
    id: "plan-visit",
    label: "plan visit",
    description: "Compose with an argument",
    target: { kind: "compose" },
  },
];

function makeDispatcher(streamFrames: readonly AgentTurn[] = [], transcribeEnabled = false) {
  return baseDispatcher({
    streamScripts: [streamFrames],
    transcribeEnabled,
    slashCommands: SLASH_COMMANDS,
  });
}

function UnitFocus() {
  useAgentContextFocus({
    entityName: "unit",
    recordId: "unit-1",
    label: "WE-02",
    suggestions: [{ label: "Plan the handover", prompt: "Plan the handover for WE-02" }],
  });
  return null;
}

function renderLayer(
  dispatcher: Dispatcher,
  layerProps: AgentLayerProps,
  appearance?: AgentTriggerAppearance,
  withFocus = false,
  features: readonly FeatureSchema[] = [],
) {
  return renderAgentTree(dispatcher, features, {
    route: ROUTE,
    extraTranslations: SCREEN_TRANSLATIONS,
    layerProps,
    ...(appearance !== undefined && { appearance }),
    extra: withFocus ? <UnitFocus /> : null,
  });
}

function narrowViewportDuring(run: () => Promise<void>): () => Promise<void> {
  return async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      // @cast-boundary test-stub — useIsNarrowViewport reads only these members.
    })) as unknown as typeof window.matchMedia;
    try {
      await run();
    } finally {
      window.matchMedia = original;
    }
  };
}

async function openLayer(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  return screen.findByTestId("ai-agent-layer");
}

function messageField(layer: HTMLElement): HTMLTextAreaElement {
  const field = layer.querySelector<HTMLTextAreaElement>("#ai-agent-message");
  if (field === null) throw new Error("message field missing");
  return field;
}

const LOW_CALL: ProposedToolCall = {
  toolCallId: "call-low",
  toolName: "createVisit",
  handlerQn: "visits:write:visit:create",
  risk: "low",
  input: {},
  label: "Handover",
  title: "Create appointment",
};
const MID_CALL: ProposedToolCall = {
  toolCallId: "call-mid",
  toolName: "sendInvitation",
  handlerQn: "visits:write:invitation:create",
  risk: "mid",
  input: {},
  label: "Invitation",
  title: "Send invitation",
};
const PLAN_TURN: AgentTurn = {
  id: "turn-plan",
  conversationId: "conv-plan",
  seq: 1,
  role: "assistant",
  kind: "proposal",
  payload: { kind: "proposal", calls: [LOW_CALL, MID_CALL], alwaysApprovable: true },
};

async function sendHello(layer: HTMLElement) {
  fireEvent.change(messageField(layer), { target: { value: "plan the handover" } });
  fireEvent.keyDown(messageField(layer), { key: "Enter" });
}

beforeEach(resetBrowserStorage);

describe("AgentLayer presentation docked", () => {
  test("is a fixed 420px panel under the app header with the header buttons and no drag handle", async () => {
    renderLayer(makeDispatcher().dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    expect(layer.className.split(" ")).toEqual(
      expect.arrayContaining([
        "fixed",
        "top-[var(--app-header-height,58px)]",
        "bottom-0",
        "right-0",
        "w-[var(--agent-panel-width)]",
      ]),
    );
    expect(document.documentElement.style.getPropertyValue("--agent-panel-width")).toBe("420px");
    expect(layer.querySelector("[data-drag-handle]")).toBeNull();
    expect(within(layer).getByTestId("ai-agent-panel-title").textContent).toBe("Assistant");
    within(layer).getByTestId("ai-agent-more");
    within(layer).getByTestId("ai-agent-close");
    expect(within(layer).getByTestId("ai-agent-new-conversation").textContent).toBe(
      "New conversation",
    );
    await expectMoreAction(layer, "ai-agent-settings-toggle");
  });

  test("publishes the panel width for the shell while it is open and removes it on close", async () => {
    const widthVariable = () =>
      document.documentElement.style.getPropertyValue("--agent-panel-width");
    renderLayer(makeDispatcher().dispatcher, { presentation: "docked" });
    const layer = await openLayer();
    expect(widthVariable()).toBe("420px");

    fireEvent.click(within(layer).getByTestId("ai-agent-close"));
    await waitFor(() => expect(widthVariable()).toBe(""));
  });

  test("the close button closes the panel", async () => {
    renderLayer(makeDispatcher().dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    fireEvent.click(within(layer).getByTestId("ai-agent-close"));

    await waitFor(() => expect(screen.queryByTestId("ai-agent-layer")).toBeNull());
  });

  test(
    "on a phone it keeps the docked menu and close, without minimize or the floating mode",
    narrowViewportDuring(async () => {
      renderLayer(makeDispatcher().dispatcher, { presentation: "docked" });
      const layer = await openLayer();

      within(layer).getByTestId("ai-agent-close");
      expect(within(layer).queryByTestId("ai-agent-minimize")).toBeNull();
      expect(within(layer).queryByTestId("ai-agent-settings-toggle")).toBeNull();
      within(layer).getByTestId("ai-agent-more");
    }),
  );

  test(
    "on a phone a floating mode stored earlier does not bring the window controls back",
    narrowViewportDuring(async () => {
      window.localStorage.setItem(
        WINDOW_MODE_STORAGE_KEY,
        JSON.stringify({ openMode: "floating" }),
      );
      renderLayer(makeDispatcher().dispatcher, { presentation: "docked" });
      const layer = await openLayer();

      expect(within(layer).queryByTestId("ai-agent-minimize")).toBeNull();
      within(layer).getByTestId("ai-agent-more");
    }),
  );

  test(
    "on a phone a defaultMode of floating does not bring the window controls back",
    narrowViewportDuring(async () => {
      renderLayer(makeDispatcher().dispatcher, { presentation: "docked", defaultMode: "floating" });
      const layer = await openLayer();

      expect(within(layer).queryByTestId("ai-agent-minimize")).toBeNull();
      within(layer).getByTestId("ai-agent-more");
    }),
  );

  test(
    "a phone without the docked presentation keeps the window controls",
    narrowViewportDuring(async () => {
      renderLayer(makeDispatcher().dispatcher, {});
      const layer = await openLayer();

      within(layer).getByTestId("ai-agent-minimize");
    }),
  );

  test("the context chip reads 'Looking at ...', toggles the context and the suggestions send their prompt", async () => {
    const { dispatcher, streamCalls } = makeDispatcher();
    renderLayer(dispatcher, { presentation: "docked" }, undefined, true);
    const layer = await openLayer();

    const chip = within(layer).getByTestId("ai-agent-context-badge");
    expect(chip.textContent).toBe("WE-02");
    expect(chip.parentElement?.textContent).toBe("The assistant seesWE-02");
    expect(chip.className).toContain("max-sm:text-xs");
    expect(chip.querySelector(".truncate")).toBeTruthy();
    fireEvent.click(chip);
    expect(chip.textContent).toBe(englishText("ai-agent:ui.contextOff"));
    fireEvent.click(chip);

    const suggestion = within(layer).getByTestId("ai-agent-suggestion-0");
    expect(suggestion.textContent).toBe("Plan the handover");
    fireEvent.click(suggestion);
    await waitFor(() => expect(streamCalls).toHaveLength(1));
  });

  test("the suggestion chips are disabled while an answer streams", async () => {
    const { dispatcher } = baseDispatcher({
      streamScripts: [[]],
      streamGate: new Promise<void>(() => {}),
    });
    renderLayer(dispatcher, { presentation: "docked" }, undefined, true);
    const layer = await openLayer();

    await sendHello(layer);
    await within(layer).findByTestId("ai-agent-abort");

    const chip = within(layer).getByTestId("ai-agent-suggestion-0") as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
  });

  test("the composer is a multi-line field with its own placeholder and no key hint; Enter sends, Escape closes the panel", async () => {
    const { dispatcher, streamCalls } = makeDispatcher();
    renderLayer(dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    const field = messageField(layer);
    expect(field.getAttribute("rows")).toBe("1");
    expect(field.placeholder).toBe(englishText("ai-agent:ui.inputPlaceholderDocked"));
    expect(layer.textContent).not.toContain(englishText("ai-agent:ui.composerHint"));
    expect(within(layer).queryByTestId("ai-agent-read-only-toggle")).toBeNull();
    expect(layer.querySelector("#ai-agent-read-only")).toBeNull();

    await sendHello(layer);
    await waitFor(() => expect(streamCalls).toHaveLength(1));

    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("ai-agent-layer")).toBeNull());
  });

  test("the microphone sits in the composer once voice is available", async () => {
    installVoiceStubs();
    try {
      renderLayer(makeDispatcher([], true).dispatcher, { presentation: "docked" });
      const layer = await openLayer();

      await waitFor(() => within(layer).getByTestId("ai-agent-voice"));
    } finally {
      removeVoiceStubs();
    }
  });

  test("Shift+Enter does not send", async () => {
    const { dispatcher, streamCalls } = makeDispatcher();
    renderLayer(dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    fireEvent.change(messageField(layer), { target: { value: "line one" } });
    fireEvent.keyDown(messageField(layer), { key: "Enter", shiftKey: true });

    expect(streamCalls).toHaveLength(0);
  });

  test("the send button is always visible and sends the typed message", async () => {
    const { dispatcher, streamCalls } = makeDispatcher();
    renderLayer(dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    const send = within(layer).getByTestId("ai-agent-send");
    expect(send.textContent).toBe("Send");
    expect(send.closest(".hidden")).toBeNull();
    fireEvent.change(messageField(layer), { target: { value: "plan the handover" } });
    fireEvent.click(send);
    await waitFor(() => expect(streamCalls).toHaveLength(1));
  });

  test("the input turns monospace after a slash", async () => {
    renderLayer(makeDispatcher().dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    const inputWrapper = messageField(layer).closest("div.min-w-0");
    expect(inputWrapper?.className).not.toContain("[&_textarea]:font-mono");
    fireEvent.change(messageField(layer), { target: { value: "/" } });
    expect(messageField(layer).closest("div.min-w-0")?.className).toContain(
      "[&_textarea]:font-mono",
    );
  });

  test("the slash menu shows the command as code on the left and its text on the right", async () => {
    renderLayer(makeDispatcher().dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    fireEvent.change(messageField(layer), { target: { value: "/" } });

    const entry = await within(layer).findByTestId("ai-agent-slash-command-handover");
    expect(entry.querySelector("code")?.textContent).toBe("/handover plan");
    expect(entry.textContent).toContain("Appointment, invitation, protocol");
    expect(entry.className).toContain("bg-primary/10");
  });

  test("a plan renders as plan card with a bulk approve button that approves unchanged, please-check level without a model confidence", async () => {
    const { dispatcher, writeCalls } = makeDispatcher([PLAN_TURN]);
    renderLayer(dispatcher, { presentation: "docked" });
    const layer = await openLayer();
    await sendHello(layer);

    const approve = await within(layer).findByTestId(`ai-agent-plan-approve-${PLAN_TURN.id}`);
    expect(approve.textContent).toBe("Approve 2 steps");
    expect(within(layer).getByTestId(`ai-agent-plan-${PLAN_TURN.id}`).textContent).toContain(
      englishText("ai-agent:ui.planBulkNote"),
    );
    expect(within(layer).getByTestId("ai-agent-plan-step-call-low").textContent).toContain(
      "Create appointment",
    );
    within(layer).getByTestId(`ai-agent-plan-review-${PLAN_TURN.id}`);

    fireEvent.click(approve);
    await waitFor(() => expect(writeCalls.map((call) => call.type)).toContain(APPROVE_QN));
  });

  const CONFIDENCE_TURN: AgentTurn = {
    ...PLAN_TURN,
    id: "turn-confidence",
    payload: {
      kind: "proposal",
      calls: [
        { ...LOW_CALL, toolCallId: "c-high", confidence: 0.95, unsure: "ignored when sure" },
        { ...LOW_CALL, toolCallId: "c-mid", confidence: 0.8, unsure: "Nachname fehlt" },
        { ...LOW_CALL, toolCallId: "c-low", confidence: 0.3 },
        { ...MID_CALL, toolCallId: "c-none" },
        { ...LOW_CALL, toolCallId: "c-missing", confidence: 0.95, missingRequired: ["lastName"] },
      ],
    },
  };

  function stepOf(layer: HTMLElement, toolCallId: string): HTMLElement {
    return within(layer).getByTestId(`ai-agent-plan-step-${toolCallId}`);
  }
  function levelOf(layer: HTMLElement, toolCallId: string): HTMLElement | null {
    return stepOf(layer, toolCallId).querySelector("[data-confidence-level]");
  }
  function lineOf(layer: HTMLElement, toolCallId: string, line: "missing" | "unsure") {
    return stepOf(layer, toolCallId).querySelector(`[data-confidence-line="${line}"]`);
  }

  function expectConfidenceLevels(layer: HTMLElement) {
    const high = levelOf(layer, "c-high");
    expect(high?.getAttribute("data-confidence-level")).toBe("high");
    expect(high?.textContent).toBe(englishText("ai-agent:ui.confidenceHigh"));
    expect(lineOf(layer, "c-high", "unsure")).toBeNull();

    const mid = levelOf(layer, "c-mid");
    expect(mid?.getAttribute("data-confidence-level")).toBe("mid");
    expect(mid?.textContent).toBe(englishText("ai-agent:ui.confidenceMid"));
    expect(lineOf(layer, "c-mid", "unsure")?.textContent).toBe("Nachname fehlt");

    const low = levelOf(layer, "c-low");
    expect(low?.getAttribute("data-confidence-level")).toBe("low");
    expect(low?.textContent).toBe(englishText("ai-agent:ui.confidenceLow"));
    expect(lineOf(layer, "c-low", "unsure")).toBeNull();

    expect(levelOf(layer, "c-none")?.getAttribute("data-confidence-level")).toBe("mid");
    expect(lineOf(layer, "c-none", "unsure")).toBeNull();

    expect(levelOf(layer, "c-missing")?.getAttribute("data-confidence-level")).toBe("low");
    expect(lineOf(layer, "c-missing", "missing")?.textContent).toContain("Missing:");
  }

  test("docked: each step shows a recognition level, the unsure line only for mid and low", async () => {
    renderLayer(makeDispatcher([CONFIDENCE_TURN]).dispatcher, { presentation: "docked" });
    const layer = await openLayer();
    await sendHello(layer);
    await within(layer).findByTestId("ai-agent-plan-step-c-high");

    expectConfidenceLevels(layer);
  });

  test("floating: the same levels show without any prop", async () => {
    renderLayer(makeDispatcher([CONFIDENCE_TURN]).dispatcher, {});
    const layer = await openLayer();
    await sendHello(layer);
    await within(layer).findByTestId("ai-agent-plan-step-c-high");

    expectConfidenceLevels(layer);
  });

  test("the default presentation keeps its heading, its steps and its own approve wording", async () => {
    renderLayer(makeDispatcher([PLAN_TURN]).dispatcher, {});
    const layer = await openLayer();
    fireEvent.change(messageField(layer), { target: { value: "plan the handover" } });
    fireEvent.keyDown(messageField(layer), { key: "Enter" });

    const approve = await within(layer).findByTestId(`ai-agent-plan-approve-${PLAN_TURN.id}`);
    expect(approve.textContent).toBe("Approve 2 steps");
    expect(within(layer).queryByTestId(`ai-agent-plan-review-${PLAN_TURN.id}`)).toBeNull();
    within(layer).getByTestId("ai-agent-minimize");
  });

  test("compact wins over docked", async () => {
    renderLayer(makeDispatcher().dispatcher, { presentation: "docked", compact: true });
    const layer = await openLayer();

    expect(within(layer).queryByTestId("ai-agent-context-line")).toBeNull();
    within(layer).getByTestId("ai-agent-minimize");
  });
});

function stepCheck(layer: HTMLElement, callId: string): HTMLElement {
  const check = layer.querySelector<HTMLElement>(`#ai-agent-plan-step-${callId}-check`);
  if (check === null) throw new Error(`no checkbox for ${callId}`);
  return check;
}

function planOf(calls: readonly ProposedToolCall[]): AgentTurn {
  return { ...PLAN_TURN, payload: { kind: "proposal", calls } };
}

async function showPlan(plan: AgentTurn, features: readonly FeatureSchema[] = []) {
  const { dispatcher, writeCalls, streamCalls } = makeDispatcher([plan]);
  renderLayer(dispatcher, { presentation: "docked" }, undefined, false, features);
  const layer = await openLayer();
  await sendHello(layer);
  await within(layer).findByTestId(`ai-agent-plan-${plan.id}`);
  return { layer, writeCalls, streamCalls };
}

function approvals(writeCalls: readonly { readonly type: string; readonly payload: unknown }[]) {
  return writeCalls.filter((call) => call.type === APPROVE_QN).map((call) => call.payload);
}

describe("docked plan card selection", () => {
  test("every step is a real checkbox; deselecting one counts the rest and approves only those", async () => {
    const { layer, writeCalls } = await showPlan(PLAN_TURN);

    const low = stepCheck(layer, "call-low");
    expect(low.getAttribute("role")).toBe("checkbox");
    expect(low.getAttribute("aria-checked")).toBe("true");
    const mid = stepCheck(layer, "call-mid");
    fireEvent.click(mid);
    expect(mid.getAttribute("aria-checked")).toBe("false");

    const approve = within(layer).getByTestId(`ai-agent-plan-approve-${PLAN_TURN.id}`);
    expect(approve.textContent).toBe("Approve 1 step");
    fireEvent.click(approve);
    await waitFor(() => expect(approvals(writeCalls)).toHaveLength(1));
    expect(approvals(writeCalls)[0]).toEqual({
      conversationId: PLAN_TURN.conversationId,
      proposalTurnId: PLAN_TURN.id,
      toolCallIds: ["call-low"],
    });
  });

  test("approving everything sends no selection; with nothing selected the button is disabled", async () => {
    const { layer, writeCalls } = await showPlan(PLAN_TURN);

    fireEvent.click(stepCheck(layer, "call-low"));
    fireEvent.click(stepCheck(layer, "call-mid"));
    const approve = within(layer).getByTestId(`ai-agent-plan-approve-${PLAN_TURN.id}`);
    expect((approve as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(stepCheck(layer, "call-low"));
    fireEvent.click(stepCheck(layer, "call-mid"));
    fireEvent.click(approve);
    await waitFor(() => expect(approvals(writeCalls)).toHaveLength(1));
    expect(approvals(writeCalls)[0]).not.toHaveProperty("toolCallIds");
  });

  test("a plan with a high-risk step has no checkboxes and is approved as a whole", async () => {
    const high: ProposedToolCall = { ...MID_CALL, toolCallId: "call-high", risk: "high" };
    const { layer, writeCalls } = await showPlan(planOf([LOW_CALL, high]));

    expect(layer.querySelector("#ai-agent-plan-step-call-high-check")).toBeNull();
    expect(layer.querySelector("#ai-agent-plan-step-call-low-check")).toBeNull();
    expect(within(layer).getByTestId(`ai-agent-plan-${PLAN_TURN.id}`).textContent).not.toContain(
      englishText("ai-agent:ui.planBulkNote"),
    );
    const approve = within(layer).getByTestId(`ai-agent-plan-approve-${PLAN_TURN.id}`);
    expect(approve.textContent).toBe("Approve 2 steps");

    fireEvent.click(approve);
    await waitFor(() => expect(approvals(writeCalls)).toHaveLength(1));
    expect(approvals(writeCalls)[0]).toEqual({
      conversationId: PLAN_TURN.conversationId,
      proposalTurnId: PLAN_TURN.id,
    });
  });

  test("change, always-approve and cancel only appear while reviewing singly; always-approve needs the full selection", async () => {
    const { layer } = await showPlan(PLAN_TURN, FEATURES_WITH_EDIT);
    const turnId = PLAN_TURN.id;
    const always = `ai-agent-plan-approve-always-${turnId}`;

    expect(within(layer).queryByTestId(`ai-agent-plan-change-${turnId}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-plan-cancel-${turnId}`)).toBeNull();
    expect(within(layer).queryByTestId(always)).toBeNull();

    fireEvent.click(within(layer).getByTestId(`ai-agent-plan-review-${turnId}`));
    within(layer).getByTestId(`ai-agent-plan-change-${turnId}`);
    within(layer).getByTestId(`ai-agent-plan-cancel-${turnId}`);
    within(layer).getByTestId(always);

    fireEvent.click(stepCheck(layer, "call-low"));
    expect(within(layer).queryByTestId(always)).toBeNull();

    fireEvent.click(within(layer).getByTestId(`ai-agent-plan-review-${turnId}`));
    expect(within(layer).queryByTestId(`ai-agent-plan-cancel-${turnId}`)).toBeNull();
  });

  test("a typed change request locks approve until it is sent; closing the review asks before dropping it", async () => {
    const { layer, writeCalls } = await showPlan(PLAN_TURN);
    const turnId = PLAN_TURN.id;
    const approve = within(layer).getByTestId(`ai-agent-plan-approve-${turnId}`);
    const reviewToggle = within(layer).getByTestId(`ai-agent-plan-review-${turnId}`);
    const discardDialogId = `ai-agent-plan-change-discard-${turnId}`;

    fireEvent.click(reviewToggle);
    fireEvent.click(within(layer).getByTestId(`ai-agent-plan-change-${turnId}`));
    const changeInput = layer.querySelector(`#ai-agent-plan-change-${turnId}`);
    if (changeInput === null) throw new Error("test fixture: change input missing");
    fireEvent.change(changeInput, { target: { value: "only the low step" } });

    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect(layer.textContent).toContain(englishText("ai-agent:ui.planChangeSendFirst"));
    fireEvent.click(approve);
    expect(approvals(writeCalls)).toHaveLength(0);

    fireEvent.click(reviewToggle);
    fireEvent.click(screen.getByTestId(`${discardDialogId}-cancel`));
    await waitFor(() => expect(screen.queryByTestId(discardDialogId)).toBeNull());
    expect(layer.querySelector(`#ai-agent-plan-change-${turnId}`)).toHaveProperty(
      "value",
      "only the low step",
    );
    expect((approve as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(reviewToggle);
    fireEvent.click(screen.getByTestId(`${discardDialogId}-confirm`));
    await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
    expect(layer.querySelector(`#ai-agent-plan-change-${turnId}`)).toBeNull();

    fireEvent.click(reviewToggle);
    expect(screen.queryByTestId(discardDialogId)).toBeNull();
    fireEvent.click(within(layer).getByTestId(`ai-agent-plan-change-${turnId}`));
    expect(layer.querySelector(`#ai-agent-plan-change-${turnId}`)).toHaveProperty("value", "");
  });

  test("the plan title and the step detail come from the call notes", async () => {
    const titled: ProposedToolCall = {
      ...LOW_CALL,
      planTitle: "Handover on Tue 01.12.2026, 10:00",
      stepDetail: "WE-02, 10:00",
    };
    const { layer } = await showPlan(planOf([MID_CALL, titled]));

    expect(within(layer).getByTestId(`ai-agent-plan-${PLAN_TURN.id}`).textContent).toContain(
      "Handover on Tue 01.12.2026, 10:00",
    );
    expect(within(layer).getByTestId("ai-agent-plan-step-call-low").textContent).toContain(
      "WE-02, 10:00",
    );
  });

  test("a step with an app detail line shows the preview button only when there is more to see than its fields", async () => {
    const fields = { title: "Handover", notes: "Bring the keys" };
    const detailed: ProposedToolCall = { ...LOW_CALL, input: fields, stepDetail: "WE-02, 10:00" };
    const previewed: ProposedToolCall = {
      ...MID_CALL,
      input: fields,
      stepDetail: "Mail to the tenant",
      preview: { rows: [{ heading: "Mail", body: "See you on Tuesday" }] },
    };
    const plain: ProposedToolCall = { ...LOW_CALL, toolCallId: "call-plain", input: fields };
    const { layer } = await showPlan(planOf([detailed, previewed, plain]));

    expect(within(layer).queryByTestId("ai-agent-step-details-call-low")).toBeNull();
    within(layer).getByTestId("ai-agent-step-details-call-mid");
    within(layer).getByTestId("ai-agent-step-details-call-plain");

    fireEvent.click(within(layer).getByTestId("ai-agent-step-details-call-mid"));
    const midRow = within(within(layer).getByTestId("ai-agent-plan-step-call-mid"));
    midRow.getByText("See you on Tuesday");
    expect(midRow.queryByText("Bring the keys")).toBeNull();
  });

  test("reviewing singly lists the raw fields of a step with an app detail line and drops its preview button", async () => {
    const detailed: ProposedToolCall = {
      ...LOW_CALL,
      input: { title: "Handover", notes: "Bring the keys" },
      stepDetail: "WE-02, 10:00",
    };
    const { layer } = await showPlan(planOf([detailed, MID_CALL]));

    expect(within(layer).queryByText("Bring the keys")).toBeNull();
    fireEvent.click(within(layer).getByTestId(`ai-agent-plan-review-${PLAN_TURN.id}`));

    within(within(layer).getByTestId("ai-agent-plan-step-call-low")).getByText("Bring the keys");
    expect(within(layer).queryByTestId("ai-agent-step-details-call-low")).toBeNull();
  });

  test("a compose command fills the draft and keeps the focus; Enter then sends the typed wording unchanged", async () => {
    const { dispatcher, streamCalls } = makeDispatcher();
    renderLayer(dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    fireEvent.change(messageField(layer), { target: { value: "/plan" } });
    fireEvent.click(await within(layer).findByTestId("ai-agent-slash-command-plan-visit"));

    expect(messageField(layer).value).toBe("/plan visit ");
    expect(document.activeElement).toBe(messageField(layer));
    expect(streamCalls).toHaveLength(0);
    expect(within(layer).queryByTestId("ai-agent-slash-commands")).toBeNull();

    fireEvent.change(messageField(layer), { target: { value: "/plan visit 01.12. 10 Uhr" } });
    fireEvent.keyDown(messageField(layer), { key: "Enter" });

    await waitFor(() => expect(streamCalls).toHaveLength(1));
    expect(streamCalls[0]?.payload).toMatchObject({ prompt: "/plan visit 01.12. 10 Uhr" });
  });

  test("a user message is set in mono only when it starts with a slash", async () => {
    const userTurn = (id: string, text: string): AgentTurn => ({
      id,
      conversationId: "conv-mono",
      seq: 1,
      role: "user",
      kind: "text",
      payload: { kind: "text", text },
    });
    renderLayer(
      makeDispatcher([userTurn("t-cmd", "/plan visit 01.12."), userTurn("t-txt", "hello")])
        .dispatcher,
      { presentation: "docked" },
    );
    const layer = await openLayer();
    await sendHello(layer);

    const command = await within(layer).findByText("/plan visit 01.12.");
    expect(command.closest("[data-msg=user]")?.className).toContain("font-mono");
    expect(within(layer).getByText("hello").closest("[data-msg=user]")?.className).not.toContain(
      "font-mono",
    );
  });

  test("an unknown slash text is sent as plain text", async () => {
    const { dispatcher, streamCalls } = makeDispatcher();
    renderLayer(dispatcher, { presentation: "docked" });
    const layer = await openLayer();

    fireEvent.change(messageField(layer), { target: { value: "/foo bar" } });
    fireEvent.keyDown(messageField(layer), { key: "Enter" });

    await waitFor(() => expect(streamCalls).toHaveLength(1));
    expect(streamCalls[0]?.payload).toMatchObject({ prompt: "/foo bar" });
  });
});

describe("AgentTrigger appearance", () => {
  test("dark shows the label with a keyboard chip on the promo background", () => {
    renderLayer(makeDispatcher().dispatcher, {}, "dark");
    const trigger = screen.getByTestId("ai-agent-trigger");

    expect(trigger.className).toContain("bg-promo");
    expect(trigger.textContent).toContain("Assistant");
    expect(trigger.querySelector("kbd")?.textContent).toBe("⌘K");
  });

  test("default shows the keyboard chip without the promo background", () => {
    renderLayer(makeDispatcher().dispatcher, {});
    const trigger = screen.getByTestId("ai-agent-trigger");

    expect(trigger.className).not.toContain("bg-promo");
    expect(trigger.querySelector("kbd")?.textContent).toBe("⌘K");
  });
});
