import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { RowMenu } = await import("../row-menu.tsx");
const { actionSheetOptions } = await import("../row-action-sheet.ts");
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
      <RowMenu
        title="Anna Becker"
        row={row}
        actions={[print]}
        testId="row-l1"
        presentSheet={presentSheet}
      />,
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
