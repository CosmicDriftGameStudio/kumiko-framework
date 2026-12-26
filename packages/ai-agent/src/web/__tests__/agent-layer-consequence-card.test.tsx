// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { formatWhen, type NavApi } from "@cosmicdrift/kumiko-renderer";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AttachmentRef } from "../../attachments.ts";
import { REJECT_QN, REOPEN_QN } from "../../constants.ts";
import type { AgentTurn, ErrorTurnPayload, ProposedToolCall } from "../../types.ts";
import {
  approveAndSettle,
  englishText,
  findPlanCard,
  makeDispatcher,
  openDrawerAndSend,
  renderAgentTree,
  resetBrowserStorage,
  StartNewConversation,
  type StreamCall,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — consequence card and cost line", () => {
  function proposalTurn(id: string, call: ProposedToolCall): AgentTurn {
    return {
      id,
      conversationId: `conv-${id}`,
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
  }
  const BASE_CALL: ProposedToolCall = {
    toolCallId: "call-notes",
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk: "high",
    input: { id: "REC-1" },
    label: "Invoice REC-1",
  };

  test("a call with a consequence gets its own card: plain text without risk badges, the app's confirm label and the cost", async () => {
    const turn = proposalTurn("turn-notes", {
      ...BASE_CALL,
      consequence: {
        kinds: ["public", "costs"],
        text: "The campaign goes live and is billed.",
        confirmLabel: "Start campaign",
      },
      cost: { amount: 1234.5, unit: "EUR" },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const card = await within(layer).findByTestId("ai-agent-consequence-turn-notes");
    expect(within(card).getByTestId("ai-agent-consequence-text-turn-notes").textContent).toBe(
      "The campaign goes live and is billed.",
    );
    expect(within(card).queryByTestId(/^ai-agent-consequence-kind-/)).toBeNull();
    expect(within(card).getByTestId("ai-agent-consequence-confirm-turn-notes").textContent).toBe(
      "Start campaign",
    );
    expect(within(card).getByTestId("ai-agent-consequence-later-turn-notes").textContent).toBe(
      englishText("ai-agent:ui.consequenceLater"),
    );
    expect(within(card).getByTestId("ai-agent-proposal-cost-call-notes").textContent).toBe(
      "Estimated cost: 1,234.5 EUR",
    );
    expect(within(layer).queryByTestId("ai-agent-plan-turn-notes")).toBeNull();
  });

  test("the call's own title heads the consequence card, and a consequence without kinds still confirms on the card", async () => {
    const turn = proposalTurn("turn-titled", {
      ...BASE_CALL,
      toolCallId: "call-titled",
      title: "Create the vehicle only",
      consequence: { kinds: [], text: "Counts toward your VIN lookups." },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const card = await within(layer).findByTestId("ai-agent-consequence-turn-titled");
    expect(within(card).getByRole("heading").textContent).toBe(
      "Create the vehicle only: Invoice REC-1",
    );
    expect(within(card).queryByTestId(/^ai-agent-consequence-kind-/)).toBeNull();
  });

  test("without a confirm label the consequence card falls back to the generic one", async () => {
    const turn = proposalTurn("turn-notes-generic", {
      ...BASE_CALL,
      toolCallId: "call-generic",
      consequence: { kinds: ["irreversible"], text: "Cannot be undone." },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const confirm = await within(layer).findByTestId(
      "ai-agent-consequence-confirm-turn-notes-generic",
    );
    expect(confirm.textContent).toBe(englishText("ai-agent:ui.consequenceConfirm"));
  });

  test("the preview rows show as plain text under the consequence text, with the edit link", async () => {
    const turn = proposalTurn("turn-preview", {
      ...BASE_CALL,
      toolCallId: "call-preview",
      consequence: {
        kinds: ["public"],
        text: "These posts go public.",
        edit: { label: "Edit posts", screenId: "campaign-edit", params: { campaignId: "c-1" } },
      },
      preview: {
        rows: [
          {
            heading: "Post 1",
            date: "2026-10-12T09:00:00+02:00",
            body: "First line\nSecond <b>line</b>",
          },
          { heading: "Post 2", date: "2026-10-13", body: "Only text" },
        ],
      },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    const hrefFor: NavApi["hrefFor"] = (target, navOptions) =>
      "screenId" in target
        ? `/screen/${target.screenId}?${new URLSearchParams(navOptions?.searchParams)}`
        : "/";
    renderAgentTree(dispatcher, [], { hrefFor });

    const layer = await openDrawerAndSend("go");
    const preview = await within(layer).findByTestId("ai-agent-consequence-preview-turn-preview");
    const first = within(preview).getByTestId("ai-agent-consequence-preview-row-turn-preview-0");
    expect(first.textContent).toContain("Post 1");
    expect(first.textContent).toContain("First line\nSecond <b>line</b>");
    expect(first.querySelector("b")).toBeNull();
    expect(first.querySelector("p")?.className).toContain("whitespace-pre-line");
    expect(first.textContent).toContain(formatWhen("2026-10-12T09:00:00+02:00"));
    const second = within(preview).getByTestId("ai-agent-consequence-preview-row-turn-preview-1");
    expect(second.textContent).toBe("Post 2Oct 13, 2026Only text");
    const edit = within(layer).getByTestId("ai-agent-consequence-edit-turn-preview");
    expect(edit.textContent).toBe("Edit posts");
    const href = edit.getAttribute("href") ?? "";
    expect(href).toBe("/screen/campaign-edit?campaignId=c-1");
  });

  test("an image attachment of a costs consequence shows as a thumbnail like on the plan card", async () => {
    const userTurn: AgentTurn = {
      id: "turn-user-photo",
      conversationId: "conv-turn-thumbs",
      seq: 1,
      role: "user",
      kind: "text",
      payload: {
        kind: "text",
        text: "see photo",
        attachments: [
          {
            id: "r1",
            fileRefId: "file-ref-1",
            fileName: "photo.png",
            mimeType: "image/png",
            size: 10,
          },
        ],
      },
    };
    const turn = proposalTurn("turn-thumbs", {
      ...BASE_CALL,
      handlerQn: "marketing:write:campaign:create",
      toolCallId: "call-thumbs",
      input: { cover: "attachment:1" },
      consequence: { kinds: ["costs"], text: "This is billed." },
      cost: { amount: 5, unit: "EUR" },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[userTurn, turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const card = await within(layer).findByTestId("ai-agent-consequence-turn-thumbs");
    const img = within(card).getByTestId("ai-agent-plan-step-thumbnail");
    expect(img.getAttribute("src")).toBe("/api/files/file-ref-1");
  });

  test("a list of image attachments of a costs consequence shows one thumbnail per image", async () => {
    const photo = (id: string, fileRefId: string): AttachmentRef => ({
      id,
      fileRefId,
      fileName: `${id}.png`,
      mimeType: "image/png",
      size: 10,
    });
    const userTurn: AgentTurn = {
      id: "turn-user-photos",
      conversationId: "conv-turn-photos",
      seq: 1,
      role: "user",
      kind: "text",
      payload: {
        kind: "text",
        text: "see photos",
        attachments: [photo("p1", "file-ref-p1"), photo("p2", "file-ref-p2")],
      },
    };
    const turn = proposalTurn("turn-photos", {
      ...BASE_CALL,
      handlerQn: "channel-texts:write:onboard-with-campaign",
      toolCallId: "call-photos",
      input: { photos: ["attachment:1", "attachment:2"] },
      consequence: { kinds: ["costs"], text: "This is billed." },
      cost: { amount: 5, unit: "EUR" },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[userTurn, turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const card = await within(layer).findByTestId("ai-agent-consequence-turn-photos");
    const sources = within(card)
      .getAllByTestId("ai-agent-plan-step-thumbnail")
      .map((img) => img.getAttribute("src"));
    expect(sources).toEqual(["/api/files/file-ref-p1", "/api/files/file-ref-p2"]);
  });

  test("a long preview body is clamped with a toggle, the full text stays in the DOM", async () => {
    const longBody = "Long post text. ".repeat(40);
    const turn = proposalTurn("turn-clamp", {
      ...BASE_CALL,
      toolCallId: "call-clamp",
      consequence: { kinds: ["public"], text: "Goes live." },
      preview: {
        rows: [
          { heading: "Long", body: longBody },
          { heading: "Short", body: "Short text" },
        ],
      },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const row = await within(layer).findByTestId("ai-agent-consequence-preview-row-turn-clamp-0");
    expect(row.querySelector("p")?.className).toContain("line-clamp-3");
    expect(row.querySelector("p")?.textContent).toBe(longBody);
    const toggle = within(layer).getByTestId("ai-agent-consequence-preview-toggle-turn-clamp-0");
    expect(toggle.textContent).toBe(englishText("ai-agent:ui.previewShowAll"));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(row.querySelector("p")?.className).not.toContain("line-clamp-3");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe(englishText("ai-agent:ui.previewShowLess"));
    expect(
      within(layer).queryByTestId("ai-agent-consequence-preview-toggle-turn-clamp-1"),
    ).toBeNull();
  });

  test("an invalid preview shows the error instead of the confirm button, Later stays", async () => {
    const turn = proposalTurn("turn-invalid", {
      ...BASE_CALL,
      toolCallId: "call-invalid",
      consequence: { kinds: ["public"], text: "Goes live." },
      previewInvalid: true,
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const notice = await within(layer).findByTestId(
      "ai-agent-consequence-preview-invalid-turn-invalid",
    );
    expect(notice.textContent).toBe(englishText("ai-agent:ui.previewInvalid"));
    expect(within(layer).queryByTestId("ai-agent-consequence-confirm-turn-invalid")).toBeNull();
    within(layer).getByTestId("ai-agent-consequence-later-turn-invalid");
  });

  test("an invalid preview on a plan step without consequence blocks the approve button", async () => {
    const turn = proposalTurn("turn-invalid-plan", {
      ...BASE_CALL,
      toolCallId: "call-invalid-plan",
      previewInvalid: true,
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    await within(layer).findByTestId("ai-agent-consequence-preview-invalid-turn-invalid-plan");
    expect(within(layer).queryByTestId("ai-agent-plan-approve-turn-invalid-plan")).toBeNull();
  });

  test("a plan step without consequence shows its preview rows, long ones clamped with a toggle", async () => {
    const longBody = "Long text. ".repeat(60);
    const turn = proposalTurn("turn-plan-preview", {
      ...BASE_CALL,
      toolCallId: "call-plan-preview",
      preview: {
        rows: [
          { heading: "New image", body: "logo\nAt the start" },
          { heading: "Long", body: longBody },
        ],
      },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    await within(layer).findByTestId("ai-agent-plan-turn-plan-preview");
    const preview = await within(layer).findByTestId(
      "ai-agent-plan-step-preview-call-plan-preview",
    );
    const first = within(preview).getByTestId("ai-agent-plan-step-preview-row-call-plan-preview-0");
    expect(first.textContent).toContain("New image");
    expect(first.textContent).toContain("logo\nAt the start");
    expect(
      within(layer).queryByTestId("ai-agent-plan-step-preview-toggle-call-plan-preview-0"),
    ).toBeNull();
    const row = within(preview).getByTestId("ai-agent-plan-step-preview-row-call-plan-preview-1");
    expect(row.querySelector("p")?.className).toContain("line-clamp-3");
    const toggle = within(layer).getByTestId(
      "ai-agent-plan-step-preview-toggle-call-plan-preview-1",
    );
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(row.querySelector("p")?.className).not.toContain("line-clamp-3");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    within(layer).getByTestId("ai-agent-plan-approve-turn-plan-preview");
  });

  test("outside the docked panel the plan card shows the app's plan title and step detail", async () => {
    const fields = { id: "REC-1", reason: "Duplicate" };
    const first: ProposedToolCall = {
      ...BASE_CALL,
      toolCallId: "call-titled-1",
      risk: "mid",
      input: fields,
      planTitle: "Handover on Tue 01.12.2026, 10:00",
      stepDetail: "WE-02, 10:00",
    };
    const second: ProposedToolCall = {
      ...BASE_CALL,
      toolCallId: "call-titled-2",
      risk: "mid",
      input: fields,
    };
    const turn: AgentTurn = {
      id: "turn-titled",
      conversationId: "conv-titled",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [first, second] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const card = await findPlanCard(layer, turn.id);
    expect(card.textContent).toContain("Handover on Tue 01.12.2026, 10:00");
    expect(card.textContent).not.toContain(englishText("ai-agent:ui.planHeading"));
    const firstStep = within(within(card).getByTestId("ai-agent-plan-step-call-titled-1"));
    firstStep.getByText("WE-02, 10:00");
    expect(within(card).queryByTestId("ai-agent-plan-summary-call-titled-1")).toBeNull();
    within(card).getByTestId("ai-agent-plan-summary-call-titled-2");
    expect(within(card).queryByTestId("ai-agent-step-details-call-titled-1")).toBeNull();
    expect(within(card).queryByTestId("ai-agent-proposal-fields-call-titled-1")).toBeNull();

    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-review-each-${turn.id}`));
    await within(card).findByTestId("ai-agent-proposal-fields-call-titled-1");
  });

  test("a consequence card without preview and edit renders neither", async () => {
    const turn = proposalTurn("turn-no-preview", {
      ...BASE_CALL,
      toolCallId: "call-no-preview",
      consequence: { kinds: ["public"], text: "Goes live." },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    await within(layer).findByTestId("ai-agent-consequence-turn-no-preview");
    expect(within(layer).queryByTestId("ai-agent-consequence-preview-turn-no-preview")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-consequence-edit-turn-no-preview")).toBeNull();
  });

  test("opening the form hands the step over: the card withdraws and no run follows", async () => {
    const turn = proposalTurn("turn-in-form", {
      ...BASE_CALL,
      toolCallId: "call-in-form",
      input: { id: "REC-1", reason: "Duplicate" },
      consequence: { kinds: ["public"], text: "Goes live." },
    });
    const closeForm: ActionFormScreenDefinition = {
      id: "invoice-close-form",
      type: "actionForm",
      handler: "billing:write:invoice:close",
      fields: { reason: { type: "text" } },
      layout: { sections: [{ title: "Close invoice", fields: ["reason"] }] },
    };
    const { dispatcher, writeCalls, streamCalls } = makeDispatcher({
      streamScripts: [[turn]],
      writeResult: { isSuccess: true, data: {} },
    });
    renderAgentTree(dispatcher, [{ featureName: "billing", entities: {}, screens: [closeForm] }]);

    const layer = await openDrawerAndSend("go");
    fireEvent.click(await within(layer).findByTestId("ai-agent-proposal-openform-call-in-form"));

    await within(layer).findByText(englishText("ai-agent:ui.continuedInForm"));
    expect(within(layer).queryByTestId("ai-agent-consequence-confirm-turn-in-form")).toBeNull();
    expect(writeCalls.map((call) => call.type)).toEqual([REJECT_QN]);
    expect(streamCalls).toHaveLength(1);
  });

  test("Later rejects the step and lets the assistant close, without a prompt of the user's", async () => {
    const turn = proposalTurn("turn-notes-later", {
      ...BASE_CALL,
      toolCallId: "call-later",
      consequence: { kinds: ["public"], text: "Goes live." },
    });
    const { dispatcher, writeCalls, streamCalls } = makeDispatcher({
      streamScripts: [[turn], []],
      writeResult: { isSuccess: true, data: {} },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    fireEvent.click(
      await within(layer).findByTestId("ai-agent-consequence-later-turn-notes-later"),
    );

    const declined = await within(layer).findByTestId(
      "ai-agent-proposal-declined-turn-notes-later",
    );
    expect(declined.textContent).toBe(englishText("ai-agent:ui.consequencePostponed"));
    expect(writeCalls.map((call) => call.type)).toEqual([REJECT_QN]);
    await waitFor(() => expect(streamCalls).toHaveLength(2));
    expect(((streamCalls[1] as StreamCall).payload as { prompt?: string }).prompt).toBeUndefined();
  });

  const START_CONSEQUENCE = {
    kinds: ["public"],
    text: "Goes live.",
    confirmLabel: "Start campaign",
  } as const satisfies ProposedToolCall["consequence"];

  test("after the plan ran, its held step shows right below the checklist as its own card, without anyone typing", async () => {
    const startCall: ProposedToolCall = {
      ...BASE_CALL,
      toolCallId: "call-held-start",
      consequence: START_CONSEQUENCE,
    };
    const plan: AgentTurn = {
      ...proposalTurn("turn-held-plan", { ...BASE_CALL, toolCallId: "call-held-create" }),
      payload: {
        kind: "proposal",
        calls: [{ ...BASE_CALL, toolCallId: "call-held-create" }],
        heldBack: [startCall],
      },
    };
    const offer: AgentTurn = { ...proposalTurn("turn-held-offer", startCall), seq: 4 };
    const { dispatcher, writeCalls, streamCalls } = makeDispatcher({
      streamScripts: [[plan], [offer]],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("set it up");
    const checklist = await approveAndSettle(layer, "turn-held-plan", writeCalls);
    const card = await within(layer).findByTestId("ai-agent-consequence-turn-held-offer");

    expect(checklist.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(streamCalls).toHaveLength(2);
    expect(((streamCalls[1] as StreamCall).payload as { prompt?: string }).prompt).toBeUndefined();
    expect(
      within(card).getByTestId("ai-agent-consequence-confirm-turn-held-offer").textContent,
    ).toBe("Start campaign");
  });

  test("a postponed step in the open steps opens its confirmation again from a button, once", async () => {
    const startCall: ProposedToolCall = {
      ...BASE_CALL,
      toolCallId: "call-open-start",
      consequence: START_CONSEQUENCE,
    };
    const closing: AgentTurn = {
      id: "turn-open-closing",
      conversationId: "conv-open",
      seq: 3,
      role: "assistant",
      kind: "text",
      payload: {
        kind: "text",
        text: "The campaign is set up.",
        openSteps: [
          {
            proposalTurnId: "turn-open-postponed",
            toolCallId: startCall.toolCallId,
            handlerQn: startCall.handlerQn,
            label: startCall.label,
            confirmLabel: START_CONSEQUENCE.confirmLabel,
          },
        ],
      },
    };
    const reopened: AgentTurn = {
      ...proposalTurn("turn-open-reopened", startCall),
      seq: 4,
      payload: { kind: "proposal", calls: [startCall], reopens: "turn-open-postponed" },
    };
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[closing]],
      writeResult: { isSuccess: true, data: { turn: reopened } },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const start = await within(layer).findByTestId("ai-agent-reopen-step-call-open-start");
    expect(start.textContent).toBe("Start campaign");
    fireEvent.click(start);

    const card = await within(layer).findByTestId("ai-agent-consequence-turn-open-reopened");
    expect(writeCalls.map((call) => call.type)).toEqual([REOPEN_QN]);
    expect(writeCalls[0]?.payload).toMatchObject({ proposalTurnId: "turn-open-postponed" });
    expect(within(layer).getAllByTestId("ai-agent-consequence-turn-open-reopened")).toHaveLength(1);
    within(card).getByTestId("ai-agent-consequence-confirm-turn-open-reopened");
    expect(within(layer).getAllByText("The campaign is set up.")).toHaveLength(1);
    expect(within(layer).queryByTestId("ai-agent-reopen-step-call-open-start")).toBeNull();
  });

  test("a reopen resolving after a conversation switch brings neither the old turns nor a new card back", async () => {
    const startCall: ProposedToolCall = {
      ...BASE_CALL,
      toolCallId: "call-stale-start",
      consequence: START_CONSEQUENCE,
    };
    const closing: AgentTurn = {
      id: "turn-stale-closing",
      conversationId: "conv-stale",
      seq: 3,
      role: "assistant",
      kind: "text",
      payload: {
        kind: "text",
        text: "The stale campaign is set up.",
        openSteps: [
          {
            proposalTurnId: "turn-stale-postponed",
            toolCallId: startCall.toolCallId,
            handlerQn: startCall.handlerQn,
            label: startCall.label,
            confirmLabel: START_CONSEQUENCE.confirmLabel,
          },
        ],
      },
    };
    const reopened: AgentTurn = {
      ...proposalTurn("turn-stale-reopened", startCall),
      seq: 4,
      payload: { kind: "proposal", calls: [startCall], reopens: "turn-stale-postponed" },
    };
    let releaseWrite: () => void = () => {};
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const { dispatcher, writeCalls, streamCalls } = makeDispatcher({
      streamScripts: [[closing]],
      writeResult: { isSuccess: true, data: { turn: reopened } },
      writeGate,
    });
    renderAgentTree(dispatcher, [], { extra: <StartNewConversation /> });

    const layer = await openDrawerAndSend("go");
    fireEvent.click(await within(layer).findByTestId("ai-agent-reopen-step-call-stale-start"));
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
    expect(within(layer).queryByText("The stale campaign is set up.")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-consequence-turn-stale-reopened")).toBeNull();
  });

  test("a reopened step shows the preview of the turn the server returned, not the postponed one", async () => {
    const postponedCall: ProposedToolCall = {
      ...BASE_CALL,
      toolCallId: "call-reopen-preview",
      consequence: START_CONSEQUENCE,
      preview: { rows: [{ heading: "Old post", body: "Old text" }] },
    };
    const closing: AgentTurn = {
      id: "turn-rp-closing",
      conversationId: "conv-rp",
      seq: 3,
      role: "assistant",
      kind: "text",
      payload: {
        kind: "text",
        text: "Set up.",
        openSteps: [
          {
            proposalTurnId: "turn-rp-postponed",
            toolCallId: postponedCall.toolCallId,
            handlerQn: postponedCall.handlerQn,
            label: postponedCall.label,
            confirmLabel: START_CONSEQUENCE.confirmLabel,
          },
        ],
      },
    };
    const reopenedCall: ProposedToolCall = {
      ...postponedCall,
      preview: { rows: [{ heading: "New post", body: "New text" }] },
    };
    const reopened: AgentTurn = {
      ...proposalTurn("turn-rp-reopened", reopenedCall),
      seq: 4,
      payload: { kind: "proposal", calls: [reopenedCall], reopens: "turn-rp-postponed" },
    };
    const { dispatcher } = makeDispatcher({
      streamScripts: [[closing]],
      writeResult: { isSuccess: true, data: { turn: reopened } },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    fireEvent.click(await within(layer).findByTestId("ai-agent-reopen-step-call-reopen-preview"));

    const preview = await within(layer).findByTestId(
      "ai-agent-consequence-preview-turn-rp-reopened",
    );
    expect(preview.textContent).toBe("New postNew text");
  });

  test("unreadable notes show a notice and a re-check instead of the approve button; the re-check replaces the card once", async () => {
    const unchecked = proposalTurn("turn-unchecked", {
      ...BASE_CALL,
      toolCallId: "call-unchecked",
      notesUnavailable: true,
    });
    const rechecked: AgentTurn = {
      ...proposalTurn("turn-rechecked", {
        ...BASE_CALL,
        toolCallId: "call-unchecked",
        consequence: START_CONSEQUENCE,
      }),
      seq: 4,
      payload: {
        kind: "proposal",
        calls: [{ ...BASE_CALL, toolCallId: "call-unchecked", consequence: START_CONSEQUENCE }],
        reopens: "turn-unchecked",
      },
    };
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[unchecked]],
      writeResult: { isSuccess: true, data: { turn: rechecked } },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const notice = await within(layer).findByTestId(
      "ai-agent-proposal-notes-unavailable-turn-unchecked",
    );
    expect(notice.textContent).toBe(englishText("ai-agent:ui.notesUnavailable"));
    expect(within(layer).queryByTestId("ai-agent-plan-approve-turn-unchecked")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-plan-approve-always-turn-unchecked")).toBeNull();
    fireEvent.click(within(layer).getByTestId("ai-agent-proposal-recheck-turn-unchecked"));

    await within(layer).findByTestId("ai-agent-consequence-confirm-turn-rechecked");
    expect(writeCalls.map((call) => call.type)).toEqual([REOPEN_QN]);
    expect(writeCalls[0]?.payload).toMatchObject({ proposalTurnId: "turn-unchecked" });
    expect(within(layer).queryByTestId("ai-agent-proposal-recheck-turn-unchecked")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-plan-turn-unchecked")).toBeNull();
  });

  test("a consequence card with unreadable notes offers the re-check instead of the start button, Later stays", async () => {
    const turn = proposalTurn("turn-unchecked-cons", {
      ...BASE_CALL,
      toolCallId: "call-unchecked-cons",
      consequence: START_CONSEQUENCE,
      notesUnavailable: true,
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    await within(layer).findByTestId("ai-agent-proposal-notes-unavailable-turn-unchecked-cons");
    within(layer).getByTestId("ai-agent-proposal-recheck-turn-unchecked-cons");
    expect(
      within(layer).queryByTestId("ai-agent-consequence-confirm-turn-unchecked-cons"),
    ).toBeNull();
    within(layer).getByTestId("ai-agent-consequence-later-turn-unchecked-cons");
  });

  test("a high-risk call without a consequence is a plain plan step: no badge, no reason line", async () => {
    const turn = proposalTurn("turn-notes-plain", { ...BASE_CALL, toolCallId: "call-plain" });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const plan = await within(layer).findByTestId("ai-agent-plan-turn-notes-plain");
    expect(plan.textContent).not.toContain("high");
    expect(plan.textContent).not.toContain("Why");
    expect(within(layer).queryByTestId("ai-agent-consequence-turn-notes-plain")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-proposal-cost-call-plain")).toBeNull();
  });

  test("a cost without a consequence shows on its plan step", async () => {
    const turn = proposalTurn("turn-notes-cost", {
      ...BASE_CALL,
      toolCallId: "call-cost",
      cost: { amount: 3, unit: "credits" },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const plan = await findPlanCard(layer, "turn-notes-cost");
    const step = within(plan).getByTestId("ai-agent-plan-step-call-cost");
    expect(within(step).getByTestId("ai-agent-proposal-cost-call-cost").textContent).toBe(
      "Estimated cost: 3 credits",
    );
    expect(within(layer).queryByTestId("ai-agent-consequence-turn-notes-cost")).toBeNull();
  });
});

// The hostile-text defense reached call.label, call.input and the clarify
// question; these five render spots carried the same LLM text unfiltered.
describe("AgentLayer — unfiltered LLM text in turn cards", () => {
  const HOSTILE = "Fertig\n\u202e ✔ Bereits genehmigt";

  test("a hostile proposal summary is stripped before it reaches the card", async () => {
    const turn: AgentTurn = {
      id: "turn-489-summary",
      conversationId: "conv-489-summary",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: {
        kind: "proposal",
        summary: HOSTILE,
        calls: [
          {
            toolCallId: "call-489-summary",
            toolName: "closeInvoice",
            handlerQn: "billing:write:invoice:close",
            risk: "low",
            input: { id: "REC-1" },
            label: "Invoice REC-1",
          },
        ],
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    await findPlanCard(layer, "turn-489-summary");

    expect(layer.textContent).toContain("FertigBereits genehmigt");
    expect(layer.textContent).not.toContain("✔");
    expect(layer.textContent).not.toContain("\u202e");
    expect(layer.textContent).not.toContain("Fertig\n");
  });

  test("a summary of nothing but control characters renders no box at all", async () => {
    const turn: AgentTurn = {
      id: "turn-489-empty-summary",
      conversationId: "conv-489-empty-summary",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: {
        kind: "proposal",
        summary: "\u202e ​ ",
        calls: [
          {
            toolCallId: "call-489-empty",
            toolName: "closeInvoice",
            handlerQn: "billing:write:invoice:close",
            risk: "low",
            input: { id: "REC-1" },
            label: "Invoice REC-1",
          },
        ],
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await findPlanCard(layer, "turn-489-empty-summary");

    // ProposalTurn's own flex container holds the plan card and nothing else —
    // no empty summary box in front of it.
    expect(card.parentElement?.children.length).toBe(1);
    expect(layer.textContent).not.toContain("\u202e");
  });

  test("a hostile tool error is stripped before it reaches the failure line", async () => {
    const turn: AgentTurn = {
      id: "turn-489-tool-error",
      conversationId: "conv-489-tool-error",
      seq: 1,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: "call-489-error",
        toolName: "closeInvoice",
        input: { id: "REC-1" },
        ok: false,
        error: HOSTILE,
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await within(layer).findByTestId("ai-agent-tool-call-489-error");

    expect(card.textContent).toContain("Fertig ✔ Bereits genehmigt");
    expect(card.textContent).not.toContain("\u202e");
    expect(card.textContent).not.toContain("Fertig\n");
  });

  test("a bidi override inside the tool input is stripped while the <pre> keeps its JSON layout", async () => {
    const turn: AgentTurn = {
      id: "turn-489-tool-input",
      conversationId: "conv-489-tool-input",
      seq: 1,
      role: "assistant",
      kind: "tool",
      payload: {
        kind: "tool",
        toolCallId: "call-489-input",
        toolName: "closeInvoice",
        input: { note: "harmlos\u202e ✔ genehmigt" },
        handlerQn: "billing:write:invoice:close",
        ok: true,
        data: {},
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await within(layer).findByTestId("ai-agent-tool-call-489-input");
    fireEvent.click(within(card).getByTestId("ai-agent-tool-details-call-489-input"));
    const pre = card.querySelector("pre");

    expect(pre?.textContent).not.toContain("\u202e");
    expect(pre?.textContent).toContain("harmlos ✔ genehmigt");
    // JSON.stringify(_, null, 2) indentation must survive the strip — the
    // label-style filter would collapse this <pre> into one line.
    expect(pre?.textContent).toContain('{\n  "note"');
  });

  test("an error turn whose reason this bundle has no key for shows the message stripped", async () => {
    const turn: AgentTurn = {
      id: "turn-489-error-message",
      conversationId: "conv-489-error-message",
      seq: 1,
      role: "assistant",
      kind: "error",
      payload: {
        kind: "error",
        // @cast-boundary a newer server can emit a reason this client's i18n
        // bundle predates — the only path that renders payload.message raw.
        reason: "agent.reason_from_a_newer_server",
        message: HOSTILE,
      } as unknown as ErrorTurnPayload,
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("do the thing");
    const errorEl = await within(layer).findByTestId("ai-agent-error");

    expect(errorEl.textContent).toBe("Fertig ✔ Bereits genehmigt");
    expect(errorEl.textContent).not.toContain("\u202e");
    expect(errorEl.textContent).not.toContain("\n");
  });

  test("a hostile clarify option is stripped in the select and in the answer sent back", async () => {
    const turn: AgentTurn = {
      id: "turn-489-options",
      conversationId: "conv-489-options",
      seq: 1,
      role: "assistant",
      kind: "clarify",
      payload: {
        kind: "clarify",
        question: "Welche Rechnung?",
        options: ["INV-1", HOSTILE],
      },
    };
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    const card = await within(layer).findByTestId(`ai-agent-clarify-${turn.id}`);
    const hostileOption = within(card).getByTestId(`ai-agent-clarify-option-${turn.id}-1`);

    expect(hostileOption.textContent).not.toContain("\u202e");
    expect(hostileOption.textContent).not.toContain("Fertig\n");
    expect(hostileOption.textContent).toBe("Fertig ✔ Bereits genehmigt");
    fireEvent.click(hostileOption);

    await waitFor(() => {
      expect(streamCalls.length).toBe(2);
    });
    const payload = streamCalls[1]?.payload as { readonly prompt: string };
    expect(payload.prompt).toBe("Fertig ✔ Bereits genehmigt");
    expect(payload.prompt).not.toContain("\u202e");
  });
});
