import { describe, expect, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { act, createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const settingsScreen: ConfigEditScreenDefinition = {
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: { siteName: "demo:config:site-name" },
  fields: {
    siteName: { type: "text" },
    // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
  } as ConfigEditScreenDefinition["fields"],
  layout: { sections: [{ title: "Basics", fields: ["siteName"] }] },
};

const schema: FeatureSchema = { featureName: "demo", entities: {}, screens: [settingsScreen] };

describe("configEdit with retained answers", () => {
  test("reopening shows the value changed elsewhere in the meantime", async () => {
    let serverValue = "Acme";
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:site-name": { value: serverValue, scope: "tenant" } },
      }),
    });
    const tree = (open: boolean) => (
      <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
        {open ? <KumikoScreen schema={schema} qn="demo:screen:settings" /> : null}
      </DispatcherProvider>
    );
    const input = (): HTMLInputElement | null =>
      screen.getByTestId("field-siteName").querySelector("input");

    const view = render(tree(true));
    await waitFor(() => expect(input()?.value).toBe("Acme"));

    view.rerender(tree(false));
    await act(async () => {});
    serverValue = "Beta";
    view.rerender(tree(true));

    await waitFor(() => expect(input()?.value).toBe("Beta"));
  });
});
