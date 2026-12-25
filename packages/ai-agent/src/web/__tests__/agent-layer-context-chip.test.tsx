// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { beforeEach, describe, expect, test } from "bun:test";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  type FeatureSchema,
  type NavApi,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { AgentTurn } from "../../types.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { useAgentState } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";
import { useAgentContext, useAgentContextFocus } from "../use-agent-context.ts";
import {
  makeDispatcher,
  openDrawerAndSend,
  renderAgentTree,
  resetBrowserStorage,
  type StreamCall,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

const FOCUS = { entityName: "ticket", recordId: "t-1", label: "Heizung kalt · Anna Schneider" };

const LATER_FOCUS = {
  entityName: "contract",
  recordId: "c-1",
  label: "Mietvertrag Anna Schneider",
};

function FocusScreen(): null {
  useAgentContextFocus(FOCUS);
  return null;
}

function Harness({ focused }: { readonly focused: boolean }): ReactNode {
  return focused ? <FocusScreen /> : null;
}

let focusScreenRenders = 0;

function CountingFocusScreen(): null {
  focusScreenRenders += 1;
  useAgentContextFocus(FOCUS);
  return null;
}

function ContextSwitch(): ReactNode {
  const { setContextEnabled } = useAgentState();
  return (
    <button type="button" data-testid="switch-context" onClick={() => setContextEnabled(false)} />
  );
}

function LaterFocusScreen(): null {
  useAgentContextFocus(LATER_FOCUS);
  return null;
}

function Screens({ firstMounted }: { readonly firstMounted: boolean }): ReactNode {
  return (
    <>
      <Harness focused={firstMounted} />
      <LaterFocusScreen />
    </>
  );
}

function RawContextSender(): ReactNode {
  const { send } = useAgentState();
  const context = useAgentContext();
  return (
    <button
      type="button"
      data-testid="raw-context-send"
      onClick={() => void send("hi", { locale: context.locale, context })}
    >
      send
    </button>
  );
}

describe("AgentLayer — context chip", () => {
  const contractDetailScreen: EntityEditScreenDefinition = {
    id: "contract-detail",
    type: "entityEdit",
    entity: "contract",
    layout: { sections: [{ columns: 1, fields: ["name"] }] },
  };
  const CONTRACT_DETAIL_FEATURES: readonly FeatureSchema[] = [
    { featureName: "leasing", entities: {}, screens: [contractDetailScreen] },
  ];
  const RECORD_UUID = "11111111-2222-3333-4444-555555555555";

  test("shows the screen title, not the entity slug and not the record's UUID", async () => {
    const extraTranslations = translationsByLocaleFromKeys({
      "screen:contract-detail.title": { de: "Vertrag", en: "Contract" },
    });
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher, CONTRACT_DETAIL_FEATURES, {
      route: { screenId: "contract-detail", entityId: RECORD_UUID },
      extraTranslations,
    });

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const badge = await screen.findByTestId("ai-agent-context-badge");

    expect(badge.textContent).toBe("Looking at Contract");
    expect(badge.textContent).not.toContain("contract");
    expect(badge.textContent).not.toContain(RECORD_UUID);
  });

  test("without a screen-title translation, falls back to the screen id — still never the UUID", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher, CONTRACT_DETAIL_FEATURES, {
      route: { screenId: "contract-detail", entityId: RECORD_UUID },
    });

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const badge = await screen.findByTestId("ai-agent-context-badge");

    expect(badge.textContent).toBe("Looking at contract-detail");
    expect(badge.textContent).not.toContain(RECORD_UUID);
  });
  const FEATURES: readonly FeatureSchema[] = [
    { featureName: "contracts", entities: {}, screens: [] },
  ];

  test("switching the chip off sends the turn without context but with the locale", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[], []] });
    renderAgentTree(dispatcher, FEATURES, { route: { screenId: "contract-detail" } });

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const chip = within(layer).getByTestId("ai-agent-context-badge");
    expect(chip.textContent).toBe("Looking at contract-detail");

    fireEvent.click(chip);
    expect(within(layer).getByTestId("ai-agent-context-badge").textContent).toBe("Context off");

    fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "without" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));
    await waitFor(() => expect(streamCalls).toHaveLength(1));
    const payload = (streamCalls[0] as StreamCall).payload as Record<string, unknown>;
    expect("context" in payload).toBe(false);
    expect(payload["locale"]).toBe("en");

    fireEvent.click(within(layer).getByTestId("ai-agent-context-badge"));
    fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "with" } });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));
    await waitFor(() => expect(streamCalls).toHaveLength(2));
    const second = (streamCalls[1] as StreamCall).payload as {
      context?: { screenId?: string };
      locale?: string;
    };
    expect(second.context?.screenId).toBe("contract-detail");
    expect(second.locale).toBe("en");
  });

  describe("focus", () => {
    test("the chip shows the focus label while the focusing screen is mounted, the screen title after", async () => {
      const { dispatcher } = makeDispatcher({ streamScripts: [] });
      const { rerender } = renderAgentTree(dispatcher, FEATURES, {
        route: { screenId: "contract-detail" },
        extra: <FocusScreen />,
      });
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      expect(within(layer).getByTestId("ai-agent-context-badge").textContent).toBe(
        `Looking at ${FOCUS.label}`,
      );

      rerender(
        <>
          <AgentTrigger />
          <AgentLayer />
          <Harness focused={false} />
        </>,
      );
      await waitFor(() =>
        expect(within(layer).getByTestId("ai-agent-context-badge").textContent).toBe(
          "Looking at contract-detail",
        ),
      );
    });

    test("send carries the focus record and entity but never the label", async () => {
      const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
      renderAgentTree(dispatcher, FEATURES, {
        route: { screenId: "contract-detail", entityId: "route-record" },
        extra: <FocusScreen />,
      });
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "hi" } });
      fireEvent.click(within(layer).getByTestId("ai-agent-send"));
      await waitFor(() => expect(streamCalls).toHaveLength(1));
      const { context } = (streamCalls[0] as StreamCall).payload as {
        context: Record<string, unknown>;
      };
      expect(context["recordId"]).toBe("t-1");
      expect(context["entityName"]).toBe("ticket");
      expect(context["screenId"]).toBe("contract-detail");
      expect("label" in context).toBe(false);
    });

    test("a screen unmounting after a later screen focused keeps the later focus", async () => {
      const { dispatcher } = makeDispatcher({ streamScripts: [] });
      const { rerender } = renderAgentTree(dispatcher, FEATURES, {
        route: { screenId: "contract-detail" },
        extra: <Screens firstMounted={true} />,
      });
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      expect(within(layer).getByTestId("ai-agent-context-badge").textContent).toBe(
        `Looking at ${LATER_FOCUS.label}`,
      );

      rerender(
        <>
          <AgentTrigger />
          <AgentLayer />
          <Screens firstMounted={false} />
        </>,
      );
      expect(within(layer).getByTestId("ai-agent-context-badge").textContent).toBe(
        `Looking at ${LATER_FOCUS.label}`,
      );
    });

    test("the later screen unmounting first hands the focus back to the earlier screen", async () => {
      const { dispatcher } = makeDispatcher({ streamScripts: [] });
      const bothMounted = (
        <>
          <FocusScreen />
          <LaterFocusScreen />
        </>
      );
      const { rerender } = renderAgentTree(dispatcher, FEATURES, {
        route: { screenId: "contract-detail" },
        extra: bothMounted,
      });
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      expect(within(layer).getByTestId("ai-agent-context-badge").textContent).toBe(
        `Looking at ${LATER_FOCUS.label}`,
      );

      rerender(
        <>
          <AgentTrigger />
          <AgentLayer />
          <FocusScreen />
        </>,
      );
      expect(within(layer).getByTestId("ai-agent-context-badge").textContent).toBe(
        `Looking at ${FOCUS.label}`,
      );
    });

    test("a focusing screen does not re-render while the agent state changes", async () => {
      const { dispatcher } = makeDispatcher({ streamScripts: [] });
      focusScreenRenders = 0;
      renderAgentTree(dispatcher, FEATURES, {
        route: { screenId: "contract-detail" },
        extra: (
          <>
            <CountingFocusScreen />
            <ContextSwitch />
          </>
        ),
      });
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      await screen.findByTestId("ai-agent-layer");
      const settled = focusScreenRenders;
      fireEvent.click(screen.getByTestId("switch-context"));
      expect(focusScreenRenders).toBe(settled);
    });

    test("a caller passing the raw context to send still never sends the label", async () => {
      const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
      renderAgentTree(dispatcher, FEATURES, {
        route: { screenId: "contract-detail" },
        extra: (
          <>
            <FocusScreen />
            <RawContextSender />
          </>
        ),
      });
      fireEvent.click(screen.getByTestId("raw-context-send"));
      await waitFor(() => expect(streamCalls).toHaveLength(1));
      const { context } = (streamCalls[0] as StreamCall).payload as {
        context: Record<string, unknown>;
      };
      expect(context["recordId"]).toBe("t-1");
      expect("label" in context).toBe(false);
    });
  });

  test("the sent context carries workspaceId only when the route has one", async () => {
    const sentContext = async (route: NavApi["route"]): Promise<Record<string, unknown>> => {
      const { dispatcher, streamCalls } = makeDispatcher({ streamScripts: [[]] });
      const { unmount } = renderAgentTree(dispatcher, FEATURES, { route });
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      fireEvent.change(within(layer).getByRole("textbox"), { target: { value: "hi" } });
      fireEvent.click(within(layer).getByTestId("ai-agent-send"));
      await waitFor(() => expect(streamCalls).toHaveLength(1));
      const payload = (streamCalls[0] as StreamCall).payload as {
        context: Record<string, unknown>;
      };
      unmount();
      return payload.context;
    };

    const without = await sentContext({ screenId: "contract-detail" });
    expect("workspaceId" in without).toBe(false);
    const withWorkspace = await sentContext({ screenId: "contract-detail", workspaceId: "ws-a" });
    expect(withWorkspace["workspaceId"]).toBe("ws-a");
  });

  test("a user turn that carried its context shows the snapshot label under the bubble", async () => {
    const userTurn: AgentTurn = {
      id: "turn-ctx-user",
      conversationId: "conv-ctx",
      seq: 1,
      role: "user",
      kind: "text",
      payload: {
        kind: "text",
        text: "what is this?",
        context: { workspaceId: "ws", screenId: "contract-detail", locale: "en" },
      },
    };
    const { dispatcher } = makeDispatcher({ streamScripts: [[userTurn]] });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("what is this?");

    const label = await within(layer).findByTestId("ai-agent-turn-context");
    expect(label.textContent).toBe("contract-detail");
  });
});
