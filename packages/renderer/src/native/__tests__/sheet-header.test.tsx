import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { SheetCancelButton, stackEntryOptions } = await import("../sheet-header.tsx");

afterEach(cleanup);

describe("stackEntryOptions", () => {
  test("a sheet gets its own cancel in the header, a card does not", () => {
    const base = { title: "T", onCancel: () => {} };
    const sheet = stackEntryOptions({ ...base, asSheet: true });
    expect(sheet.presentation).toBe("modal");
    expect(sheet.headerLeft).toBeDefined();
    expect(stackEntryOptions({ ...base, asSheet: false }).headerLeft).toBeUndefined();
  });
});

describe("SheetCancelButton", () => {
  test("tapping the cancel button leaves the entry", async () => {
    const onPress = mock(() => {});
    render(<SheetCancelButton onPress={onPress} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
