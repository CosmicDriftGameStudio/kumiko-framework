import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { AgentSuggestion } from "../../lib/agent-suggestion.ts";
import { SuggestionList } from "../agent-turn-groups.tsx";
import { useAgentContextFocus } from "../use-agent-context.ts";
import { chipTexts, GENERIC_TEXT, renderPanel, TRANSLATIONS } from "./suggestion-panel-harness.tsx";

const FOCUS_SUGGESTIONS: readonly AgentSuggestion[] = [
  { label: "Summarise this tenant", prompt: "Summarise the tenant record in two sentences." },
  { label: "Open invoices", prompt: "List the open invoices of this tenant." },
];

function FocusedScreen() {
  useAgentContextFocus({
    entityName: "tenant",
    recordId: "t-1",
    label: "Tenant 1",
    suggestions: FOCUS_SUGGESTIONS,
  });
  return null;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("suggestion chips", () => {
  test("without a focus the app's screens do not become chips", async () => {
    renderPanel(null);
    await screen.findByTestId("ai-agent-empty-state");
    expect(chipTexts()).toEqual([GENERIC_TEXT]);
  });

  test("a registered focus replaces them and the third slot stays generic", async () => {
    renderPanel(<FocusedScreen />);
    await screen.findByTestId("ai-agent-empty-state");
    expect(chipTexts()).toEqual(["Summarise this tenant", "Open invoices", GENERIC_TEXT]);
  });

  test("clicking a focus chip sends its prompt, not its label", () => {
    const onPick = mock();
    const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[kumikoDefaultTranslations, TRANSLATIONS]}
      >
        <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
      </LocaleProvider>
    );
    render(<SuggestionList suggestions={FOCUS_SUGGESTIONS} t={(key) => key} onPick={onPick} />, {
      wrapper,
    });
    fireEvent.click(screen.getByTestId("ai-agent-suggestion-0"));
    expect(onPick).toHaveBeenCalledWith("Summarise the tenant record in two sentences.");
  });
});
