import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import {
  type ScreenFocus,
  ScreenFocusProvider,
  useScreenFocus,
  useSetScreenFocus,
} from "../../index.ts";
import { render, screen } from "./test-utils.tsx";

const invoice: ScreenFocus = {
  entityName: "template-resource",
  recordId: "r1",
  label: "Invoice",
  facts: { slug: "invoice" },
};
const offer: ScreenFocus = { ...invoice, recordId: "r2", label: "Offer" };

function Reporter({ focus }: { readonly focus: ScreenFocus }): ReactNode {
  useSetScreenFocus(focus);
  return null;
}

const readerRenders = { count: 0 };

function Reader(): ReactNode {
  readerRenders.count += 1;
  return <output>{JSON.stringify(useScreenFocus())}</output>;
}

/** One reporter per entry; the key names the reporter, so dropping an entry unmounts it. */
const tree = (reporters: Readonly<Record<string, ScreenFocus>>) => (
  <ScreenFocusProvider>
    {Object.entries(reporters).map(([key, focus]) => (
      <Reporter key={key} focus={focus} />
    ))}
    <Reader />
  </ScreenFocusProvider>
);
const currentFocus = () => JSON.parse(screen.getByRole("status").textContent);

describe("screen focus", () => {
  test("is none by default; a screen sets, updates and on unmount clears it", () => {
    const { rerender } = render(tree({}));
    expect(currentFocus()).toBeNull();
    rerender(tree({ a: invoice }));
    expect(currentFocus()).toEqual(invoice);
    rerender(tree({ a: offer }));
    expect(currentFocus()).toEqual(offer);
    rerender(tree({}));
    expect(currentFocus()).toBeNull();
  });

  test("unmounting one of two reporters keeps the focus the other one holds", () => {
    const { rerender } = render(tree({ a: invoice, b: offer }));
    expect(currentFocus()).toEqual(offer);
    rerender(tree({ b: offer }));
    expect(currentFocus()).toEqual(offer);
  });

  test("a fresh but equal focus object does not loop re-renders", () => {
    const { rerender } = render(tree({ a: { ...invoice } }));
    const before = readerRenders.count;
    rerender(tree({ a: { ...invoice } }));
    expect(readerRenders.count - before).toBeLessThanOrEqual(1);
  });
});
