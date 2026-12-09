// GridCell onFieldBlur: fires when a text input loses focus, and for button-based controls
// (switch, combobox trigger) only once focus leaves the whole cell.

import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { GridCell } = defaultPrimitives;

describe("GridCell onFieldBlur", () => {
  test("a button-based control with a sibling button in the cell is not left when focus moves inside the cell", async () => {
    const onFieldBlur = mock();
    const user = userEvent.setup();
    render(
      <>
        <GridCell onFieldBlur={onFieldBlur}>
          <button type="button" role="switch" aria-checked="false" aria-label="toggle" />
          <button type="button">info</button>
        </GridCell>
        <button type="button">outside</button>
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
    const onFieldBlur = mock();
    const user = userEvent.setup();
    render(
      <GridCell onFieldBlur={onFieldBlur}>
        <input aria-label="name" />
        <button type="button">info</button>
      </GridCell>,
    );
    await user.tab();
    await user.tab();
    expect(onFieldBlur).toHaveBeenCalledTimes(1);
  });

  test("moving between radio options inside the cell does not end the field", async () => {
    const onFieldBlur = mock();
    const user = userEvent.setup();
    render(
      <>
        <GridCell onFieldBlur={onFieldBlur}>
          <input type="radio" name="g" aria-label="a" />
          <input type="radio" name="g" aria-label="b" />
        </GridCell>
        <button type="button">outside</button>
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
    const onFieldBlur = mock();
    const user = userEvent.setup();
    render(
      <GridCell onFieldBlur={onFieldBlur}>
        <input role="combobox" aria-controls="list" aria-expanded="true" aria-label="search" />
        <button type="button" id="list">
          option
        </button>
      </GridCell>,
    );
    await user.tab();
    await user.tab();
    expect(onFieldBlur).not.toHaveBeenCalled();
  });

  test("keeps firing after the cell swaps its element because width appears", async () => {
    const onFieldBlur = mock();
    const user = userEvent.setup();
    const cell = (width: "full" | undefined) => (
      <>
        <GridCell width={width} onFieldBlur={onFieldBlur}>
          <input aria-label="name" />
        </GridCell>
        <button type="button">outside</button>
      </>
    );
    const view = render(cell(undefined));
    view.rerender(cell("full"));
    await user.tab();
    await user.tab();
    expect(onFieldBlur).toHaveBeenCalledTimes(1);
  });
});
