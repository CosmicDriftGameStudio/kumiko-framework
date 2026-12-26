import { afterEach, describe, expect, test } from "bun:test";
import { useState } from "react";
import { cleanup, fireEvent, render } from "../../web/__tests__/test-utils.tsx";
import { WebGroupedSelection } from "../../web/primitives/grouped-selection.tsx";
import type { SelectOptionEntry } from "../availability-options-select.tsx";
import { GroupedSelectionViewContext, MultiSelectGrouped } from "../multi-select-grouped.tsx";

afterEach(cleanup);

const OPTIONS = [
  { value: "fruit", label: "Fruit", description: "2 items" },
  { value: "apple", label: "Apple", parent: "fruit" },
  { value: "pear", label: "Pear", parent: "fruit" },
];

function Harness({
  onValue,
  options = OPTIONS,
}: {
  readonly onValue: (value: readonly string[]) => void;
  readonly options?: readonly SelectOptionEntry[];
}) {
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
        options={options}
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

  test("a heading stands once above its options and replaces their description", () => {
    const options = [
      { value: "apple", label: "Apple", description: "part of Fruit", group: "From Fruit" },
      { value: "pear", label: "Pear", description: "part of Fruit", group: "From Fruit" },
      { value: "bread", label: "Bread", group: "On their own" },
    ];
    const { container } = render(<Harness onValue={() => {}} options={options} />);
    const lines = [...container.querySelectorAll("li")].map((line) => line.textContent);
    expect(lines).toEqual(["From Fruit", "Apple", "Pear", "On their own", "Bread"]);
  });
});
