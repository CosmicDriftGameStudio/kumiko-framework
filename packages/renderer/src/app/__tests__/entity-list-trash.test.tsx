// Declarative trash on an entityList: a toolbar chip switches the list to the
// soft-deleted rows (server-side `onlyDeleted`), swaps the row actions for
// "Restore", and the restore verb of the entity runs on the clicked row.

import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { NavProvider } from "../nav.tsx";

afterEach(cleanup);

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

type Captured = {
  table: DataTableProps | undefined;
  queryPayloads: Record<string, unknown>[];
  writes: { type: string; payload: unknown }[];
};

function render_(
  trash: EntityListScreenDefinition["trash"],
  retentionDays = 30,
  withStatusFacet = false,
): Captured {
  const captured: Captured = { table: undefined, queryPayloads: [], writes: [] };
  const captureTable: ComponentType<DataTableProps> = (props) => {
    captured.table = props;
    return null;
  };
  const primitives = createStubPrimitives({
    Button: noop,
    Banner: passChildren,
    Field: passChildren,
    Input: noop,
    DataTable: captureTable,
    Form: passChildren,
    Section: passChildren,
    Card: passChildren,
    Grid: passChildren,
    GridCell: passChildren,
    Text: passChildren,
    Heading: noop,
    Dialog: noop,
    Modal: noop,
    Lightbox: noop,
    ConfigSourceBadge: noop,
    ConfigCascadeView: noop,
    Link: noop,
  });
  const dispatcher = createMockDispatcher({
    write: async (type, payload) => {
      captured.writes.push({ type, payload });
      return { isSuccess: true, data: {} };
    },
    query: async (_type, payload) => {
      const request = payload as Record<string, unknown>;
      captured.queryPayloads.push(request);
      return {
        isSuccess: true,
        data: {
          rows: [{ id: "n-1", title: "Old note" }],
          nextCursor: null,
          total: 1,
          ...(request["onlyDeleted"] === true && { retentionDays }),
        },
      };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const entity: EntityDefinition = {
    name: "note",
    softDelete: true,
    fields: {
      title: {
        type: "text",
        allowPlaintext: "test fixture value, not personal data",
        maxLength: 50,
        required: false,
        searchable: false,
        sortable: false,
      },
      status: { type: "select", options: ["open", "done"], filterable: true, required: false },
    },
  };
  const listScreen: EntityListScreenDefinition = {
    id: "note-list",
    type: "entityList",
    entity: "note",
    columns: ["title"],
    ...(withStatusFacet && { facets: { status: { display: "chips", showCounts: true } } }),
    ...(trash !== undefined && { trash }),
    rowActions: [{ id: "archive", label: "Archive", handler: "notes:write:note:archive" }],
  };
  const schema = {
    featureName: "notes",
    entities: { note: entity },
    screens: [listScreen],
  } as FeatureSchema;
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <NavProvider value={createStubNav({ route: { screenId: "notes:note-list" } })}>
          <PrimitivesProvider value={primitives}>
            <KumikoScreen schema={schema} qn="notes:screen:note-list" />
          </PrimitivesProvider>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  return captured;
}

describe("entityList trash", () => {
  test("without trash no toggle is offered", async () => {
    const captured = render_(undefined);
    await waitFor(() => expect(captured.table).toBeDefined());
    expect(captured.table?.filterFacets?.some((facet) => facet.label === "Trash")).toBeFalsy();
  });

  test("the toggle lists only deleted rows server-side and restore calls the restore verb", async () => {
    const captured = render_({}, 14);
    await waitFor(() => expect(captured.table?.rowActions?.map((a) => a.id)).toEqual(["archive"]));
    expect(captured.queryPayloads.every((p) => p["onlyDeleted"] === undefined)).toBe(true);
    expect(captured.table?.toolbarDescription).toBeUndefined();

    const trashFacet = captured.table?.filterFacets?.find((facet) => facet.chips !== undefined);
    expect(trashFacet?.chips?.[0]?.label).toBe("Trash");
    const toggle = captured.table?.onFilterChange;
    expect(toggle).toBeDefined();
    act(() => toggle?.(trashFacet?.field ?? "", ["trash"]));

    await waitFor(() => expect(captured.queryPayloads.at(-1)?.["onlyDeleted"]).toBe(true));
    await waitFor(() => expect(captured.table?.rowActions?.map((a) => a.id)).toEqual(["restore"]));
    expect(captured.table?.filterValues?.[trashFacet?.field ?? ""]).toEqual(["trash"]);
    await waitFor(() =>
      expect(captured.table?.toolbarDescription).toBe("Permanently deleted after 14 days"),
    );

    const restore = captured.table?.rowActions?.[0];
    await act(async () => {
      await restore?.onTrigger({ id: "n-1", values: { id: "n-1" } });
    });
    expect(captured.writes.map((w) => w.type)).toEqual(["notes:write:note:restore"]);
    expect(captured.writes[0]?.payload).toMatchObject({ id: "n-1" });
  });

  test("facet value counts ask for deleted rows only while the trash view is on", async () => {
    const captured = render_({}, 30, true);
    const groupPayloads = (): Record<string, unknown>[] =>
      captured.queryPayloads.filter((p) => p["aggregate"] !== undefined);
    await waitFor(() => expect(groupPayloads().length).toBeGreaterThan(0));
    expect(groupPayloads().every((p) => p["onlyDeleted"] === undefined)).toBe(true);

    const trashFacet = captured.table?.filterFacets?.find((facet) =>
      facet.chips?.some((chip) => chip.label === "Trash"),
    );
    act(() => captured.table?.onFilterChange?.(trashFacet?.field ?? "", ["trash"]));
    await waitFor(() => expect(groupPayloads().at(-1)?.["onlyDeleted"]).toBe(true));
  });

  test.each([
    ["the filters", (table: DataTableProps | undefined) => table?.onFilterReset?.()],
    ["everything", (table: DataTableProps | undefined) => table?.resetAll?.onReset()],
  ])("resetting %s switches the trash view off", async (_what, reset) => {
    const captured = render_({});
    await waitFor(() => expect(captured.table?.rowActions?.map((a) => a.id)).toEqual(["archive"]));
    const trashFacet = captured.table?.filterFacets?.find((facet) => facet.chips !== undefined);
    act(() => captured.table?.onFilterChange?.(trashFacet?.field ?? "", ["trash"]));
    await waitFor(() => expect(captured.table?.rowActions?.map((a) => a.id)).toEqual(["restore"]));

    expect(captured.table?.resetAll?.active).toBe(true);
    act(() => reset(captured.table));

    await waitFor(() => expect(captured.table?.rowActions?.map((a) => a.id)).toEqual(["archive"]));
    expect(captured.table?.resetAll?.active).toBe(false);
    expect(captured.table?.filterValues?.[trashFacet?.field ?? ""] ?? []).toEqual([]);
  });
});
