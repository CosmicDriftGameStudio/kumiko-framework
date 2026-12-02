import { describe, expect, test } from "bun:test";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { ListAggregates } from "../../hooks/use-list-aggregates.ts";
import { createMockDispatcher } from "../../testing.ts";
import { useScreenListRows } from "../use-screen-list-rows.ts";

const QUERY_TYPE = "waitlist:query:entry:list";

const aggregates: ListAggregates = {
  grouped: false,
  rows: [],
  groupPages: {
    queryType: QUERY_TYPE,
    requests: [],
    onResult: () => {},
    refreshNonce: 0,
    resetKey: "",
  },
  refresh: () => {},
  loading: false,
  error: null,
};

describe("useScreenListRows write completion", () => {
  test("a write that outlives a payload change refetches the key shown at completion", async () => {
    let actionLabel = "Invite";
    const searchQueryCount = { value: 0 };
    const dispatcher = createMockDispatcher({
      query: (_type, payload) => {
        if (isPlainObject(payload) && payload["search"] === "ann") searchQueryCount.value += 1;
        return {
          isSuccess: true,
          data: { rows: [{ id: "a", action: actionLabel }], nextCursor: null },
        };
      },
    });
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
    );
    const hook = renderHook(
      ({ search }: { readonly search: string }) =>
        useScreenListRows({
          queryType: QUERY_TYPE,
          payload: { limit: 20, search },
          infinite: false,
          aggregates,
        }),
      { wrapper, initialProps: { search: "" } },
    );
    await waitFor(() => expect(hook.result.current.hasData).toBe(true));

    // The click handler captured at the first render, as a row action does.
    const refreshAfterWriteAtClick = hook.result.current.refreshAfterWrite;

    // Debounced search lands while the write is still running; its fetch reads pre-write state.
    hook.rerender({ search: "ann" });
    await waitFor(() => expect(searchQueryCount.value).toBe(1));
    expect(hook.result.current.rows[0]?.["action"]).toBe("Invite");

    actionLabel = "Re-invite";
    await act(async () => {
      await refreshAfterWriteAtClick();
    });

    await waitFor(() => expect(hook.result.current.rows[0]?.["action"]).toBe("Re-invite"));
    expect(searchQueryCount.value).toBe(2);
  });
});
