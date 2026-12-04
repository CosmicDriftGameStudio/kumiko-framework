// configEdit: format and bounds checks while typing, Save locked on errors, "Saved" notice.

import { describe, expect, mock, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Dispatcher } from "../../headless/index.ts";
import type { ActionNotice, FeatureSchema } from "../../index.ts";
import { ActionNoticeProvider, DispatcherProvider, KumikoScreen } from "../../index.ts";
import {
  createMockDispatcher,
  type MockBatchHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const settingsScreen: ConfigEditScreenDefinition = {
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: {
    siteName: "demo:config:site-name",
    maxUploadMb: "demo:config:max-upload-mb",
  },
  fields: {
    siteName: { type: "text", required: true },
    maxUploadMb: { type: "number" },
    // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
  } as ConfigEditScreenDefinition["fields"],
  layout: {
    sections: [{ title: "Basics", fields: ["siteName", "maxUploadMb"] }],
  },
};

const schema: FeatureSchema = {
  featureName: "demo",
  entities: {},
  screens: [settingsScreen],
};

describe("KumikoScreen / configEdit validation", () => {
  test("out-of-bounds value shows the field message while typing; Save stays enabled and blocks on submit", async () => {
    const boundedScreen: ConfigEditScreenDefinition = {
      ...settingsScreen,
      fields: {
        siteName: { type: "text", required: true },
        maxUploadMb: { type: "number", min: 1, max: 1000 },
        // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
      } as ConfigEditScreenDefinition["fields"],
    };
    const boundedSchema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [boundedScreen],
    };
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:max-upload-mb": { value: 25, scope: "tenant" } },
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={boundedSchema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const maxInput = screen
      .getByTestId("field-maxUploadMb")
      .querySelector("input") as HTMLInputElement;
    await user.clear(maxInput);
    await user.type(maxInput, "5000");
    const submit = screen.getByTestId("render-edit-submit") as HTMLButtonElement;
    // Save is locked at once; the message waits until the field is left, then follows the typing.
    expect(submit.disabled).toBe(true);
    expect(screen.queryByTestId("field-maxUploadMb-errors")).toBeNull();
    await user.tab();
    expect(screen.getByTestId("field-maxUploadMb-errors").textContent).toBe(
      "Must be 1000 or less.",
    );
    await user.clear(maxInput);
    await user.type(maxInput, "0");
    expect(screen.getByTestId("field-maxUploadMb-errors").textContent).toBe("Must be at least 1.");
    await user.clear(maxInput);
    await user.type(maxInput, "5000");
    await user.click(submit);
    expect(batchSpy).not.toHaveBeenCalled();
    await user.clear(maxInput);
    await user.type(maxInput, "20");
    expect(submit.disabled).toBe(false);
  });

  test("a text key with a format shows the field message while typing and blocks the submit until the value is valid", async () => {
    const formatScreen: ConfigEditScreenDefinition = {
      ...settingsScreen,
      fields: {
        siteName: { type: "text", required: true },
        iban: { type: "text", format: "iban" },
        // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
      } as ConfigEditScreenDefinition["fields"],
      configKeys: { siteName: "demo:config:site-name", iban: "demo:config:iban" },
      layout: { sections: [{ title: "Basics", fields: ["siteName", "iban"] }] },
    };
    const formatSchema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [formatScreen],
    };
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:site-name": { value: "Acme", scope: "tenant" } },
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={formatSchema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const ibanInput = screen.getByTestId("field-iban").querySelector("input") as HTMLInputElement;
    await user.type(ibanInput, "DE89 3704 0044 0532 0130 01");
    await user.tab();
    expect(screen.getByTestId("field-iban-errors").textContent).toContain("Invalid IBAN");
    expect((screen.getByTestId("render-edit-submit") as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByTestId("render-edit-submit"));
    expect(batchSpy).not.toHaveBeenCalled();
    await user.clear(ibanInput);
    await user.type(ibanInput, "DE89 3704 0044 0532 0130 00");
    expect(screen.queryByTestId("field-iban-errors")?.textContent ?? "").toBe("");
  });

  test("a successful save reports Saved through the action notifier", async () => {
    const notices: ActionNotice[] = [];
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:site-name": { value: "Acme", scope: "tenant" } },
      }),
      batch: async () => ({ isSuccess: true as const, results: [] }),
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <ActionNoticeProvider notify={(notice) => notices.push(notice)}>
          <KumikoScreen schema={schema} qn="demo:screen:settings" />
        </ActionNoticeProvider>
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const siteInput = screen
      .getByTestId("field-siteName")
      .querySelector("input") as HTMLInputElement;
    await user.clear(siteInput);
    await user.type(siteInput, "Acme 2");
    await user.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(notices).toEqual([{ tone: "success", text: "Saved" }]));
  });

  test("a stored value that fails the format stays saveable while only another field changes", async () => {
    const legacyScreen: ConfigEditScreenDefinition = {
      ...settingsScreen,
      fields: {
        siteName: { type: "text", required: true },
        website: { type: "text", format: "website" },
        // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
      } as ConfigEditScreenDefinition["fields"],
      configKeys: { siteName: "demo:config:site-name", website: "demo:config:website" },
      layout: { sections: [{ title: "Basics", fields: ["siteName", "website"] }] },
    };
    const legacySchema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [legacyScreen],
    };
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          "demo:config:site-name": { value: "Acme", scope: "tenant" },
          "demo:config:website": { value: "siehe Visitenkarte", scope: "tenant" },
        },
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={legacySchema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const nameInput = screen
      .getByTestId("field-siteName")
      .querySelector("input") as HTMLInputElement;
    await user.type(nameInput, " GmbH");
    await user.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    const commands = batchSpy.mock.calls[0]?.[0] ?? [];
    expect(commands).toHaveLength(1);
    expect(JSON.stringify(commands[0])).toContain("site-name");

    const websiteInput = screen
      .getByTestId("field-website")
      .querySelector("input") as HTMLInputElement;
    await user.type(websiteInput, "!");
    await user.tab();
    expect(screen.getByTestId("field-website-errors").textContent).toContain("Invalid web address");
  });
});
