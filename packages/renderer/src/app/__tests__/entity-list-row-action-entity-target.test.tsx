// A RowActionNavigate can name an ObjectTarget (`entity`) instead of a `screen`: the three screen
// types each resolve it on their own path and call nav.navigate with { entity, id }. Turning that
// into a screen is the NavApi impl's job (renderer/web's resolveTarget).

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  RowActionNavigate,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type ButtonProps,
  type CardProps,
  type DataTableProps,
  type DataTableRowAction,
  type FormProps,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubNav, createStubPrimitives } from "../../testing.ts";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import type { NavTarget } from "../nav.tsx";
import { NavProvider } from "../nav.tsx";

let capturedRowActions: readonly DataTableRowAction[] | undefined;
const captureDataTable: ComponentType<DataTableProps> = (props) => {
  capturedRowActions = props.rowActions;
  return null;
};
const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;
// Card's title/subtitle/headerActions arrive as `slots` instead of raw
// JSX children.
const cardWithSlots: ComponentType<CardProps> = ({ slots, children }) => (
  <>
    {slots?.title}
    {slots?.subtitle}
    {slots?.headerActions}
    {children}
  </>
);

const testPrimitives = createStubPrimitives({
  Button: noop,
  Banner: passChildren,
  Field: passChildren,
  Input: noop,
  DataTable: captureDataTable,
  Form: passChildren,
  Section: passChildren,
  Card: cardWithSlots,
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

const TestButton: ComponentType<ButtonProps> = ({ children, onClick, testId }) => (
  <button type="button" data-testid={testId} onClick={() => void onClick?.()}>
    {children}
  </button>
);

// projectionDetail's header actions live in headerRegion: a stub without it drops them silently.
const FormWithActions: ComponentType<FormProps> = ({
  children,
  actions,
  secondaryActions,
  headerRegion,
}) => (
  <>
    {headerRegion !== undefined && <div data-testid="form-header">{headerRegion}</div>}
    <div data-testid="form-body">{children}</div>
    <div data-testid="form-actions">
      {secondaryActions}
      {actions}
    </div>
  </>
);

const detailTestPrimitives = createStubPrimitives({
  ...testPrimitives,
  Button: TestButton,
  Form: FormWithActions,
});

const listData = {
  rows: [{ id: "invoice-42", customerId: "cust-7", status: "open" }],
  nextCursor: null,
  total: 1,
};

type ScreenSetup = {
  readonly screen: FeatureSchema["screens"][number];
  readonly entities?: FeatureSchema["entities"];
  readonly data?: unknown;
  readonly primitives?: typeof testPrimitives;
  readonly entityId?: string;
};

function renderScreen(setup: ScreenSetup) {
  const { screen: definition, entities = {}, data = listData, entityId } = setup;
  const navigateCalls: NavTarget[] = [];
  const searchParamsCalls: Record<string, string | null>[] = [];
  const schema: FeatureSchema = { featureName: "billing", entities, screens: [definition] };
  const dispatcher = createMockDispatcher({
    write: async () => ({ isSuccess: true, data: {} }),
    query: async () => ({ isSuccess: true, data }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const nav = createStubNav({
    route: { screenId: `billing:${definition.id}` },
    navigate: (target: NavTarget) => navigateCalls.push(target),
    setSearchParams: (params: Record<string, string | null>) => searchParamsCalls.push(params),
  });
  capturedRowActions = undefined;
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <NavProvider value={nav}>
          <PrimitivesProvider value={setup.primitives ?? testPrimitives}>
            <KumikoScreen
              schema={schema}
              qn={`billing:screen:${definition.id}`}
              entityId={entityId}
            />
          </PrimitivesProvider>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  return { navigateCalls, searchParamsCalls };
}

async function triggerRowAction(actionId: string, values: { id: string; [key: string]: string }) {
  await waitFor(() => expect(capturedRowActions).toBeDefined());
  const action = capturedRowActions?.find((a) => a.id === actionId);
  if (!action) throw new Error(`expected the '${actionId}' row action to be captured`);
  await action.onTrigger({ id: values.id, values });
}

const textField = {
  type: "text",
  allowPlaintext: "test fixture value, not personal data",
  maxLength: 50,
  required: false,
  searchable: false,
  sortable: false,
} as const;
const invoiceEntity: EntityDefinition = {
  name: "entity",
  fields: { customerId: textField, status: textField },
};

const entityListScreen = (rowAction: RowActionNavigate): EntityListScreenDefinition => ({
  id: "invoice-list",
  type: "entityList",
  entity: "invoice",
  columns: ["status"],
  rowActions: [rowAction],
});

const viewAction = { kind: "navigate", label: "kumiko.actions.view" } as const;

describe("entityList navigate row-action with an entity-target", () => {
  test.each<[string, RowActionNavigate, { entity: string; id: string }]>([
    [
      "without entityId uses row['id'], not a screenId",
      { ...viewAction, id: "view", entity: "invoice" },
      { entity: "invoice", id: "invoice-42" },
    ],
    [
      "an explicit entityId field-name overrides the row['id'] default",
      { ...viewAction, id: "view-customer", entity: "customer", entityId: "customerId" },
      { entity: "customer", id: "cust-7" },
    ],
  ])("%s", async (_case, rowAction, target) => {
    const { navigateCalls } = renderScreen({
      screen: entityListScreen(rowAction),
      entities: { invoice: invoiceEntity },
    });

    await triggerRowAction(rowAction.id, { id: "invoice-42", customerId: "cust-7" });

    expect(navigateCalls).toEqual([target]);
  });
});

// projectionList has NO row["id"] fallback: its rows come from an arbitrary query.
describe("projectionList navigate row-action with an entity-target", () => {
  test("entity-target with entityId calls nav.navigate with { entity, id } and forwards params via setSearchParams", async () => {
    const screenDefinition: ProjectionListScreenDefinition = {
      id: "invoice-projection-list",
      type: "projectionList",
      query: "billing:query:invoice:list",
      columns: [{ field: "status", label: "Status" }],
      rowActions: [
        {
          ...viewAction,
          id: "view",
          entity: "invoice",
          entityId: "invoiceId",
          params: { pick: ["status"] },
        },
      ],
    };
    const { navigateCalls, searchParamsCalls } = renderScreen({ screen: screenDefinition });

    await triggerRowAction("view", { id: "proj-1", invoiceId: "invoice-42", status: "open" });

    expect(navigateCalls).toEqual([{ entity: "invoice", id: "invoice-42" }]);
    expect(searchParamsCalls).toEqual([{ status: "open" }]);
  });
});

describe("projectionDetail navigate action with an entity-target", () => {
  test("entity-target with entityId calls nav.navigate with { entity, id } and forwards params via setSearchParams", async () => {
    const screenDefinition: ProjectionDetailScreenDefinition = {
      id: "invoice-detail",
      type: "projectionDetail",
      query: "billing:query:invoice:detail",
      layout: { sections: [{ title: "s", fields: ["status"] }] },
      actions: [
        {
          ...viewAction,
          id: "view-customer",
          entity: "customer",
          entityId: "customerId",
          params: { pick: ["status"] },
        },
      ],
    };
    const { navigateCalls, searchParamsCalls } = renderScreen({
      screen: screenDefinition,
      data: { id: "invoice-42", customerId: "cust-7", status: "open" },
      primitives: detailTestPrimitives,
      entityId: "invoice-42",
    });

    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-action-view-customer"));
    });

    expect(navigateCalls).toEqual([{ entity: "customer", id: "cust-7" }]);
    expect(searchParamsCalls).toEqual([{ status: "open" }]);
  });
});
