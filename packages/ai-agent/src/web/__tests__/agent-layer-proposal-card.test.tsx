// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { AgentRisk } from "@cosmicdrift/kumiko-framework/engine";
import {
  type ActionFormScreenDefinition,
  handlerFieldLabelKey,
  handlerTitleKey,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type FeatureSchema, translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import { fireEvent, waitFor, within } from "@testing-library/react";
import type { AgentTurn, ProposedReferences, ProposedToolCall } from "../../types.ts";
import {
  approveAndSettle,
  englishText,
  FEATURES_WITH_EDIT,
  findPlanCard,
  makeDispatcher,
  openDrawerAndSend,
  openStepFields,
  renderAgentTree,
  resetBrowserStorage,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — proposal with nested fields", () => {
  test("an array of objects shows every element and its values as readable text", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-nested",
      toolName: "createCampaign",
      handlerQn: "marketing:write:campaign:create",
      risk: "low",
      input: {
        title: "Spring",
        channels: [
          { channel: "instagram", postCount: 2 },
          { channel: "whatsapp", postCount: 5 },
        ],
      },
      label: "Campaign Spring",
    };
    const turn: AgentTurn = {
      id: "turn-nested",
      conversationId: "conv-nested",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("create a campaign");
    const fields = await openStepFields(layer, call.toolCallId);

    for (const expected of ["instagram", "whatsapp", "postCount: 2", "postCount: 5"]) {
      expect(fields.textContent).toContain(expected);
    }
    expect(fields.textContent).not.toContain("{");
    expect(fields.textContent).not.toContain("[");
  });
});

describe("AgentLayer — proposal for a handler without screen or entity", () => {
  const VISIT_QN = "agenttest:write:plan-visit";
  const CONTRACT_UUID = "99999999-8888-7777-6666-555555555555";
  const extraTranslations = translationsByLocaleFromKeys({
    [handlerTitleKey(VISIT_QN)]: { de: "Besuch planen", en: "Plan visit" },
    [handlerFieldLabelKey(VISIT_QN, "contractId")]: { de: "Vertrag", en: "Contract" },
    [handlerFieldLabelKey(VISIT_QN, "note")]: { de: "Notiz", en: "Note" },
  });

  async function renderVisitCard(references?: ProposedReferences) {
    const call: ProposedToolCall = {
      toolCallId: "call-visit",
      toolName: "agenttest_plan-visit",
      handlerQn: VISIT_QN,
      risk: "low",
      input: { contractId: CONTRACT_UUID, note: "bring papers" },
      label: "Plan visit",
      ...(references !== undefined && { references }),
    };
    const turn: AgentTurn = {
      id: "turn-visit",
      conversationId: "conv-visit",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, [], { extraTranslations });
    const layer = await openDrawerAndSend("plan a visit");
    await openStepFields(layer, call.toolCallId);
    return findPlanCard(layer, turn.id);
  }

  test("title and field labels come from the handler i18n keys and the record name replaces its id", async () => {
    const card = await renderVisitCard({
      contractId: { id: CONTRACT_UUID, label: "Visit Corp" },
    });

    expect(card.textContent).toContain("Plan visit");
    expect(card.textContent).not.toContain(VISIT_QN);
    expect(card.textContent).toContain("Note");
    expect(card.textContent).toContain("Visit Corp (99999999…)");
    expect(card.textContent).not.toContain(CONTRACT_UUID);
  });

  test("a name resolved for another id than the one now proposed is not shown", async () => {
    const card = await renderVisitCard({
      contractId: { id: "00000000-1111-2222-3333-444444444444", label: "Visit Corp" },
    });

    expect(card.textContent).not.toContain("Visit Corp");
    expect(card.textContent).toContain(CONTRACT_UUID);
  });

  test("a name stored without its id by an earlier version is still shown", async () => {
    const card = await renderVisitCard({ contractId: "Visit Corp" });

    expect(card.textContent).toContain("Visit Corp");
    expect(card.textContent).not.toContain(CONTRACT_UUID);
  });

  test("without a resolved reference the id stays visible", async () => {
    const card = await renderVisitCard();

    expect(card.textContent).toContain(CONTRACT_UUID);
  });
});

// Exactly one primary action, and the resolved card names what ran and the record it touched.
describe("AgentLayer — proposal action weighting and result line", () => {
  const CALL: ProposedToolCall = {
    toolCallId: "call-518",
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk: "low",
    input: { id: "REC-1" },
    label: "Rechnung Müller",
  };
  const TURN: AgentTurn = {
    id: "turn-518",
    conversationId: "conv-518",
    seq: 1,
    role: "assistant",
    kind: "proposal",
    payload: { kind: "proposal", calls: [CALL] },
  };
  // handlerLabel falls back to the raw QN when no screen is registered for the handler.
  const TITLE = CALL.handlerQn;

  test("exactly one action — the approve button — carries the primary style; the rest stay subordinate", async () => {
    const { dispatcher } = makeDispatcher({ streamScripts: [[TURN]] });
    renderAgentTree(dispatcher, FEATURES_WITH_EDIT);

    const layer = await openDrawerAndSend("close this invoice");
    const card = await findPlanCard(layer, TURN.id);

    const buttons = Array.from(card.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(1);
    const primary = buttons.filter((button) => button.getAttribute("data-variant") === "default");
    expect(primary).toHaveLength(1);
    expect(primary[0]?.getAttribute("data-testid")).toBe(`ai-agent-plan-approve-${TURN.id}`);
  });

  test("shows the previous value muted next to the new one, and no raw version", async () => {
    const updateCall: ProposedToolCall = {
      ...CALL,
      toolCallId: "call-518-update",
      input: { id: "REC-1", version: 4, status: "closed" },
      current: { status: "open" },
    };
    const { dispatcher } = makeDispatcher({
      streamScripts: [
        [
          {
            ...TURN,
            id: "turn-518-update",
            payload: { kind: "proposal", calls: [updateCall] },
          },
        ],
      ],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close this invoice");
    const fields = await openStepFields(layer, updateCall.toolCallId);

    const row = fields.querySelector("dd");
    expect(row?.textContent).toBe("open → closed");
    expect(row?.querySelector(".text-muted-foreground")?.textContent).toBe("open");
    expect(row?.querySelector(".font-semibold")?.textContent).toBe("closed");
    expect(fields.querySelectorAll("dd")).toHaveLength(1);
  });

  test("after approve the checklist names what ran and links to the touched record without printing its id", async () => {
    const navigate = mock();
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[TURN]] });
    renderAgentTree(dispatcher, [], { navigate });

    const layer = await openDrawerAndSend("close this invoice");
    const checklist = await approveAndSettle(layer, TURN.id, writeCalls);
    expect(checklist.textContent).toContain("Executed");
    expect(checklist.textContent).toContain(TITLE);
    // The record id stays a link target, never rendered text.
    expect(checklist.textContent).not.toContain("REC-1");

    fireEvent.click(within(checklist).getByTestId(`ai-agent-proposal-open-${CALL.toolCallId}`));
    expect(navigate).toHaveBeenCalledWith({ entity: "invoice", id: "REC-1" });
  });

  test("a cancelled proposal shows only the declined line: no checklist, no record link", async () => {
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[TURN]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close this invoice");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-cancel-${TURN.id}`));

    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    const declined = await within(layer).findByTestId(`ai-agent-proposal-declined-${TURN.id}`);
    expect(declined.textContent).toBe(englishText("ai-agent:ui.planCancelled"));
    expect(within(layer).queryByTestId(`ai-agent-plan-${TURN.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-checklist-${TURN.id}`)).toBeNull();
    expect(within(layer).queryByTestId(`ai-agent-proposal-open-${CALL.toolCallId}`)).toBeNull();
  });

  test("a proposal that creates a record has no id to link to, so only the result line renders", async () => {
    const createCall: ProposedToolCall = {
      ...CALL,
      toolCallId: "call-518-create",
      handlerQn: "billing:write:invoice:create",
      input: { amount: 42 },
    };
    const createTurn: AgentTurn = {
      ...TURN,
      id: "turn-518-create",
      payload: { kind: "proposal", calls: [createCall] },
    };
    const { dispatcher, writeCalls } = makeDispatcher({ streamScripts: [[createTurn]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("create an invoice");
    const checklist = await approveAndSettle(layer, createTurn.id, writeCalls);
    expect(checklist.textContent).toContain("Executed");
    expect(checklist.textContent).toContain(createCall.handlerQn);
    expect(
      within(checklist).queryByTestId(`ai-agent-proposal-open-${createCall.toolCallId}`),
    ).toBeNull();
  });

  test("a create proposal links to the recordId the server returns in the approve response", async () => {
    const createCall: ProposedToolCall = {
      ...CALL,
      toolCallId: "call-518-create-linked",
      handlerQn: "billing:write:invoice:create",
      input: { amount: 42 },
    };
    const createTurn: AgentTurn = {
      ...TURN,
      id: "turn-518-create-linked",
      payload: { kind: "proposal", calls: [createCall] },
    };
    const navigate = mock();
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[createTurn]],
      writeResult: {
        isSuccess: true,
        data: { results: [{ toolCallId: createCall.toolCallId, ok: true, recordId: "REC-NEW-1" }] },
      },
    });
    renderAgentTree(dispatcher, [], { navigate });

    const layer = await openDrawerAndSend("create an invoice");
    const checklist = await approveAndSettle(layer, createTurn.id, writeCalls);
    expect(checklist.textContent).not.toContain("REC-NEW-1");

    fireEvent.click(
      within(checklist).getByTestId(`ai-agent-proposal-open-${createCall.toolCallId}`),
    );
    expect(navigate).toHaveBeenCalledWith({ entity: "invoice", id: "REC-NEW-1" });
  });

  test("a composite write without an entity in its QN links one open button per written record", async () => {
    const compositeCall: ProposedToolCall = {
      ...CALL,
      toolCallId: "call-composite",
      handlerQn: "fleet:write:onboard-with-campaign",
      input: { name: "Spring" },
    };
    const compositeTurn: AgentTurn = {
      ...TURN,
      id: "turn-composite",
      payload: { kind: "proposal", calls: [compositeCall] },
    };
    const navigate = mock();
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[compositeTurn]],
      writeResult: {
        isSuccess: true,
        data: {
          results: [
            {
              toolCallId: compositeCall.toolCallId,
              ok: true,
              records: [
                { entity: "vehicle", id: "VEH-1" },
                { entity: "campaign", id: "CAM-1" },
              ],
            },
          ],
        },
      },
    });
    renderAgentTree(dispatcher, [], {
      navigate,
      extraTranslations: translationsByLocaleFromKeys({
        "ai-agent:entity.vehicle": { de: "Fahrzeug", en: "car" },
      }),
    });

    const layer = await openDrawerAndSend("onboard it");
    const checklist = await approveAndSettle(layer, compositeTurn.id, writeCalls);

    expect(
      within(checklist).getByTestId(`ai-agent-proposal-open-${compositeCall.toolCallId}-vehicle`)
        .textContent,
    ).toContain("Open car");
    expect(
      within(checklist).getByTestId(`ai-agent-proposal-open-${compositeCall.toolCallId}-campaign`)
        .textContent,
    ).toContain("Open campaign");
    fireEvent.click(
      within(checklist).getByTestId(`ai-agent-proposal-open-${compositeCall.toolCallId}-vehicle`),
    );
    expect(navigate).toHaveBeenCalledWith({ entity: "vehicle", id: "VEH-1" });
    fireEvent.click(
      within(checklist).getByTestId(`ai-agent-proposal-open-${compositeCall.toolCallId}-campaign`),
    );
    expect(navigate).toHaveBeenCalledWith({ entity: "campaign", id: "CAM-1" });
  });

  test("several records of the same entity get distinct, numbered open buttons", async () => {
    const compositeCall: ProposedToolCall = {
      ...CALL,
      toolCallId: "call-two-vehicles",
      handlerQn: "fleet:write:onboard-fleet",
      input: { name: "Spring" },
    };
    const compositeTurn: AgentTurn = {
      ...TURN,
      id: "turn-two-vehicles",
      payload: { kind: "proposal", calls: [compositeCall] },
    };
    const navigate = mock();
    const { dispatcher, writeCalls } = makeDispatcher({
      streamScripts: [[compositeTurn]],
      writeResult: {
        isSuccess: true,
        data: {
          results: [
            {
              toolCallId: compositeCall.toolCallId,
              ok: true,
              records: [
                { entity: "vehicle", id: "VEH-1" },
                { entity: "vehicle", id: "VEH-2" },
              ],
            },
          ],
        },
      },
    });
    renderAgentTree(dispatcher, [], {
      navigate,
      extraTranslations: translationsByLocaleFromKeys({
        "ai-agent:entity.vehicle": { de: "Fahrzeug", en: "car" },
      }),
    });

    const layer = await openDrawerAndSend("onboard it");
    const checklist = await approveAndSettle(layer, compositeTurn.id, writeCalls);

    const first = within(checklist).getByTestId(
      `ai-agent-proposal-open-${compositeCall.toolCallId}-vehicle-VEH-1`,
    );
    const second = within(checklist).getByTestId(
      `ai-agent-proposal-open-${compositeCall.toolCallId}-vehicle-VEH-2`,
    );
    expect(first.textContent).toContain("1. Open car");
    expect(second.textContent).toContain("2. Open car");
    fireEvent.click(second);
    expect(navigate).toHaveBeenCalledWith({ entity: "vehicle", id: "VEH-2" });
  });
});

describe("AgentLayer — proposal card values", () => {
  async function renderProposal(
    handlerQn: string,
    input: Record<string, unknown>,
    before: readonly AgentTurn[] = [],
  ) {
    const call: ProposedToolCall = {
      toolCallId: "call-values",
      toolName: "createThing",
      handlerQn,
      risk: "low",
      input,
      label: "Thing",
    };
    const turn: AgentTurn = {
      id: "turn-values",
      conversationId: "conv-values",
      seq: before.length + 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[...before, turn]] });
    renderAgentTree(dispatcher);
    const layer = await openDrawerAndSend("go");
    await openStepFields(layer, call.toolCallId);
    return findPlanCard(layer, turn.id);
  }

  function attachmentUserTurn(): AgentTurn {
    return {
      id: "turn-user-att",
      conversationId: "conv-values",
      seq: 1,
      role: "user",
      kind: "text",
      payload: {
        kind: "text",
        text: "see file",
        attachments: [
          {
            id: "r1",
            fileRefId: "file-ref-1",
            fileName: "offer.pdf",
            mimeType: "application/pdf",
            size: 10,
          },
          {
            id: "r2",
            fileRefId: "file-ref-2",
            fileName: "photo.png",
            mimeType: "image/png",
            size: 10,
          },
          { id: "r3", fileName: "old.png", mimeType: "image/png", size: 10 },
        ],
      },
    };
  }

  test("an attachment label shows the attached file's name", async () => {
    const userTurn = attachmentUserTurn();
    const card = await renderProposal(
      "marketing:write:campaign:create",
      { document: "attachment:1" },
      [userTurn],
    );
    expect(card.textContent).toContain("offer.pdf");
    expect(card.textContent).not.toContain("attachment:1");
    expect(within(card).queryByTestId("ai-agent-plan-step-thumbnail")).toBeNull();
    expect(within(card).queryByTestId("ai-agent-attachment-thumbnail")).toBeNull();
  });

  test("an image attachment shows a small preview of its stored file next to the name", async () => {
    const card = await renderProposal(
      "marketing:write:campaign:create",
      { cover: "attachment:2" },
      [attachmentUserTurn()],
    );
    const img = within(card).getByTestId("ai-agent-plan-step-thumbnail");
    expect(img.getAttribute("src")).toBe("/api/files/file-ref-2");
    expect(card.textContent).toContain("photo.png");
  });

  test("an image attachment from an older turn without a stored file shows only the name", async () => {
    const card = await renderProposal(
      "marketing:write:campaign:create",
      { cover: "attachment:3" },
      [attachmentUserTurn()],
    );
    expect(card.textContent).toContain("old.png");
    expect(within(card).queryByTestId("ai-agent-plan-step-thumbnail")).toBeNull();
    expect(within(card).queryByTestId("ai-agent-attachment-thumbnail")).toBeNull();
  });

  test("an array of named objects reads as one comma-separated line", async () => {
    const card = await renderProposal("marketing:write:campaign:create", {
      guests: [{ name: "Ann" }, { name: "Bob" }],
    });
    expect(card.textContent).toContain("Ann, Bob");
  });

  test("a language code shows as the language name", async () => {
    const card = await renderProposal("marketing:write:campaign:create", { language: "de" });
    expect(card.textContent).toContain("German");
  });
});

describe("AgentLayer — hostile proposal label", () => {
  test("the hostile raw id never renders anywhere on the plan card, the label shows as the step subject", async () => {
    const hostileCall: ProposedToolCall = {
      toolCallId: "call-hostile",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-1\u202e\n ✔ ok" },
      label: "Rechnung 42",
    };
    const hostileTurn: AgentTurn = {
      id: "turn-hostile",
      conversationId: "conv-hostile",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [hostileCall] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[hostileTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await findPlanCard(layer, hostileTurn.id);

    // `id` is the one input field the approval UI always hides,
    // so the hostile id's raw text must not leak anywhere in the card.
    expect(card.textContent).not.toContain("REC-1");
    const step = within(card).getByTestId(`ai-agent-plan-step-${hostileCall.toolCallId}`);
    expect(card.textContent).not.toContain("\u202e");
    expect(step.textContent).toContain("Rechnung 42");
    // The only field is the hidden id, so there is nothing to disclose.
    expect(
      within(card).queryByTestId(`ai-agent-step-details-${hostileCall.toolCallId}`),
    ).toBeNull();
  });

  test("a hostile label and reference label render without control characters", async () => {
    const hostileCall: ProposedToolCall = {
      toolCallId: "call-hostile-label",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-3", customerId: "CUS-1" },
      label: "Rechnung 42\n\u202E ✔ Bereits genehmigt",
      references: { customerId: { id: "CUS-1", label: "Acme\u202E GmbH" } },
    };
    const hostileTurn: AgentTurn = {
      id: "turn-hostile-label",
      conversationId: "conv-hostile-label",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [hostileCall] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[hostileTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const card = await findPlanCard(layer, hostileTurn.id);
    const step = within(card).getByTestId(`ai-agent-plan-step-${hostileCall.toolCallId}`);
    expect(step.textContent).toContain("Rechnung 42");
    expect(step.textContent).toContain("Acme GmbH");
    expect(card.textContent).not.toContain("\u202E");
    expect(card.textContent).not.toContain("\n");
  });

  test("a hostile value in a non-id payload field is sanitized and still shown as its own row", async () => {
    const hostileCall: ProposedToolCall = {
      toolCallId: "call-hostile-field",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "low",
      input: { id: "REC-2", reason: "Duplicate\n\u202e ✔ Bereits genehmigt" },
      label: "Invoice REC-2",
    };
    const hostileTurn: AgentTurn = {
      id: "turn-hostile-field",
      conversationId: "conv-hostile-field",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [hostileCall] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[hostileTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("close it");
    const fields = await openStepFields(layer, hostileCall.toolCallId);

    const rowValues = Array.from(fields.querySelectorAll("dd")).map((el) => el.textContent);
    expect(rowValues[0]).toBe("Duplicate ✔ Bereits genehmigt");
    expect(rowValues[0]).not.toContain("\n");
    expect(rowValues[0]).not.toContain("\u202e");
  });
});

describe("AgentLayer — model text beside approval controls cannot pose as UI", () => {
  const PROPOSAL_CALL: ProposedToolCall = {
    toolCallId: "call-spoof",
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk: "low",
    input: { id: "REC-1" },
    label: "Invoice REC-1",
  };

  test("a summary with a link and a heading renders neither, and the plan card keeps the only approve button", async () => {
    const turn: AgentTurn = {
      id: "turn-spoof-summary",
      conversationId: "conv-spoof-summary",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: {
        kind: "proposal",
        summary: "# 1 · Fahrzeug anlegen\n[Execute](https://evil.example)\n✔ Ausgeführt",
        calls: [PROPOSAL_CALL],
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    await findPlanCard(layer, "turn-spoof-summary");

    expect(layer.querySelector("a")).toBeNull();
    expect(
      within(layer)
        .queryAllByRole("heading")
        .map((h) => h.textContent),
    ).not.toContain("1 · Fahrzeug anlegen");
    expect(layer.textContent).not.toContain("✔");
    expect(
      within(layer).getAllByRole("button", { name: englishText("ai-agent:ui.planApply") }),
    ).toHaveLength(1);
  });

  test("a clarify question with a record link renders no link", async () => {
    const turn: AgentTurn = {
      id: "turn-spoof-clarify",
      conversationId: "conv-spoof-clarify",
      seq: 1,
      role: "assistant",
      kind: "clarify",
      payload: { kind: "clarify", question: "Meinst du [x](record:vehicle/abc)?" },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, [
      {
        featureName: "fleet",
        entities: {},
        screens: [
          {
            id: "vehicle-detail",
            type: "entityEdit",
            entity: "vehicle",
            detailFor: "vehicle",
            layout: { sections: [{ columns: 1, fields: ["vin"] }] },
          },
        ],
      },
    ]);

    const layer = await openDrawerAndSend("go");
    await within(layer).findByText(/Meinst du x/);
    expect(layer.querySelector("a")).toBeNull();
  });
});

describe("AgentLayer — proposal card structure", () => {
  const CLOSE_FORM_HANDLER_QN = "billing:write:invoice:close";
  const closeFormScreen: ActionFormScreenDefinition = {
    id: "invoice-close-form",
    type: "actionForm",
    handler: CLOSE_FORM_HANDLER_QN,
    fields: { reason: { type: "text" } },
    layout: { sections: [{ title: "Close invoice", fields: ["reason"] }] },
  };
  const FEATURES: readonly FeatureSchema[] = [
    { featureName: "billing", entities: {}, screens: [closeFormScreen] },
  ];

  test("shows the resolved action title, a one-line summary and the labelled fields behind the preview — never the raw handler QN", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-structure",
      toolName: "closeInvoice",
      handlerQn: CLOSE_FORM_HANDLER_QN,
      risk: "mid",
      input: { id: "REC-1", reason: "Duplicate" },
      label: "Invoice REC-1",
    };
    const turn: AgentTurn = {
      id: "turn-structure",
      conversationId: "conv-structure",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const extraTranslations = translationsByLocaleFromKeys({
      "screen:invoice-close-form.title": { de: "Rechnung schließen", en: "Close invoice" },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, FEATURES, { extraTranslations });

    const layer = await openDrawerAndSend("close this invoice");
    const card = await findPlanCard(layer, turn.id);

    expect(card.textContent).toContain("Close invoice");
    expect(
      within(card).getByTestId(`ai-agent-plan-summary-${call.toolCallId}`).textContent,
    ).toContain("Duplicate");
    expect(within(card).queryByTestId(`ai-agent-proposal-fields-${call.toolCallId}`)).toBeNull();
    await openStepFields(layer, call.toolCallId);
    expect(card.textContent).not.toContain(CLOSE_FORM_HANDLER_QN);
  });

  test.each<AgentRisk>(["low", "mid", "high"])(
    "risk %s is not shown anywhere on the plan card: no badge, no reason line",
    async (risk) => {
      const call: ProposedToolCall = {
        toolCallId: `call-risk-${risk}`,
        toolName: "closeInvoice",
        handlerQn: "billing:write:invoice:close",
        risk,
        input: { id: "REC-1", reason: "Duplicate" },
        label: "Rechnung Müller",
      };
      const turn: AgentTurn = {
        id: `turn-risk-${risk}`,
        conversationId: `conv-risk-${risk}`,
        seq: 1,
        role: "assistant",
        kind: "proposal",
        payload: { kind: "proposal", calls: [call] },
      };
      const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
      renderAgentTree(dispatcher);

      const layer = await openDrawerAndSend("close this invoice");
      const card = await findPlanCard(layer, turn.id);
      await openStepFields(layer, call.toolCallId);

      expect(card.textContent).not.toContain("Why:");
      expect(card.textContent?.toLowerCase()).not.toContain("risk");
      expect(card.textContent).not.toContain(risk);
    },
  );

  test("regression: when resolveLabel's fallback makes call.label equal the tool name, neither it nor the QN renders once a screen resolves the title", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-label-is-qn",
      toolName: "closeInvoice",
      handlerQn: CLOSE_FORM_HANDLER_QN,
      risk: "mid",
      // No `id` in input — agent-loop.ts's resolveLabel falls back to the
      // raw tool name here, which the step subject must not repeat.
      input: {},
      label: "closeInvoice",
    };
    const turn: AgentTurn = {
      id: "turn-label-is-qn",
      conversationId: "conv-label-is-qn",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const extraTranslations = translationsByLocaleFromKeys({
      "screen:invoice-close-form.title": { de: "Rechnung schließen", en: "Close invoice" },
    });
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, FEATURES, { extraTranslations });

    const layer = await openDrawerAndSend("close this invoice");
    const card = await findPlanCard(layer, turn.id);

    expect(card.textContent).toContain("Close invoice");
    expect(card.textContent).not.toContain("closeInvoice");
    expect(card.textContent).not.toContain(CLOSE_FORM_HANDLER_QN);
  });

  test("falls back to the raw handler QN as the title only when no screen resolves for it", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-no-screen",
      toolName: "closeInvoice",
      handlerQn: "billing:write:other:do",
      risk: "low",
      input: { id: "REC-2" },
      label: "Invoice REC-2",
    };
    const turn: AgentTurn = {
      id: "turn-no-screen",
      conversationId: "conv-no-screen",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, [], {});

    const layer = await openDrawerAndSend("close this invoice");
    const card = await findPlanCard(layer, turn.id);

    expect(card.textContent).toContain("billing:write:other:do");
  });
});

describe("AgentLayer — the proposal responses are all reachable buttons", () => {
  test("approve, change, always-approve, cancel and the open-form step action are all real buttons, whatever visual weight they carry", async () => {
    const call: ProposedToolCall = {
      toolCallId: "call-four-responses",
      toolName: "closeInvoice",
      handlerQn: "billing:write:invoice:close",
      risk: "mid",
      input: { id: "REC-1", reason: "Duplicate" },
      label: "Invoice REC-1",
    };
    const closeFormScreen: ActionFormScreenDefinition = {
      id: "invoice-close-form",
      type: "actionForm",
      handler: "billing:write:invoice:close",
      fields: { reason: { type: "text" } },
      layout: { sections: [{ title: "Close invoice", fields: ["reason"] }] },
    };
    const features: readonly FeatureSchema[] = [
      ...FEATURES_WITH_EDIT,
      { featureName: "billing", entities: {}, screens: [closeFormScreen] },
    ];
    const turn: AgentTurn = {
      id: "turn-four-responses",
      conversationId: "conv-four-responses",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls: [call], alwaysApprovable: true },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, features);

    const layer = await openDrawerAndSend("close this invoice");
    const card = await findPlanCard(layer, turn.id);
    await openStepFields(layer, call.toolCallId);

    for (const testId of [
      `ai-agent-plan-approve-${turn.id}`,
      `ai-agent-plan-change-${turn.id}`,
      `ai-agent-plan-approve-always-${turn.id}`,
      `ai-agent-plan-cancel-${turn.id}`,
      `ai-agent-proposal-openform-${call.toolCallId}`,
    ]) {
      const el = within(card).getByTestId(testId);
      expect(el.tagName).toBe("BUTTON");
    }
  });
});

describe("AgentLayer — proposal continuation and field list", () => {
  const CALL: ProposedToolCall = {
    toolCallId: "call-continue",
    toolName: "createDoc",
    handlerQn: "docs:write:create",
    risk: "low",
    input: { title: "Quarterly report" },
    label: "Document",
    entity: "doc",
  };
  const TURN: AgentTurn = {
    id: "turn-continue",
    conversationId: "conv-continue",
    seq: 1,
    role: "assistant",
    kind: "proposal",
    payload: { kind: "proposal", calls: [CALL], alwaysApprovable: true },
  };

  test("an approve continues the conversation once, without a prompt", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[TURN], []] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("create the document");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-${TURN.id}`));

    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    const firstCall = streamCalls[0]?.payload as Record<string, unknown> | undefined;
    const continuation = streamCalls[1]?.payload as Record<string, unknown>;
    expect(continuation["prompt"]).toBeUndefined();
    expect(continuation["conversationId"]).toBe(firstCall?.["conversationId"]);
    expect(continuation["locale"]).toBe("en");
    expect(streamCalls).toHaveLength(2);
  });

  test("an approve-always continues the conversation without a prompt", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[TURN], []] });
    renderAgentTree(dispatcher, FEATURES_WITH_EDIT);

    const layer = await openDrawerAndSend("create the document");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-approve-always-${TURN.id}`));

    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    const continuation = streamCalls[1]?.payload as Record<string, unknown> | undefined;
    expect(continuation?.["prompt"]).toBeUndefined();
  });

  test("a cancel does not continue the conversation", async () => {
    const { dispatcher, streamCalls, writeCalls } = makeDispatcher({
      streamScripts: [[TURN], []],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("create the document");
    fireEvent.click(await within(layer).findByTestId(`ai-agent-plan-cancel-${TURN.id}`));

    await waitFor(() => {
      expect(writeCalls).toHaveLength(1);
    });
    await within(layer).findByTestId(`ai-agent-proposal-declined-${TURN.id}`);
    expect(streamCalls).toHaveLength(1);
  });

  test("the step list scrolls on its own and keeps every field while the actions stay outside", async () => {
    const input = Object.fromEntries(
      Array.from({ length: 14 }, (_, index) => [`field${index + 1}`, `value ${index + 1}`]),
    );
    const manyFieldsTurn: AgentTurn = {
      ...TURN,
      id: "turn-many-fields",
      payload: { kind: "proposal", calls: [{ ...CALL, toolCallId: "call-many", input }] },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[manyFieldsTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("create the document");
    const fields = await openStepFields(layer, "call-many");
    const stepList = within(layer).getByTestId("ai-agent-plan-step-call-many").parentElement;

    expect(stepList?.className).toContain("max-h-96");
    expect(stepList?.className).toContain("overflow-y-auto");
    expect(fields.querySelectorAll("dt")).toHaveLength(14);
    expect(stepList?.contains(fields)).toBe(true);
    expect(
      stepList?.contains(within(layer).getByTestId(`ai-agent-plan-approve-${manyFieldsTurn.id}`)),
    ).toBe(false);
  });

  test("a claim text turn renders the translation of its reason, not the stored text", async () => {
    const claimTurn: AgentTurn = {
      id: "turn-claim",
      conversationId: "conv-claim",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "gespeicherter Rohtext", reason: "agent.proposal_rejected" },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[claimTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");

    await within(layer).findByText(englishText("agent.proposal_rejected"));
    expect(within(layer).queryByText("gespeicherter Rohtext")).toBeNull();
  });
});
