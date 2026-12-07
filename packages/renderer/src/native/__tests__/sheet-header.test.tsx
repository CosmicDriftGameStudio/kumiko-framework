import { describe, expect, mock, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { stackEntryOptions } = await import("../sheet-header.tsx");

const base = { title: "T", cancelLabel: "Abbrechen", onCancel: () => {} };

describe("stackEntryOptions", () => {
  test("a sheet gets a cross on its left that is named by the cancel text and cancels", () => {
    const onCancel = mock(() => {});
    const sheet = stackEntryOptions({ ...base, onCancel, asSheet: true });
    expect(sheet.presentation).toBe("modal");
    expect(sheet.title).toBe("T");
    const [cancel] =
      sheet.unstable_headerLeftItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    expect(cancel).toMatchObject({
      type: "button",
      accessibilityLabel: "Abbrechen",
      icon: { type: "sfSymbol", name: "xmark" },
    });
    if (cancel?.type !== "button") throw new Error("no cancel button");
    cancel.onPress();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test("a card has no cancel on its left", () => {
    expect(stackEntryOptions({ ...base, asSheet: false }).unstable_headerLeftItems).toBeUndefined();
  });
});
