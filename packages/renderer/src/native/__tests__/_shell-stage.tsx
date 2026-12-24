// The app shell on a routed stack; a test names the window, the menu or the bindings it changes.
import { afterAll, afterEach, beforeAll } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { act } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import type { AppSchema, FeatureSchema } from "../../app/feature-schema.ts";
import { CustomScreensProvider, DashboardBodyProvider, UserRolesProvider } from "../../index.ts";
import { createMockDispatcher } from "../../web/__tests__/test-utils.tsx";
import type { NativeFileServer } from "../file-server.ts";
import type { NativeSystemControls } from "../system-controls.ts";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";
import {
  forgetRoutedNavigation,
  observeRoutedTopOptions,
  RoutedNavigator,
  routedNavigation,
} from "../test-setup/routed-navigator-fake.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { renderNative, restoreWindowSizeAfterEach, setWindowSize } from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });
mockNativeStack();

const { StackActions } = await import("@react-navigation/native");
const { NativeShell } = await import("../native-shell.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { NativeFileServerContext } = await import("../file-server.ts");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");

export const NARROW = 400;
export const WIDE = 1024;

let topOptions: NativeStackNavigationOptions = {};
export const topPageOptions = (): NativeStackNavigationOptions => topOptions;

function NoScreen(): ReactNode {
  return null;
}

/** Call once per file: the stack answers only there, and every test leaves the real window. */
export function onRoutedStack(): void {
  beforeAll(() => {
    observeRoutedTopOptions((options) => {
      topOptions = options;
    });
    activateNativeStack({ Navigator: RoutedNavigator, Screen: NoScreen });
  });
  afterAll(() => {
    observeRoutedTopOptions(undefined);
    deactivateNativeStack();
  });
  afterEach(() => {
    forgetRoutedNavigation();
    topOptions = {};
  });
  restoreWindowSizeAfterEach();
}

export const listScreen = (id: string, query = id): ProjectionListScreenDefinition => ({
  id,
  type: "projectionList",
  query: `ops:query:${query}`,
  columns: ["title"],
});

export const opsFeature: FeatureSchema = {
  featureName: "ops",
  entities: {},
  screens: [listScreen("tickets"), listScreen("notes"), listScreen("archive", "notes")],
  navs: [
    { id: "tickets", label: "Tickets", screen: "tickets", order: 1 },
    { id: "notes", label: "Notes", screen: "notes", order: 3 },
  ],
};

const opsDispatcher = createMockDispatcher({
  query: async (name: string) => {
    if (name === "ops:query:failed") return { isSuccess: true, data: { count: 2 } };
    const title = name === "ops:query:tickets" ? "Ticket one" : "Note one";
    return { isSuccess: true, data: { rows: [{ id: "r1", title }], nextCursor: null, total: 1 } };
  },
});

export type ShellOptions = Partial<Omit<ComponentProps<typeof NativeShell>, "app" | "user">> & {
  readonly width?: number;
  readonly feature?: FeatureSchema;
  readonly workspaces?: NonNullable<AppSchema["workspaces"]>;
  readonly roles?: readonly string[];
  readonly controls?: NativeSystemControls;
  readonly customScreens?: Readonly<Record<string, () => ReactNode>>;
  readonly fileServer?: NativeFileServer;
};

export function openShell({
  width = WIDE,
  feature = opsFeature,
  workspaces,
  roles = ["admin"],
  controls = {},
  customScreens = {},
  fileServer,
  ...shellProps
}: ShellOptions = {}) {
  setWindowSize(width);
  const app = workspaces ? { features: [feature], workspaces } : { features: [feature] };
  const user = { id: "u-1", roles, displayName: "Ada Lovelace", email: "ada@example.test" };
  return renderNative(
    <UserRolesProvider roles={["admin"]}>
      <GapBoardContext value={createGapBoard()}>
        <NativeFileServerContext value={fileServer}>
          <CustomScreensProvider value={customScreens}>
            <DashboardBodyProvider value={NativeDashboardBody}>
              <NativeShell
                app={app}
                user={user}
                showGaps={false}
                appName="Ops"
                onSignOut={() => {}}
                {...shellProps}
              />
            </DashboardBodyProvider>
          </CustomScreensProvider>
        </NativeFileServerContext>
      </GapBoardContext>
    </UserRolesProvider>,
    { nativePrimitives: true, appFeatures: [feature], dispatcher: opsDispatcher, controls },
  );
}

export type PushedPage = {
  readonly screenId: string;
  readonly entityId?: string;
  readonly searchParams?: Readonly<Record<string, string>>;
};

export function pushPage(page: PushedPage): void {
  act(() => {
    routedNavigation().dispatch(StackActions.push("screen", page));
  });
}

let foldSidebar: ((visible: boolean) => void) | undefined;

/** The system folds its sidebar away or shows it again. */
export function setSystemSidebarVisible(visible: boolean): void {
  act(() => foldSidebar?.(visible));
}

/** Stands in for the system's split view and keeps its way to report a folded sidebar. */
export function StandInSplit({
  sidebar,
  detail,
  onSidebarVisibleChange,
}: {
  readonly sidebar: ReactNode;
  readonly detail: ReactNode;
  readonly onSidebarVisibleChange?: ((visible: boolean) => void) | undefined;
}): ReactNode {
  foldSidebar = onSidebarVisibleChange;
  return (
    <div>
      <div data-testid="split-sidebar">{sidebar}</div>
      <div data-testid="split-detail">{detail}</div>
    </div>
  );
}
