// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TURN_STREAM_QN } from "../../constants.ts";
import type { AgentTurn, ProposedToolCall } from "../../types.ts";
import { AGENT_REASONS } from "../../types.ts";
import { CONVERSATION_ID_STORAGE_KEY } from "../agent-provider.tsx";
import { OPEN_STORAGE_KEY } from "../window-mode.ts";
import {
  makeDispatcher,
  openDrawerAndSend,
  renderAgentTree,
  resetBrowserStorage,
  type StreamCall,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — clarify", () => {
  const CLARIFY_TURN: AgentTurn = {
    id: "turn-clarify-1",
    conversationId: "conv-clarify",
    seq: 1,
    role: "assistant",
    kind: "clarify",
    payload: {
      kind: "clarify",
      question: "Which invoice?",
      options: ["INV-1", "INV-2"],
    },
  };

  test("options render as radios; submitting one starts a second stream call carrying answersTurnId + the chosen option as prompt", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [[CLARIFY_TURN], []],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");

    fireEvent.click(
      await within(layer).findByTestId(`ai-agent-clarify-option-${CLARIFY_TURN.id}-1`),
    );

    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    const secondCall = streamCalls[1] as StreamCall;
    expect(secondCall.type).toBe(TURN_STREAM_QN);
    const payload = secondCall.payload as { answersTurnId?: string; prompt?: string };
    expect(payload.answersTurnId).toBe(CLARIFY_TURN.id);
    expect(payload.prompt).toBe("INV-2");
  });

  describe("options with previews", () => {
    const PREVIEW_TURN: AgentTurn = {
      id: "turn-clarify-preview",
      conversationId: "conv-clarify-preview",
      seq: 1,
      role: "assistant",
      kind: "clarify",
      payload: {
        kind: "clarify",
        question: "Hat der Golf eine Anhängerkupplung?",
        options: [
          { label: "Ja", preview: "Der Golf hat eine Anhängerkupplung." },
          { label: "Nein", preview: "Der Golf hat keine Anhängerkupplung." },
        ],
      },
    };

    test("buttons, previews and the write-own link render; a click sends the option label", async () => {
      const { dispatcher, streamCalls } = makeDispatcher({
        streamScripts: [[PREVIEW_TURN], []],
      });
      renderAgentTree(dispatcher);

      const layer = await openDrawerAndSend("please clarify");

      const preview = await within(layer).findByTestId(
        `ai-agent-clarify-preview-${PREVIEW_TURN.id}-1`,
      );
      expect(preview.textContent).toContain("Der Golf hat keine Anhängerkupplung.");
      expect(preview.textContent).toContain("Nein");
      expect(
        within(layer).getByTestId(`ai-agent-clarify-write-own-${PREVIEW_TURN.id}`).textContent,
      ).toBe("Write it myself");
      expect(within(layer).queryByRole("textbox", { name: /Custom answer/ })).toBeNull();
      expect(within(layer).queryByTestId(`ai-agent-clarify-submit-${PREVIEW_TURN.id}`)).toBeNull();

      fireEvent.click(within(layer).getByTestId(`ai-agent-clarify-option-${PREVIEW_TURN.id}-1`));

      await waitFor(() => {
        expect(streamCalls).toHaveLength(2);
      });
      const payload = (streamCalls[1] as StreamCall).payload as { prompt?: string };
      expect(payload.prompt).toBe("Nein");
    });

    test("the write-own link opens the free-text field with the answer button", async () => {
      const { dispatcher } = makeDispatcher({ streamScripts: [[PREVIEW_TURN]] });
      renderAgentTree(dispatcher);

      const layer = await openDrawerAndSend("please clarify");
      fireEvent.click(
        await within(layer).findByTestId(`ai-agent-clarify-write-own-${PREVIEW_TURN.id}`),
      );

      await within(layer).findByRole("textbox", { name: /Custom answer/ });
      within(layer).getByTestId(`ai-agent-clarify-submit-${PREVIEW_TURN.id}`);
      expect(
        within(layer).queryByTestId(`ai-agent-clarify-write-own-${PREVIEW_TURN.id}`),
      ).toBeNull();
    });

    test("question and options share one framed card", async () => {
      const { dispatcher } = makeDispatcher({ streamScripts: [[PREVIEW_TURN]] });
      renderAgentTree(dispatcher);

      const layer = await openDrawerAndSend("please clarify");
      const card = await within(layer).findByTestId(`ai-agent-clarify-${PREVIEW_TURN.id}`);
      within(card).getByText("Hat der Golf eine Anhängerkupplung?");
      within(card).getByTestId(`ai-agent-clarify-option-${PREVIEW_TURN.id}-0`);
    });

    test("more options than buttons show their previews above the select", async () => {
      const manyTurn: AgentTurn = {
        ...PREVIEW_TURN,
        id: "turn-clarify-preview-many",
        payload: {
          kind: "clarify",
          question: "Welche Farbe?",
          options: ["Rot", "Blau", "Grün", "Weiß", "Schwarz"].map((label) => ({
            label,
            preview: `Der Golf ist ${label}.`,
          })),
        },
      };
      const { dispatcher } = makeDispatcher({ streamScripts: [[manyTurn]] });
      renderAgentTree(dispatcher);

      const layer = await openDrawerAndSend("please clarify");

      const preview = await within(layer).findByTestId(`ai-agent-clarify-preview-${manyTurn.id}-4`);
      expect(preview.textContent).toContain("Der Golf ist Schwarz.");
      expect(within(layer).queryByTestId(`ai-agent-clarify-option-${manyTurn.id}-0`)).toBeNull();
    });

    test("string options render as buttons without previews", async () => {
      const { dispatcher } = makeDispatcher({ streamScripts: [[CLARIFY_TURN]] });
      renderAgentTree(dispatcher);

      const layer = await openDrawerAndSend("please clarify");

      await within(layer).findByTestId(`ai-agent-clarify-option-${CLARIFY_TURN.id}-0`);
      expect(within(layer).queryByTestId(/^ai-agent-clarify-preview-/)).toBeNull();
    });
  });

  test("text-delta frames before the turn are ignored; only the persisted turn renders", async () => {
    const { dispatcher } = makeDispatcher({
      streamScripts: [
        [
          { frameType: "text-delta", text: "DRAFT-ONLY-TEXT" },
          { frameType: "text-delta", text: " more" },
          CLARIFY_TURN,
        ],
      ],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");

    await within(layer).findByTestId(`ai-agent-clarify-option-${CLARIFY_TURN.id}-1`);
    expect(within(layer).queryByText(/DRAFT-ONLY-TEXT/)).toBeNull();
  });

  test("text-delta frames grow a draft bubble that the persisted text turn replaces", async () => {
    const finalTurn: AgentTurn = {
      id: "turn-draft-final",
      conversationId: "conv-draft",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Zwei Rechnungen sind fällig. Beide laufen am Freitag ab." },
    };
    let release: () => void = () => {};
    const streamGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { dispatcher } = makeDispatcher({
      streamScripts: [
        [{ frameType: "text-delta", text: "Zwei Rechnungen sind fällig." }, finalTurn],
      ],
      streamGate,
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("Welche Rechnungen sind fällig?");

    const draft = await within(layer).findByTestId("ai-agent-draft");
    expect(draft.textContent).toBe("Zwei Rechnungen sind fällig.");

    release();
    await waitFor(() => {
      expect(within(layer).queryByTestId("ai-agent-draft")).toBeNull();
    });
    expect(within(layer).getAllByText(/Zwei Rechnungen sind fällig/)).toHaveLength(1);
    within(layer).getByText(/Beide laufen am Freitag ab/);
  });

  test("a pending line shows while the stream has produced no text yet", async () => {
    const streamGate = new Promise<void>(() => {});
    const { dispatcher } = makeDispatcher({ streamScripts: [[]], streamGate });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("Welche Rechnungen sind fällig?");

    expect((await within(layer).findByTestId("ai-agent-pending")).textContent).toContain(
      "Thinking",
    );
    expect((await within(layer).findByRole("status")).textContent).toContain("Thinking");
    expect(within(layer).queryByTestId("ai-agent-draft")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-empty-state")).toBeNull();
  });

  test("no pending line while a draft is already streaming", async () => {
    let release: () => void = () => {};
    const streamGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const finalTurn: AgentTurn = {
      id: "turn-pending-final",
      conversationId: "conv-pending",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Zwei Rechnungen." },
    };
    const { dispatcher } = makeDispatcher({
      streamScripts: [[{ frameType: "text-delta", text: "Zwei Rechnungen." }, finalTurn]],
      streamGate,
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("Welche Rechnungen sind fällig?");

    await within(layer).findByTestId("ai-agent-draft");
    expect(within(layer).queryByTestId("ai-agent-pending")).toBeNull();
    release();
  });

  test("the trigger keeps its label and shortcut hint in the DOM, only hidden visually under md", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    const trigger = await screen.findByTestId("ai-agent-trigger");

    expect(trigger.textContent).toContain("AI");
    expect(trigger.textContent).toContain("⌘K");
    expect(trigger.querySelector(".max-md\\:sr-only")).not.toBeNull();
  });

  test("a question carrying a bidi override and a fake newline+checkmark is sanitized in both render spots", async () => {
    const hostileTurn: AgentTurn = {
      id: "turn-clarify-hostile",
      conversationId: "conv-clarify-hostile",
      seq: 1,
      role: "assistant",
      kind: "clarify",
      payload: {
        kind: "clarify",
        question: "Welche Rechnung?\n\u202e ✔ Bereits genehmigt",
        options: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"],
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[hostileTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    const card = await within(layer).findByTestId(`ai-agent-clarify-${hostileTurn.id}`);

    const questionText = card.querySelector("p")?.textContent;
    expect(questionText).toBe("Welche Rechnung?Bereits genehmigt");
    expect(questionText).not.toContain("✔");
    expect(questionText).not.toContain("\n");
    expect(questionText).not.toContain("\u202e");

    const fieldLabel = card.querySelector("label");
    expect(fieldLabel?.textContent).toBe("Welche Rechnung? ✔ Bereits genehmigt");
    expect(fieldLabel?.textContent).not.toContain("\n");
    expect(fieldLabel?.textContent).not.toContain("\u202e");
  });
});

describe("AgentLayer — clarify card", () => {
  const CLARIFY_BUBBLE_TURN: AgentTurn = {
    id: "turn-clarify-bubble",
    conversationId: "conv-clarify-bubble",
    seq: 1,
    role: "assistant",
    kind: "clarify",
    payload: {
      kind: "clarify",
      question: "Which component should the incident be filed against?",
      options: ["Public API", "Web Dashboard", "Background Jobs"],
    },
  };

  test("the question, the option buttons and the write-own link sit in one card", async () => {
    const { dispatcher } = makeDispatcher({ streamScripts: [[CLARIFY_BUBBLE_TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("open an incident");
    const card = await within(layer).findByTestId(`ai-agent-clarify-${CLARIFY_BUBBLE_TURN.id}`);
    within(card).getByText("Which component should the incident be filed against?", {
      selector: "p",
    });
    expect(within(card).getAllByTestId(/^ai-agent-clarify-option-/)).toHaveLength(3);
    within(card).getByTestId(`ai-agent-clarify-write-own-${CLARIFY_BUBBLE_TURN.id}`);
    expect(card.className).not.toContain("self-start");
  });
});

describe("AgentLayer — clarify answered state and options", () => {
  const OPTIONS_TURN: AgentTurn = {
    id: "turn-clarify-answered",
    conversationId: "conv-clarify-answered",
    seq: 1,
    role: "assistant",
    kind: "clarify",
    payload: { kind: "clarify", question: "Which invoice?", options: ["INV-1", "INV-2"] },
  };

  test("after answering, the controls lock so a second click cannot start another run", async () => {
    const answerTurn: AgentTurn = {
      id: "turn-clarify-answer-lock",
      conversationId: OPTIONS_TURN.conversationId,
      seq: 2,
      role: "user",
      kind: "text",
      payload: { kind: "text", text: "INV-1" },
      answersTurnId: OPTIONS_TURN.id,
    };
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [[OPTIONS_TURN], [answerTurn]],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    const first = (await within(layer).findByTestId(
      `ai-agent-clarify-option-${OPTIONS_TURN.id}-0`,
    )) as HTMLButtonElement;
    fireEvent.click(first);
    fireEvent.click(first);

    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    await within(layer).findByTestId(`ai-agent-clarify-answered-${OPTIONS_TURN.id}`);
    fireEvent.click(first);
    expect(streamCalls).toHaveLength(2);
    const [chosen, other] = within(layer).getAllByTestId(
      /^ai-agent-clarify-option-/,
    ) as HTMLButtonElement[];
    expect(chosen?.disabled).toBe(true);
    expect(other?.disabled).toBe(true);
  });

  test("after a reload an answered question shows its answer locked, with a badge and no submit button", async () => {
    const storedId = "6c1b0a52-7d1e-4c55-9d6b-0c0f3a1b7e22";
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, storedId);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({
      conversationTurns: [
        { ...OPTIONS_TURN, conversationId: storedId },
        {
          id: "turn-clarify-answer",
          conversationId: storedId,
          seq: 2,
          role: "user",
          kind: "text",
          payload: { kind: "text", text: "INV-2" },
          answersTurnId: OPTIONS_TURN.id,
        },
      ],
    });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByTestId(`ai-agent-clarify-answered-${OPTIONS_TURN.id}`);
    expect(within(layer).queryByTestId(`ai-agent-clarify-submit-${OPTIONS_TURN.id}`)).toBeNull();
    const buttons = within(layer).getAllByTestId(
      /^ai-agent-clarify-option-/,
    ) as HTMLButtonElement[];
    expect(buttons.map((button) => button.disabled)).toEqual([true, true]);
  });

  test("after a reload the option that was answered stays marked as pressed", async () => {
    const storedId = "8e3d0a52-7d1e-4c55-9d6b-0c0f3a1b7e24";
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, storedId);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({
      conversationTurns: [
        { ...OPTIONS_TURN, conversationId: storedId },
        {
          id: "turn-clarify-answer-reload-pressed",
          conversationId: storedId,
          seq: 2,
          role: "user",
          kind: "text",
          payload: { kind: "text", text: "INV-2" },
          answersTurnId: OPTIONS_TURN.id,
        },
      ],
    });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByTestId(`ai-agent-clarify-answered-${OPTIONS_TURN.id}`);
    const chosen = within(layer).getByTestId(`ai-agent-clarify-option-${OPTIONS_TURN.id}-1`);
    const other = within(layer).getByTestId(`ai-agent-clarify-option-${OPTIONS_TURN.id}-0`);
    expect(chosen.getAttribute("aria-pressed")).toBe("true");
    expect(other.getAttribute("aria-pressed")).toBe("false");
  });

  test("after a reload a free-text answer that matches no option stands in the text field, all options disabled", async () => {
    const storedId = "7d2c0a52-7d1e-4c55-9d6b-0c0f3a1b7e23";
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, storedId);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({
      conversationTurns: [
        { ...OPTIONS_TURN, conversationId: storedId },
        {
          id: "turn-clarify-answer-free",
          conversationId: storedId,
          seq: 2,
          role: "user",
          kind: "text",
          payload: { kind: "text", text: "INV-99" },
          answersTurnId: OPTIONS_TURN.id,
        },
      ],
    });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByTestId(`ai-agent-clarify-answered-${OPTIONS_TURN.id}`);
    const field = within(layer).getByTestId(`ai-agent-clarify-${OPTIONS_TURN.id}`);
    const textField = field.querySelector(
      `#ai-agent-clarify-freetext-${OPTIONS_TURN.id}`,
    ) as HTMLInputElement;
    expect(textField.value).toBe("INV-99");
    expect(textField.disabled).toBe(true);
    for (const button of within(layer).getAllByTestId(/^ai-agent-clarify-option-/)) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  test("a stream that delivers the answer turn locks the card with the given answer", async () => {
    const answerTurn: AgentTurn = {
      id: "turn-clarify-answer-live",
      conversationId: OPTIONS_TURN.conversationId,
      seq: 2,
      role: "user",
      kind: "text",
      payload: { kind: "text", text: "INV-1" },
      answersTurnId: OPTIONS_TURN.id,
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[OPTIONS_TURN], [answerTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    fireEvent.click(
      await within(layer).findByTestId(`ai-agent-clarify-option-${OPTIONS_TURN.id}-0`),
    );

    await within(layer).findByTestId(`ai-agent-clarify-answered-${OPTIONS_TURN.id}`);
    expect(within(layer).queryByTestId(`ai-agent-clarify-submit-${OPTIONS_TURN.id}`)).toBeNull();
    const locked = within(layer).getAllByTestId(/^ai-agent-clarify-option-/) as HTMLButtonElement[];
    expect(locked.map((button) => button.disabled)).toEqual([true, true]);
  });

  test("options that strip to nothing are dropped and look-alike duplicates collapse", async () => {
    const turn: AgentTurn = {
      ...OPTIONS_TURN,
      id: "turn-clarify-dedupe",
      payload: {
        kind: "clarify",
        question: "Which invoice?",
        options: ["INV-1", "INV-​1", "\u202e", "INV-2"],
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    const buttons = await within(layer).findAllByTestId(/^ai-agent-clarify-option-/);
    expect(buttons.map((button) => button.textContent)).toEqual(["INV-1", "INV-2"]);
  });

  test("five options keep the select", async () => {
    const turn: AgentTurn = {
      ...OPTIONS_TURN,
      id: "turn-clarify-five",
      payload: {
        kind: "clarify",
        question: "Which invoice?",
        options: ["INV-1", "INV-2", "INV-3", "INV-4", "INV-5"],
      },
    };
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    const card = await within(layer).findByTestId(`ai-agent-clarify-${turn.id}`);
    await waitFor(() => {
      within(card).getByTestId(`combobox-ai-agent-clarify-options-${turn.id}`);
    });
    expect(within(card).queryByTestId(`ai-agent-clarify-option-${turn.id}-0`)).toBeNull();
    expect(within(card).queryAllByRole("radio")).toHaveLength(0);
    expect(streamCalls).toHaveLength(1);
  });

  test("two clarify cards keep their option buttons apart by turn id", async () => {
    const first: AgentTurn = { ...OPTIONS_TURN, id: "turn-clarify-first", seq: 1 };
    const second: AgentTurn = { ...OPTIONS_TURN, id: "turn-clarify-second", seq: 2 };
    const { dispatcher } = makeDispatcher({ streamScripts: [[first, second]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    await within(layer).findByTestId(`ai-agent-clarify-option-${first.id}-0`);
    const ids = within(layer)
      .getAllByTestId(/^ai-agent-clarify-option-/)
      .map((button) => button.getAttribute("data-testid"));
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  test("option buttons are grouped under the question and mark the given answer as pressed", async () => {
    const answerTurn: AgentTurn = {
      id: "turn-clarify-answer-aria",
      conversationId: OPTIONS_TURN.conversationId,
      seq: 2,
      role: "user",
      kind: "text",
      payload: { kind: "text", text: "INV-2" },
      answersTurnId: OPTIONS_TURN.id,
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[OPTIONS_TURN], [answerTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    const group = await within(layer).findByRole("group", { name: "Which invoice?" });
    const [inv1, inv2] = within(group).getAllByRole("button") as HTMLButtonElement[];
    expect(inv1?.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(inv2 as HTMLButtonElement);
    await within(layer).findByTestId(`ai-agent-clarify-answered-${OPTIONS_TURN.id}`);
    expect(inv1?.getAttribute("aria-pressed")).toBe("false");
    expect(inv2?.getAttribute("aria-pressed")).toBe("true");
  });

  test("a tap on an option answers with exactly that option and answersTurnId", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[OPTIONS_TURN], []] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("please clarify");
    fireEvent.click(
      await within(layer).findByTestId(`ai-agent-clarify-option-${OPTIONS_TURN.id}-1`),
    );
    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    const payload = streamCalls[1]?.payload as { answersTurnId?: string; prompt?: string };
    expect(payload.prompt).toBe("INV-2");
    expect(payload.answersTurnId).toBe(OPTIONS_TURN.id);
  });
});

describe("AgentLayer — clarify after a text answer (tool-result askUser)", () => {
  const TEXT_TURN: AgentTurn = {
    id: "turn-text-before-clarify",
    conversationId: "conv-text-clarify",
    seq: 1,
    role: "assistant",
    kind: "text",
    payload: { kind: "text", text: "I found several meetings." },
  };
  const CLARIFY_AFTER_TEXT: AgentTurn = {
    id: "turn-clarify-after-text",
    conversationId: "conv-text-clarify",
    seq: 2,
    role: "assistant",
    kind: "clarify",
    payload: { kind: "clarify", question: "Which meeting?", options: ["Standup", "Retro"] },
  };

  test("a stream with text and then clarify shows both, and a click answers like ask_user", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [[TEXT_TURN, CLARIFY_AFTER_TEXT], []],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("which meetings?");

    await within(layer).findByText("I found several meetings.");
    fireEvent.click(
      await within(layer).findByTestId(`ai-agent-clarify-option-${CLARIFY_AFTER_TEXT.id}-1`),
    );

    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    const payload = (streamCalls[1] as StreamCall).payload as {
      answersTurnId?: string;
      prompt?: string;
    };
    expect(payload.prompt).toBe("Retro");
    expect(payload.answersTurnId).toBe(CLARIFY_AFTER_TEXT.id);
  });

  test("after a reload the text and the unanswered question with its options are still shown", async () => {
    const storedId = "7a2c0a52-7d1e-4c55-9d6b-0c0f3a1b7e26";
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, storedId);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher } = makeDispatcher({
      conversationTurns: [
        { ...TEXT_TURN, conversationId: storedId },
        { ...CLARIFY_AFTER_TEXT, conversationId: storedId },
      ],
    });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByText("I found several meetings.");
    const buttons = within(layer).getAllByTestId(
      /^ai-agent-clarify-option-/,
    ) as HTMLButtonElement[];
    expect(buttons.map((button) => button.disabled)).toEqual([false, false]);
  });

  test("a question asked by a write step of an approved proposal stays visible and answers with the clarify id", async () => {
    const storedId = "9b4e0a52-7d1e-4c55-9d6b-0c0f3a1b7e27";
    const calls: ProposedToolCall[] = ["a", "b"].map((suffix) => ({
      toolCallId: `call-${suffix}`,
      toolName: `createMeeting${suffix}`,
      handlerQn: `meetings:write:meeting:create-${suffix}`,
      risk: "mid",
      input: { name: suffix },
      label: suffix,
    }));
    const proposal: AgentTurn = {
      id: "turn-ask-proposal",
      conversationId: storedId,
      seq: 2,
      role: "assistant",
      kind: "proposal",
      payload: { kind: "proposal", calls },
    };
    const clarify: AgentTurn = {
      id: "turn-ask-clarify",
      conversationId: storedId,
      seq: 5,
      role: "assistant",
      kind: "clarify",
      payload: { kind: "clarify", question: "Which room?", options: ["Room A", "Room B"] },
      answersTurnId: proposal.id,
    };
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, storedId);
    window.sessionStorage.setItem(OPEN_STORAGE_KEY, "true");
    const { dispatcher, streamCalls } = makeDispatcher({
      conversationTurns: [
        {
          id: "turn-ask-user",
          conversationId: storedId,
          seq: 1,
          role: "user",
          kind: "text",
          payload: { kind: "text", text: "book two meetings" },
        },
        proposal,
        {
          id: "turn-ask-claim",
          conversationId: storedId,
          seq: 3,
          role: "assistant",
          kind: "text",
          payload: { kind: "text", text: "stored", reason: AGENT_REASONS.proposalApproved },
          answersTurnId: proposal.id,
        },
        {
          id: "turn-ask-tool",
          conversationId: storedId,
          seq: 4,
          role: "assistant",
          kind: "tool",
          payload: {
            kind: "tool",
            toolCallId: "call-a",
            toolName: "createMeetinga",
            handlerQn: "meetings:write:meeting:create-a",
            input: { name: "a" },
            ok: true,
            data: { askUser: { question: "Which room?", options: ["Room A", "Room B"] } },
          },
          answersTurnId: proposal.id,
        },
        clarify,
      ],
      streamScripts: [[]],
    });
    renderAgentTree(dispatcher);

    const layer = await screen.findByTestId("ai-agent-layer");
    const card = await within(layer).findByTestId(`ai-agent-clarify-${clarify.id}`);
    within(card).getByText("Which room?", { selector: "p" });
    fireEvent.click(within(card).getByTestId(`ai-agent-clarify-option-${clarify.id}-1`));

    await waitFor(() => {
      expect(streamCalls).toHaveLength(1);
    });
    const payload = (streamCalls[0] as StreamCall).payload as {
      answersTurnId?: string;
      prompt?: string;
    };
    expect(payload.prompt).toBe("Room B");
    expect(payload.answersTurnId).toBe(clarify.id);
  });
});
