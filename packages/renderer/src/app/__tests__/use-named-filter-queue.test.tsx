import { describe, expect, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { renderHook } from "@testing-library/react";
import type { ListUrlStateApi } from "../../hooks/use-list-url-state.ts";
import { useNamedFilterQueue } from "../use-named-filter-queue.ts";

const screen: EntityListScreenDefinition = {
  id: "invoice-list",
  type: "entityList",
  entity: "invoice",
  columns: ["description"],
  namedFilters: [{ id: "open", label: "Open", emptyState: { title: "empty.title" } }],
  defaultNamedFilter: "open",
};

function emptyFor(urlNamedFilter: string | undefined, onSet: (id: string | undefined) => void) {
  const urlState = {
    q: "",
    namedFilter: urlNamedFilter,
    setNamedFilter: onSet,
  } as unknown as ListUrlStateApi;
  const { result } = renderHook(() =>
    useNamedFilterQueue({
      screen,
      urlState,
      userRoles: undefined,
      translate: (key) => key,
      filterPayload: [],
      rangeFilters: [],
      activeNamedFilter: urlNamedFilter ?? screen.defaultNamedFilter,
      listPayloadFor: () => ({}),
    }),
  );
  return result.current.namedFilterEmpty;
}

describe("named filter empty state reset", () => {
  test("offers no reset while only the screen default is active", () => {
    const empty = emptyFor(undefined, () => {});
    expect(empty?.title).toBe("empty.title");
    expect(empty?.onReset).toBeUndefined();
  });

  test("a filter named by the URL can be reset", () => {
    const calls: (string | undefined)[] = [];
    const empty = emptyFor("open", (id) => calls.push(id));
    empty?.onReset?.();
    expect(calls).toEqual([undefined]);
  });
});
