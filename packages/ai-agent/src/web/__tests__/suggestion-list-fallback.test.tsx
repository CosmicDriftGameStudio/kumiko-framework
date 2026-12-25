import { beforeEach, describe, expect, test } from "bun:test";
import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { useAgentContextFocus } from "../use-agent-context.ts";
import { chipTexts, GENERIC_TEXT, renderPanel } from "./suggestion-panel-harness.tsx";

const BASE = { entityName: "tenant", recordId: "t-1", label: "Tenant 1" };

function EmptySuggestionsScreen() {
  useAgentContextFocus({ ...BASE, suggestions: [] });
  return null;
}

function NoSuggestionsScreen() {
  useAgentContextFocus(BASE);
  return null;
}

function InlineArrayScreen() {
  const [, setRenders] = useState(0);
  useAgentContextFocus({
    ...BASE,
    suggestions: [{ label: "Outer chip", prompt: "Outer prompt." }],
  });
  return (
    <button type="button" data-testid="rerender" onClick={() => setRenders((n) => n + 1)}>
      rerender
    </button>
  );
}

function OuterWithChangingChips() {
  const [chip, setChip] = useState("Outer chip");
  useAgentContextFocus({ ...BASE, suggestions: [{ label: chip, prompt: "Outer prompt." }] });
  return (
    <button type="button" data-testid="change-chip" onClick={() => setChip("Outer chip 2")}>
      change
    </button>
  );
}

function ToggledInnerFocus() {
  const [shown, setShown] = useState(true);
  return (
    <>
      <button type="button" data-testid="toggle" onClick={() => setShown(false)}>
        hide
      </button>
      {shown ? <InnerFocusScreen /> : null}
    </>
  );
}

function InnerFocusScreen() {
  useAgentContextFocus({
    entityName: "invoice",
    recordId: "i-1",
    label: "Invoice 1",
    suggestions: [{ label: "Inner chip", prompt: "Inner prompt." }],
  });
  return null;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("suggestion chip fallback", () => {
  test("a focus with empty suggestions offers the generic chip once", async () => {
    renderPanel(<EmptySuggestionsScreen />);
    await screen.findByTestId("ai-agent-empty-state");
    expect(chipTexts()).toEqual([GENERIC_TEXT]);
  });

  test("a focus without suggestions offers the generic chip once", async () => {
    renderPanel(<NoSuggestionsScreen />);
    await screen.findByTestId("ai-agent-empty-state");
    expect(chipTexts()).toEqual([GENERIC_TEXT]);
  });

  test("after the focus screen unmounts the generic chip returns", async () => {
    renderPanel(<ToggledInnerFocus />);
    await screen.findByTestId("ai-agent-empty-state");
    expect(chipTexts()).toEqual(["Inner chip", GENERIC_TEXT]);
    fireEvent.click(screen.getByTestId("toggle"));
    expect(chipTexts()).toEqual([GENERIC_TEXT]);
  });

  test("an inline suggestions array does not re-register and displace an inner focus", async () => {
    renderPanel(
      <>
        <InlineArrayScreen />
        <InnerFocusScreen />
      </>,
    );
    await screen.findByTestId("ai-agent-empty-state");
    expect(chipTexts()[0]).toBe("Inner chip");
    act(() => {
      fireEvent.click(screen.getByTestId("rerender"));
    });
    expect(chipTexts()[0]).toBe("Inner chip");
  });

  test("an outer focus changing its chips updates in place and the inner focus stays on top", async () => {
    renderPanel(
      <>
        <OuterWithChangingChips />
        <InnerFocusScreen />
      </>,
    );
    await screen.findByTestId("ai-agent-empty-state");
    expect(chipTexts()[0]).toBe("Inner chip");
    act(() => {
      fireEvent.click(screen.getByTestId("change-chip"));
    });
    expect(chipTexts()[0]).toBe("Inner chip");
  });
});
