import { describe, expect, test } from "bun:test";
import { createElement, isValidElement } from "react";

await import("../test-setup/react-native-web-alias.ts");
const { ToolbarActionView } = await import("../../components/render-list-toolbar-action.tsx");
const { createButtonSpec, splitCreateAction } = await import("../list-header.tsx");

type ToolbarAction = Parameters<typeof ToolbarActionView>[0]["action"];

function toolbarActionNode(action: Omit<ToolbarAction, "label" | "onTrigger">) {
  const stub = (): null => null;
  return createElement(ToolbarActionView, {
    action: { label: action.id, onTrigger: () => {}, ...action },
    Button: stub,
    Dialog: stub,
    Banner: stub,
  });
}

describe("splitCreateAction", () => {
  test("an action with a create intent or a plus icon is lifted out of the toolbar", () => {
    const byIntent = splitCreateAction(toolbarActionNode({ id: "new-order" }));
    expect(byIntent.create?.label).toBe("new-order");
    expect(byIntent.rest).toEqual([]);

    const byIcon = splitCreateAction(toolbarActionNode({ id: "enroll", icon: "plus" }));
    expect(byIcon.create?.label).toBe("enroll");
  });

  test("a primary action that creates nothing stays in the toolbar", () => {
    const { create, rest } = splitCreateAction(
      toolbarActionNode({ id: "export", style: "primary" }),
    );
    expect(create).toBeUndefined();
    expect(rest).toHaveLength(1);
    expect(isValidElement<{ readonly action: { readonly id: string } }>(rest[0])).toBe(true);
  });
});

describe("createButtonSpec", () => {
  test("a disabled create action gives a disabled header button", () => {
    const spec = createButtonSpec({ label: "New", run: () => {}, disabled: true }, () => {});
    expect(spec.disabled).toBe(true);
  });
});
