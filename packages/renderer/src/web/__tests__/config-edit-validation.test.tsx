// configEdit: format and bounds checks while typing, Save locked on errors, "Saved" notice.

import { describe, expect, mock, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ActionNotice } from "../../index.ts";
import { ActionNoticeProvider, DispatcherProvider, KumikoScreen } from "../../index.ts";
import {
  createMockDispatcher,
  type MockBatchHandler,
  mountScreen,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

/** Settings screen with `siteName` plus the given second field, keys `demo:config:<kebab>`. */
function settingsScreen(
  second: string,
  secondKey: string,
  secondField: ConfigEditScreenDefinition["fields"][string],
): ConfigEditScreenDefinition {
  return {
    id: "settings",
    type: "configEdit",
    scope: "tenant",
    configKeys: { siteName: "demo:config:site-name", [second]: `demo:config:${secondKey}` },
    fields: { siteName: { type: "text", required: true }, [second]: secondField },
    layout: { sections: [{ title: "Basics", fields: ["siteName", second] }] },
  };
}

const stored = (values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      `demo:config:${key}`,
      { value, scope: "tenant" },
    ]),
  );

const batchOk = () =>
  mock<MockBatchHandler>(async () => ({ isSuccess: true as const, results: [] }));

async function mountSettings(
  definition: ConfigEditScreenDefinition,
  values: Record<string, unknown>,
) {
  const batchSpy = batchOk();
  mountScreen(definition, {
    appFeatures: [],
    data: stored(values),
    server: { batch: batchSpy },
  });
  await screen.findByTestId("render-edit-form");
  return { batchSpy, user: userEvent.setup() };
}

const input = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
const submit = () => screen.getByTestId("render-edit-submit") as HTMLButtonElement;
const errorText = (field: string) => screen.getByTestId(`field-${field}-errors`).textContent;

describe("KumikoScreen / configEdit validation", () => {
  test("out-of-bounds value: message follows typing, Save locked, submit blocked", async () => {
    const bounded = settingsScreen("maxUploadMb", "max-upload-mb", {
      type: "number",
      min: 1,
      max: 1000,
    });
    const { batchSpy, user } = await mountSettings(bounded, { "max-upload-mb": 25 });
    const maxInput = input("maxUploadMb");
    const retype = async (value: string) => {
      await user.clear(maxInput);
      await user.type(maxInput, value);
    };
    await retype("5000");
    const save = submit();
    // Save is locked at once; the message waits until the field is left, then follows the typing.
    expect(save.disabled).toBe(true);
    expect(screen.queryByTestId("field-maxUploadMb-errors")).toBeNull();
    await user.tab();
    expect(errorText("maxUploadMb")).toBe("Must be 1000 or less.");
    await retype("0");
    expect(errorText("maxUploadMb")).toBe("Must be at least 1.");
    await retype("5000");
    await user.click(save);
    expect(batchSpy).not.toHaveBeenCalled();
    await retype("20");
    expect(save.disabled).toBe(false);
  });

  test("text with a format shows the message and blocks submit until valid", async () => {
    const formatted = settingsScreen("iban", "iban", { type: "text", format: "iban" });
    const { batchSpy, user } = await mountSettings(formatted, { "site-name": "Acme" });
    const ibanInput = input("iban");
    await user.type(ibanInput, "DE89 3704 0044 0532 0130 01");
    await user.tab();
    expect(errorText("iban")).toContain("Invalid IBAN");
    expect(submit().disabled).toBe(true);
    await user.click(submit());
    expect(batchSpy).not.toHaveBeenCalled();
    await user.clear(ibanInput);
    await user.type(ibanInput, "DE89 3704 0044 0532 0130 00");
    expect(screen.queryByTestId("field-iban-errors")?.textContent ?? "").toBe("");
  });

  // ActionNoticeProvider has to wrap the screen, which mountScreen cannot do.
  test("a successful save reports Saved through the action notifier", async () => {
    const notices: ActionNotice[] = [];
    const data = stored({ "site-name": "Acme" });
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data }),
      batch: batchOk(),
    });
    const definition = settingsScreen("maxUploadMb", "max-upload-mb", { type: "number" });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <ActionNoticeProvider notify={(notice) => notices.push(notice)}>
          <KumikoScreen
            schema={{ featureName: "demo", entities: {}, screens: [definition] }}
            qn="demo:screen:settings"
          />
        </ActionNoticeProvider>
      </DispatcherProvider>,
    );
    await screen.findByTestId("render-edit-form");
    await user.clear(input("siteName"));
    await user.type(input("siteName"), "Acme 2");
    await user.click(submit());
    await waitFor(() => expect(notices).toEqual([{ tone: "success", text: "Saved" }]));
  });

  test("a stored invalid value stays saveable while only another field changes", async () => {
    const legacy = settingsScreen("website", "website", { type: "text", format: "website" });
    const { batchSpy, user } = await mountSettings(legacy, {
      "site-name": "Acme",
      website: "siehe Visitenkarte",
    });
    await user.type(input("siteName"), " GmbH");
    await user.click(submit());
    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    const commands = batchSpy.mock.calls[0]?.[0] ?? [];
    expect(commands).toHaveLength(1);
    expect(JSON.stringify(commands[0])).toContain("site-name");

    await user.type(input("website"), "!");
    await user.tab();
    expect(errorText("website")).toContain("Invalid web address");
  });
});
