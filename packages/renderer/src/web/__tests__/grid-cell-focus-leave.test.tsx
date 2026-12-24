// GridCell onFieldBlur: fires when a text input loses focus, and for button-based controls
// (switch, combobox trigger) only once focus leaves the whole cell.

import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { GridCell } = defaultPrimitives;

/** One cell with this content, followed by a button outside of it. */
function mountCell(content: ReactNode) {
  const onFieldBlur = mock();
  const tree = (width?: "full") => (
    <>
      <GridCell width={width} onFieldBlur={onFieldBlur}>
        {content}
      </GridCell>
      <button type="button">outside</button>
    </>
  );
  const view = render(tree());
  return { onFieldBlur, user: userEvent.setup(), widen: () => view.rerender(tree("full")) };
}

const info = <button type="button">info</button>;

describe("GridCell onFieldBlur", () => {
  test("a switch with a sibling button is not left while focus moves inside the cell", async () => {
    const { onFieldBlur, user } = mountCell(
      <>
        <button type="button" role="switch" aria-checked="false" aria-label="toggle" />
        {info}
      </>,
    );
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("switch"));
    await user.tab();
    expect(onFieldBlur).not.toHaveBeenCalled();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText("outside"));
    expect(onFieldBlur).toHaveBeenCalledTimes(1);
  });

  test("a text input counts as left even when focus stays inside the cell", async () => {
    const { onFieldBlur, user } = mountCell(
      <>
        <input aria-label="name" />
        {info}
      </>,
    );
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText("info"));
    expect(onFieldBlur).toHaveBeenCalledTimes(1);
  });

  test("moving between radio options inside the cell does not end the field", async () => {
    const { onFieldBlur, user } = mountCell(
      <>
        <input type="radio" name="g" aria-label="a" />
        <input type="radio" name="g" aria-label="b" />
      </>,
    );
    await user.tab();
    await user.keyboard("{ArrowDown}");
    expect(onFieldBlur).not.toHaveBeenCalled();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText("outside"));
    expect(onFieldBlur).toHaveBeenCalledTimes(1);
  });

  test("a combobox input moving focus into its list in the cell does not end the field", async () => {
    const { onFieldBlur, user } = mountCell(
      <>
        <input role="combobox" aria-controls="list" aria-expanded="true" aria-label="search" />
        <button type="button" id="list">
          option
        </button>
      </>,
    );
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByText("option"));
    expect(onFieldBlur).not.toHaveBeenCalled();
  });

  test("keeps firing after the cell swaps its element because width appears", async () => {
    const { onFieldBlur, user, widen } = mountCell(<input aria-label="name" />);
    widen();
    await user.tab();
    await user.tab();
    expect(onFieldBlur).toHaveBeenCalledTimes(1);
  });
});
