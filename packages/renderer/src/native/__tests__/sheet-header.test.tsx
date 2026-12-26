import { describe, expect, mock, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { stackEntryOptions } = await import("../sheet-header.tsx");

const base = { title: "T", cancelLabel: "Abbrechen", onCancel: () => {} };

describe("stackEntryOptions", () => {
  test("a sheet gets an arrow on its left that is named by the cancel text and cancels", () => {
    const onCancel = mock(() => {});
    const sheet = stackEntryOptions({ ...base, onCancel, asSheet: true });
    expect(sheet.presentation).toBe("modal");
    expect(sheet.title).toBe("T");
    const [cancel] =
      sheet.unstable_headerLeftItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    expect(cancel).toMatchObject({
      type: "button",
      accessibilityLabel: "Abbrechen",
      icon: { type: "sfSymbol", name: "chevron.left" },
    });
    if (cancel?.type !== "button") throw new Error("no cancel button");
    cancel.onPress();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test("a card has no cancel on its left", () => {
    expect(stackEntryOptions({ ...base, asSheet: false }).unstable_headerLeftItems).toBeUndefined();
  });
});

describe("sheetLeftItemOptions with open edits", () => {
  test("the arrow becomes a menu with one destructive discard entry that closes", async () => {
    const { sheetLeftItemOptions } = await import("../sheet-header.tsx");
    const run = mock(() => {});
    const [item] =
      sheetLeftItemOptions({
        dismiss: "close",
        cancelLabel: "Abbrechen",
        backLabel: "Zurück",
        onClose: () => {},
        discard: { label: "Verwerfen", run },
      }).unstable_headerLeftItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    if (item?.type !== "menu") throw new Error("no menu item");
    expect(item.icon).toEqual({ type: "sfSymbol", name: "chevron.left" });
    const [entry] = item.menu.items;
    expect(entry).toMatchObject({ type: "action", label: "Verwerfen", destructive: true });
    if (entry?.type !== "action") throw new Error("no action");
    entry.onPress();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
