import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement, ReactNode } from "react";
import { ExtensionSectionsProvider, PrimitivesProvider, RenderList } from "../../index.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");

afterEach(cleanup);

const monitorEntity = {
  fields: { name: { type: "text" } },
} as unknown as EntityDefinition;

const nativePrimitives = { ...defaultPrimitives, DataTable: NativeDataTable };

function listScreen(headerComponent: string): EntityListScreenDefinition {
  return {
    id: "monitors:screen:list",
    type: "entityList",
    entity: "monitor",
    columns: ["name"],
    slots: { header: { react: { __component: headerComponent } } },
  };
}

function list(headerComponent: string, registered: Record<string, () => ReactNode>): ReactElement {
  return (
    <PrimitivesProvider value={nativePrimitives}>
      <ExtensionSectionsProvider value={registered}>
        <RenderList
          screen={listScreen(headerComponent)}
          entity={monitorEntity}
          rows={[{ id: "m1", name: "Alpha" }]}
          featureName="monitors"
        />
      </ExtensionSectionsProvider>
    </PrimitivesProvider>
  );
}

const registered = { "monitor-cap": () => <div data-testid="cap">2 / 10</div> };

function expectOnceAboveRows(): void {
  const header = screen.getByTestId("cap");
  const row = screen.getByText("Alpha");
  expect(header.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe("native entity list header slot", () => {
  test("renders exactly once above the rows", () => {
    render(list("monitor-cap", registered));
    expectOnceAboveRows();
  });

  test("renders exactly once when the screen owns the navigation header", () => {
    render(
      <ScreenTitleContext value="monitors:screen:list">
        <ScreenHeaderContext
          value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
        >
          {list("monitor-cap", registered)}
        </ScreenHeaderContext>
      </ScreenTitleContext>,
    );
    expectOnceAboveRows();
  });

  test("an unregistered header slot renders nothing and does not throw", () => {
    expect(() => render(list("missing", {}))).not.toThrow();
    expect(screen.queryByTestId("cap")).toBeNull();
    screen.getByText("Alpha");
  });
});
