import { describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { screen } from "../../web/__tests__/test-utils.tsx";
import type { ActionSheetOptions } from "../row-action-sheet.ts";
import { LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { tap } from "./_list-stage.tsx";
import {
  type NativeProviders,
  onPlatform,
  renderNative,
  StandInMenu,
} from "./native-test-utils.tsx";

const { RowMenu } = await import("../row-menu.tsx");
const { ActionSheetPresenterContext, actionSheetOptions, choiceSheetOptions } = await import(
  "../row-action-sheet.ts"
);
const { NativeSelectInput } = await import("../select-input.tsx");

const [row = { id: "", values: {} }] = LEASE_ROWS;

/** Renders under a system sheet that only records; `choose` picks from the sheet last shown. */
function renderUnderSheet(ui: ReactNode, providers: NativeProviders = {}) {
  const sheet = mock((_options: ActionSheetOptions, _onSelect: (index: number) => void) => {});
  renderNative(
    <ActionSheetPresenterContext value={sheet}>{ui}</ActionSheetPresenterContext>,
    providers,
  );
  const choose = (index: number) => {
    const onSelect = sheet.mock.calls.at(-1)?.[1];
    if (onSelect === undefined) throw new Error("the sheet was not shown");
    onSelect(index);
  };
  return { sheet, choose };
}

describe("what the system sheet lists, cancel always last", () => {
  test("row actions: danger and locked ones are marked by index", () => {
    const onTrigger = () => {};
    const actions = [
      { id: "print", label: "Drucken", onTrigger },
      { id: "wipe", label: "Löschen", style: "danger" as const, onTrigger },
      { id: "lock", label: "Gesperrt", isDisabled: () => true, onTrigger },
    ];
    expect(actionSheetOptions("Anna Becker", actions, row, "Abbrechen")).toMatchObject({
      title: "Anna Becker",
      options: ["Drucken", "Löschen", "Gesperrt", "Abbrechen"],
      cancelButtonIndex: 3,
      destructiveButtonIndex: [1],
      disabledButtonIndices: [2],
    });
  });

  test.each([
    ["free", false, []],
    ["locked", true, [1]],
  ])("choices, the second one %s", (_name, disabled, disabledButtonIndices) => {
    const choices = [{ label: "Gering" }, { label: "Hoch", disabled }];
    expect(choiceSheetOptions("Schweregrad", choices, "Abbrechen")).toMatchObject({
      title: "Schweregrad",
      options: ["Gering", "Hoch", "Abbrechen"],
      cancelButtonIndex: 2,
      disabledButtonIndices,
    });
  });
});

describe("on iOS", () => {
  onPlatform("ios");

  test("the chosen row action runs, cancel runs nothing", async () => {
    const onTrigger = mock(() => {});
    const print = { id: "print", label: "Drucken", onTrigger };
    const { choose } = renderUnderSheet(
      <RowMenu title="Anna Becker" row={row} actions={[print]} testId="row-l1" />,
    );
    await tap("row-l1-menu");
    expect(screen.queryByRole("menu")).toBeNull();
    choose(1);
    expect(onTrigger).not.toHaveBeenCalled();
    choose(0);
    expect(onTrigger).toHaveBeenCalledWith(row);
  });

  describe("a single select", () => {
    type SelectProps = { count?: number; lockedValue?: string; disabled?: boolean };
    function renderSelect(
      { count = 3, lockedValue, disabled = false }: SelectProps,
      providers: NativeProviders = {},
    ) {
      const onChange = mock((_value: string) => {});
      const options = Array.from({ length: count }, (_, index) => ({
        value: `v${index}`,
        label: `Option ${index}`,
        disabled: `v${index}` === lockedValue,
      }));
      const field = { kind: "select", id: "severity", name: "severity", value: "" } as const;
      const select = (
        <NativeSelectInput {...field} options={options} disabled={disabled} onChange={onChange} />
      );
      return { ...renderUnderSheet(select, providers), onChange };
    }
    const openSelect = () => screen.getByRole("combobox").click();

    test("up to eight options use the system sheet and choosing one sets the value", () => {
      const { choose, onChange } = renderSelect({ count: 3 });
      openSelect();
      choose(3);
      expect(onChange).not.toHaveBeenCalled();
      choose(1);
      expect(onChange).toHaveBeenCalledWith("v1");
    });

    test("more than eight options keep the list sheet", () => {
      const { sheet } = renderSelect({ count: 9 });
      openSelect();
      expect(sheet).not.toHaveBeenCalled();
    });

    test("a locked option cannot be chosen from the system sheet", () => {
      const { sheet, choose, onChange } = renderSelect({ lockedValue: "v1" });
      openSelect();
      expect(sheet.mock.calls[0]?.[0]).toMatchObject({ disabledButtonIndices: [1] });
      choose(1);
      expect(onChange).not.toHaveBeenCalled();
      choose(0);
      expect(onChange).toHaveBeenCalledWith("v0");
    });

    test("a field hosted by the system menu opens no second sheet", () => {
      const { sheet } = renderSelect({}, { controls: { Menu: StandInMenu } });
      screen.getByTestId("menu-v0");
      openSelect();
      expect(sheet).not.toHaveBeenCalled();
    });

    test("a locked field is not put into the system menu", () => {
      renderSelect({ disabled: true }, { controls: { Menu: StandInMenu } });
      expect(screen.queryByTestId("menu-v0")).toBeNull();
    });
  });
});
