import { expect } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { ExtensionSectionFallbackContext } from "../../app/extension-sections.tsx";
import { PageVisibilityProvider } from "../../context/page-visibility-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { createMockDispatcher, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import type { HomeStatusProps } from "../dashboard-status-card.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import {
  type NativeProviders,
  renderNative,
  SERVER_ERROR,
  switchableVisibility,
} from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { HomeStatusContext } = await import("../dashboard-status-card.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider, WebOnlySection } = await import("../placeholders.tsx");
const { ScreenRefreshContext, useScreenRefresh } = await import("../screen-refresh.tsx");

export const NARROW = 400;
export const WIDE = 1024;

export type Panel = DashboardScreenDefinition["panels"][number];
export type ListPanel = Extract<Panel, { kind: "list" }>;
type TextBlocks = NonNullable<Extract<Panel, { kind: "text" }>["blocks"]>;

/** Every panel asks `ops:query:<its id>`. */
export const statOf = (id: string, label: string) =>
  ({ kind: "stat", id, label, query: `ops:query:${id}`, valueField: "count" }) as const;
export const listPanel = (id: string, columns: ListPanel["columns"]): ListPanel => ({
  kind: "list",
  id,
  label: id,
  query: `ops:query:${id}`,
  columns,
});
export const textPanel = (id: string, ...blocks: TextBlocks) =>
  ({ kind: "text", id, label: id, blocks }) as const;
export const paragraph = (text: string) => ({ kind: "paragraph", text }) as const;

/** Answers by query id; a promise holds its answer back, a query without one fails. */
type Answers = Readonly<Record<string, unknown>>;

function answering(answers: Answers): Dispatcher {
  return createMockDispatcher({
    query: async (query: string) => {
      const id = query.replace("ops:query:", "");
      if (!(id in answers)) return { isSuccess: false, error: SERVER_ERROR };
      return { isSuccess: true, data: await answers[id] };
    },
  });
}

export type Pull = { current?: () => void };

/** The list of the start page, which owns the pull and the return from the background. */
export function RefreshHost({
  pull,
  children,
}: {
  readonly pull: Pull;
  readonly children: ReactNode;
}) {
  const refresh = useScreenRefresh(true);
  pull.current = () => refresh.pullToRefresh.props.onRefresh?.();
  return <ScreenRefreshContext value={refresh.registry}>{children}</ScreenRefreshContext>;
}

type DashboardSetup = {
  readonly answers?: Answers;
  /** The start page instead of a dashboard reached from the menu. */
  readonly asHome?: true;
  /** The start page inside the list that owns pull and background return. */
  readonly embedded?: true;
  readonly definition?: Partial<DashboardScreenDefinition>;
  readonly appStatus?: ComponentType<HomeStatusProps>;
  readonly translate?: (key: string) => string;
  readonly providers?: NativeProviders;
};

export function openDashboard(panels: readonly Panel[], setup: DashboardSetup = {}) {
  const { asHome, embedded, appStatus, translate = (key: string) => key } = setup;
  const navigations: unknown[][] = [];
  const gaps = createGapCollector();
  const visibility = switchableVisibility();
  const pull: Pull = {};
  const drawPage = () => {
    let page = (
      <GapCollectorProvider collector={gaps}>
        <ExtensionSectionFallbackContext value={WebOnlySection}>
          <NativeDashboardBody
            featureName="ops"
            screen={{ id: "overview", type: "dashboard", panels, ...setup.definition }}
            translate={translate}
            asHome={asHome === true || embedded === true}
            embedded={embedded === true}
          />
        </ExtensionSectionFallbackContext>
      </GapCollectorProvider>
    );
    if (appStatus) page = <HomeStatusContext value={appStatus}>{page}</HomeStatusContext>;
    if (!embedded) return page;
    return (
      <PageVisibilityProvider value={visibility}>
        <RefreshHost pull={pull}>{page}</RefreshHost>
      </PageVisibilityProvider>
    );
  };
  const view = renderNative(drawPage(), {
    nav: { navigate: (...call) => void navigations.push(call) },
    dispatcher: answering(setup.answers ?? {}),
    header: { setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} },
    translations: {},
    ...setup.providers,
  });
  return {
    gaps,
    visibility,
    /** Every navigation as target and options. */
    navigations,
    openedScreens: () => navigations.map(([target]) => target),
    pull: () => act(() => pull.current?.()),
    redraw: () => view.update(drawPage()),
    reopen: () => {
      view.update(null);
      view.update(drawPage());
    },
  };
}

export const found = (testId: string) => waitFor(() => screen.getByTestId(testId));
export const textOf = (testId: string) => screen.getByTestId(testId).textContent;
export const absent = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
export const shows = (testId: string, part: string) =>
  waitFor(() => expect(textOf(testId)).toContain(part));
