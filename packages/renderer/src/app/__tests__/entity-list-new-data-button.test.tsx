import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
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

const TestButton: ComponentType<ButtonProps> = ({ children, onClick, testId, collapsedLabel }) => (
  <button
    type="button"
    data-testid={testId}
    data-collapsed={collapsedLabel}
    onClick={() => void onClick?.()}
  >
    {children}
  </button>
);

const RowsAndToolbarEnd: ComponentType<DataTableProps> = (props) => (
  <>
    {props.toolbarNotice}
    {props.toolbarEnd}
    <ul>
      {props.rows.map((row) => (
        <li
          key={String(row["id"])}
          data-muted={String(props.rowMuted?.({ id: String(row["id"]), values: row }) === true)}
          data-struck={String(props.rowStruck?.({ id: String(row["id"]), values: row }) === true)}
        >
          {String(row["id"])}
        </li>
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

type ServerRow = { readonly id: string; readonly version: number; readonly status: string };
const serverRow = (id: string, version = 1): ServerRow => ({ id, version, status: "x" });

function idsFilterOf(payload: unknown): readonly string[] | undefined {
  if (!isPlainObject(payload) || !Array.isArray(payload["filters"])) return undefined;
  for (const filter of payload["filters"]) {
    if (isPlainObject(filter) && filter["field"] === "id" && Array.isArray(filter["value"])) {
      return filter["value"].filter((v): v is string => typeof v === "string");
    }
  }
  return undefined;
}

function mountList(initial: readonly ServerRow[]) {
  const server = { rows: initial, fullLoads: 0 };
  let emit: (event: LiveEvent) => void = () => {};
  const dispatcher = createMockDispatcher({
    query: async (_type, payload) => {
      const wanted = idsFilterOf(payload);
      if (wanted !== undefined) {
        return {
          isSuccess: true,
          data: { rows: server.rows.filter((r) => wanted.includes(r.id)) },
        };
      }
      if (isPlainObject(payload) && "fields" in payload) {
        return { isSuccess: true, data: { rows: server.rows.map((r) => ({ id: r.id })) } };
      }
      server.fullLoads += 1;
      return {
        isSuccess: true,
        data: { rows: server.rows, nextCursor: null, total: server.rows.length },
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
  const change = (id: string, eventType: string): void => {
    act(() => {
      emit({
        type: "unit",
        data: {
          id,
          aggregateType: "unit",
          eventType: `unit.${eventType}`,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      });
    });
  };
  return { server, change };
}

const isStruck = (id: string): boolean =>
  screen.getByText(id).getAttribute("data-struck") === "true";

describe("entityList new-data button", () => {
  test('a new entry reads "Show 1 new entry", leaves the rows alone and goes away after the click', async () => {
    const { server, change } = mountList([serverRow("unit-1")]);
    await waitFor(() => screen.getByText("unit-1"));
    expect(screen.queryByTestId("render-list-new-data")).toBeNull();
    const loadsBefore = server.fullLoads;

    server.rows = [serverRow("new"), serverRow("unit-1")];
    change("new", "created");

    const button = await waitFor(() => screen.getByTestId("render-list-new-data"));
    expect(button.textContent).toBe("Show 1 new entry");
    expect(button.getAttribute("data-collapsed")).toBe("1 new");
    expect(screen.queryByText("new")).toBeNull();
    expect(server.fullLoads).toBe(loadsBefore);

    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByTestId("render-list-new-data")).toBeNull());
    expect(server.fullLoads).toBe(loadsBefore + 1);
  });

  test("a deleted row stands struck and clickable-in-place until the reload, and the button says it is gone", async () => {
    const { server, change } = mountList([serverRow("unit-1"), serverRow("unit-2")]);
    await waitFor(() => screen.getByText("unit-2"));
    expect(isStruck("unit-2")).toBe(false);

    server.rows = [serverRow("unit-1")];
    change("unit-2", "deleted");

    const button = await waitFor(() => screen.getByTestId("render-list-new-data"));
    expect(button.textContent).toBe("1 entry gone, refresh");
    expect(button.getAttribute("data-collapsed")).toBe("1 gone");
    expect(isStruck("unit-2")).toBe(true);
    expect(isStruck("unit-1")).toBe(false);

    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByText("unit-2")).toBeNull());
    expect(screen.queryByTestId("render-list-new-data")).toBeNull();
  });

  test("a row that only left the list stands grey, not struck: its record still exists", async () => {
    const { server, change } = mountList([serverRow("unit-1"), serverRow("unit-2")]);
    await waitFor(() => screen.getByText("unit-2"));

    server.rows = [serverRow("unit-1")];
    change("unit-2", "updated");

    await waitFor(() => screen.getByTestId("render-list-new-data"));
    expect(screen.getByText("unit-2").getAttribute("data-muted")).toBe("true");
    expect(isStruck("unit-2")).toBe(false);
  });

  test("a deleted row that comes back is no longer struck and the button leaves", async () => {
    const { server, change } = mountList([serverRow("unit-1"), serverRow("unit-2")]);
    await waitFor(() => screen.getByText("unit-2"));

    server.rows = [serverRow("unit-1")];
    change("unit-2", "deleted");
    await waitFor(() => expect(isStruck("unit-2")).toBe(true));

    server.rows = [serverRow("unit-1"), serverRow("unit-2", 2)];
    change("unit-2", "updated");
    await waitFor(() => expect(screen.queryByTestId("render-list-new-data")).toBeNull());
    expect(isStruck("unit-2")).toBe(false);
  });

  test('new and gone together read "Show 1 new, 1 gone" and collapse to "1 new, 1 gone"', async () => {
    const { server, change } = mountList([serverRow("unit-1"), serverRow("unit-2")]);
    await waitFor(() => screen.getByText("unit-2"));

    server.rows = [serverRow("new"), serverRow("unit-1")];
    change("new", "created");
    change("unit-2", "deleted");

    const button = await waitFor(() => {
      const found = screen.getByTestId("render-list-new-data");
      expect(found.textContent).toBe("Show 1 new, 1 gone");
      return found;
    });
    expect(button.getAttribute("data-collapsed")).toBe("1 new, 1 gone");
    expect(isStruck("unit-2")).toBe(true);
  });

  test('several new entries read "Show 2 new entries"', async () => {
    const { server, change } = mountList([serverRow("unit-1")]);
    await waitFor(() => screen.getByText("unit-1"));

    server.rows = [serverRow("n1"), serverRow("n2"), serverRow("unit-1")];
    change("n1", "created");
    change("n2", "created");

    await waitFor(() =>
      expect(screen.getByTestId("render-list-new-data").textContent).toBe("Show 2 new entries"),
    );
  });
});
