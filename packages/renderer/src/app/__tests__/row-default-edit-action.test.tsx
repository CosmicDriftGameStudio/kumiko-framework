// entityList and projectionList rowActions
// get a default "Edit" row action for free when the row's entity has a
// visible entityEdit screen — same cross-feature resolution as
// projectionDetail's header defaultEditAction, reused here via
// findEditScreenFor (screen-access.ts). Declared rowActions with id "edit"
// win; access-gating and a missing entityEdit screen both suppress the
// default. Mirrors entity-list-row-action-entity-target.test.tsx's harness.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { render, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { UserRolesProvider } from "../../context/user-roles-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type DataTableProps,
  type DataTableRowAction,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import { AppFeaturesProvider } from "../app-features-context.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import type { NavTarget } from "../nav.tsx";
import { NavProvider } from "../nav.tsx";

function stubDispatcher(rows: readonly Record<string, unknown>[]): Dispatcher {
  return createMockDispatcher({
    write: async () => ({ isSuccess: true, data: {} }),
    query: async () => ({
      isSuccess: true,
      data: { rows, nextCursor: null, total: rows.length },
    }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
}

type Captured = {
  readonly rowActions: readonly DataTableRowAction[] | undefined;
  readonly rowCount: number;
};
let captured: Captured = { rowActions: undefined, rowCount: 0 };
const captureDataTable: ComponentType<DataTableProps> = (props) => {
  captured = { rowActions: props.rowActions, rowCount: props.rows.length };
  return null;
};
const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const testPrimitives = createStubPrimitives({
  Button: noop,
  Banner: passChildren,
  Field: passChildren,
  Input: noop,
  DataTable: captureDataTable,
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

function editScreen(entity: string, roles?: readonly string[]): EntityEditScreenDefinition {
  return {
    id: "app:screen:rent-edit",
    type: "entityEdit",
    entity,
    layout: { sections: [{ columns: 1, fields: ["name"] }] },
    ...(roles !== undefined && { access: { roles } }),
  };
}

function renderScreen(schema: FeatureSchema, screenId: string, userRoles: readonly string[]) {
  captured = { rowActions: undefined, rowCount: 0 };
  const navigateCalls: NavTarget[] = [];
  const nav = createStubNav({ navigate: (target) => navigateCalls.push(target) });
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={stubDispatcher([{ id: "row-1", name: "Alice" }])}>
        <AppFeaturesProvider features={[schema]}>
          <UserRolesProvider roles={userRoles}>
            <NavProvider value={nav}>
              <PrimitivesProvider value={testPrimitives}>
                <KumikoScreen schema={schema} qn={`app:screen:${screenId}`} />
              </PrimitivesProvider>
            </NavProvider>
          </UserRolesProvider>
        </AppFeaturesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  return navigateCalls;
}

const entity: EntityDefinition = {
  name: "entity",
  fields: {
    name: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      maxLength: 50,
      required: false,
      searchable: false,
      sortable: false,
    },
  },
};

const rentList: EntityListScreenDefinition = {
  id: "rent-list",
  type: "entityList",
  entity: "rent",
  columns: ["name"],
};

const projectionWithoutDetail: ProjectionListScreenDefinition = {
  id: "rent-projection-list",
  type: "projectionList",
  query: "app:query:rent:list",
  columns: [{ field: "name", label: "Name" }],
};

const projectionList: ProjectionListScreenDefinition = {
  ...projectionWithoutDetail,
  detailFor: "rent",
};

const declaredEdit = {
  kind: "navigate",
  id: "edit",
  label: "custom-edit",
  screen: "rent-edit",
} as const;

function listSchema(...screens: FeatureSchema["screens"]): FeatureSchema {
  return { featureName: "app", entities: { rent: entity }, screens };
}

function projectionSchema(...screens: FeatureSchema["screens"]): FeatureSchema {
  return { featureName: "app", entities: {}, screens };
}

describe("default edit row action", () => {
  test.each<[string, FeatureSchema, string]>([
    ["entityList", listSchema(rentList, editScreen("rent")), "rent-list"],
    [
      "projectionList with detailFor",
      projectionSchema(projectionList, editScreen("rent")),
      "rent-projection-list",
    ],
  ])("%s: an entityEdit screen adds it at the first position", async (_name, schema, screenId) => {
    const navigateCalls = renderScreen(schema, screenId, []);
    await waitFor(() => expect(captured.rowCount).toBe(1));

    const action = captured.rowActions?.[0];
    expect(action?.id).toBe("edit");
    expect(action?.label).toBe("Edit");

    await action?.onTrigger({ id: "row-1", values: { id: "row-1", name: "Alice" } });
    expect(navigateCalls).toEqual([{ screenId: "rent-edit", entityId: "row-1" }]);
  });

  test.each<[string, FeatureSchema, string]>([
    [
      "entityList",
      listSchema({ ...rentList, rowActions: [declaredEdit] }, editScreen("rent")),
      "rent-list",
    ],
    [
      "projectionList",
      projectionSchema({ ...projectionList, rowActions: [declaredEdit] }, editScreen("rent")),
      "rent-projection-list",
    ],
  ])("%s: a declared rowAction with id 'edit' wins, no doubling", async (_name, schema, id) => {
    renderScreen(schema, id, []);
    await waitFor(() => expect(captured.rowCount).toBe(1));

    const editActions = captured.rowActions?.filter((a) => a.id === "edit") ?? [];
    expect(editActions).toHaveLength(1);
    // "custom-edit" has no translation, so translate() returns the raw key, which
    // proves this is the declared action and not the default (label "Edit").
    expect(editActions[0]?.label).toBe("custom-edit");
  });

  test.each<[string, FeatureSchema, string]>([
    ["entityList without an entityEdit screen", listSchema(rentList), "rent-list"],
    [
      "entityList with access denied to the entityEdit screen",
      listSchema(rentList, editScreen("rent", ["admin"])),
      "rent-list",
    ],
    [
      "projectionList without detailFor",
      projectionSchema(projectionWithoutDetail, editScreen("rent")),
      "rent-projection-list",
    ],
    [
      "projectionList with access denied to the entityEdit screen",
      projectionSchema(projectionList, editScreen("rent", ["admin"])),
      "rent-projection-list",
    ],
  ])("%s → no default edit action", async (_name, schema, screenId) => {
    renderScreen(schema, screenId, []);
    await waitFor(() => expect(captured.rowCount).toBe(1));

    expect(captured.rowActions?.some((a) => a.id === "edit") ?? false).toBe(false);
  });
});
