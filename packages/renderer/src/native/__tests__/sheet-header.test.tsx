import { describe, expect, mock, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { sheetTitleOf, stackEntryOptions } = await import("../sheet-header.tsx");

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

describe("sheetTitleOf", () => {
  test("keeps a title that fits beside both capsules", () => {
    expect(sheetTitleOf("Update", "Abbrechen", "Posten")).toBe("Update");
    expect(sheetTitleOf("Update", "Abbrechen", undefined)).toBe("Update");
  });

  test("drops a title that repeats the main action", () => {
    expect(sheetTitleOf("Beheben", "Abbrechen", "Beheben")).toBe("");
  });

  test("keeps a title that just fits beside both capsules", () => {
    expect(sheetTitleOf("Vorfall beheben", "Abbrechen", "Beheben")).toBe("Vorfall beheben");
  });

  test("drops a title that repeats the main action apart from case", () => {
    expect(sheetTitleOf(" beheben ", "Abbrechen", "Beheben")).toBe("");
  });

  test("drops a title when cancel, title and main action together exceed the bar", () => {
    expect(sheetTitleOf("Neuer Vorfall", "Abbrechen", "Vorfall öffnen")).toBe("");
  });
});
