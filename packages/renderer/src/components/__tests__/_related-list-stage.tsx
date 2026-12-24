// A mounted RelatedListSection for the related-list*.test.tsx files. The table is a recording stub:
// tests read the props it got and call its callbacks, the real table is tested in web/.

import { act, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { AppFeaturesProvider } from "../../app/app-features-context.tsx";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { NavProvider, type NavTarget } from "../../app/nav.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { UserRolesProvider } from "../../context/user-roles-context.tsx";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type CorePrimitives, type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import {
  createMockDispatcher,
  createStubNav,
  createStubPrimitives,
  type MockWriteHandler,
} from "../../testing.ts";
import { RelatedListSection, type RelatedListSectionProps } from "../related-list-section.tsx";

export type Rows = readonly Record<string, unknown>[];
export type SectionOverrides = Partial<EditRelatedListSectionViewModel>;
export type Call = { readonly type: string; readonly payload: Record<string, unknown> };

export const LIST_QUERY = "orders:query:items:list";

export type RelatedListSetup = {
  readonly rows?: Rows;
  /** Extra keys of the list answer; `nextCursor: null` is the default. */
  readonly envelope?: object;
  /** Answers instead of `rows`; undefined falls back to them. */
  readonly answer?: (call: Call) => unknown;
  readonly write?: MockWriteHandler;
  readonly features?: readonly FeatureSchema[];
  readonly props?: Partial<RelatedListSectionProps>;
  readonly frame?: (view: ReactNode) => ReactNode;
};

const framePrimitives: Partial<CorePrimitives> = {
  Banner: ({ testId, children }) => <div data-testid={testId}>{children}</div>,
  Button: ({ testId, icon, onClick, children }) => (
    <button type="button" data-testid={testId} data-icon={icon} onClick={() => void onClick?.()}>
      {children}
    </button>
  ),
  Card: ({ testId, options, slots, children }) => (
    <div data-testid={testId} data-padded={String(options?.padded)}>
      {slots?.headerActions}
      {children}
    </div>
  ),
  Field: ({ children }) => children,
  FillContainer: ({ testId, grow, children }) => (
    <div data-testid={testId} data-grow={grow === true}>
      {children}
    </div>
  ),
  Grid: ({ children }) => children,
  GridCell: ({ children }) => children,
  Input: (props) =>
    props.kind === "text" ? (
      <input
        data-testid={props.id}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    ) : null,
  Section: ({ testId, children }) => <section data-testid={testId}>{children}</section>,
  Text: ({ testId, children }) => <span data-testid={testId}>{children}</span>,
};

const recordingTable =
  (seen: DataTableProps[]): ComponentType<DataTableProps> =>
  (props) => {
    seen.push(props);
    return (
      <>
        {props.toolbarStart}
        {props.toolbarEnd}
        {props.rows.length === 0 && props.emptyState}
        <table />
      </>
    );
  };

/** Lets answered queries and writes reach the screen. */
export const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/** Mounts the list of items of the record `order-1` and waits for its first rows. */
export async function showRelatedList(
  overrides: SectionOverrides = {},
  setup: RelatedListSetup = {},
) {
  const { rows = [{ id: "r1", name: "Alice" }], envelope = { nextCursor: null } } = setup;
  const queries: Call[] = [];
  const writes: Call[] = [];
  const navigations: NavTarget[] = [];
  const searchParams: Record<string, string | null>[] = [];
  const tables: DataTableProps[] = [];

  const dispatcher = createMockDispatcher({
    query: (type, payload) => {
      const call = { type, payload: { ...Object(payload) } };
      queries.push(call);
      return { isSuccess: true, data: setup.answer?.(call) ?? { rows, ...envelope } };
    },
    write: (type, payload) => {
      writes.push({ type, payload: { ...Object(payload) } });
      return setup.write?.(type, payload) ?? { isSuccess: true, data: null };
    },
  });
  const nav = createStubNav({
    navigate: (target) => navigations.push(target),
    hrefFor: () => "#",
    setSearchParams: (params) => searchParams.push(params),
  });
  const primitives = createStubPrimitives({
    ...framePrimitives,
    DataTable: recordingTable(tables),
  });

  const { frame = (view: ReactNode) => view } = setup;
  const view = render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <AppFeaturesProvider features={setup.features ?? []}>
          <UserRolesProvider roles={[]}>
            <PrimitivesProvider value={primitives}>
              <NavProvider value={nav}>
                {frame(
                  <RelatedListSection
                    section={{
                      kind: "relatedList",
                      title: "History",
                      query: LIST_QUERY,
                      columns: [{ field: "name" }],
                      ...overrides,
                    }}
                    parentId="order-1"
                    record={{ id: "order-1" }}
                    featureName="orders"
                    {...setup.props}
                  />,
                )}
              </NavProvider>
            </PrimitivesProvider>
          </UserRolesProvider>
        </AppFeaturesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  await settle();

  /** The props the table was last drawn with. */
  const table = (): DataTableProps => {
    const last = tables.at(-1);
    if (last === undefined) throw new Error("no table was drawn");
    return last;
  };
  const row = (id: string) => {
    const found = table().rows.find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error(`no row ${id}`);
    return found;
  };
  /** The row actions the table offers on this row. */
  const actionsOn = (id: string) =>
    (table().rowActions ?? []).filter((action) => action.isVisible?.(row(id)) ?? true);

  return {
    ...view,
    queries,
    writes,
    navigations,
    searchParams,
    tables,
    table,
    row,
    actionsOn,
    listCalls: () => queries.filter((call) => call.type === LIST_QUERY),
    rowIds: () => table().rows.map((shown) => shown.id),
    runAction: async (id: string, rowId: string) => {
      const action = actionsOn(rowId).find((candidate) => candidate.id === id);
      if (action === undefined) throw new Error(`row ${rowId} offers no ${id}`);
      await act(async () => {
        await action.onTrigger(row(rowId));
      });
      await settle();
    },
    /** Changes sort, filter or cell through a callback of the table. */
    change: async (use: (props: DataTableProps) => void) => {
      await act(async () => use(table()));
      await settle();
    },
  };
}

export const textOf = (testId: string) => screen.queryByTestId(testId)?.textContent;

/** Clicks a toolbar button by its action id. */
export async function clickToolbar(id: string): Promise<void> {
  await act(async () => screen.getByTestId(`render-list-toolbar-action-${id}`).click());
  await settle();
}
