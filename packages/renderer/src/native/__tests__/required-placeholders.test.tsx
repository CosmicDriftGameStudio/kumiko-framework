import { afterEach, describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { DispatcherProvider, PrimitivesProvider, RenderEdit } from "../../index.ts";
import { cleanup, createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";

mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 20 }),
}));

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");

afterEach(cleanup);

const englishResolver = {
  ...createStaticLocaleResolver(),
  translate: (key: string): string => {
    const text = kumikoDefaultTranslations["en"]?.[key];
    return typeof text === "string" ? text : key;
  },
};

function StubPicker(): ReactNode {
  return null;
}

const entity = {
  fields: {
    title: { type: "text", required: true },
    dueOn: { type: "date", required: true },
  },
} as unknown as EntityDefinition;

const editScreen: EntityEditScreenDefinition = {
  id: "tasks:screen:task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ fields: ["title", "dueOn"] }] },
};

function renderNativeForm(): void {
  render(
    <LocaleProvider resolver={englishResolver}>
      <SystemControlsContext value={{ DateTimePicker: StubPicker }}>
        <PrimitivesProvider value={createNativePrimitives()}>
          <DispatcherProvider dispatcher={createMockDispatcher({})}>
            <RenderEdit
              screen={editScreen}
              entity={entity}
              featureName="tasks"
              initial={{}}
              writeCommand="task:create"
            />
          </DispatcherProvider>
        </PrimitivesProvider>
      </SystemControlsContext>
    </LocaleProvider>,
  );
}

describe("native form where every field is required", () => {
  test("the form hint is left out; empty rows say Required instead", () => {
    renderNativeForm();
    expect(screen.queryByTestId("render-edit-all-required-hint")).toBeNull();
    expect(screen.getByPlaceholderText("Required").getAttribute("aria-label")).toContain("title");
    screen.getByRole("button", { name: "Required" });
    expect(screen.queryByRole("button", { name: "Choose" })).toBeNull();
  });
});
