// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, test } from "bun:test";
import type { AgentRisk } from "@cosmicdrift/kumiko-framework/engine";
import { handlerTitleKey } from "@cosmicdrift/kumiko-framework/ui-types";
import { translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { REJECT_QN } from "../../constants.ts";
import type { AgentTurn, ProposedToolCall } from "../../types.ts";
import { AGENT_REASONS } from "../../types.ts";
import { CONVERSATION_ID_STORAGE_KEY } from "../agent-provider.tsx";
import { OPEN_STORAGE_KEY } from "../window-mode.ts";
import {
  englishText,
  findChecklist,
  findPlanCard,
  makeDispatcher,
  openDrawerAndSend,
  openStepFields,
  renderAgentTree,
  resetBrowserStorage,
  type StreamCall,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — plan card with several steps", () => {
  const stepCall = (id: string, risk: AgentRisk): ProposedToolCall => ({
    toolCallId: id,
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk,
    input: { id, name: `Name ${id}` },
    label: `Invoice ${id}`,
  });
  const planTurn = (calls: readonly ProposedToolCall[]): AgentTurn => ({
    id: "turn-multi-plan",
    conversationId: "conv-multi-plan",
    seq: 1,
    role: "assistant",
    kind: "proposal",
    payload: { kind: "proposal", calls },
  });
  const checkbox = (layer: HTMLElement, id: string) => {
    const box = layer.querySelector(`#ai-agent-plan-step-check-${id}`);
    if (box === null) throw new Error(`no checkbox for ${id}`);
    return box;
  };

  test("approving with every step ticked keeps the plain request and counts the steps on the button", async () => {
    const turn = planTurn([stepCall("s1", "low"), stepCall("s2", "mid")]);
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close both");
    const approve = await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);
    expect(approve.textContent).toBe("Approve 2 steps");
    expect(
      within(layer).getByTestId("ai-agent-plan-step-s2").querySelector("[data-confidence-level]")
        ?.textContent,
    ).toBe("Please check");
    fireEvent.click(approve);

    await waitFor(() => expect(writeCalls).toHaveLength(1));
    expect(writeCalls[0]?.payload).toEqual({
      conversationId: turn.conversationId,
      proposalTurnId: turn.id,
    });
  });

  test("an unticked step is left out of the request and shows as declined in the checklist", async () => {
    const turn = planTurn([stepCall("s1", "low"), stepCall("s2", "low")]);
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeResult: { isSuccess: true, data: { results: [{ toolCallId: "s1", ok: true }] } },
    });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close both");
    await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);
    fireEvent.click(checkbox(layer, "s2"));
    await waitFor(() =>
      expect(within(layer).getByTestId(`ai-agent-plan-approve-${turn.id}`).textContent).toBe(
        "Approve 1 step",
      ),
    );
    fireEvent.click(within(layer).getByTestId(`ai-agent-plan-approve-${turn.id}`));

    await waitFor(() => expect(writeCalls).toHaveLength(1));
    expect(writeCalls[0]?.payload).toEqual({
      conversationId: turn.conversationId,
      proposalTurnId: turn.id,
      toolCallIds: ["s1"],
    });
    await waitFor(() =>
      expect(within(layer).getByTestId("ai-agent-checklist-step-s1").textContent).toContain(
        "Executed",
      ),
    );
    expect(within(layer).getByTestId("ai-agent-checklist-step-s2").textContent).not.toContain(
      "Executed",
    );
  });

  test("with every step unticked the approve button is disabled", async () => {
    const turn = planTurn([stepCall("s1", "low"), stepCall("s2", "low")]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close both");
    await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);
    fireEvent.click(checkbox(layer, "s1"));
    fireEvent.click(checkbox(layer, "s2"));

    await waitFor(() =>
      expect(
        within(layer).getByTestId(`ai-agent-plan-approve-${turn.id}`).hasAttribute("disabled"),
      ).toBe(true),
    );
  });

  test("a high-risk step keeps the whole card on the all-or-nothing flow: no checkboxes", async () => {
    const turn = planTurn([stepCall("s1", "low"), stepCall("s2", "high")]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close both");
    await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);
    expect(layer.querySelector("#ai-agent-plan-step-check-s1")).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-plan-review-each-${turn.id}`)).toBeNull();
  });

  const mailPreview = { rows: [{ heading: "Mail", body: "Hello" }] };

  test("without checkboxes the preview is on the card and an app's detail line hides no fields", async () => {
    const turn = planTurn([
      { ...stepCall("s1", "low"), stepDetail: "Short app line" },
      { ...stepCall("s2", "high"), preview: mailPreview },
    ]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close both");
    await within(layer).findByTestId("ai-agent-plan-step-preview-s2");
    expect(within(layer).queryByTestId("ai-agent-proposal-fields-s2")).toBeNull();
    expect(await openStepFields(layer, "s1")).toBeDefined();
    expect(await openStepFields(layer, "s2")).toBeDefined();
  });

  test("a single mid-risk step shows its preview without a click", async () => {
    const turn = planTurn([{ ...stepCall("s1", "mid"), preview: mailPreview }]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("send it");
    await within(layer).findByTestId("ai-agent-plan-step-preview-s1");
  });

  test("with checkboxes a step's preview stays closed until its button is tapped", async () => {
    const turn = planTurn([
      { ...stepCall("s1", "mid"), preview: mailPreview },
      stepCall("s2", "low"),
    ]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("do both");
    const previewButton = await within(layer).findByTestId("ai-agent-step-details-s1");
    expect(within(layer).queryByTestId("ai-agent-plan-step-preview-s1")).toBeNull();

    fireEvent.click(previewButton);

    await within(layer).findByTestId("ai-agent-plan-step-preview-s1");
  });

  test("Review each step replaces a step's preview button by its open preview", async () => {
    const turn = planTurn([
      { ...stepCall("s1", "mid"), preview: mailPreview },
      stepCall("s2", "low"),
    ]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("do both");
    await within(layer).findByTestId("ai-agent-step-details-s1");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-review-each-${turn.id}`));

    await within(layer).findByTestId("ai-agent-plan-step-preview-s1");
    expect(within(layer).queryByTestId("ai-agent-step-details-s1")).toBeNull();
  });

  test("Review each step expands every step's details", async () => {
    const turn = planTurn([stepCall("s1", "low"), stepCall("s2", "low")]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close both");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-review-each-${turn.id}`));

    await waitFor(() => {
      within(layer).getByTestId("ai-agent-proposal-fields-s1");
      within(layer).getByTestId("ai-agent-proposal-fields-s2");
    });
  });
});

describe("AgentLayer — plan card and checklist", () => {
  const STORED_ID = "5b8e2f1c-0a4d-4e6b-8c73-9d1f2a3b4c5d";

  function writeCall(
    toolCallId: string,
    handlerQn: string,
    extra: Partial<ProposedToolCall> = {},
  ): ProposedToolCall {
    return {
      toolCallId,
      toolName: "doThing",
      handlerQn,
      risk: "low",
      input: { name: "Karoq" },
      label: "Škoda Karoq",
      ...extra,
    };
  }

  function planTurn(id: string, calls: readonly ProposedToolCall[]): AgentTurn {
    return {
      id,
      conversationId: `conv-${id}`,
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls },
    };
  }

  test("the plan card renders exactly one step per call, in the order of payload.calls", async () => {
    const calls = [
      writeCall("step-c", "fleet:write:vehicle:create"),
      writeCall("step-a", "fleet:write:booking:create"),
      writeCall("step-b", "fleet:write:vehicle:update"),
    ];
    const turn = planTurn("turn-plan-steps", calls);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    const card = await findPlanCard(layer, turn.id);

    const stepIds = Array.from(card.querySelectorAll("ol > li")).map((li) =>
      li.getAttribute("data-testid"),
    );
    expect(stepIds).toEqual(calls.map((call) => `ai-agent-plan-step-${call.toolCallId}`));
    expect(card.querySelectorAll("[data-testid^='ai-agent-plan-step-']")).toHaveLength(3);
  });

  test("the approve button reads Create when every call creates a record and the plan is not selectable", async () => {
    const turn = planTurn("turn-plan-create", [
      writeCall("create-1", "fleet:write:vehicle:create"),
      writeCall("create-2", "fleet:write:booking:create", { risk: "high" }),
    ]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    const approve = await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);

    expect(approve.textContent).toBe(englishText("ai-agent:ui.planCreate"));
  });

  test.each([
    ["fleet:write:vehicle:create", "ai-agent:ui.planCreate"],
    ["fleet:write:vehicle:update", "ai-agent:ui.planApply"],
  ])("a single %s step keeps the plain approve label", async (handlerQn, labelKey) => {
    const turn = planTurn("turn-plan-single", [writeCall("single-1", handlerQn)]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    const approve = await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);

    expect(approve.textContent).toBe(englishText(labelKey));
    expect(within(layer).queryByRole("checkbox")).toBeNull();
  });

  test("the approve button reads Apply as soon as one call is not a create and the plan is not selectable", async () => {
    const turn = planTurn("turn-plan-apply", [
      writeCall("apply-1", "fleet:write:vehicle:create"),
      writeCall("apply-2", "fleet:write:vehicle:update", { risk: "high" }),
    ]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    const approve = await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`);

    expect(approve.textContent).toBe(englishText("ai-agent:ui.planApply"));
  });

  test("Change something rejects the plan, then continues with the typed text as the next prompt", async () => {
    const turn = planTurn("turn-plan-change", [
      writeCall("change-1", "fleet:write:vehicle:create"),
    ]);
    const { dispatcher, streamCalls, writeCalls } = makeDispatcher({ streamScripts: [[turn], []] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    const card = await findPlanCard(layer, turn.id);
    fireEvent.click(within(card).getByTestId(`ai-agent-plan-change-${turn.id}`));
    fireEvent.change(within(card).getByRole("textbox"), { target: { value: "make it a diesel" } });
    fireEvent.click(within(card).getByTestId(`ai-agent-plan-change-send-${turn.id}`));

    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    expect(writeCalls).toEqual([
      {
        type: REJECT_QN,
        payload: { conversationId: turn.conversationId, proposalTurnId: turn.id },
      },
    ]);
    expect(((streamCalls[1] as StreamCall).payload as { readonly prompt?: string }).prompt).toBe(
      "make it a diesel",
    );
    expect(
      (await within(layer).findByTestId(`ai-agent-proposal-declined-${turn.id}`)).textContent,
    ).toBe(englishText("ai-agent:ui.planCancelled"));
  });

  test("Cancel rejects the plan and starts no follow-up run", async () => {
    const turn = planTurn("turn-plan-cancel", [
      writeCall("cancel-1", "fleet:write:vehicle:create"),
    ]);
    const { dispatcher, streamCalls, writeCalls } = makeDispatcher({ streamScripts: [[turn], []] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-cancel-${turn.id}`));

    await within(layer).findByTestId(`ai-agent-proposal-declined-${turn.id}`);
    expect(writeCalls).toEqual([
      {
        type: REJECT_QN,
        payload: { conversationId: turn.conversationId, proposalTurnId: turn.id },
      },
    ]);
    expect(streamCalls).toHaveLength(1);
  });

  test("while the approve runs the checklist shows running rows and no buttons; afterwards the rows are approved and name the record the server returned", async () => {
    const first = writeCall("live-1", "fleet:write:vehicle:create");
    const second = writeCall("live-2", "fleet:write:booking:create", { label: "Booking May" });
    const turn = planTurn("turn-plan-live", [first, second]);
    let releaseWrite: () => void = () => undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const { dispatcher } = makeDispatcher({
      streamScripts: [[turn], []],
      writeGate,
      writeResult: {
        isSuccess: true,
        data: {
          results: [
            {
              toolCallId: first.toolCallId,
              ok: true,
              recordId: "rec-1",
              recordLabel: "Škoda Karoq 2026, Diesel",
            },
            { toolCallId: second.toolCallId, ok: true, recordId: "rec-2" },
          ],
        },
      },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${turn.id}`));

    const checklist = await findChecklist(layer, turn.id);
    for (const call of [first, second]) {
      expect(
        within(checklist)
          .getByTestId(`ai-agent-checklist-step-${call.toolCallId}`)
          .getAttribute("data-outcome"),
      ).toBe("running");
    }
    expect(within(layer).queryByTestId(`ai-agent-plan-approve-${turn.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-plan-${turn.id}`)).toBeNull();

    releaseWrite();

    await waitFor(() => {
      expect(
        within(checklist)
          .getByTestId(`ai-agent-checklist-step-${first.toolCallId}`)
          .getAttribute("data-outcome"),
      ).toBe("approved");
    });
    expect(
      within(checklist)
        .getByTestId(`ai-agent-checklist-step-${second.toolCallId}`)
        .getAttribute("data-outcome"),
    ).toBe("approved");
    expect(
      within(checklist).getByTestId(`ai-agent-checklist-result-${first.toolCallId}`).textContent,
    ).toBe("Škoda Karoq 2026, Diesel");
    expect(
      within(checklist).getByTestId(`ai-agent-checklist-result-${second.toolCallId}`).textContent,
    ).toBe("Booking May");
  });

  test("a decided plan restored from history shows the checklist with the stored record name and no buttons", async () => {
    const call = writeCall("hist-1", "fleet:write:vehicle:create");
    const proposal: AgentTurn = {
      ...planTurn("turn-plan-hist", [call]),
      conversationId: STORED_ID,
      seq: 2,
    };
    const decision: AgentTurn = {
      id: "turn-plan-hist-decision",
      conversationId: STORED_ID,
      seq: 3,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "stored", reason: AGENT_REASONS.proposalApproved },
      answersTurnId: proposal.id,
    };
    const outcome: AgentTurn = {
      id: "turn-plan-hist-tool",
      conversationId: STORED_ID,
      seq: 4,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        handlerQn: call.handlerQn,
        input: call.input,
        ok: true,
        data: { id: "rec-1" },
        recordLabel: "Škoda Karoq 2026, Diesel",
      },
      answersTurnId: proposal.id,
    };
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({ conversationTurns: [proposal, decision, outcome] });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    const checklist = await findChecklist(layer, proposal.id);

    expect(
      within(checklist)
        .getByTestId(`ai-agent-checklist-step-${call.toolCallId}`)
        .getAttribute("data-outcome"),
    ).toBe("approved");
    expect(
      within(checklist).getByTestId(`ai-agent-checklist-result-${call.toolCallId}`).textContent,
    ).toBe("Škoda Karoq 2026, Diesel");
    expect(within(layer).queryByTestId(`ai-agent-plan-${proposal.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-plan-approve-${proposal.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-plan-cancel-${proposal.id}`)).toBeNull();
  });

  test("a value that points at an earlier step reads as that step's result, never as the raw reference", async () => {
    const vehicle = writeCall("ref-1", "fleet:write:vehicle:create");
    const booking = writeCall("ref-2", "fleet:write:booking:create", {
      input: { vehicleId: `$result:${vehicle.toolCallId}`, note: "Pick up Monday" },
    });
    const turn = planTurn("turn-plan-ref", [vehicle, booking]);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("plan it");
    const fields = await openStepFields(layer, booking.toolCallId);

    expect(fields.textContent).toContain(
      englishText("ai-agent:ui.stepResultOf").replace("{position}", "1"),
    );
    expect(layer.textContent).not.toContain("$result:");
  });

  test("a read tool step is never shown in the transcript, not even a failed one", async () => {
    const readTurn = (toolCallId: string, ok: boolean, seq: number): AgentTurn => ({
      id: `turn-${toolCallId}`,
      conversationId: "conv-quiet",
      seq,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId,
        toolName: "listVehicles",
        handlerQn: "x:query:y:list",
        input: {},
        ok,
        ...(ok ? { data: {} } : { error: "The list is unavailable" }),
      },
    });
    const writeTurn: AgentTurn = {
      id: "turn-write-done",
      conversationId: "conv-quiet",
      seq: 3,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: "write-done",
        toolName: "channel_texts_start_campaign",
        handlerQn: "billing:write:invoice:create",
        input: {},
        ok: true,
        data: {},
      },
    };
    const extraTranslations = translationsByLocaleFromKeys({
      [handlerTitleKey("billing:write:invoice:create")]: {
        de: "Rechnung anlegen",
        en: "Create invoice",
      },
    });
    const { dispatcher } = makeDispatcher({
      streamScripts: [[readTurn("read-ok", true, 1), readTurn("read-failed", false, 2), writeTurn]],
    });
    renderAgentTree(dispatcher, [], { extraTranslations });

    const layer = await openDrawerAndSend("list them");
    const writeRow = await within(layer).findByTestId("ai-agent-tool-write-done");

    expect(within(layer).queryByTestId("ai-agent-tool-read-ok")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-tool-read-failed")).toBeNull();
    expect(writeRow.textContent).toContain("Create invoice");
    expect(writeRow.textContent).not.toContain("channel_texts_start_campaign");
  });

  test("a closing text lists the steps that are still open", async () => {
    const openStepQn = "billing:write:invoice:create";
    const turn: AgentTurn = {
      id: "turn-open-steps",
      conversationId: "conv-open-steps",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: {
        kind: "text",
        text: "The vehicle is created.",
        openSteps: [
          {
            proposalTurnId: "turn-postponed",
            toolCallId: "open-1",
            handlerQn: openStepQn,
            label: "Rechnung Müller",
          },
        ],
      },
    };
    const extraTranslations = translationsByLocaleFromKeys({
      [handlerTitleKey(openStepQn)]: { de: "Rechnung anlegen", en: "Create invoice" },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, [], { extraTranslations });

    const layer = await openDrawerAndSend("go");
    const block = await within(layer).findByTestId("ai-agent-open-steps");

    expect(block.textContent).toContain(englishText("ai-agent:ui.openStepsHeading"));
    const rows = within(block).getAllByTestId(/^ai-agent-open-step-/);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.getAttribute("data-testid")).toBe("ai-agent-open-step-open-1");
    expect(rows[0]?.textContent).toBe(
      `Create invoice: Rechnung Müller${englishText("ai-agent:ui.consequenceConfirm")}`,
    );
  });
});
