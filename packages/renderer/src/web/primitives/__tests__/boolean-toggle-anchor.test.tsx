import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { FieldLayoutContext } from "../contexts.tsx";
import { defaultPrimitives } from "../index.tsx";

const { Input } = defaultPrimitives;

function bubbleInputOf(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>("input[aria-hidden='true']");
  if (input === null) throw new Error("expected the hidden form input of the toggle");
  return input;
}

describe("boolean toggles anchor their hidden form input", () => {
  test("a switch in a form keeps its hidden input inside a positioned wrapper", () => {
    const { container } = render(
      <form>
        <Input kind="boolean" id="b" name="b" value={false} onChange={() => {}} />
      </form>,
    );
    expect(bubbleInputOf(container).parentElement?.classList.contains("relative")).toBe(true);
  });

  test("an inline checkbox in a form keeps its hidden input inside a positioned wrapper", () => {
    const { container } = render(
      <form>
        <FieldLayoutContext.Provider value="inline">
          <Input kind="boolean" id="b" name="b" value={false} onChange={() => {}} />
        </FieldLayoutContext.Provider>
      </form>,
    );
    expect(bubbleInputOf(container).parentElement?.classList.contains("relative")).toBe(true);
  });
});
