//
// RenderList buffers keystrokes in the search input locally and sends
// onSearchChange only after 300ms without further keystrokes. Before this suite,
// this was verified only by reading the code—the race condition between the
// searchValue sync effect and debounce effect likely would have broken in a
// later refactor without CI catching it.

import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useLayoutEffect } from "react";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
  RenderList,
} from "../../index.ts";
import { defaultPrimitives } from "../primitives/index.tsx";

// Use a minimal entity so RenderList does not encounter missing fields.
// One column is sufficient because this tests only the search-debounce path,
// not the depth of DataTable rendering.
const entity: EntityDefinition = {
  name: "item",
  fields: { title: { type: "text", allowPlaintext: "test fixture value, not personal data" } },
};

const screenDef: EntityListScreenDefinition = {
  id: "items",
  type: "entityList",
  entity: "item",
  columns: ["title"],
};

type ListProps = {
  readonly searchValue?: string;
  readonly onSearchChange?: (next: string) => void;
};

const tree = (props: ListProps, sibling?: ReactNode) => (
  <LocaleProvider resolver={createStaticLocaleResolver({ locale: "en" })}>
    <PrimitivesProvider value={defaultPrimitives}>
      <RenderList
        screen={screenDef}
        entity={entity}
        rows={[]}
        featureName="t"
        searchable
        {...props}
      />
      {sibling}
    </PrimitivesProvider>
  </LocaleProvider>
);

/** Renders the list; `echo` is the parent answering with a new searchValue. */
function renderList(searchValue: string) {
  const onSearchChange = mock();
  const view = render(tree({ searchValue, onSearchChange }));
  const echo = (next: string) => view.rerender(tree({ searchValue: next, onSearchChange }));
  return { onSearchChange, echo };
}

const searchInput = () =>
  screen.getByPlaceholderText(/kumiko\.list\.search-placeholder|suchen/i) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const advance = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms);
  });

function KeystrokeOnMount(): null {
  useLayoutEffect(() => {
    const input = document.querySelector("input");
    if (input === null) throw new Error("search input not mounted");
    fireEvent.change(input, { target: { value: "a" } });
  }, []);
  return null;
}

describe("RenderList — Search-Debounce", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("typing under 300ms does not fire onSearchChange repeatedly", () => {
    const { onSearchChange } = renderList("");

    const input = searchInput();
    type(input, "a");
    type(input, "ac");
    type(input, "acm");
    type(input, "acme");

    // Before the debounce expires: no call (each keypress reset the timer).
    advance(299);
    expect(onSearchChange).not.toHaveBeenCalled();

    // At 300ms, it fires exactly once with the latest value.
    advance(1);
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith("acme");
  });

  test("External searchValue update syncs the local buffer (browser back)", () => {
    const { echo } = renderList("first");
    const input = screen.getByDisplayValue("first") as HTMLInputElement;
    expect(input.value).toBe("first");

    // An external source (browser back navigation or a cross-component reset)
    // changes searchValue, so RenderList must mirror it in the input value.
    echo("second");
    expect((screen.getByDisplayValue("second") as HTMLInputElement).value).toBe("second");
  });

  test("A keystroke in the same commit as mounting is not lost", () => {
    const onSearchChange = mock();
    render(tree({ searchValue: "", onSearchChange }, <KeystrokeOnMount />));

    expect((screen.getByDisplayValue("a") as HTMLInputElement).value).toBe("a");
    advance(300);
    expect(onSearchChange).toHaveBeenCalledTimes(1);
    expect(onSearchChange).toHaveBeenCalledWith("a");
  });

  // Emitting an already-matching value again would create a loop with the parent.
  test("onSearchChange is NOT called when local === searchValue (no echo)", () => {
    const { onSearchChange } = renderList("x");
    advance(500);
    expect(onSearchChange).not.toHaveBeenCalled();
  });

  test("A delayed echo of its own emission keeps keys typed in the meantime", () => {
    const { onSearchChange, echo } = renderList("");
    const input = searchInput();

    type(input, "ab");
    advance(300);
    expect(onSearchChange).toHaveBeenCalledWith("ab");

    // User keeps typing while the parent (router) has not yet echoed "ab".
    type(input, "abc");
    echo("ab");
    expect(input.value).toBe("abc");

    advance(300);
    expect(onSearchChange).toHaveBeenLastCalledWith("abc");
  });

  /** Emits "a" then "ab" before the parent has answered anything. */
  function emitTwice() {
    const list = renderList("");
    const input = searchInput();
    type(input, "a");
    advance(300);
    type(input, "ab");
    advance(300);
    expect(list.onSearchChange.mock.calls).toEqual([["a"], ["ab"]]);
    return { ...list, input };
  }

  test("A delayed echo of an older emission does not resend the newer value", () => {
    const { onSearchChange, echo, input } = emitTwice();

    echo("a");
    advance(600);
    expect(input.value).toBe("ab");
    expect(onSearchChange.mock.calls).toEqual([["a"], ["ab"]]);
  });

  test("The last emitted value is adopted again after another external value", () => {
    const { echo } = renderList("");
    const input = searchInput();
    type(input, "ab");
    advance(300);
    echo("ab");
    echo("other");
    expect(input.value).toBe("other");
    echo("ab");
    expect(input.value).toBe("ab");
  });

  test("An older echo after a newer emission does not overwrite the input", () => {
    const { echo, input } = emitTwice();

    // The router answers the first emit only after the second one went out.
    echo("a");
    expect(input.value).toBe("ab");
    echo("ab");
    expect(input.value).toBe("ab");
  });
});
