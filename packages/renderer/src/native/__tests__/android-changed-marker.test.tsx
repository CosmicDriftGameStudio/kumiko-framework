import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ConfigCascadeLevel } from "@cosmicdrift/kumiko-framework/engine";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { NativeConfigCascadeView } = await import("../config-display.tsx");

afterEach(cleanup);

const originalOs = Platform.OS;
function setPlatform(os: "android" | "ios"): void {
  Object.defineProperty(Platform, "OS", { value: os, configurable: true });
}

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

describe("changed marker on an Android outlined field", () => {
  beforeEach(() => setPlatform("android"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("the floating label carries no marker; the marker sits under the field", () => {
    render(
      <NativeField id="title" label="Titel" testId="f-title" changed>
        <NativeInput kind="text" id="title" name="title" value="x" onChange={noop} />
      </NativeField>,
    );
    expect(outlinedLabel().textContent).toBe("Titel");
    expect(outlinedLabel().contains(screen.getByTestId("f-title-changed"))).toBe(false);
    expect(screen.getByTestId("f-title-changed").textContent).toBe("changed");
    expect(screen.getAllByTestId("f-title-changed")).toHaveLength(1);
  });

  test("an unchanged field shows no marker", () => {
    render(
      <NativeField id="title" label="Titel" testId="f-title">
        <NativeInput kind="text" id="title" name="title" value="x" onChange={noop} />
      </NativeField>,
    );
    expect(screen.queryByTestId("f-title-changed")).toBeNull();
  });

  test("the marker shares one row with the supporting text", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        testId="f-title"
        changed
        description="Wird öffentlich gezeigt."
      >
        <NativeInput kind="text" id="title" name="title" value="x" onChange={noop} />
      </NativeField>,
    );
    const marker = screen.getByTestId("f-title-changed");
    const row = marker.parentElement;
    expect(row?.contains(screen.getByText("Wird öffentlich gezeigt."))).toBe(true);
  });

  test("the marker shares one row with the default hint", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        testId="f-title"
        changed
        appendixPlacement="below-control"
        fieldAppendix={cascadeAppendix(inheritedLevels)}
      >
        <NativeInput kind="text" id="title" name="title" value="x" onChange={noop} />
      </NativeField>,
    );
    const row = screen.getByTestId("f-title-changed").parentElement;
    expect(row?.contains(screen.getByText("Default: A"))).toBe(true);
  });

  test("an error replaces the inherited default hint", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        testId="f-title"
        appendixPlacement="below-control"
        fieldAppendix={cascadeAppendix(inheritedLevels)}
        issues={[requiredIssue]}
      >
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.queryByText("Default: A")).toBeNull();
    screen.getByRole("alert");
  });

  test("an error keeps the own override and its reset button", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        testId="f-title"
        appendixPlacement="below-control"
        fieldAppendix={cascadeAppendix(overriddenLevels)}
        issues={[requiredIssue]}
      >
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    screen.getByRole("alert");
    screen.getByTestId("config-cascade-reset");
  });

  test("an error replaces the supporting text and the marker stays", () => {
    render(
      <NativeField
        id="title"
        label="Titel"
        testId="f-title"
        changed
        description="Wird öffentlich gezeigt."
        issues={[{ path: "title", code: "required", i18nKey: "kumiko.validation.required" }]}
      >
        <NativeInput kind="text" id="title" name="title" value="" onChange={noop} />
      </NativeField>,
    );
    expect(screen.queryByText("Wird öffentlich gezeigt.")).toBeNull();
    const row = screen.getByTestId("f-title-changed").parentElement;
    expect(row?.contains(screen.getByRole("alert"))).toBe(true);
  });
});

describe("changed marker on iOS", () => {
  beforeEach(() => setPlatform("ios"));
  afterEach(() => setPlatform(originalOs as "android" | "ios"));

  test("the marker stays beside the name in the row", () => {
    render(
      <NativeField id="title" label="Titel" testId="f-title" changed>
        <NativeInput kind="text" id="title" name="title" value="x" onChange={noop} />
      </NativeField>,
    );
    expect(screen.queryByTestId("title-label-outlined")).toBeNull();
    expect(screen.getByTestId("f-title-changed").textContent).toContain("changed");
  });
});
