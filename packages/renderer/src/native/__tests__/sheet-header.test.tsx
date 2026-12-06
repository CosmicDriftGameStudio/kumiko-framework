import { describe, expect, mock, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { stackEntryOptions } = await import("../sheet-header.tsx");

const base = { title: "T", cancelLabel: "Abbrechen", onCancel: () => {} };

describe("stackEntryOptions", () => {
  test("a sheet gets the system cancel on its left, a card does not", () => {
    const onCancel = mock(() => {});
    const sheet = stackEntryOptions({ ...base, onCancel, asSheet: true });
    expect(sheet.presentation).toBe("modal");
    const [cancel] =
      sheet.unstable_headerLeftItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    expect(cancel).toMatchObject({ type: "button", label: "Abbrechen" });
    if (cancel?.type !== "button") throw new Error("no cancel button");
    cancel.onPress();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(stackEntryOptions({ ...base, asSheet: false }).unstable_headerLeftItems).toBeUndefined();
  });
});
