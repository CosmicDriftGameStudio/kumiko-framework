import { describe, expect, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { NativeButton } = await import("../button.tsx");
const { splitSheetMainAction } = await import("../sheet-main-action.ts");

function submit(variant?: "danger") {
  return (
    <NativeButton type="submit" onClick={() => {}} {...(variant !== undefined && { variant })}>
      Kündigen
    </NativeButton>
  );
}

describe("splitSheetMainAction", () => {
  test("a danger submit makes the bar's main action destructive", () => {
    expect(splitSheetMainAction(submit("danger"), () => {})?.main.destructive).toBe(true);
  });

  test("a plain submit stays an ordinary main action", () => {
    expect(splitSheetMainAction(submit(), () => {})?.main.destructive).toBeUndefined();
  });
});
