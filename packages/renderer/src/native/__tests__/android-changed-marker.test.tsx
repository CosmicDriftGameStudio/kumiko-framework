import { afterEach, describe, expect, test } from "bun:test";
import type { ConfigCascadeLevel } from "@cosmicdrift/kumiko-framework/engine";
import type { ComponentProps } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { NativeConfigCascadeView } = await import("../config-display.tsx");
const { onPlatform } = await import("./native-test-utils.tsx");

afterEach(cleanup);

const noop = (): void => {};

const defaultLevel: ConfigCascadeLevel = {
  label: "Default",
  value: "A",
  source: "default",
  isActive: true,
  hasValue: true,
};
const inheritedLevels: ConfigCascadeLevel[] = [
  { label: "Tenant", value: undefined, source: "tenant-row", isActive: false, hasValue: false },
  defaultLevel,
];
const overriddenLevels: ConfigCascadeLevel[] = [
  { label: "Tenant", value: "B", source: "tenant-row", isActive: true, hasValue: true },
  { ...defaultLevel, isActive: false },
];
const requiredIssue = { path: "title", code: "required", i18nKey: "kumiko.validation.required" };

function cascadeAppendix(levels: ConfigCascadeLevel[]) {
  return (
    <NativeConfigCascadeView
      cascade={{ value: "A", source: "default", levels }}
      screenScope="tenant"
      qualifiedKey="demo:config:title"
      onReset={noop}
      compact
    />
  );
}
const outlinedLabel = (): HTMLElement => screen.getByTestId("title-label-outlined");

const changedMarker = (): HTMLElement => screen.getByTestId("f-title-changed");

/** The changed title field, filled with "x" unless a test says otherwise. */
function renderTitleField({
  value = "x",
  ...props
}: Partial<Omit<ComponentProps<typeof NativeField>, "id" | "label" | "children">> & {
  readonly value?: string;
} = {}) {
  render(
    <NativeField id="title" label="Titel" testId="f-title" changed {...props}>
      <NativeInput kind="text" id="title" name="title" value={value} onChange={noop} />
    </NativeField>,
  );
}

const withAppendix = (levels: ConfigCascadeLevel[]) => ({
  appendixPlacement: "below-control" as const,
  fieldAppendix: cascadeAppendix(levels),
});
const description = "Wird öffentlich gezeigt.";

describe("changed marker on an Android outlined field", () => {
  onPlatform("android");

  test("the floating label carries no marker; the marker sits under the field", () => {
    renderTitleField();
    expect(outlinedLabel().textContent).toBe("Titel");
    expect(outlinedLabel().contains(changedMarker())).toBe(false);
    expect(changedMarker().textContent).toBe("changed");
    expect(screen.getAllByTestId("f-title-changed")).toHaveLength(1);
  });

  test("an unchanged field shows no marker", () => {
    renderTitleField({ changed: false });
    expect(screen.queryByTestId("f-title-changed")).toBeNull();
  });

  test("the marker shares one row with the supporting text", () => {
    renderTitleField({ description });
    expect(changedMarker().parentElement?.contains(screen.getByText(description))).toBe(true);
  });

  test("the marker shares one row with the default hint", () => {
    renderTitleField(withAppendix(inheritedLevels));
    expect(changedMarker().parentElement?.contains(screen.getByText("Default: A"))).toBe(true);
  });

  test("an error replaces the inherited default hint", () => {
    renderTitleField({
      ...withAppendix(inheritedLevels),
      changed: false,
      value: "",
      issues: [requiredIssue],
    });
    expect(screen.queryByText("Default: A")).toBeNull();
    screen.getByRole("alert");
  });

  test("an error keeps the own override and its reset button", () => {
    renderTitleField({
      ...withAppendix(overriddenLevels),
      changed: false,
      value: "",
      issues: [requiredIssue],
    });
    screen.getByRole("alert");
    screen.getByTestId("config-cascade-reset");
  });

  test("an error replaces the supporting text and the marker stays", () => {
    renderTitleField({ description, value: "", issues: [requiredIssue] });
    expect(screen.queryByText(description)).toBeNull();
    expect(changedMarker().parentElement?.contains(screen.getByRole("alert"))).toBe(true);
  });
});

describe("changed marker on iOS", () => {
  onPlatform("ios");

  test("the marker stays beside the name in the row", () => {
    renderTitleField();
    expect(screen.queryByTestId("title-label-outlined")).toBeNull();
    expect(changedMarker().textContent).toContain("changed");
  });
});
