// The search input buffers keystrokes and reports them after 300 ms of silence, while the parent
// (the router) answers late with the value it was given. Losing keys to that race is what these
// tests guard.

import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { type ReactNode, useLayoutEffect } from "react";
import { mountList } from "./_render-list-stage.tsx";
import { act, fireEvent, screen } from "./test-utils.tsx";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

const searchInput = () => screen.getByPlaceholderText<HTMLInputElement>("Search…");
const type = (value: string) => fireEvent.change(searchInput(), { target: { value } });
const advance = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms);
  });

/** `echo` is the parent answering with a new searchValue, `sent` what the list reported. */
function mountSearch(searchValue: string, sibling?: ReactNode) {
  const sent: string[] = [];
  const { update } = mountList({
    searchable: true,
    // Short lists draw no search field.
    rows: Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, title: "Foo" })),
    searchValue,
    onSearchChange: (value) => {
      sent.push(value);
    },
    around: (list) => (
      <>
        {list}
        {sibling}
      </>
    ),
  });
  return { sent, echo: (next: string) => update({ searchValue: next }) };
}

test("keystrokes in a row are reported once, 300 ms after the last one", () => {
  const { sent } = mountSearch("");
  for (const value of ["a", "ac", "acm", "acme"]) type(value);
  advance(299);
  expect(sent).toEqual([]);
  advance(1);
  expect(sent).toEqual(["acme"]);
});

test("a searchValue from outside, like browser back, replaces the input", () => {
  const { echo } = mountSearch("first");
  expect(searchInput().value).toBe("first");
  echo("second");
  expect(searchInput().value).toBe("second");
});

const KeystrokeOnMount = () => {
  useLayoutEffect(() => {
    type("a");
  }, []);
  return null;
};

test("a keystroke in the same commit as mounting is not lost", () => {
  const { sent } = mountSearch("", <KeystrokeOnMount />);
  expect(searchInput().value).toBe("a");
  advance(300);
  expect(sent).toEqual(["a"]);
});

// Reporting a value the parent already has would loop with it.
test("a value the parent already has is not reported", () => {
  const { sent } = mountSearch("x");
  advance(500);
  expect(sent).toEqual([]);
});

test("a late echo keeps the keys typed in the meantime", () => {
  const { sent, echo } = mountSearch("");
  type("ab");
  advance(300);
  type("abc");
  echo("ab");
  expect(searchInput().value).toBe("abc");
  advance(300);
  expect(sent).toEqual(["ab", "abc"]);
});

test("the echo of an older report neither overwrites the input nor resends the newer value", () => {
  const { sent, echo } = mountSearch("");
  type("a");
  advance(300);
  type("ab");
  advance(300);
  echo("a");
  advance(600);
  expect(searchInput().value).toBe("ab");
  expect(sent).toEqual(["a", "ab"]);
  echo("ab");
  expect(searchInput().value).toBe("ab");
});

test("the last reported value is adopted again after another external value", () => {
  const { echo } = mountSearch("");
  type("ab");
  advance(300);
  echo("ab");
  echo("other");
  expect(searchInput().value).toBe("other");
  echo("ab");
  expect(searchInput().value).toBe("ab");
});
