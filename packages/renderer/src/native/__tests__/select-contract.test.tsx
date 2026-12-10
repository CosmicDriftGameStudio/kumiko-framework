import { afterEach, describe, expect, mock, test } from "bun:test";
import { waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { REFERENCE_COMBOBOX_LIMIT } from "../../hooks/reference-limits.ts";
import type { InputProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");
const { SheetChromeContext } = await import("../sheet-chrome-context.ts");

function NativeSheetStandIn({
  visible,
  children,
  addAction,
}: {
  readonly visible: boolean;
  readonly children: ReactNode;
  readonly addAction?: { readonly label: string; readonly onPress: () => void } | undefined;
}): ReactNode {
  if (!visible) return null;
  return (
    <>
      <header>
        {addAction === undefined ? null : (
          <button type="button" aria-label={addAction.label} onClick={addAction.onPress} />
        )}
      </header>
      {children}
    </>
  );
}

afterEach(cleanup);

type SelectProps = Extract<InputProps, { kind: "select" }>;

const OPTIONS: SelectProps["options"] = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta", description: "zweite" },
  { value: "c", label: "Gamma", disabled: true },
];

function SelectHarness(props: Partial<SelectProps> & { readonly initial?: string }) {
  const [value, setValue] = useState(props.initial ?? "");
  const { initial: _initial, ...rest } = props;
  return (
    <NativeField id="status" label="Status">
      <NativeInput
        kind="select"
        id="status"
        name="status"
        options={OPTIONS}
        {...rest}
        value={value}
        onChange={(next) => {
          setValue(next);
          props.onChange?.(next);
        }}
      />
    </NativeField>
  );
}

describe("Select native", () => {
  test("shows the label of the value and is found by its field label", () => {
    render(<SelectHarness initial="a" />);
    const field = screen.getByRole("combobox", { name: "Status" });
    expect(field.textContent).toContain("Alpha");
  });

  test("an empty select shows the custom emptyLabel instead of None, and offers it to clear", async () => {
    const user = userEvent.setup();
    render(<SelectHarness initial="a" emptyLabel="Kein Plan" />);
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: "Kein Plan" }));
    const field = screen.getByRole("combobox", { name: "Status" });
    expect(field.textContent).toContain("Kein Plan");
    expect(field.textContent).not.toContain("None");
  });

  test("tapping opens the list; choosing reports the value and closes", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: string) => {});
    render(<SelectHarness onChange={onChange} />);
    expect(screen.queryByRole("option", { name: /Beta/ })).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(screen.getByRole("option", { name: /Beta/ }));
    expect(onChange).toHaveBeenCalledWith("b");
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toContain("Beta");
  });

  test("the selected option is marked; a disabled option cannot be chosen", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = mock((_next: string) => {});
    render(<SelectHarness initial="a" onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    expect(screen.getByRole("option", { name: /Alpha/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
    await user.click(screen.getByRole("option", { name: /Gamma/ }));
    expect(onChange).not.toHaveBeenCalled();
    screen.getByText("zweite");
  });

  test("groups follow the contract order: ungrouped first, groups by first occurrence", async () => {
    const user = userEvent.setup();
    render(
      <SelectHarness
        options={[
          { value: "1", label: "Eins", group: "Zeta" },
          { value: "2", label: "Zwei" },
          { value: "3", label: "Drei", group: "Alpha" },
          { value: "4", label: "Vier", group: "Zeta" },
        ]}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    const order = screen
      .getAllByText(/^(Eins|Zwei|Drei|Vier|Zeta|Alpha)$/)
      .map((node) => node.textContent);
    expect(order).toEqual(["Zwei", "Zeta", "Eins", "Vier", "Alpha", "Drei"]);
  });

  test("plain string options work and a disabled field opens nothing", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { rerender } = render(<SelectHarness options={["x", "y"]} initial="y" />);
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toContain("y");
    rerender(<SelectHarness options={["x", "y"]} initial="y" disabled />);
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    expect(screen.queryByRole("option")).toBeNull();
  });
});

type ComboProps = Extract<InputProps, { kind: "combobox" }>;

const PEOPLE = [
  { value: "1", label: "Anna" },
  { value: "2", label: "Bernd" },
  { value: "3", label: "Anton" },
];

const NINE_PEOPLE = [
  ...PEOPLE,
  { value: "4", label: "Carla" },
  { value: "5", label: "Dora" },
  { value: "6", label: "Emil" },
  { value: "7", label: "Fritz" },
  { value: "8", label: "Greta" },
  { value: "9", label: "Ida" },
];

function ComboHarness(props: Partial<ComboProps>) {
  const [single, setSingle] = useState("");
  const [many, setMany] = useState<readonly string[]>([]);
  const shared = { id: "person", name: "person", options: PEOPLE };
  return (
    <NativeField id="person" label="Person">
      {props.multiple === true ? (
        <NativeInput
          kind="combobox"
          {...shared}
          {...props}
          multiple
          value={many}
          onChange={(next) => {
            setMany(next);
            if (props.multiple === true) props.onChange?.(next);
          }}
        />
      ) : (
        <NativeInput
          kind="combobox"
          {...shared}
          {...props}
          multiple={false}
          value={single}
          onChange={setSingle}
        />
      )}
    </NativeField>
  );
}

describe("Combobox native", () => {
  test("local search filters by label, ignoring case", async () => {
    const user = userEvent.setup();
    render(<ComboHarness searchPlaceholder="Suchen" options={NINE_PEOPLE} />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    await user.type(screen.getByPlaceholderText("Suchen"), "AN");
    expect(screen.queryByRole("option", { name: "Bernd" })).toBeNull();
    screen.getByRole("option", { name: "Anna" });
    screen.getByRole("option", { name: "Anton" });
  });

  test("remote search does not filter and reports the typed text", async () => {
    const user = userEvent.setup();
    const onSearchChange = mock((_q: string) => {});
    render(
      <ComboHarness
        searchPlaceholder="Suchen"
        onSearchChange={onSearchChange}
        options={[
          ...PEOPLE,
          ...Array.from({ length: REFERENCE_COMBOBOX_LIMIT }, (_, i) => ({
            value: `x${i}`,
            label: `Extra ${i}`,
          })),
        ]}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    await user.type(screen.getByPlaceholderText("Suchen"), "zz");
    screen.getByRole("option", { name: "Bernd" });
    await waitFor(() => expect(onSearchChange).toHaveBeenLastCalledWith("zz"));
  });

  test("an empty list shows the empty text", async () => {
    const user = userEvent.setup();
    render(<ComboHarness options={[]} emptyText="Niemand da" />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    screen.getByText("Niemand da");
  });

  test("the create row calls onCreate, closes and selects nothing", async () => {
    const user = userEvent.setup();
    const onCreate = mock(() => {});
    render(<ComboHarness onCreate={onCreate} createLabel="Neue Person" />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    await user.click(screen.getByRole("button", { name: "Neue Person" }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Person" }).textContent).not.toContain("Anna");
  });

  test("under the system sheet the create button sits in the bar, not in the content", async () => {
    const user = userEvent.setup();
    const onCreate = mock(() => {});
    render(
      <SheetChromeContext value={NativeSheetStandIn}>
        <ComboHarness onCreate={onCreate} createLabel="Neue Person" />
      </SheetChromeContext>,
    );
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    const button = screen.getByRole("button", { name: "Neue Person" });
    expect(button.closest("header")).not.toBeNull();
    expect(screen.queryByText("Neue Person")).toBeNull();
    await user.click(button);
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  test("multiple toggles in options order, stays open and shows the labels joined", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: readonly string[]) => {});
    render(<ComboHarness multiple onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    await user.click(screen.getByRole("option", { name: "Anton" }));
    await user.click(screen.getByRole("option", { name: /Anna/ }));
    expect(onChange).toHaveBeenLastCalledWith(["1", "3"]);
    screen.getByRole("button", { name: "Back" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    screen.getByRole("option", { name: "Bernd" });
    await user.click(screen.getByRole("option", { name: /Anna/ }));
    expect(onChange).toHaveBeenLastCalledWith(["3"]);
    await user.click(screen.getByRole("option", { name: /Anna/ }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await finishModalCloseAnimation();
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Person" }).textContent).toContain("Anna, Anton");
  });
});

describe("Choice sheet details", () => {
  test("a disabled field shows no chevron, an enabled one does", () => {
    const { rerender } = render(<SelectHarness initial="a" />);
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toContain("›");
    rerender(<SelectHarness initial="a" disabled />);
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).not.toContain("›");
  });

  test("only chosen rows carry a check, no empty circles", async () => {
    const user = userEvent.setup();
    render(<ComboHarness multiple />);
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    expect(screen.queryAllByText("✓")).toHaveLength(0);
    await user.click(screen.getByRole("option", { name: "Anna" }));
    expect(screen.getAllByText("✓")).toHaveLength(1);
    expect(screen.queryByTestId("choice-unchecked")).toBeNull();
  });

  test("an empty choice shows a word, not a dash", () => {
    render(<SelectHarness />);
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toContain("None");
  });

  test("the search field appears above eight options, or while more may load from the server", async () => {
    const user = userEvent.setup();
    const opensWithSearch = async (props: Partial<ComboProps>): Promise<boolean> => {
      const view = render(<ComboHarness searchPlaceholder="Suchen" {...props} />);
      await user.click(screen.getByRole("combobox", { name: "Person" }));
      const shown = screen.queryByPlaceholderText("Suchen") !== null;
      view.unmount();
      return shown;
    };
    const many = (count: number): ComboProps["options"] =>
      Array.from({ length: count }, (_, index) => ({
        value: `v${index}`,
        label: `Person ${index}`,
      }));
    expect(await opensWithSearch({})).toBe(false);
    expect(await opensWithSearch({ options: NINE_PEOPLE.slice(0, 8) })).toBe(false);
    expect(await opensWithSearch({ options: many(9) })).toBe(true);
    // A server list shorter than the lookup limit is complete.
    expect(await opensWithSearch({ onSearchChange: () => {} })).toBe(false);
    expect(
      await opensWithSearch({ onSearchChange: () => {}, options: many(REFERENCE_COMBOBOX_LIMIT) }),
    ).toBe(true);
  });
});
