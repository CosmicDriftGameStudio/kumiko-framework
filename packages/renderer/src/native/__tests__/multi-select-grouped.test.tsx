import { afterEach, describe, expect, mock, test } from "bun:test";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeForm } = await import("../form.tsx");
const { MultiSelectGrouped } = await import("../../components/multi-select-grouped.tsx");

afterEach(cleanup);

describe("grouped multi-select in the app", () => {
  test("draws round marks with a partial state and toggles members", () => {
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
