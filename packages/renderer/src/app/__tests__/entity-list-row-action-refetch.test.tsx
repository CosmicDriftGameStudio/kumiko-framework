// Bug found while archiving a cost-type:
// a `writeHandler` row-action on an entityList screen writes successfully
// (HTTP 200, projection updated) but the list keeps showing the old state,
// because nothing ever refetches the rows query after the write resolves.
// Actions with a `redirect`/navigate target hide this — the screen remount
// reloads everything. This test renders the real list path (KumikoScreen →
// EntityListScreen → EntityListBody → RenderList) under a stub dispatcher
// that counts `query()` calls, and proves the rows query refetches after a
// successful row-action write, but NOT after a failed one (no double-fetch,
// no silent refetch loop).

import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type ButtonProps,
  type CorePrimitives,
  type DataTableProps,
  type DataTableRowAction,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { NavProvider } from "../nav.tsx";

type StubState = {
  queryCallCount: number;
  writeIsSuccess: boolean;
  capturedRowActions: readonly DataTableRowAction[] | undefined;
};

function createStubState(writeIsSuccess: boolean): StubState {
  return { queryCallCount: 0, writeIsSuccess, capturedRowActions: undefined };
}

afterEach(cleanup);

// Awaiting a full act tick lets any in-flight refetch land, so a following
// count assertion is a barrier rather than a sleep.
async function flushPendingWork(): Promise<void> {
  await act(async () => {});
  await act(async () => {});
}

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const baseTestPrimitives = createStubPrimitives({
  Button: noop,
  Banner: passChildren,
  Field: passChildren,
  Input: noop,
  DataTable: noop,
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

function capturingPrimitives(state: StubState): CorePrimitives {
  const captureDataTable: ComponentType<DataTableProps> = (props) => {
    state.capturedRowActions = props.rowActions;
    return null;
  };
  return { ...baseTestPrimitives, DataTable: captureDataTable };
}

function stubDispatcher(state: StubState): Dispatcher {
  return createMockDispatcher({
    write: async () => {
      if (!state.writeIsSuccess) {
        return {
          isSuccess: false,
          error: {
            code: "unknown",
            httpStatus: 500,
            i18nKey: "kumiko:error:unknown",
            message: "boom",
          },
        };
      }
      return { isSuccess: true, data: {} };
    },
    query: async () => {
      state.queryCallCount += 1;
      return {
        isSuccess: true,
        data: { rows: [{ id: "unit-1", status: "active" }], nextCursor: null, total: 1 },
      };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  });
}

const entity: EntityDefinition = {
  name: "entity",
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
};

const listScreen: EntityListScreenDefinition = {
  id: "unit-list",
  type: "entityList",
  entity: "unit",
  columns: ["status"],
};

const projectionListScreen: ProjectionListScreenDefinition = {
  id: "unit-projection-list",
  type: "projectionList",
  query: "units:query:unit:list",
  columns: [{ field: "status", label: "Status" }],
  rowActions: [
    { kind: "writeHandler", id: "archive", label: "Archive", handler: "units:write:unit:archive" },
  ],
};

const rowActionSchema = {
  featureName: "units",
  entities: { unit: entity },
  screens: [
    {
      ...listScreen,
      rowActions: [{ id: "archive", label: "Archive", handler: "units:write:unit:archive" }],
    },
  ],
} as FeatureSchema;

const toolbarSchema = {
  featureName: "units",
  entities: { unit: entity },
  screens: [
    {
      ...listScreen,
      toolbarActions: [
        { kind: "writeHandler", id: "sync", label: "Sync", handler: "units:write:unit:sync" },
      ],
    },
  ],
} as FeatureSchema;

const projectionSchema = {
  featureName: "units",
  entities: {},
  screens: [projectionListScreen],
} as FeatureSchema;

function renderScreen(
  state: StubState,
  schema: FeatureSchema,
  screenId: string,
  primitives: CorePrimitives,
): void {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de-DE" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={stubDispatcher(state)}>
        <NavProvider value={createStubNav({ route: { screenId: `units:${screenId}` } })}>
          <PrimitivesProvider value={primitives}>
            <KumikoScreen schema={schema} qn={`units:screen:${screenId}`} />
          </PrimitivesProvider>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

async function openRowActionList(
  state: StubState,
  schema: FeatureSchema,
  screenId: string,
): Promise<{ countAfterMount: number; archive: () => Promise<unknown> }> {
  renderScreen(state, schema, screenId, capturingPrimitives(state));
  await waitFor(() => {
    expect(state.capturedRowActions).toBeDefined();
  });
  const countAfterMount = state.queryCallCount;
  expect(countAfterMount).toBeGreaterThan(0);

  const archive = async (): Promise<unknown> => {
    const action = state.capturedRowActions?.find((a) => a.id === "archive");
    if (!action) throw new Error("expected the 'archive' row action to be captured");
    return action.onTrigger({ id: "unit-1", values: { id: "unit-1" } });
  };
  return { countAfterMount, archive };
}

async function expectExactlyOneRefetch(state: StubState, countAfterMount: number): Promise<void> {
  await waitFor(() => {
    expect(state.queryCallCount).toBe(countAfterMount + 1);
  });
  // No double-fetch, no refetch loop.
  await flushPendingWork();
  expect(state.queryCallCount).toBe(countAfterMount + 1);
}

// projectionList runs its own writeHandler-refetch path (ProjectionListBody,
// separate from EntityListBody).
describe("row-action writeHandler refetches the rows query", () => {
  test.each<[string, FeatureSchema, string]>([
    ["entityList", rowActionSchema, "unit-list"],
    ["projectionList", projectionSchema, "unit-projection-list"],
  ])("%s: a successful write triggers exactly one refetch", async (_name, schema, screenId) => {
    const state = createStubState(true);
    const { countAfterMount, archive } = await openRowActionList(state, schema, screenId);

    await act(async () => {
      await archive();
    });

    await expectExactlyOneRefetch(state, countAfterMount);
  });

  test("entityList: a failed write does not refetch the rows query", async () => {
    const state = createStubState(false);
    const { countAfterMount, archive } = await openRowActionList(
      state,
      rowActionSchema,
      "unit-list",
    );

    await act(async () => {
      await expect(archive()).rejects.toThrow();
    });

    await flushPendingWork();
    expect(state.queryCallCount).toBe(countAfterMount);
  });
});

// toolbarActions render through RenderList's `toolbarEnd` slot, not through the
// DataTable's `rowActions` prop, so this needs a DataTable stub that renders the
// slot plus a real Button to click through.
const TestButton: ComponentType<ButtonProps> = ({ children, onClick, testId }) => (
  <button type="button" data-testid={testId} onClick={() => void onClick?.()}>
    {children}
  </button>
);

const renderToolbarEnd: ComponentType<DataTableProps> = (props) => <>{props.toolbarEnd}</>;

const toolbarTestPrimitives = createStubPrimitives({
  ...baseTestPrimitives,
  Button: TestButton,
  DataTable: renderToolbarEnd,
});

describe("entityList toolbarAction writeHandler refetches the rows query", () => {
  test("a successful toolbarAction write triggers exactly one refetch", async () => {
    const state = createStubState(true);
    renderScreen(state, toolbarSchema, "unit-list", toolbarTestPrimitives);

    const button = await waitFor(() => screen.getByTestId("render-list-toolbar-action-sync"));
    const countAfterMount = state.queryCallCount;
    expect(countAfterMount).toBeGreaterThan(0);

    fireEvent.click(button);

    await expectExactlyOneRefetch(state, countAfterMount);
  });
});
