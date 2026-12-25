import { afterEach } from "bun:test";
import type {
  DashboardPanelDefinition,
  DashboardScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { QueryResult } from "../../headless/index.ts";
import type { FeatureSchema, TranslationsByLocale } from "../../index.ts";
import { DashboardBodyProvider, NavProvider } from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { useBrowserNavApi } from "../app/nav.tsx";
import {
  type Answer,
  inShell,
  type MountScreenOptions,
  mountScreen,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
} from "./test-utils.tsx";

export type PanelOf<K extends DashboardPanelDefinition["kind"]> = Extract<
  DashboardPanelDefinition,
  { kind: K }
>;
type TextBlocks = NonNullable<PanelOf<"text">["blocks"]>;

// Panel `x` is titled `demo:x` and runs `demo:query:x`, which the answers name `x`.
const panelBase = (id: string) => ({ id, label: `demo:${id}`, query: `demo:query:${id}` });

export const stat = (id: string, extra: Partial<PanelOf<"stat">> = {}): PanelOf<"stat"> => ({
  kind: "stat",
  ...panelBase(id),
  valueField: "value",
  ...extra,
});
export const statGroup = (
  id: string,
  stats: PanelOf<"stat-group">["stats"],
  extra: Partial<PanelOf<"stat-group">> = {},
): PanelOf<"stat-group"> => ({ kind: "stat-group", id, stats, ...extra });
export const list = (
  id: string,
  columns: PanelOf<"list">["columns"],
  extra: Partial<PanelOf<"list">> = {},
): PanelOf<"list"> => ({ kind: "list", ...panelBase(id), columns, ...extra });
export const feed = (id: string, extra: Partial<PanelOf<"feed">> = {}): PanelOf<"feed"> => ({
  kind: "feed",
  ...panelBase(id),
  ...extra,
});
export const progressList = (
  id: string,
  extra: Partial<PanelOf<"progress-list">> = {},
): PanelOf<"progress-list"> => ({ kind: "progress-list", ...panelBase(id), ...extra });
export const chart = (
  kind: PanelOf<"chart">["chart"],
  extra: Partial<PanelOf<"chart">> = {},
): PanelOf<"chart"> => ({ kind: "chart", ...panelBase("main"), chart: kind, ...extra });
/** A string is one paragraph. */
export const text = (
  id: string,
  blocks: string | TextBlocks,
  extra: Partial<PanelOf<"text">> = {},
): PanelOf<"text"> => ({
  kind: "text",
  id,
  blocks: typeof blocks === "string" ? [{ kind: "paragraph", text: blocks }] : blocks,
  ...extra,
});

export const PHONE = 500;

export type DashboardSetup = Omit<MountScreenOptions, "data" | "answers" | "nav" | "feature"> & {
  /** The dashboard beside its panels: filter, record, layout. */
  readonly board?: Partial<DashboardScreenDefinition>;
  /** Search part of the URL at the start, for example `?region=eu`. */
  readonly at?: string;
  readonly width?: number;
  readonly texts?: TranslationsByLocale[string];
  /** Mounts below the app's page header. */
  readonly shell?: boolean;
  /** Further screens of the feature, which the app then knows. */
  readonly screens?: readonly ScreenDefinition[];
  readonly entities?: FeatureSchema["entities"];
};

function BrowserNav(props: {
  readonly children: ReactNode;
  readonly features: readonly FeatureSchema[] | undefined;
}): ReactNode {
  const { children, features } = props;
  const nav = useBrowserNavApi({ hasWorkspaces: false, ...(features && { features }) });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

/** Mounts dashboard `board` on the real URL; a query without an answer returns `{}`. */
export function showDashboard(
  panels: DashboardPanelDefinition | readonly DashboardPanelDefinition[],
  answers: Readonly<Record<string, Answer>> = {},
  setup: DashboardSetup = {},
) {
  const { board, at = "", width, texts, shell = false, screens, entities = {}, ...rest } = setup;
  const definition: DashboardScreenDefinition = {
    id: "board",
    type: "dashboard",
    panels: "kind" in panels ? [panels] : panels,
    ...board,
  };
  window.history.replaceState(null, "", `/${definition.id}${at}`);
  if (width !== undefined) setViewportWidth(width);
  const view = mountScreen(definition, {
    ...(screens === undefined && { appFeatures: [] }),
    ...(texts && { translations: { [rest.locale ?? "en"]: texts } }),
    ...rest,
    data: {},
    answers: Object.fromEntries(
      Object.entries(answers).map(([name, answer]) => [`demo:query:${name}`, answer]),
    ),
    feature: { featureName: "demo", entities, screens: screens ?? [] },
    into: shell ? inShell.into : undefined,
    frame: (screenNode, schema) => {
      const body = shell ? inShell.frame?.(screenNode, schema) : screenNode;
      return (
        <BrowserNav features={rest.appFeatures ?? (screens && [schema])}>
          <DashboardBodyProvider value={WebDashboardBody}>
            {rest.frame === undefined ? body : rest.frame(body, schema)}
          </DashboardBodyProvider>
        </BrowserNav>
      );
    },
  });
  /** Payloads of one query, in the order they were asked. */
  const asked = (name: string) =>
    view.queries.filter((q) => q.type === `demo:query:${name}`).map((q) => q.payload);
  return { ...view, asked };
}

/** Call once per file: URL and viewport width are the browser's, not the test's. */
export function resetBrowserAfterEach(): void {
  restoreViewportWidthAfterEach();
  afterEach(() => window.history.replaceState(null, "", "/"));
}

export const never: Answer = () => new Promise<never>(() => {});
export const failure: QueryResult = {
  isSuccess: false,
  error: { code: "internal", httpStatus: 500, message: "kaputt", i18nKey: "errors.internal" },
};
export function failsOnce(data: unknown): Answer {
  let calls = 0;
  return () => {
    calls += 1;
    return calls === 1 ? failure : data;
  };
}

export const panel = (id: string) => screen.getByTestId(`dashboard-panel-${id}`);
export const findPanel = (id: string) => screen.findByTestId(`dashboard-panel-${id}`);
export const noPanel = (id: string) => screen.queryByTestId(`dashboard-panel-${id}`) === null;
export const pressed = (element: HTMLElement) => element.getAttribute("aria-pressed");
export const button = (name: string) => screen.getByRole("button", { name });

export const DAY = 86_400_000;
export const day1 = Date.UTC(2026, 0, 1);
export const day2 = day1 + DAY;
export const day3 = day2 + DAY;
export const windowEndMs = day3 + 12 * 3_600_000;

export const dayPoints = (values: readonly number[]) =>
  values.map((value, i) => ({ atMs: day1 + i * DAY, value }));
