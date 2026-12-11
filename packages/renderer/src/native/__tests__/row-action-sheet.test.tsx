import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { RowMenu } = await import("../row-menu.tsx");
const { ActionSheetPresenterContext, actionSheetOptions, choiceSheetOptions } = await import(
  "../row-action-sheet.ts"
);
const { NativeSelectInput } = await import("../select-input.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

const row = LEASE_ROWS[0];
if (row === undefined) throw new Error("fixture has no rows");

const print = { id: "print", label: "Drucken", onTrigger: mock(() => {}) };
const wipe = { id: "wipe", label: "Löschen", style: "danger" as const, onTrigger: mock(() => {}) };
const locked = {
  id: "lock",
  label: "Gesperrt",
  isDisabled: () => true,
  onTrigger: mock(() => {}),
};

afterEach(cleanup);

describe("actionSheetOptions", () => {
  test("one option per action, cancel last, danger and locked marked by index", () => {
    const options = actionSheetOptions("Anna Becker", [print, wipe, locked], row, "Abbrechen");
    expect(options.title).toBe("Anna Becker");
    expect(options.options).toEqual(["Drucken", "Löschen", "Gesperrt", "Abbrechen"]);
    expect(options.cancelButtonIndex).toBe(3);
    expect(options.destructiveButtonIndex).toEqual([1]);
    expect(options.disabledButtonIndices).toEqual([2]);
  });
});

describe("RowMenu on iOS", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    print.onTrigger.mockClear();
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  test("the chosen entry runs its action, cancel runs nothing", async () => {
    const presentSheet = mock((_options: unknown, _onSelect: (index: number) => void) => {});
    render(
      <ActionSheetPresenterContext value={presentSheet}>
        <RowMenu title="Anna Becker" row={row} actions={[print]} testId="row-l1" />
      </ActionSheetPresenterContext>,
    );
    await userEvent.setup().click(screen.getByTestId("row-l1-menu"));
    expect(screen.queryByRole("menu")).toBeNull();
    const onSelect = presentSheet.mock.calls[0]?.[1];
    if (onSelect === undefined) throw new Error("the sheet was not shown");
    onSelect(1);
    expect(print.onTrigger).not.toHaveBeenCalled();
    onSelect(0);
    expect(print.onTrigger).toHaveBeenCalledWith(row);
  });
});

describe("choiceSheetOptions", () => {
  test("the choices, then cancel last", () => {
    const options = choiceSheetOptions(
      "Schweregrad",
      [{ label: "Gering" }, { label: "Hoch" }],
      "Abbrechen",
    );
    expect(options).toMatchObject({
      title: "Schweregrad",
      options: ["Gering", "Hoch", "Abbrechen"],
      cancelButtonIndex: 2,
      disabledButtonIndices: [],
    });
  });

  test("locked choices are marked by index", () => {
    const options = choiceSheetOptions(
      "Schweregrad",
      [{ label: "Gering" }, { label: "Hoch", disabled: true }],
      "Abbrechen",
    );
    expect(options.disabledButtonIndices).toEqual([1]);
  });
});

function StandInMenu({ children }: { readonly children: ReactNode }): ReactNode {
  return <div data-testid="menu">{children}</div>;
}

describe("a single select on iOS", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  function pick(optionCount: number) {
    const presentSheet = mock((_options: unknown, _onSelect: (index: number) => void) => {});
    const onChange = mock((_value: string) => {});
    const options = Array.from({ length: optionCount }, (_, index) => ({
      value: `v${index}`,
      label: `Option ${index}`,
    }));
    render(
      <ActionSheetPresenterContext value={presentSheet}>
        <NativeSelectInput
          kind="select"
          id="severity"
          name="severity"
          options={options}
          value=""
          onChange={onChange}
        />
      </ActionSheetPresenterContext>,
    );
    return { presentSheet, onChange };
  }

  test("up to eight options use the system sheet and choosing one sets the value", async () => {
    const { presentSheet, onChange } = pick(3);
    await userEvent.setup().click(screen.getByRole("combobox"));
    const onSelect = presentSheet.mock.calls[0]?.[1];
    if (onSelect === undefined) throw new Error("the sheet was not shown");
    onSelect(3);
    expect(onChange).not.toHaveBeenCalled();
    onSelect(1);
    expect(onChange).toHaveBeenCalledWith("v1");
  });

  test("more than eight options keep the list sheet", async () => {
    const { presentSheet } = pick(9);
    await userEvent.setup().click(screen.getByRole("combobox"));
    expect(presentSheet).not.toHaveBeenCalled();
  });

  test("a locked option cannot be chosen from the system sheet", async () => {
    const presentSheet = mock((_options: unknown, _onSelect: (index: number) => void) => {});
    const onChange = mock((_value: string) => {});
    render(
      <ActionSheetPresenterContext value={presentSheet}>
        <NativeSelectInput
          kind="select"
          id="severity"
          name="severity"
          options={[
            { value: "low", label: "Gering" },
            { value: "high", label: "Hoch", disabled: true },
          ]}
          value=""
          onChange={onChange}
        />
      </ActionSheetPresenterContext>,
    );
    await userEvent.setup().click(screen.getByRole("combobox"));
    expect(presentSheet.mock.calls[0]?.[0]).toMatchObject({ disabledButtonIndices: [1] });
    const onSelect = presentSheet.mock.calls[0]?.[1];
    if (onSelect === undefined) throw new Error("the sheet was not shown");
    onSelect(1);
    expect(onChange).not.toHaveBeenCalled();
    onSelect(0);
    expect(onChange).toHaveBeenCalledWith("low");
  });

  function selectWithMenu(disabled: boolean) {
    const presentSheet = mock((_options: unknown, _onSelect: (index: number) => void) => {});
    render(
      <SystemControlsContext value={{ Menu: StandInMenu }}>
        <ActionSheetPresenterContext value={presentSheet}>
          <NativeSelectInput
            kind="select"
            id="severity"
            name="severity"
            options={[
              { value: "low", label: "Gering" },
              { value: "high", label: "Hoch" },
            ]}
            value=""
            disabled={disabled}
            onChange={() => {}}
          />
        </ActionSheetPresenterContext>
      </SystemControlsContext>,
    );
    return presentSheet;
  }

  test("a field hosted by the system menu opens no second sheet", async () => {
    const presentSheet = selectWithMenu(false);
    screen.getByTestId("menu");
    await userEvent.setup().click(screen.getByRole("combobox"));
    expect(presentSheet).not.toHaveBeenCalled();
  });

  test("a locked field is not put into the system menu", () => {
    selectWithMenu(true);
    expect(screen.queryByTestId("menu")).toBeNull();
  });
});
