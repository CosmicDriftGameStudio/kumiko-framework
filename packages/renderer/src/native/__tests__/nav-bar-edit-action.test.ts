import { describe, expect, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { isNavBarEditAction } = await import("../nav-bar-edit-action.ts");

describe("isNavBarEditAction", () => {
  test("the pencil icon or the id edit marks it", () => {
    expect(isNavBarEditAction({ id: "change", icon: "pencil" })).toBe(true);
    expect(isNavBarEditAction({ id: "edit" })).toBe(true);
    expect(isNavBarEditAction({ id: "print", icon: "printer" })).toBe(false);
  });

  test("a destructive or confirming action never goes to the bar", () => {
    expect(isNavBarEditAction({ id: "edit", style: "danger" })).toBe(false);
    expect(isNavBarEditAction({ id: "edit", confirm: "Sure?" })).toBe(false);
    expect(isNavBarEditAction({ id: "edit", typeToConfirm: "name" })).toBe(false);
  });
});
