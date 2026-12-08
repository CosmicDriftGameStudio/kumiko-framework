import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createMockDispatcher } from "../../web/__tests__/test-utils.tsx";
import { useListTotal } from "../use-list-total.ts";

afterEach(cleanup);

function setup(answer: { isSuccess: true; data: unknown } | { isSuccess: false }) {
  const asked: string[] = [];
  const dispatcher = createMockDispatcher({
    query: async (qn: string) => {
      asked.push(qn);
      return answer.isSuccess
        ? answer
        : { isSuccess: false, error: { code: "x", httpStatus: 403, i18nKey: "e", message: "no" } };
    },
  });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
  );
  return { asked, wrapper };
}

describe("useListTotal", () => {
  test("returns the total the list query answers", async () => {
    const { wrapper } = setup({ isSuccess: true, data: { total: 7 } });
    const { result } = renderHook(() => useListTotal("ops:query:list", {}), { wrapper });
    await waitFor(() => expect(result.current).toBe(7));
  });

  test("a failed query gives undefined", async () => {
    const { asked, wrapper } = setup({ isSuccess: false });
    const { result } = renderHook(() => useListTotal("ops:query:list", {}), { wrapper });
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(result.current).toBeUndefined();
  });

  test("without a query nothing is asked", async () => {
    const { asked, wrapper } = setup({ isSuccess: true, data: { total: 7 } });
    const { result } = renderHook(() => useListTotal(undefined, {}), { wrapper });
    expect(result.current).toBeUndefined();
    expect(asked).toEqual([]);
  });
});
