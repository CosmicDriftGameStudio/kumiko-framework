import { afterEach, describe, expect, test } from "bun:test";
import { useState } from "react";
import { cleanup, fireEvent, render } from "../../web/__tests__/test-utils.tsx";
import { WebGroupedSelection } from "../../web/primitives/grouped-selection.tsx";
import { GroupedSelectionViewContext, MultiSelectGrouped } from "../multi-select-grouped.tsx";

afterEach(cleanup);

const OPTIONS = [
  { value: "fruit", label: "Fruit", description: "2 items" },
  { value: "apple", label: "Apple", parent: "fruit" },
  { value: "pear", label: "Pear", parent: "fruit" },
];

function Harness({ onValue }: { readonly onValue: (value: readonly string[]) => void }) {
  const [value, setValue] = useState<readonly string[]>([]);
  return (
    <GroupedSelectionViewContext value={WebGroupedSelection}>
      <MultiSelectGrouped
        field={{
          field: "items",
          label: "Items",
          type: "multiSelect",
          value,
          visible: true,
          readOnly: false,
          required: false,
        }}
        id="items"
        options={OPTIONS}
        value={value}
        onChange={(next) => {
          setValue(next);
          onValue(next);
        }}
      />
    </GroupedSelectionViewContext>
  );
}

describe("grouped multi-select on the web", () => {
  test("checking a group opens it and checks the members; unchecking one leaves a mixed group", () => {
    let value: readonly string[] = [];
    const { container } = render(<Harness onValue={(next) => (value = next)} />);
    const box = (id: string): Element => {
      const found = container.querySelector(`#items-${id}[role="checkbox"]`);
      if (found === null) throw new Error(`no checkbox ${id}`);
      return found;
    };
    expect(container.querySelector("#items-apple")).toBeNull();
    fireEvent.click(box("fruit"));
    expect(value).toEqual(["fruit", "apple", "pear"]);
    fireEvent.click(box("apple"));
    expect(value).toEqual(["pear"]);
    expect(box("fruit").getAttribute("aria-checked")).toBe("mixed");
    expect(container.querySelector("#items-members-fruit")).not.toBeNull();
  });
});
