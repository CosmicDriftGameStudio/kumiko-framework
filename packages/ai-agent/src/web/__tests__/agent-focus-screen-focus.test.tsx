import { describe, expect, test } from "bun:test";
import { ScreenFocusProvider, useScreenFocus } from "@cosmicdrift/kumiko-renderer";
import { screen } from "@testing-library/react";
import { useAgentContextFocus } from "../use-agent-context.ts";
import { renderPanel } from "./suggestion-panel-harness.tsx";

function FocusedRow() {
  useAgentContextFocus({ entityName: "deal", recordId: "d-1", label: "Deal 1" });
  return null;
}

function ScreenFocusProbe() {
  const focus = useScreenFocus();
  return <span data-testid="screen-focus-probe">{focus?.recordId ?? "none"}</span>;
}

describe("agent focus mirrors into the renderer screen focus", () => {
  test("the record the assistant looks at is reported as screen focus", async () => {
    renderPanel(
      <ScreenFocusProvider>
        <FocusedRow />
        <ScreenFocusProbe />
      </ScreenFocusProvider>,
    );
    expect((await screen.findByTestId("screen-focus-probe")).textContent).toBe("d-1");
  });
});
