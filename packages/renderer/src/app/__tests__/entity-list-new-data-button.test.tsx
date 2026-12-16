import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type LiveEvent, LiveEventsProvider } from "../../index.ts";
import { type ButtonProps, type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { NavProvider } from "../nav.tsx";

afterEach(cleanup);

const TestButton: ComponentType<ButtonProps> = ({ children, onClick, testId }) => (
  <button type="button" data-testid={testId} onClick={() => void onClick?.()}>
    {children}
  </button>
);

const RowsAndToolbarEnd: ComponentType<DataTableProps> = (props) => (
  <>
    {props.toolbarNotice}
    {props.toolbarEnd}
    <ul>
      {props.rows.map((row) => (
        <li key={String(row["id"])}>{String(row["id"])}</li>
      ))}
    </ul>
  </>
);

const primitives = createStubPrimitives({ Button: TestButton, DataTable: RowsAndToolbarEnd });

const schema = {
  featureName: "units",
  entities: {
    unit: {
      name: "unit",
      fields: {
        status: {
          type: "text",
          allowPlaintext: "test fixture value, not personal data",
          maxLength: 50,
          required: false,
          searchable: false,
          sortable: false,
        },
      },
    } satisfies EntityDefinition,
  },
  screens: [
    {
      id: "unit-list",
      type: "entityList",
      entity: "unit",
      columns: ["status"],
    } satisfies EntityListScreenDefinition,
  ],
} as FeatureSchema;

describe("entityList new-data button", () => {
  test("appears when a new entry arrives, leaves the rows alone and goes away after the click", async () => {
    let emit: (event: LiveEvent) => void = () => {};
    let fullLoads = 0;
    const dispatcher = createMockDispatcher({
      query: async (_type, payload) => {
        const probe = typeof payload === "object" && payload !== null && "fields" in payload;
        if (probe) {
          return { isSuccess: true, data: { rows: [{ id: "new" }, { id: "unit-1" }] } };
        }
        fullLoads += 1;
        return {
          isSuccess: true,
          data: {
            rows: [{ id: "unit-1", version: 1, status: "x" }],
            nextCursor: null,
            total: 1,
          },
        };
      },
    });
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en-US" })}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <LiveEventsProvider
            value={(_entity, listener) => {
              emit = listener;
              return () => {};
            }}
          >
            <NavProvider
              value={{
                route: { screenId: "units:unit-list" },
                navigate: () => {},
                replace: () => {},
                hrefFor: () => "",
                searchParams: {},
                setSearchParams: () => {},
              }}
            >
              <PrimitivesProvider value={primitives}>
                <KumikoScreen schema={schema} qn="units:screen:unit-list" />
              </PrimitivesProvider>
            </NavProvider>
          </LiveEventsProvider>
        </DispatcherProvider>
      </LocaleProvider>,
    );

    await waitFor(() => screen.getByText("unit-1"));
    expect(screen.queryByTestId("render-list-new-data")).toBeNull();
    const loadsBefore = fullLoads;

    act(() => {
      emit({
        type: "unit",
        data: {
          id: "new",
          aggregateType: "unit",
          eventType: "created",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      });
    });

    const button = await waitFor(() => screen.getByTestId("render-list-new-data"));
    expect(button.textContent).toBe("Show new data");
    expect(screen.queryByText("new")).toBeNull();
    expect(fullLoads).toBe(loadsBefore);

    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByTestId("render-list-new-data")).toBeNull());
    expect(fullLoads).toBe(loadsBefore + 1);
  });
});
