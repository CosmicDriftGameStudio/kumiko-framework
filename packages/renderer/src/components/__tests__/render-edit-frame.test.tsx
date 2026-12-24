// What RenderEdit puts around the fields: title, subtitle, height, page header and which sections.

import { describe, expect, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { PageHeaderSlotAvailableProvider } from "../../page-header-slot.ts";
import {
  type EditSetup,
  itemEntity,
  itemScreen,
  showEdit,
  textField,
} from "./_render-edit-stage.tsx";

const inShell = (form: ReactNode) => (
  <PageHeaderSlotAvailableProvider value={true}>{form}</PageHeaderSlotAvailableProvider>
);

// With a header region the shell shows the record or screen title, so the form repeats neither.
test.each(["name", undefined])("next to a header region the form has no title: %p", (field) => {
  const { form } = showEdit({
    screen: itemScreen(undefined, { recordTitleField: field }),
    entityId: "i1",
    initial: { name: "Release 1.2" },
    fillScreenHeight: true,
    headerRegion: <span>header</span>,
    frame: inShell,
  });
  expect(form()).toBeDefined();
  expect(form()?.title).toBeUndefined();
});

describe("the page header names the record", () => {
  const headerFor = (recordTitleField: string | undefined, entityId: string | null, name: string) =>
    showEdit({
      screen: itemScreen(undefined, { recordTitleField }),
      entityId,
      initial: { name },
      frame: inShell,
    }).header();

  test("by the value of recordTitleField", () => {
    expect(headerFor("name", "i1", "Škoda Octavia")?.recordTitle).toBe("Škoda Octavia");
  });

  test.each([
    ["create mode", "name", null, "Škoda"],
    ["an empty value", "name", "i1", "  "],
    ["a screen without recordTitleField", undefined, "i1", "Škoda"],
  ])("not for %s", (_name, recordTitleField, entityId, name) => {
    const header = headerFor(recordTitleField, entityId, name);
    expect(header).toBeDefined();
    expect(header).not.toHaveProperty("recordTitle");
  });
});

describe("fillHeight", () => {
  const fields = { title: "Basics", fields: ["name"] };
  const relatedList = {
    kind: "relatedList" as const,
    title: "History",
    query: "items:query:history:list",
    columns: [{ field: "name" }],
  };

  // Only the table of a lone related list tab scrolls inside its panel.
  test.each([
    ["a related list tab", [relatedList], true, true],
    ["a fields tab", [fields], true, undefined],
    ["a tab that starts with fields", [fields, relatedList], true, undefined],
    ["a stacked layout", [relatedList], false, undefined],
  ])("%s", (_name, sections, hideSectionTitles, fillHeight) => {
    const { form } = showEdit({ screen: itemScreen(sections), hideSectionTitles });
    expect(form()).toBeDefined();
    expect(form()?.fillHeight).toBe(fillHeight);
  });
});

describe("the description of the screen is the subtitle of the form", () => {
  const KEY = "screen:item-edit.subtitle";
  const modeSubtitles = {
    "screen:item-edit.create.subtitle": "Create it.",
    "screen:item-edit.edit.subtitle": "Edit it.",
  };
  const explained = { "items:explainer": "All optional." };
  const tabs = { hideSectionTitles: true };

  test.each<[string, string | undefined, Record<string, string>, EditSetup, string | undefined]>([
    ["plain text", "Edit the item.", {}, {}, "Edit the item."],
    ["a known key is translated", "items:explainer", explained, {}, "All optional."],
    ["no description, no subtitle", undefined, {}, {}, undefined],
    ["tabs keep a subtitle of their own", "Plain.", { [KEY]: "Explicit." }, tabs, "Explicit."],
    ["tabs drop a description that is that subtitle", KEY, { [KEY]: "Text." }, tabs, undefined],
    ["tabs drop any other description", "items:explainer", explained, tabs, undefined],
    ["tabs keep the create subtitle", undefined, modeSubtitles, tabs, "Create it."],
    [
      "tabs keep the edit subtitle",
      undefined,
      modeSubtitles,
      { ...tabs, entityId: "i1" },
      "Edit it.",
    ],
  ])("%s", (_name, description, translations, props, subtitle) => {
    const sections = [{ title: "Basics", fields: ["name"] }];
    const layout = props.hideSectionTitles ? { mode: "tabs" as const, sections } : { sections };
    const described = itemScreen(sections, { description, layout });
    const { form } = showEdit({ screen: described, translations, ...props });
    expect(form()).toBeDefined();
    // An own undefined would still draw an empty line.
    expect(Object.hasOwn(form() ?? {}, "subtitle")).toBe(subtitle !== undefined);
    expect(form()?.subtitle).toBe(subtitle);
  });
});

describe("sections", () => {
  test.each([
    ["shows its description under the tab strip", "Shown under the tab strip."],
    ["without a description has no subtitle", undefined],
  ])("a fields section of a tab %s", (_name, description) => {
    showEdit({
      screen: itemScreen([{ title: "Basics", fields: ["name"], description }]),
      hideSectionTitles: true,
    });
    screen.getByTestId("section-Basics");
    const subtitle = screen.queryByTestId("section-Basics-subtitle");
    expect(subtitle?.textContent).toBe(description);
  });

  // The boot validator rejects a section without fields, the props of RenderEdit are not validated.
  test.each([
    ["with only hidden fields", [{ field: "secret", visible: false }]],
    ["without any field", []],
  ])("a section %s stays out of the form", (_name, fields) => {
    showEdit({
      screen: itemScreen([
        { title: "Shown", fields: ["name"] },
        { title: "Absent", fields },
      ]),
      entity: { ...itemEntity, fields: { name: textField, secret: textField } },
      initial: { name: "", secret: "" },
    });
    screen.getByTestId("section-Shown");
    expect(screen.queryByTestId("section-Absent")).toBeNull();
  });
});

test.each([
  ["a choice nobody made before", "", null],
  ["a choice that replaces another", "move", "true"],
])("the changed mark for %s", (_name, before, changed) => {
  showEdit({
    screen: itemScreen([{ title: "Main", fields: ["fate"] }]),
    entity: { name: "item", fields: { fate: { type: "select", options: ["move", "delete"] } } },
    entityId: "i1",
    initial: { fate: before },
  });
  const choice = screen.getByRole("combobox");
  fireEvent.change(choice, { target: { value: "delete" } });
  expect(choice.parentElement?.getAttribute("data-changed")).toBe(changed);
});
