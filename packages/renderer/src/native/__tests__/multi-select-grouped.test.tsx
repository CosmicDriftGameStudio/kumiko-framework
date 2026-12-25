import { afterEach, describe, expect, mock, test } from "bun:test";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeForm } = await import("../form.tsx");
const { MultiSelectGrouped } = await import("../../components/multi-select-grouped.tsx");
const { GROUPED_SEARCH_MIN_CHOICES } = await import("../multi-select-grouped.tsx");
const { onPlatform } = await import("./native-test-utils.tsx");

afterEach(cleanup);

describe("grouped multi-select in the app", () => {
  test("draws a partial state and toggles members", () => {
    const onChange = mock((_value: readonly string[]) => {});
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <NativeForm onSubmit={() => {}}>
          <MultiSelectGrouped
            field={{
              field: "items",
              label: "Items",
              type: "multiSelect",
              value: ["pear"],
              visible: true,
              readOnly: false,
              required: false,
            }}
            id="items"
            options={[
              { value: "fruit", label: "Fruit" },
              { value: "apple", label: "Apple", parent: "fruit" },
              { value: "pear", label: "Pear", parent: "fruit" },
            ]}
            value={["pear"]}
            onChange={onChange}
          />
        </NativeForm>
      </PrimitivesProvider>,
    );
    screen.getByTestId("grouped-marker-partial");
    fireEvent.click(screen.getByRole("checkbox", { name: "Apple" }));
    expect(onChange).toHaveBeenCalledWith(["apple", "pear"]);
  });
});

function renderChoices(count: number): void {
  const options = Array.from({ length: count }, (_, index) => ({
    value: `o${index}`,
    label: `Option ${index}`,
  }));
  render(
    <PrimitivesProvider value={createNativePrimitives()}>
      <NativeForm onSubmit={() => {}}>
        <MultiSelectGrouped
          field={{
            field: "items",
            label: "Items",
            type: "multiSelect",
            value: [],
            visible: true,
            readOnly: false,
            required: false,
          }}
          id="items"
          options={options}
          value={[]}
          onChange={() => {}}
        />
      </NativeForm>
    </PrimitivesProvider>,
  );
}

describe("the search of a grouped multi-select", () => {
  test("appears only above a list too long to read at a glance", () => {
    renderChoices(GROUPED_SEARCH_MIN_CHOICES - 1);
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();
    renderChoices(GROUPED_SEARCH_MIN_CHOICES);
    screen.getByRole("textbox");
  });
});

describe("the marks of a grouped multi-select", () => {
  const radiusOfMark = (): string =>
    getComputedStyle(screen.getAllByTestId("grouped-marker-unchecked")[0] as HTMLElement)
      .borderTopLeftRadius;

  describe("on Android", () => {
    onPlatform("android");
    test("are square checkboxes", () => {
      renderChoices(2);
      expect(radiusOfMark()).toBe("4px");
    });
  });

  describe("on iOS", () => {
    onPlatform("ios");
    test("stay round", () => {
      renderChoices(2);
      expect(radiusOfMark()).toBe("11px");
    });
  });
});
