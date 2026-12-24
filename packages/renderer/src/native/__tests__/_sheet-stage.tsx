// The system sheets over a fake navigator, shared by the tests of the sheets and of the pages under them.

import { afterAll, afterEach, beforeAll, mock } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  useSyncExternalStore,
} from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";

// A stand-in navigator: the real one needs native modules. It keeps the routes it was reset to.
export type FakeRoute = { readonly key: string; readonly name: string; readonly params?: unknown };
type ResetState = { readonly routes: readonly { name: string; key?: string; params?: unknown }[] };
type HeaderOptions = {
  readonly unstable_headerRightItems?: () => readonly {
    readonly label: string;
    readonly disabled?: boolean;
  }[];
  readonly headerShadowVisible?: boolean;
  readonly gestureEnabled?: boolean;
  readonly unstable_headerLeftItems?: () => readonly FakeHeaderItem[];
};
type FakeMenuAction = {
  readonly type: "action";
  readonly destructive?: boolean;
  readonly onPress: () => void;
};
type FakeHeaderItem =
  | { readonly type: "button"; readonly onPress: () => void }
  | { readonly type: "menu"; readonly menu: { readonly items: readonly FakeMenuAction[] } };
export const fake = {
  routes: [] as readonly FakeRoute[],
  dispatches: [] as (readonly FakeRoute[])[],
  headerOptions: [] as readonly HeaderOptions[],
  recordOptions(options: HeaderOptions): void {
    fake.headerOptions = [...fake.headerOptions, options];
  },
  listeners: new Set<() => void>(),
  onStateChange: undefined as undefined | (() => void),
  setRoutes(routes: readonly FakeRoute[]): void {
    fake.routes = routes;
    for (const listener of fake.listeners) listener();
    fake.onStateChange?.();
  },
  clear(): void {
    fake.routes = [];
    fake.dispatches = [];
    fake.headerOptions = [];
    fake.onStateChange = undefined;
  },
};
const fakeRef = {
  dispatch: (state: ResetState) => {
    const routes = state.routes.map((route) => ({ ...route, key: route.key ?? route.name }));
    fake.dispatches.push(routes);
    fake.setRoutes(routes);
  },
  getRootState: () => ({ routes: fake.routes }),
};

function Passthrough({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}
function FakeContainer({
  children,
  onReady,
  onStateChange,
}: {
  readonly children: ReactNode;
  readonly onReady: () => void;
  readonly onStateChange: () => void;
}): ReactNode {
  fake.onStateChange = onStateChange;
  return (
    <div ref={() => onReady()} data-testid="container">
      {children}
    </div>
  );
}
type RouteProps = {
  readonly route: FakeRoute & { readonly params: { readonly sheetId: string } };
  readonly navigation: { setOptions: (options: HeaderOptions) => void };
};
function FakeScreen({
  name,
  component: Component,
}: {
  readonly name: string;
  readonly component: ComponentType<RouteProps>;
}): ReactNode {
  const routes = useSyncExternalStore(
    (listener) => {
      fake.listeners.add(listener);
      return () => fake.listeners.delete(listener);
    },
    () => fake.routes,
  );
  if (name !== "sheet") return null;
  return routes
    .filter((route) => route.name === "sheet")
    .map((route) => (
      <Component
        key={route.key}
        route={{ ...route, params: { sheetId: route.key } }}
        navigation={{
          setOptions: (options) => fake.recordOptions(options),
        }}
      />
    ));
}
// mock.module is process-wide and outlives a test file: the container fakes answer only while the tests
// of a file on this stage run, any other test file in the process gets the real navigation module.
await import("../test-setup/react-native-web-alias.ts");
// A copy: the module namespace itself switches to the mock once mock.module runs.
const realNavigation = { ...(await import("@react-navigation/native")) };
let fakeActive = false;
/** Call once per test file: the fake navigator answers while its tests run. */
export function onSheetStage(): void {
  beforeAll(() => {
    fakeActive = true;
    activateNativeStack({ Navigator: Passthrough, Screen: FakeScreen });
  });
  afterAll(() => {
    fakeActive = false;
    deactivateNativeStack();
  });
  afterEach(async () => {
    cleanup();
    // Unmounting hides the sheets; their step reaches the navigation one tick later.
    await Promise.resolve();
    fake.clear();
  });
}
function Container(props: ComponentProps<typeof FakeContainer>): ReactNode {
  const Real = realNavigation.NavigationContainer as ComponentType<
    ComponentProps<typeof FakeContainer>
  >;
  return fakeActive ? <FakeContainer {...props} /> : <Real {...props} />;
}
function IndependentTree({ children }: { readonly children: ReactNode }): ReactNode {
  const Real = realNavigation.NavigationIndependentTree;
  return fakeActive ? children : <Real>{children}</Real>;
}
mock.module("@react-navigation/native", () => ({
  ...realNavigation,
  CommonActions: {
    ...realNavigation.CommonActions,
    reset: (state: ResetState) =>
      fakeActive ? state : realNavigation.CommonActions.reset(state as never),
  },
  NavigationContainer: Container,
  NavigationIndependentTree: IndependentTree,
  useNavigationContainerRef: () => {
    const real = realNavigation.useNavigationContainerRef();
    return fakeActive ? fakeRef : real;
  },
}));
mockNativeStack();
const { SheetStackHost, SystemHeaderSheet } = await import("../system-sheet.tsx");
const { SheetChromeContext } = await import("../sheet-chrome-context.ts");

export const noop = (): void => {};
export const settle = (): Promise<void> => act(async () => {});
export const routeNames = (routes: readonly FakeRoute[]): readonly string[] =>
  routes.map((route) => route.name);

export function sharedStack(children: ReactNode): ReactElement {
  return (
    <SheetChromeContext value={SystemHeaderSheet}>
      <SheetStackHost>{children}</SheetStackHost>
    </SheetChromeContext>
  );
}

export async function showInStack(children: ReactNode) {
  const view = render(sharedStack(children));
  await settle();
  return { rerender: (next: ReactNode) => view.rerender(sharedStack(next)) };
}

type SheetProps = Partial<ComponentProps<typeof SystemHeaderSheet>>;

export function headerSheet({ children = <span />, ...props }: SheetProps = {}): ReactElement {
  return (
    <SystemHeaderSheet visible title="T" onClose={noop} {...props}>
      {children}
    </SystemHeaderSheet>
  );
}

export const tap = (role: string, name: string) =>
  userEvent.setup().click(screen.getByRole(role, { name }));

/** setOptions merges, so the newest options that carry `key` are what the bar shows. */
export function latestOption<Key extends keyof HeaderOptions>(key: Key): HeaderOptions[Key] {
  return fake.headerOptions.findLast((options) => options[key] !== undefined)?.[key];
}
export const rightItems = () => latestOption("unstable_headerRightItems")?.() ?? [];
export const crossItem = () => latestOption("unstable_headerLeftItems")?.()[0];
