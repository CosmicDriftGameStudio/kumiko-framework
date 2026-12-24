// One order record page for every projection-detail*.test.tsx file; a test only names what it changes.

import type {
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { isRecord } from "../../headless/is-record.ts";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  ExtensionSectionsProvider,
  type FeatureSchema,
  KumikoScreen,
  type NavApi,
  NavProvider,
  UserRolesProvider,
} from "../../index.ts";
import { PageHeaderSlotAvailableProvider } from "../../page-header-slot.ts";
import { createStubNav } from "../../testing.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import {
  createMockDispatcher,
  fireEvent,
  type MockDispatcherOptions,
  type MockQueryHandler,
  type MountScreenOptions,
  mountScreen,
  render,
  renderWithSidebar,
  screen,
  within,
} from "./test-utils.tsx";

type DetailScreen = ProjectionDetailScreenDefinition;
export type Sections = DetailScreen["layout"]["sections"];
export type Row = Readonly<Record<string, unknown>>;

export const ORDER_ID = "o-1";
export const ORDER_QUERY = "shop:query:order:detail";

export const order = {
  id: ORDER_ID,
  name: "Loft 4B",
  customer: "Jamie Rivera",
  customerId: "c-9",
  address: "12 Canal St",
  state: "active",
  total: 120,
  overdueDays: 3,
};

export const nameSection = { title: "Order", fields: ["name"] };
export const twoTabs: Sections = [
  { id: "overview", title: "Overview", fields: ["name"] },
  { id: "history", title: "History", fields: ["customer"] },
];

export const openCustomer = {
  kind: "navigate" as const,
  id: "open-customer",
  label: "orders.action.openCustomer",
  entity: "customer",
  entityId: "customerId",
};

export const PAYMENTS_QUERY = "shop:query:order:payments";
export const paymentsList = {
  kind: "relatedList" as const,
  title: "Payments",
  query: PAYMENTS_QUERY,
  columns: [{ field: "amount", label: "Amount" }],
};
export const paymentRows = [{ id: "pay-1", amount: "42" }];

/** `sections` alone stacks them, together with `tabs: true` each id is a tab. */
export type DetailOverrides = Partial<DetailScreen> & {
  readonly sections?: Sections;
  readonly tabs?: boolean;
};

export function detailScreen(overrides: DetailOverrides = {}): DetailScreen {
  const { sections = [nameSection], tabs = false, ...rest } = overrides;
  return {
    id: "order-detail",
    type: "projectionDetail",
    query: ORDER_QUERY,
    idParam: "id",
    layout: { ...(tabs && { mode: "tabs" }), sections },
    ...rest,
  };
}

type Answer = Row | readonly Row[] | null | ((payload: Row) => unknown);

export type DetailSetup = Omit<MountScreenOptions, "data" | "server"> & {
  /** Answer of the detail query; a function is asked again on every reload. */
  readonly record?: Answer;
  /** Answers of further queries by name; an array is a list page, a missing name an empty one. */
  readonly answers?: Readonly<Record<string, Answer>>;
  readonly server?: Omit<MockDispatcherOptions, "query">;
  readonly tab?: string;
  readonly screens?: readonly ScreenDefinition[];
  /** Providers and siblings around the screen, which mountScreen has no place for. */
  readonly frame?: (view: ReactNode, schema: FeatureSchema) => ReactNode;
  readonly into?: typeof render;
  /** Mounts this list instead; the detail page is one of the app's other screens. */
  readonly from?: ScreenDefinition;
};

/** Mounts the order page outside an app (`appFeatures: []`) and records queries and navigation. */
export function showDetail(overrides: DetailOverrides = {}, setup: DetailSetup = {}) {
  const {
    record = order,
    answers = {},
    server,
    tab,
    screens = [],
    frame,
    into = render,
    from,
    nav,
    feature,
    ...props
  } = setup;
  const definition = detailScreen(overrides);
  const queries: { type: string; payload: unknown }[] = [];
  const navigated: unknown[] = [];
  const searched: unknown[] = [];
  const query: MockQueryHandler = async (type, payload) => {
    queries.push({ type, payload });
    const answer = type === definition.query ? record : (answers[type] ?? []);
    const data =
      typeof answer === "function" ? await answer(isRecord(payload) ? payload : {}) : answer;
    return {
      isSuccess: true,
      data: Array.isArray(data) ? { rows: data, nextCursor: null } : data,
    };
  };
  const navApi: Partial<NavApi> = {
    navigate: (target) => navigated.push(target),
    setSearchParams: (updates) => searched.push(updates),
    searchParams: tab === undefined ? {} : { tab },
    ...nav,
  };
  const schema: FeatureSchema = {
    featureName: "shop",
    entities: {},
    ...feature,
    screens: [definition, ...screens, ...(from ? [from] : [])],
  };
  const mountedScreen = from ?? definition;
  const entityId = from ? undefined : ORDER_ID;
  const options = { appFeatures: [], entityId, ...props };
  if (frame === undefined) {
    const mounted = mountScreen(mountedScreen, {
      ...options,
      nav: navApi,
      server: { ...server, query },
      feature: { ...schema, screens: schema.screens.filter((item) => item !== mountedScreen) },
    });
    return { ...mounted, queries, navigated, searched };
  }
  const { appFeatures, roles, extensions = {}, ...screenProps } = options;
  const dispatcher = createMockDispatcher({ ...server, query });
  const tree = (current: typeof screenProps) => (
    <AppFeaturesProvider features={appFeatures}>
      <UserRolesProvider roles={roles}>
        <NavProvider value={createStubNav(navApi)}>
          <DispatcherProvider dispatcher={dispatcher}>
            <ExtensionSectionsProvider value={extensions}>
              {frame(
                <KumikoScreen
                  schema={schema}
                  qn={`shop:screen:${mountedScreen.id}`}
                  {...current}
                />,
                schema,
              )}
            </ExtensionSectionsProvider>
          </DispatcherProvider>
        </NavProvider>
      </UserRolesProvider>
    </AppFeaturesProvider>
  );
  const view = into(tree(screenProps));
  const update = (patch: Partial<typeof screenProps>) =>
    view.rerender(tree({ ...screenProps, ...patch }));
  return { ...view, update, dispatcher, queries, navigated, searched };
}

/** Like showDetail, and waits until the record is on the page. */
export async function mountDetail(overrides: DetailOverrides = {}, setup: DetailSetup = {}) {
  const mounted = showDetail(overrides, setup);
  await screen.findByTestId("render-edit-form");
  return mounted;
}

/** The page header takes title, actions and metrics out of the head card. */
export const withPageHeader = (view: ReactNode) => (
  <PageHeaderSlotAvailableProvider value={true}>{view}</PageHeaderSlotAvailableProvider>
);

/** Sidebar plus shell header, in which the screen-form column and PageHeader live. */
export const inShell: Pick<DetailSetup, "frame" | "into"> = {
  into: renderWithSidebar,
  frame: (view, schema) => (
    <PageHeaderSlotProvider>
      <ShellHeader schema={{ features: [schema] }} />
      {view}
    </PageHeaderSlotProvider>
  ),
};

function StatefulTabNav({ children }: { readonly children: ReactNode }): ReactNode {
  const [searchParams, setSearchParams] = useState<Readonly<Record<string, string>>>({});
  const nav = createStubNav({
    searchParams,
    setSearchParams: ({ tab }) => setSearchParams(tab == null ? {} : { tab }),
  });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

/** Navigation that really switches the tab, for clicks on the tab strip. */
export const withSwitchingTabs = (view: ReactNode) => <StatefulTabNav>{view}</StatefulTabNav>;

const partId = (name: string) => `kumiko-screen-projection-detail-${name}`;
export const part = (name: string) => screen.getByTestId(partId(name));
export const queryPart = (name: string) => screen.queryByTestId(partId(name));

export const actionButton = (id: string) => screen.getByTestId(`render-edit-action-${id}`);
export const queryAction = (id: string) => screen.queryByTestId(`render-edit-action-${id}`);

export const click = (element: Element) => userEvent.setup().click(element);

export function inputOf(field: string, scope: HTMLElement = document.body): HTMLInputElement {
  const input = within(scope).getByTestId(`field-${field}`).querySelector("input");
  if (input === null) throw new Error(`expected an <input> inside field-${field}`);
  return input;
}

export const typeInto = (field: string, value: string) =>
  fireEvent.change(inputOf(field), { target: { value } });

export const cardOf = (element: Element) => element.closest("[data-slot=card]");

export const isHiddenOnPhone = (element: Element) =>
  element.closest("[class*='max-sm:hidden']") !== null;

export const precedes = (earlier: Node, later: Node) =>
  (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
