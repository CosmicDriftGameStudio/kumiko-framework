// configEdit preview card: live from the form values, empty lines drop out.

import { describe, expect, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const previewScreen: ConfigEditScreenDefinition = {
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: {
    name: "demo:config:name",
    city: "demo:config:city",
    phone: "demo:config:phone",
    email: "demo:config:email",
    iban: "demo:config:iban",
  },
  fields: {
    name: { type: "text" },
    city: { type: "text" },
    phone: { type: "text" },
    email: { type: "text" },
    iban: { type: "text" },
  },
  fieldLabels: { iban: "IBAN" },
  layout: { sections: [{ title: "Data", fields: ["name", "city", "phone", "email", "iban"] }] },
  preview: {
    title: "Letterhead preview",
    emptyHint: "Nothing to show yet",
    head: [
      { fields: ["name"], emphasis: "strong" },
      { fields: ["city"] },
      { fields: ["phone", "email"] },
    ],
    foot: [{ fields: ["iban"], labeled: true }],
  },
};

const schema: FeatureSchema = { featureName: "demo", entities: {}, screens: [previewScreen] };

async function renderForm(
  stored: Record<string, string>,
): Promise<ReturnType<typeof userEvent.setup>> {
  const data = Object.fromEntries(
    Object.entries(stored).map(([key, value]) => [
      `demo:config:${key}`,
      { value, scope: "tenant" },
    ]),
  );
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async () => ({ isSuccess: true, data }),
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

function previewText(): string {
  return screen.getByTestId("config-edit-preview").textContent ?? "";
}

describe("configEdit preview", () => {
  test("shows stored values, drops empty lines and joins a line's values", async () => {
    await renderForm({ name: "Acme GmbH", phone: "0123", email: "a@acme.de" });
    const text = previewText();
    expect(text).toContain("Letterhead preview");
    expect(text).toContain("Acme GmbH");
    expect(text).toContain("0123 · a@acme.de");
    expect(text).not.toContain("IBAN");
    expect(screen.queryByTestId("config-edit-preview-empty")).toBeNull();
  });

  test("every row is its own block, the footer is not tied to the head", async () => {
    await renderForm({
      name: "Acme GmbH",
      city: "Hauptstr. 1\n04107 Leipzig",
      phone: "0123",
      iban: "DE89 3704 0044 0532 0130 00",
    });
    const rowOf = (text: string): HTMLElement => {
      const row = screen.getByText(text).parentElement;
      if (row === null) throw new Error(`no block around "${text}"`);
      return row;
    };
    const blocks = [
      rowOf("Acme GmbH"),
      rowOf("Hauptstr. 1"),
      rowOf("04107 Leipzig"),
      rowOf("0123"),
      rowOf("IBAN DE89 3704 0044 0532 0130 00"),
    ];
    expect(new Set(blocks).size).toBe(blocks.length);
    for (const block of blocks) expect(block.textContent?.split("\n")).toHaveLength(1);
    // Head rows share one container, the footer row sits in a different one.
    expect(rowOf("Hauptstr. 1").parentElement).toBe(rowOf("0123").parentElement);
    expect(rowOf("IBAN DE89 3704 0044 0532 0130 00").parentElement).not.toBe(
      rowOf("0123").parentElement,
    );
  });

  test("follows unsaved input and labels a labeled line", async () => {
    const user = await renderForm({ name: "Acme GmbH" });
    const iban = screen.getByTestId("field-iban").querySelector("input");
    if (iban === null) throw new Error("no iban input");
    await user.type(iban, "DE89 3704 0044 0532 0130 00");
    expect(previewText()).toContain("IBAN DE89 3704 0044 0532 0130 00");
  });

  test("an entirely empty form shows the muted hint instead of lines", async () => {
    await renderForm({});
    expect(screen.getByTestId("config-edit-preview-empty").textContent).toBe("Nothing to show yet");
  });
});
