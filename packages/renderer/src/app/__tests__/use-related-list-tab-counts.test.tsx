import { describe, expect, test } from "bun:test";
import type { EditSectionSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Command, QueryResult } from "../../headless/index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { useRelatedListTabCounts } from "../use-related-list-tab-counts.ts";

const section = (id: string, query: string): EditSectionSpec =>
  ({
    kind: "relatedList",
    id,
    title: id,
    query,
    parentParam: "orderId",
    columns: ["text"],
    count: true,
  }) as unknown as EditSectionSpec;

const sections = [
  section("notes", "app:query:note:list"),
  section("files", "app:query:file:list"),
  section("tasks", "app:query:task:list"),
];

function totalOf(query: Command): QueryResult {
  return { isSuccess: true, data: { total: query.type.length } };
}

function wrapperFor(dispatcher: ReturnType<typeof createMockDispatcher>) {
  return ({ children }: { readonly children: ReactNode }) => (
    <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
  );
}

describe("useRelatedListTabCounts", () => {
  test("all tab counts come in one queryBatch request when the dispatcher can batch", async () => {
    const batches: Command[][] = [];
    const singles: string[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type) => {
        singles.push(type);
        return { isSuccess: true, data: { total: 1 } };
      },
      queryBatch: async (queries) => {
        batches.push([...queries]);
        return queries.map(totalOf);
      },
    });
    const { result } = renderHook(() => useRelatedListTabCounts({ sections, parentId: "o1" }), {
      wrapper: wrapperFor(dispatcher),
    });
    await waitFor(() => expect(Object.keys(result.current)).toHaveLength(3));

    expect(batches).toHaveLength(1);
    expect(batches[0]?.map((query) => query.type)).toEqual([
      "app:query:note:list",
      "app:query:file:list",
      "app:query:task:list",
    ]);
    expect(singles).toEqual([]);
    expect(result.current["notes"]).toBe("app:query:note:list".length);
  });

  test("without queryBatch every tab asks on its own", async () => {
    const singles: string[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type) => {
        singles.push(type);
        return { isSuccess: true, data: { total: 2 } };
      },
    });
    const { result } = renderHook(() => useRelatedListTabCounts({ sections, parentId: "o1" }), {
      wrapper: wrapperFor(dispatcher),
    });
    await waitFor(() => expect(Object.keys(result.current)).toHaveLength(3));
    expect(singles).toHaveLength(3);
  });
});
