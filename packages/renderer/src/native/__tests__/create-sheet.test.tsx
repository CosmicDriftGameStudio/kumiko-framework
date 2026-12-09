import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fireEvent, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeFab } = await import("../fab.tsx");
const { createFabTargetsOf, createMenuButtonOf } = await import("../home-create-menu.ts");
const { SystemControlsContext } = await import("../system-controls.ts");

const originalOs = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

function SymbolStub({ name }: { readonly name: string }) {
  return <span data-testid={`symbol-${name}`} />;
}

type Targets = ComponentProps<typeof NativeFab>["targets"];

function openSheet(targets: Targets): void {
  render(
    <SystemControlsContext value={{ Symbol: SymbolStub }}>
      <NativeFab label="Create" targets={targets} />
    </SystemControlsContext>,
  );
  fireEvent.click(screen.getByTestId("fab"));
}

const noop = (): void => {};

describe("create sheet on Android", () => {
  test("each row leads with its screen's symbol, the plus when it has none", () => {
    openSheet([
      { key: "a", label: "New note", iconKey: "file", onPress: noop },
      { key: "b", label: "New rule", onPress: noop },
    ]);
    const noteRow = screen.getByTestId("fab-target-a");
    const ruleRow = screen.getByTestId("fab-target-b");
    expect(within(noteRow).queryByTestId("symbol-file")).not.toBeNull();
    expect(within(ruleRow).queryByTestId("symbol-plus")).not.toBeNull();
  });

  test("rows are 56 high, 72 with a subtitle", () => {
    openSheet([
      { key: "a", label: "New note", onPress: noop },
      { key: "b", label: "New rule", subtitle: "Alarm rules", onPress: noop },
    ]);
    const heightOf = (testId: string): string =>
      getComputedStyle(screen.getByTestId(testId)).minHeight;
    expect(heightOf("fab-target-a")).toBe("56px");
    expect(heightOf("fab-target-b")).toBe("72px");
  });

  test("an entry without a section after a sectioned one gets a divider instead of hanging under the heading", () => {
    openSheet([
      { key: "a", label: "New note", section: "Notes", onPress: noop },
      { key: "b", label: "New rule", onPress: noop },
    ]);
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("heading")
        .map((heading) => heading.textContent),
    ).toEqual(["Notes"]);
    const children = Array.from(menu.children);
    const ruleIndex = children.indexOf(screen.getByTestId("fab-target-b"));
    expect(children[ruleIndex - 1]?.getAttribute("role")).toBe("separator");
  });

  test("a section's own entries get no divider between them", () => {
    openSheet([
      { key: "a", label: "New note", section: "Notes", onPress: noop },
      { key: "b", label: "New memo", section: "Notes", onPress: noop },
    ]);
    expect(within(screen.getByRole("menu")).queryAllByRole("separator")).toHaveLength(0);
  });
});

describe("create menu targets", () => {
  const listTarget = (name: string, screenId: string, label: string, icon: string) =>
    ({
      entry: { qualifiedName: `ops:nav:${name}`, label: name, screen: `ops:screen:${name}`, icon },
      query: "q",
      basePayload: {},
      searchable: false,
      columns: [],
      entityName: undefined,
      creates: [{ screenId, label }],
    }) as unknown as Parameters<typeof createMenuButtonOf>[0][number];

  test("equal titles keep their list as subtitle and the icon key reaches the sheet", () => {
    const button = createMenuButtonOf(
      [
        listTarget("Alarm rules", "alarm-rule-edit", "New rule", "bell"),
        listTarget("Mail rules", "mail-rule-edit", "New rule", "mail"),
        listTarget("Notes", "note-edit", "New note", "file"),
      ],
      (key) => key,
      "Create",
      noop,
    );
    const targets = createFabTargetsOf(button);
    expect(targets.map((t) => [t.label, t.subtitle, t.iconKey])).toEqual([
      ["New rule", "Alarm rules", "bell"],
      ["New rule", "Mail rules", "mail"],
      ["New note", undefined, "file"],
    ]);
    openSheet(targets);
    expect(screen.getByTestId("fab-target-create:alarm-rule-edit").textContent).toContain(
      "Alarm rules",
    );
  });
});
