// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema, NavApi } from "@cosmicdrift/kumiko-renderer";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CAPABILITY_AVAILABILITY_QN } from "../../constants.ts";
import type { AgentTurn, ProposedToolCall } from "../../types.ts";
import { AGENT_REASONS } from "../../types.ts";
import { CONVERSATION_ID_STORAGE_KEY } from "../agent-provider.tsx";
import { AgentSetupNotice, useTextSetupGap } from "../index.tsx";
import {
  ASSISTANT_TEXT_TURN,
  clickMoreAction,
  englishText,
  expectMoreAction,
  findPlanCard,
  installVoiceStubs,
  makeDispatcher,
  openDrawerAndSend,
  removeVoiceStubs,
  renderAgentTree,
  resetBrowserStorage,
  type StreamCall,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

const AI_FOUNDATION_WITH_STANDARD_MODELS: FeatureSchema = {
  featureName: "ai-foundation",
  entities: {},
  screens: [
    { id: "connections", type: "custom" },
    { id: "standard-models", type: "custom" },
    { id: "platform-standard-models", type: "custom" },
    { id: "platform", type: "custom" },
  ] as unknown as FeatureSchema["screens"],
};

describe("AgentLayer — stream ending without a turn", () => {
  test("leaves the busy state: send enabled again, no abort button", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");

    await waitFor(() => {
      expect(streamCalls).toHaveLength(1);
      expect(within(layer).queryByTestId("ai-agent-abort")).toBeNull();
    });
    expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(false);
    expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(false);
  });
});

function CockpitSetupHint() {
  const gap = useTextSetupGap(true);
  return gap === null ? null : <AgentSetupNotice gap={gap} />;
}

describe("AgentLayer — assistant without a text connection", () => {
  const openPanel = async (): Promise<HTMLElement> => {
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    return screen.findByTestId("ai-agent-layer");
  };

  type SetupCase = {
    roles: string[];
    reason: string;
    hasConnection?: boolean;
    screenId: string;
    button: string;
    text: string;
  };
  const SETUP_CASES: SetupCase[] = [
    ...[["TenantAdmin"], ["SystemAdmin"]].map((roles) => ({
      roles,
      reason: "noModelSelected",
      hasConnection: false,
      screenId: "connections",
      button: "ai-agent:ui.setupOpenConnections",
      text: "ai-agent:ui.setupReason.noConnection",
    })),
    {
      roles: ["TenantAdmin"],
      reason: "noModelSelected",
      screenId: "standard-models",
      button: "ai-agent:ui.setupOpenStandardModels",
      text: "ai-agent:ui.setupReason.noModelSelected",
    },
    {
      roles: ["TenantAdmin"],
      reason: "noKey",
      screenId: "standard-models",
      button: "ai-agent:ui.setupOpenStandardModels",
      text: "ai-agent:ui.setupReasonOperator.noKey",
    },
    {
      roles: ["SystemAdmin"],
      reason: "noKey",
      screenId: "platform",
      button: "ai-agent:ui.setupOpenPlatform",
      text: "ai-agent:ui.setupReason.noKey",
    },
    {
      roles: ["SystemAdmin"],
      reason: "euZdrBlocked",
      screenId: "platform",
      button: "ai-agent:ui.setupOpenPlatform",
      text: "ai-agent:ui.setupReason.euZdrBlocked",
    },
    {
      roles: ["SystemAdmin"],
      reason: "noModelSelected",
      screenId: "platform-standard-models",
      button: "ai-agent:ui.setupOpenPlatformStandardModels",
      text: "ai-agent:ui.setupReason.noModelSelected",
    },
  ];

  test.each(SETUP_CASES)(
    "$roles with $reason: reason text only, button opens $screenId",
    async ({ roles, reason, hasConnection, screenId, button, text }) => {
      const { dispatcher } = makeDispatcher({
        textAvailability: { available: false, reason, hasConnection },
      });
      const navigate = mock();
      renderAgentTree(dispatcher, [AI_FOUNDATION_WITH_STANDARD_MODELS], { navigate, roles });

      const layer = await openPanel();
      const notice = await within(layer).findByTestId("ai-agent-setup-notice");

      expect(notice.textContent).toContain(englishText(text));
      expect(notice.textContent).not.toContain(englishText("ai-agent:ui.setupNeededAdmin"));
      expect(within(layer).queryByTestId("ai-agent-send")).toBeNull();
      const openButton = within(notice).getByTestId("ai-agent-setup-open-standard-models");
      expect(openButton.textContent).toBe(englishText(button));
      fireEvent.click(openButton);
      expect(navigate).toHaveBeenCalledWith({ screenId });
    },
  );

  test("an admin without a known reason gets the general sentence", async () => {
    const { dispatcher } = makeDispatcher({
      textAvailability: { available: false, reason: "no_connection" },
    });
    renderAgentTree(dispatcher, [AI_FOUNDATION_WITH_STANDARD_MODELS], { roles: ["TenantAdmin"] });

    const layer = await openPanel();
    const notice = await within(layer).findByTestId("ai-agent-setup-notice");

    expect(notice.textContent).toContain(englishText("ai-agent:ui.setupNeededAdmin"));
  });

  test("an admin without the screen mounted gets text only", async () => {
    const { dispatcher } = makeDispatcher({
      textAvailability: { available: false, reason: "noKey" },
    });
    renderAgentTree(dispatcher, [], { roles: ["SystemAdmin"] });

    const layer = await openPanel();
    const notice = await within(layer).findByTestId("ai-agent-setup-notice");

    expect(notice.textContent).toContain(englishText("ai-agent:ui.setupReason.noKey"));
    expect(within(notice).queryByRole("button")).toBeNull();
  });

  test("a user without the reason is told to ask the administration", async () => {
    const { dispatcher } = makeDispatcher({ textAvailability: { available: false } });
    renderAgentTree(dispatcher);

    const layer = await openPanel();
    const notice = await within(layer).findByTestId("ai-agent-setup-notice");

    expect(notice.textContent).toContain(englishText("ai-agent:ui.setupNeededUser"));
    expect(within(notice).queryByRole("button")).toBeNull();
    expect(within(layer).queryByTestId("ai-agent-send")).toBeNull();
  });

  test("an app screen shows the exported setup notice without the panel being open", async () => {
    const { dispatcher } = makeDispatcher({
      textAvailability: { available: false, reason: "no_connection" },
    });
    renderAgentTree(dispatcher, [AI_FOUNDATION_WITH_STANDARD_MODELS], {
      extra: <CockpitSetupHint />,
      roles: ["TenantAdmin"],
    });

    const notice = await screen.findByTestId("ai-agent-setup-notice");

    expect(notice.textContent).toContain(englishText("ai-agent:ui.setupNeededAdmin"));
    expect(screen.queryByTestId("ai-agent-layer")).toBeNull();
  });

  test("an available text capability shows the chat", async () => {
    const { dispatcher, queryCalls } = makeDispatcher({});
    renderAgentTree(dispatcher);

    const layer = await openPanel();

    await waitFor(() => {
      expect(queryCalls.some((call) => call.type === CAPABILITY_AVAILABILITY_QN)).toBe(true);
    });
    within(layer).getByTestId("ai-agent-send");
    expect(within(layer).queryByTestId("ai-agent-setup-notice")).toBeNull();
  });
});

describe("AgentLayer — send via Enter", () => {
  test("Enter sends the message, Shift+Enter inserts a newline instead", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const input = within(layer).getByRole("textbox") as HTMLTextAreaElement;

    fireEvent.change(input, { target: { value: "still typing" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(streamCalls).toHaveLength(0);
    expect(input.value).toBe("still typing");

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(streamCalls).toHaveLength(1);
    });
    const call = streamCalls[0] as StreamCall;
    expect((call.payload as { prompt?: string }).prompt).toBe("still typing");
    expect(input.value).toBe("");
  });

  test("regression: the empty message field shows the hint as a placeholder", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const hint = englishText("ai-agent:ui.composerPlaceholder");

    const input = within(layer).getByPlaceholderText(hint);
    expect(input).toBe(within(layer).getByRole("textbox"));
  });
});

describe("AgentLayer — composer layout", () => {
  test("one-row field with the send icon inside it and a hint line below, no text send button", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const textarea = within(layer).getByRole("textbox") as HTMLTextAreaElement;
    const send = within(layer).getByTestId("ai-agent-send");

    expect(textarea.getAttribute("rows")).toBe("1");
    expect(send.textContent).toBe("");
    expect(send.getAttribute("aria-label")).toBe(englishText("ai-agent:ui.send"));
    expect(send.parentElement?.parentElement?.contains(textarea)).toBe(true);
    expect(within(layer).getByTestId("ai-agent-composer-hint").textContent).toBe(
      englishText("ai-agent:ui.composerHint"),
    );
  });

  test("with voice available the mic sits in the field and the hint names the microphone", async () => {
    installVoiceStubs();
    try {
      const { dispatcher } = makeDispatcher({ transcribeEnabled: true });
      renderAgentTree(dispatcher);

      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      const mic = await within(layer).findByTestId("ai-agent-voice");

      expect(mic.parentElement?.contains(within(layer).getByTestId("ai-agent-send"))).toBe(true);
      expect(within(layer).getByTestId("ai-agent-composer-hint").textContent).toBe(
        englishText("ai-agent:ui.composerHintVoice"),
      );
    } finally {
      removeVoiceStubs();
    }
  });

  test("Shift+Enter keeps the multi-line text and does not send", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const textarea = within(layer).getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "line one\nline two" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });

    expect((textarea as HTMLTextAreaElement).value).toBe("line one\nline two");
    expect(streamCalls).toHaveLength(0);
  });
});

describe("AgentLayer — error turn", () => {
  test("renders the translated AI_AGENT_I18N text for the turn's reason, not the raw reason key or the raw message", async () => {
    const errorTurn: AgentTurn = {
      id: "turn-error-1",
      conversationId: "conv-error",
      seq: 1,
      role: "assistant",
      kind: "error",
      payload: {
        kind: "error",
        reason: AGENT_REASONS.toolFailed,
        message: "raw backend message, must not leak to the UI",
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[errorTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("do the thing");
    const errorEl = await within(layer).findByTestId("ai-agent-error");

    expect(errorEl.textContent).toBe(englishText(AGENT_REASONS.toolFailed));
    expect(errorEl.textContent).not.toBe(AGENT_REASONS.toolFailed);
    expect(errorEl.textContent).not.toBe("raw backend message, must not leak to the UI");
  });
});

describe("AgentLayer — header structure", () => {
  test("the title sits in the header, the context chip on its own line inside the chat body, and a settings toggle sits in the header", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const title = within(layer).getByTestId("ai-agent-panel-title");
    const badge = within(layer).getByTestId("ai-agent-context-badge");
    const contextLine = within(layer).getByTestId("ai-agent-context-line");

    expect(title.parentElement?.contains(badge)).toBe(false);
    expect(contextLine.contains(badge)).toBe(true);
    expect(badge.textContent).toStartWith("Looking at ");
    expect(within(layer).getByTestId("ai-agent-panel-body").contains(contextLine)).toBe(true);
    within(layer).getByTestId("ai-agent-settings-toggle");
    await expectMoreAction(layer, "ai-agent-conversations-toggle");
  });

  test("docks below the app header instead of covering it", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher, [], { defaultMode: "docked" });

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");

    // Deliberately coupled to the framework Drawer: `belowHeader` surfaces as this
    // inline CSS variable. Revisit on a Drawer change in the next framework bump.
    expect(layer.style.top).toBe("var(--shell-header-height)");
  });
});

describe("AgentLayer — close button keeps history", () => {
  test("closing via the close button carries an aria-label naming that the history is kept, and reopening still shows it", async () => {
    const TEXT_TURN: AgentTurn = {
      id: "turn-close-1",
      conversationId: "conv-close",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Hello there" },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[TEXT_TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hi");
    await within(layer).findByText("Hello there");

    const closeButton = within(layer).getByTestId("ai-agent-close");
    expect(closeButton.getAttribute("aria-label")).toBe(englishText("ai-agent:ui.closeAriaLabel"));
    // The icon key must resolve; NAV_ICONS misses render nothing.
    expect(closeButton.querySelector("svg")).not.toBeNull();

    fireEvent.click(closeButton);
    await waitFor(() => {
      expect(screen.queryByTestId("ai-agent-layer")).toBeNull();
    });

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const reopened = await screen.findByTestId("ai-agent-layer");
    within(reopened).getByText("Hello there");
  });
});

describe("AgentLayer — markdown-formatted assistant text", () => {
  function textTurn(id: string, text: string): AgentTurn {
    return {
      id,
      conversationId: `conv-${id}`,
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text },
    };
  }

  test("bold, a bullet list and inline code render as real elements, not literal markdown characters", async () => {
    const turn = textTurn(
      "turn-markdown",
      "**Done.**\n\n- first step\n- second step\n\nRun `kumiko check` next.",
    );
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("what's next");
    await waitFor(() => {
      expect(within(layer).getByText("Done.").tagName).toBe("STRONG");
    });
    const listItems = within(layer).getAllByRole("listitem");
    expect(listItems.map((li) => li.textContent)).toEqual(["first step", "second step"]);
    expect(within(layer).getByText("kumiko check").tagName).toBe("CODE");
    expect(layer.textContent).not.toContain("**Done.**");
    expect(layer.textContent).not.toContain("- first step");
  });

  test("security: raw HTML, a javascript: link and a bidi override never reach the DOM as markup", async () => {
    const hostile =
      "<script>alert(1)</script> and [click](javascript:alert(1)) line one\u202e hidden";
    const turn = textTurn("turn-markdown-hostile", hostile);
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("do it");
    await waitFor(() => {
      expect(layer.textContent).toContain("alert(1)");
    });

    expect(layer.querySelector("script")).toBeNull();
    expect(layer.querySelector("a")).toBeNull();
    expect(layer.innerHTML).not.toContain("\u202e");
  });
});

describe("AgentLayer — markdown in questions, summaries and links", () => {
  const vehicleDetailScreen: EntityEditScreenDefinition = {
    id: "vehicle-detail",
    type: "entityEdit",
    entity: "vehicle",
    detailFor: "vehicle",
    layout: { sections: [{ columns: 1, fields: ["vin"] }] },
  };
  const FEATURES: readonly FeatureSchema[] = [
    { featureName: "fleet", entities: {}, screens: [vehicleDetailScreen] },
  ];

  function textTurn(id: string, text: string): AgentTurn {
    return {
      id,
      conversationId: `conv-${id}`,
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text },
    };
  }

  test("a clarify question renders bold as <strong>", async () => {
    const turn: AgentTurn = {
      id: "turn-md-clarify",
      conversationId: "conv-md-clarify",
      seq: 1,
      role: "assistant",
      kind: "clarify",
      payload: { kind: "clarify", question: "Welche **Sprache** soll es sein?" },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hi");
    const strong = await within(layer).findByText("Sprache");
    expect(strong.tagName).toBe("STRONG");
    expect(layer.textContent).not.toContain("**");
  });

  test("a proposal summary with a numbered list renders an <ol> above the card", async () => {
    const turn: AgentTurn = {
      id: "turn-md-summary",
      conversationId: "conv-md-summary",
      seq: 1,
      role: "assistant",
      kind: "proposal",
      payload: {
        kind: "proposal",
        summary: "1. Fahrzeug anlegen\n2. Texte erzeugen",
        calls: [
          {
            toolCallId: "call-md-summary",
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

    const layer = await openDrawerAndSend("go");
    const card = await findPlanCard(layer, turn.id);
    const list = layer.querySelector("ol");
    expect(list?.querySelectorAll("li")).toHaveLength(2);
    expect(list?.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test("a record link to a known entity uses hrefFor and navigates on click", async () => {
    const navigate = mock();
    const hrefFor = mock((target: Parameters<NavApi["hrefFor"]>[0]) =>
      "id" in target ? `/rec/${target.entity}/${target.id}` : "/",
    );
    const turn = textTurn("turn-md-record", "Siehe [VIN](record:vehicle/abc).");
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, FEATURES, { navigate, hrefFor });

    const layer = await openDrawerAndSend("show");
    const link = await within(layer).findByTestId("ai-agent-md-link");
    expect(link.getAttribute("href")).toBe("/rec/vehicle/abc");
    fireEvent.click(link);
    expect(navigate).toHaveBeenCalledWith({ entity: "vehicle", id: "abc" });
  });

  test("a record link to an entity without a detail screen is plain text", async () => {
    const turn = textTurn("turn-md-unknown", "Siehe [VIN](record:unknown/abc).");
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, FEATURES);

    const layer = await openDrawerAndSend("show");
    await within(layer).findByText(/Siehe VIN/);
    expect(layer.querySelector("a")).toBeNull();
  });

  test("security: a javascript: link renders only its label, no anchor", async () => {
    const turn = textTurn("turn-md-js", "Klick [x](javascript:alert(1))");
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher, FEATURES);

    const layer = await openDrawerAndSend("go");
    await within(layer).findByText(/Klick x/);
    expect(layer.querySelector("a")).toBeNull();
  });

  test("an external https link with a different label shows its host", async () => {
    const turn = textTurn("turn-md-ext", "[Bank](https://evil.example.com/login)");
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    const link = await within(layer).findByTestId("ai-agent-md-link");
    expect(link.getAttribute("href")).toBe("https://evil.example.com/login");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(layer.textContent).toContain("Bank (evil.example.com)");
  });

  test("an external link whose label is the host shows no duplicate host", async () => {
    const turn = textTurn("turn-md-ext-same", "[example.com](https://example.com/a)");
    const { dispatcher } = makeDispatcher({ streamScripts: [[turn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    await within(layer).findByTestId("ai-agent-md-link");
    expect(layer.textContent).not.toContain("(example.com)");
  });
});

// Assistant text turns get a chat bubble; the regression was that the
// same bubble wrapped a suggestion card too, crushing it to 85% width and
// stripping its own padding/border.
describe("AgentLayer — assistant bubble only wraps text turns", () => {
  const CARD_CALL: ProposedToolCall = {
    toolCallId: "call-bubble-regress",
    toolName: "closeInvoice",
    handlerQn: "billing:write:invoice:close",
    risk: "low",
    input: { id: "REC-1" },
    label: "Invoice REC-1",
  };
  const TEXT_TURN: AgentTurn = {
    id: "turn-bubble-text",
    conversationId: "conv-bubble",
    seq: 1,
    role: "assistant",
    kind: "text",
    payload: { kind: "text", text: "Plain assistant reply." },
  };
  const CARD_TURN: AgentTurn = {
    id: "turn-bubble-card",
    conversationId: "conv-bubble",
    seq: 2,
    role: "assistant",
    kind: "proposal",
    payload: { kind: "proposal", calls: [CARD_CALL] },
  };

  function bubbleAncestor(element: HTMLElement, groupTestId: string): HTMLElement | null {
    let node = element.parentElement;
    while (node !== null && node.getAttribute("data-testid") !== groupTestId) {
      if (node.classList.contains("self-start") && node.classList.contains("max-w-full")) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  test("a suggestion card renders full width, while a plain text turn in the same reply stays a plain block", async () => {
    const { dispatcher } = makeDispatcher({ streamScripts: [[TEXT_TURN, CARD_TURN]] });
    renderAgentTree(dispatcher, []);

    const layer = await openDrawerAndSend("close this invoice");
    const card = await findPlanCard(layer, CARD_TURN.id);
    const textParagraph = within(layer).getByText("Plain assistant reply.");

    expect(bubbleAncestor(card, "ai-agent-turn-group-assistant")).toBeNull();
    expect(bubbleAncestor(textParagraph, "ai-agent-turn-group-assistant")).not.toBeNull();

    // The group container must stay a plain stretch column — an
    // items-start/items-end override there (instead of self-start/self-end
    // on the bubbles alone) would shrink this card to its content too.
    const group = within(layer).getByTestId("ai-agent-turn-group-assistant");
    expect(group.className).not.toContain("items-start");
    expect(group.className).not.toContain("items-end");
    expect(card.className).not.toContain("self-start");
  });
});

// Chat now reads like a normal messenger: side + color carry the role, so
// the "You"/"Assistant" label is dropped visually but stays reachable for
// screen readers.
describe("AgentLayer — role label is screen-reader only", () => {
  // The dispatcher echoes the user's own turn back through the stream —
  // same as a real server persisting the prompt (feature.ts's
  // buildStreamTurnHandler) — so the fake script includes it explicitly.
  const USER_TURN: AgentTurn = {
    id: "turn-role-user",
    conversationId: "conv-role",
    seq: 1,
    role: "user",
    kind: "text",
    payload: { kind: "text", text: "Hello there." },
  };
  const ASSISTANT_TURN: AgentTurn = {
    id: "turn-role-assistant",
    conversationId: "conv-role",
    seq: 2,
    role: "assistant",
    kind: "text",
    payload: { kind: "text", text: "Hi, how can I help?" },
  };

  test("both role labels stay in the DOM as sr-only text instead of a visible heading", async () => {
    const { dispatcher } = makeDispatcher({ streamScripts: [[USER_TURN, ASSISTANT_TURN]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("Hello there.");
    await within(layer).findByText("Hi, how can I help?");

    const userGroup = within(layer).getByTestId("ai-agent-turn-group-user");
    const assistantGroup = within(layer).getByTestId("ai-agent-turn-group-assistant");
    const userLabel = within(userGroup).getByText(englishText("ai-agent:ui.userLabel"));
    const assistantLabel = within(assistantGroup).getByText(
      englishText("ai-agent:ui.assistantLabel"),
    );

    expect(userLabel.tagName).toBe("SPAN");
    expect(userLabel.className.split(" ")).toContain("sr-only");
    expect(assistantLabel.tagName).toBe("SPAN");
    expect(assistantLabel.className.split(" ")).toContain("sr-only");
  });
});

// Regression: error turns fell under no `kind === "text"` bubble check
// and rendered without one — an error is still an assistant message.
describe("AgentLayer — error turn bubble (regression)", () => {
  test("an error turn renders as a plain block on the assistant side, colored with the theme's error token", async () => {
    const errorTurn: AgentTurn = {
      id: "turn-error-bubble",
      conversationId: "conv-error-bubble",
      seq: 1,
      role: "assistant",
      kind: "error",
      payload: {
        kind: "error",
        reason: AGENT_REASONS.toolFailed,
        message: "raw backend message, must not leak to the UI",
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[errorTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("do the thing");
    const errorEl = await within(layer).findByTestId("ai-agent-error");
    const bubble = errorEl.parentElement;

    expect(bubble).not.toBeNull();
    const bubbleClasses = bubble?.className.split(" ") ?? [];
    expect(bubbleClasses).toContain("self-start");
    expect(bubbleClasses).toContain("text-status-bad");
    expect(bubbleClasses).not.toContain("bg-muted");
    expect(within(layer).getByTestId("ai-agent-turn-group-assistant").contains(errorEl)).toBe(true);
  });
});

describe("AgentLayer — streaming guard", () => {
  test("Enter while a reply streams does not start a second stream and keeps the typed text", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [[ASSISTANT_TEXT_TURN]],
      streamGate: new Promise<void>(() => {}),
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("first");
    await within(layer).findByTestId("ai-agent-abort");

    const input = within(layer).getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "second" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await act(async () => {
      for (let tick = 0; tick < 20; tick++) await Promise.resolve();
    });

    expect(streamCalls).toHaveLength(1);
    expect(input.value).toBe("second");
  });
});

describe("AgentLayer — code blocks keep their own text color", () => {
  test("a fenced block in an answer sets a text color and border so it stands out from the bubble", async () => {
    const { dispatcher } = makeDispatcher({
      streamScripts: [
        [{ ...ASSISTANT_TEXT_TURN, payload: { kind: "text", text: "```\nstack trace\n```" } }],
      ],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("why");
    const pre = (await within(layer).findByText("stack trace")).closest("pre");

    expect(pre?.className).toContain("text-foreground");
    expect(pre?.className).toContain("border");
    expect(pre?.className).not.toContain("bg-muted");
  });
});

describe("AgentLayer — Cmd+K", () => {
  test("a keydown another handler already claimed is left alone", async () => {
    const { dispatcher } = makeDispatcher({});
    const claim = (event: KeyboardEvent) => event.preventDefault();
    window.addEventListener("keydown", claim);
    try {
      renderAgentTree(dispatcher);
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      expect(screen.queryByTestId("ai-agent-panel-body")).toBeNull();
    } finally {
      window.removeEventListener("keydown", claim);
    }
  });
});

describe("AgentLayer — composer draft across conversation switches", () => {
  test("the typed text survives starting a new conversation", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "half typed" } });

    await clickMoreAction(layer, "ai-agent-conversations-toggle");
    fireEvent.click(await within(layer).findByTestId("ai-agent-conversation-new"));

    await within(layer).findByTestId("ai-agent-empty-state");
    expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).value).toBe("half typed");
  });
});

describe("AgentLayer — the history survives writes that overlap it", () => {
  const STORED_ID = "6c1b0a52-7d1e-4c55-9d6b-0c0f3a1b7e99";

  function textTurn(id: string, text: string): AgentTurn {
    return { ...ASSISTANT_TEXT_TURN, id, payload: { kind: "text", text } };
  }

  test("a message sent while the history loads keeps the stored turns", async () => {
    window.sessionStorage.setItem(CONVERSATION_ID_STORAGE_KEY, STORED_ID);
    let openGate: () => void = () => {};
    const conversationTurnsGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { dispatcher } = makeDispatcher({
      conversationTurns: [textTurn("turn-stored", "stored answer")],
      conversationTurnsGate,
      streamScripts: [[textTurn("turn-new", "new answer")]],
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");
    await within(layer).findByText("new answer");
    openGate();

    await within(layer).findByText("stored answer");
    within(layer).getByText("new answer");
  });

  test("a re-check that answers after a new message keeps that message's answer", async () => {
    const checked: ProposedToolCall = {
      toolCallId: "call-unchecked",
      toolName: "openIncident",
      handlerQn: "demo-app:write:incident:open",
      risk: "mid",
      input: {},
      label: "Open incident",
    };
    const call: ProposedToolCall = { ...checked, notesUnavailable: true };
    const proposal = (id: string, proposed: ProposedToolCall): AgentTurn => ({
      ...ASSISTANT_TEXT_TURN,
      id,
      kind: "proposal",
      payload: { kind: "proposal", calls: [proposed] },
    });
    let openGate: () => void = () => {};
    const writeGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { dispatcher } = makeDispatcher({
      streamScripts: [
        [proposal("turn-unchecked", call)],
        [textTurn("turn-between", "answer in between")],
      ],
      writeGate,
      writeResult: {
        isSuccess: true,
        data: { turn: proposal("turn-rechecked", checked) },
      },
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("go");
    fireEvent.click(await within(layer).findByTestId("ai-agent-proposal-recheck-turn-unchecked"));
    fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "and another" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));
    await within(layer).findByText("answer in between");
    openGate();

    await within(layer).findByTestId("ai-agent-plan-turn-rechecked");
    within(layer).getByText("answer in between");
  });
});
