// One order record page for every projection-detail*.test.tsx file; a test only names what it changes.

import type {
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import { NavProvider } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import {
  type Answer,
  type MockDispatcherOptions,
  type MountScreenOptions,
  mountScreen,
  screen,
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

export type DetailSetup = Omit<MountScreenOptions, "data" | "server"> & {
  /** Answer of the detail query; a function is asked again on every reload. */
  readonly record?: Answer;
  readonly server?: Omit<MockDispatcherOptions, "query">;
  readonly tab?: string;
  readonly screens?: readonly ScreenDefinition[];
  /** Mounts this list instead; the detail page is one of the app's other screens. */
  readonly from?: ScreenDefinition;
};

/** Mounts the order page outside an app (`appFeatures: []`) and records queries and navigation. */
export function showDetail(overrides: DetailOverrides = {}, setup: DetailSetup = {}) {
  const { record = order, answers, tab, screens = [], from, nav, feature, ...options } = setup;
  const definition = detailScreen(overrides);
  return mountScreen(from ?? definition, {
    appFeatures: [],
    entityId: from ? undefined : ORDER_ID,
    ...options,
    answers: { ...answers, [definition.query]: record },
    nav: { searchParams: tab === undefined ? {} : { tab }, ...nav },
    feature: {
      featureName: "shop",
      ...feature,
      screens: from ? [definition, ...screens] : screens,
    },
  });
}

/** Like showDetail, and waits until the record is on the page. */
export async function mountDetail(overrides: DetailOverrides = {}, setup: DetailSetup = {}) {
  const mounted = showDetail(overrides, setup);
  await screen.findByTestId("render-edit-form");
  return mounted;
}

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
