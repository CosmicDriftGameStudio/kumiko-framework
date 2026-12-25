import { describe, expect, test } from "bun:test";
import { DispatcherProvider } from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useTextAssistantAvailable } from "../agent-setup-notice.tsx";
import { makeDispatcher } from "./agent-layer-harness.tsx";

function renderAvailability(dispatcher: Dispatcher) {
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
  );
  return renderHook(() => useTextAssistantAvailable(), { wrapper });
}

describe("useTextAssistantAvailable", () => {
  test("is true when the text capability is available", async () => {
    const { dispatcher } = makeDispatcher({ textAvailability: { available: true } });
    const { result } = renderAvailability(dispatcher);
    await waitFor(() => expect(result.current).toBe(true));
  });

  test("is false when the text capability is not available", async () => {
    const { dispatcher, queryCalls } = makeDispatcher({
      textAvailability: { available: false, reason: "no_standard_model" },
    });
    const { result } = renderAvailability(dispatcher);
    await waitFor(() => expect(queryCalls.length).toBeGreaterThan(0));
    expect(result.current).toBe(false);
  });

  test("is false while the query is still loading", () => {
    const { dispatcher } = makeDispatcher({});
    const loading: Dispatcher = { ...dispatcher, query: () => new Promise<never>(() => {}) };
    const { result } = renderAvailability(loading);
    expect(result.current).toBe(false);
  });
});
