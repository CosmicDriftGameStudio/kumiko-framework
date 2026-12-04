// configEdit: format errors appear after the field is left; the locked Save names how many fields need a look.

import { describe, expect, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const formatScreen: ConfigEditScreenDefinition = {
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: { iban: "demo:config:iban", bic: "demo:config:bic" },
  fields: {
    iban: { type: "text", format: "iban" },
    bic: { type: "text", format: "bic" },
  },
  layout: { sections: [{ title: "Bank", fields: ["iban", "bic"] }] },
};

const schema: FeatureSchema = { featureName: "demo", entities: {}, screens: [formatScreen] };

// Gives the iban field its origin info icon, a second tab stop in the same cell as the input.
const ibanCascade = {
  value: "",
  source: "default",
  levels: [{ source: "default", label: "default", value: "", isActive: true, hasValue: false }],
};

async function renderForm(): Promise<ReturnType<typeof userEvent.setup>> {
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async (qn: string) => ({
      isSuccess: true,
      data: qn === "config:query:cascade" ? { "demo:config:iban": ibanCascade } : {},
    }),
  });
  const user = userEvent.setup();
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen schema={schema} qn="demo:screen:settings" />
    </DispatcherProvider>,
  );
  await waitFor(() => screen.getByTestId("render-edit-form"));
  return user;
}

function input(fieldName: string): HTMLInputElement {
  const element = screen.getByTestId(`field-${fieldName}`).querySelector("input");
  if (element === null) throw new Error(`no input in field-${fieldName}`);
  return element;
}

describe("configEdit save hint and blur validation", () => {
  test("the format error shows once the field is left and then follows the typing", async () => {
    const user = await renderForm();
    await user.type(input("iban"), "DE89 3704 0044 0532 0130 01");
    expect(screen.queryByTestId("field-iban-errors")).toBeNull();

    await user.tab();
    expect(screen.getByTestId("field-iban-errors").textContent).toContain("Invalid IBAN");

    await user.clear(input("iban"));
    await user.type(input("iban"), "DE89 3704 0044 0532 0130 00");
    expect(screen.queryByTestId("field-iban-errors")).toBeNull();
  });

  test("tabbing from the input onto the info icon of the same field already counts as leaving it", async () => {
    const user = await renderForm();
    await waitFor(() => screen.getByTestId("config-cascade-origin"));
    await user.type(input("iban"), "DE89 3704 0044 0532 0130 01");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByTestId("config-cascade-origin"));
    expect(screen.getByTestId("field-iban-errors").textContent).toContain("Invalid IBAN");
  });

  test("a locked Save names every invalid changed field, also one not left yet", async () => {
    const user = await renderForm();
    expect(screen.queryByTestId("render-edit-fields-to-check")).toBeNull();

    await user.type(input("iban"), "DE89 3704 0044 0532 0130 01");
    expect(screen.getByTestId("render-edit-fields-to-check").textContent).toBe("1 field to check");

    await user.type(input("bic"), "GENODEF1S0");
    expect(screen.queryByTestId("field-bic-errors")).toBeNull();
    expect(screen.getByTestId("render-edit-fields-to-check").textContent).toBe("2 fields to check");
    expect(screen.getByTestId("render-edit-submit").hasAttribute("disabled")).toBe(true);

    await user.clear(input("bic"));
    await user.type(input("bic"), "GENODEF1S04");
    expect(screen.getByTestId("render-edit-fields-to-check").textContent).toBe("1 field to check");
  });
});
