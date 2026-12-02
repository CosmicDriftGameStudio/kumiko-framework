import { mock } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import {
  createMockDispatcher,
  type MockBatchHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

export const SECRET_MASK = "••••••";

const secretScreen: ConfigEditScreenDefinition = {
  id: "secrets-settings",
  type: "configEdit",
  scope: "system",
  configKeys: { apiKey: "demo:config:api-key" },
  fields: {
    apiKey: { type: "text", writeOnly: true },
    // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
  } as ConfigEditScreenDefinition["fields"],
  layout: { sections: [{ title: "Secrets", fields: ["apiKey"] }] },
};

const secretSchema: FeatureSchema = { featureName: "demo", entities: {}, screens: [secretScreen] };

/** Mounts the write-only secret screen; `stored` loads a masked value of the given `source`. */
export async function mountSecretScreen(stored: boolean, source = "system-row") {
  const batchSpy = mock<MockBatchHandler>(
    async (_commands: ReadonlyArray<{ type: string; payload: unknown }>) => ({
      isSuccess: true as const,
      results: [],
    }),
  );
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async () => ({
      isSuccess: true,
      data: stored
        ? { "demo:config:api-key": { value: SECRET_MASK, scope: "system", source } }
        : {},
    }),
    batch: batchSpy,
  });
  const user = userEvent.setup();
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen schema={secretSchema} qn="demo:screen:secrets-settings" />
    </DispatcherProvider>,
  );
  await waitFor(() => screen.getByTestId("render-edit-form"));
  return { batchSpy, user };
}

/** Like `mountSecretScreen`, but opens Replace when needed and returns the secret input. */
export async function renderSecretScreen(stored: boolean, source = "system-row") {
  const { batchSpy, user } = await mountSecretScreen(stored, source);
  if (stored && source === "system-row")
    await user.click(await screen.findByTestId("field-write-only-replace-apiKey"));
  const input = screen.getByTestId("field-apiKey").querySelector("input");
  if (!input) throw new Error("expected apiKey input");
  return { batchSpy, user, input };
}
