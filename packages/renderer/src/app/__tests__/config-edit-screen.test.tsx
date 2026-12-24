import { describe, expect, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FieldProps } from "../../primitives.tsx";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { synthesizeConfigEditEntity, synthesizeConfigEditScreen } from "../config-edit-shim.ts";
import { shown, showScreen, textField } from "./_screen-stage.tsx";

const fields = { first: textField, second: textField };
const settings: ConfigEditScreenDefinition = {
  id: "settings",
  type: "configEdit",
  scope: "system",
  configKeys: { first: "app:config:first", second: "app:config:second" },
  fields,
  layout: { sections: [{ fields: ["first", "second"] }] },
};
const MarkedField = ({ children, testId }: FieldProps) => (
  <div data-testid={testId}>{children}</div>
);

async function openSettings(overrides: Partial<ConfigEditScreenDefinition> = {}) {
  const view = showScreen(
    { ...settings, ...overrides },
    { answers: { "config:query:values": {} }, primitives: { Field: MarkedField } },
  );
  await screen.findByTestId("field-first");
  return view;
}

describe("configEdit screen", () => {
  test("the action row sits directly after its afterField", async () => {
    const { container } = await openSettings({
      actions: [
        {
          id: "probe",
          handler: "app:write:probe",
          label: "probe.label",
          buttonLabel: "probe.button",
          afterField: "first",
        },
      ],
    });
    const rows = [...container.querySelectorAll("[data-testid]")]
      .map((element) => element.getAttribute("data-testid"))
      .filter((id) => id?.startsWith("field-") || id === "config-edit-action-probe");
    expect(rows).toEqual(["field-first", "config-edit-action-probe", "field-second"]);
  });

  test.each([
    ["fills the height with a pinned action bar by default", {}, true],
    ["fillHeight: false restores the card layout", { fillHeight: false }, false],
  ])("%s", async (_name, overrides, fills) => {
    await openSettings(overrides);
    expect(shown.form?.fillHeight === true).toBe(fills);
    expect(shown.form?.stickyActions === true).toBe(fills);
  });

  test("reads the values at the scope it edits", async () => {
    const { queries } = await openSettings();
    expect(queries).toContainEqual({ type: "config:query:values", payload: { scope: "system" } });
  });
});

describe("configEdit as an entityEdit", () => {
  test("wraps the inline fields as an entity", () => {
    expect(synthesizeConfigEditEntity(fields).fields).toBe(fields);
  });

  test("stamps the type and a pseudo entity, and leaves out what is not declared", () => {
    const result = synthesizeConfigEditScreen(settings);
    expect(result).toMatchObject({
      id: "settings",
      type: "entityEdit",
      entity: "__config-edit__",
    });
    expect(result.layout).toBe(settings.layout);
    for (const optional of ["fieldLabels", "access", "description"])
      expect(result).not.toHaveProperty(optional);
  });

  test("carries field labels, access and the description (the form's subtitle) through", () => {
    const declared = {
      fieldLabels: { first: "config.first" },
      access: { roles: ["Admin"] },
      description: "These settings apply to every project in the workspace.",
    };
    expect(synthesizeConfigEditScreen({ ...settings, ...declared })).toMatchObject(declared);
  });
});
