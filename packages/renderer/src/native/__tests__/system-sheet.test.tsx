import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";

// A stand-in navigator: the real one needs native modules. It keeps the routes it was reset to.
type FakeRoute = { readonly key: string; readonly name: string; readonly params?: unknown };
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
const fake = {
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
// mock.module is process-wide and outlives this file: the container fakes answer only while this file's tests
// run, any other test file in the process gets the real navigation module.
await import("../test-setup/react-native-web-alias.ts");
// A copy: the module namespace itself switches to the mock once mock.module runs.
const realNavigation = { ...(await import("@react-navigation/native")) };
let fakeActive = false;
beforeAll(() => {
  fakeActive = true;
  activateNativeStack({ Navigator: Passthrough, Screen: FakeScreen });
});
afterAll(() => {
  fakeActive = false;
  deactivateNativeStack();
});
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

await import("../test-setup/react-native-web-alias.ts");
const { NativeFormSheet, SheetStackHost, SystemHeaderSheet, sheetPresentationOf } = await import(
  "../system-sheet.tsx"
);
const { stackEntryOptions } = await import("../sheet-header.tsx");
const { useSheetStack } = await import("../system-sheet.tsx");
const { RowDetailScreen } = await import("../row-detail-screen.tsx");
const { createRowDetailStore } = await import("../row-detail-store.ts");
const { SheetChromeContext } = await import("../sheet-chrome-context.ts");
const { ChoiceList } = await import("../choice-list.tsx");
const { SheetHeaderContext } = await import("../sheet-header-context.ts");
const { FormSubmitContext } = await import("../form-submit-context.ts");
const { NativeForm } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { ActionSheetPresenterContext } = await import("../row-action-sheet.ts");
const { Platform } = await import("react-native");
const { onPlatform } = await import("./native-test-utils.tsx");

afterEach(async () => {
  cleanup();
  // Unmounting hides the sheets; their step reaches the navigation one tick later.
  await Promise.resolve();
  fake.clear();
});

const noop = (): void => {};
const settle = (): Promise<void> => act(async () => {});
const routeNames = (routes: readonly FakeRoute[]): readonly string[] =>
  routes.map((route) => route.name);

function sharedStack(children: ReactNode): ReactElement {
  return (
    <SheetChromeContext value={SystemHeaderSheet}>
      <SheetStackHost>{children}</SheetStackHost>
    </SheetChromeContext>
  );
}

async function showInStack(children: ReactNode) {
  const view = render(sharedStack(children));
  await settle();
  return { rerender: (next: ReactNode) => view.rerender(sharedStack(next)) };
}

type SheetProps = Partial<ComponentProps<typeof SystemHeaderSheet>>;

function headerSheet({ children = <span />, ...props }: SheetProps = {}): ReactElement {
  return (
    <SystemHeaderSheet visible title="T" onClose={noop} {...props}>
      {children}
    </SystemHeaderSheet>
  );
}

const tap = (role: string, name: string) =>
  userEvent.setup().click(screen.getByRole(role, { name }));

/** setOptions merges, so the newest options that carry `key` are what the bar shows. */
function latestOption<Key extends keyof HeaderOptions>(key: Key): HeaderOptions[Key] {
  return fake.headerOptions.findLast((options) => options[key] !== undefined)?.[key];
}
const rightItems = () => latestOption("unstable_headerRightItems")?.() ?? [];
const crossItem = () => latestOption("unstable_headerLeftItems")?.()[0];

function Flow({ windowFirst = false }: { readonly windowFirst?: boolean }): ReactNode {
  const [step, setStep] = useState<"picker" | "window">("picker");
  const picker = (
    <SystemHeaderSheet visible={step === "picker"} title="Picker" onClose={noop}>
      <button type="button" onClick={() => setStep("window")}>
        New
      </button>
    </SystemHeaderSheet>
  );
  const window = (
    <SystemHeaderSheet visible={step === "window"} title="Window" onClose={noop}>
      <span data-testid="window" />
    </SystemHeaderSheet>
  );
  return windowFirst ? (
    <>
      {window}
      {picker}
    </>
  ) : (
    <>
      {picker}
      {window}
    </>
  );
}

function Outer(): ReactNode {
  const [inner, setInner] = useState(false);
  return (
    <SystemHeaderSheet visible title="Window" onClose={noop}>
      <button type="button" onClick={() => setInner(true)}>
        Pick
      </button>
      <SystemHeaderSheet visible={inner} title="Picker" onClose={noop} dismiss="back">
        <span data-testid="picker" />
      </SystemHeaderSheet>
    </SystemHeaderSheet>
  );
}

describe("sheetPresentationOf", () => {
  test("a picker opened from inside a sheet takes the sheet's place, a task of its own rises as a sheet", () => {
    expect(sheetPresentationOf(true, "back").presentation).toBe("containedModal");
    expect(sheetPresentationOf(true, "close").presentation).toBe("modal");
    expect(sheetPresentationOf(false, "back").presentation).toBe("modal");
  });

  test("on an iPad a task rises as a sheet in the middle instead of filling the screen", () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    Object.defineProperty(Platform, "isPad", { value: true, configurable: true });
    try {
      expect(sheetPresentationOf(false, "close")).toEqual({ presentation: "formSheet" });
      const page = { title: "T", asSheet: true, cancelLabel: "Cancel", onCancel: () => {} };
      expect(stackEntryOptions(page).presentation).toBe("formSheet");
      expect(sheetPresentationOf(true, "back").presentation).toBe("containedModal");
    } finally {
      Object.defineProperty(Platform, "OS", { value: os, configurable: true });
      Object.defineProperty(Platform, "isPad", { value: undefined, configurable: true });
    }
  });

  test("a compact sheet is a half-height form sheet with a grabber, a pushed picker stays a page", () => {
    expect(sheetPresentationOf(false, "close", true)).toEqual({
      presentation: "formSheet",
      sheetAllowedDetents: [0.5],
      sheetGrabberVisible: true,
    });
    expect(sheetPresentationOf(true, "back", true).presentation).toBe("containedModal");
    expect(sheetPresentationOf(false, "close").sheetAllowedDetents).toBeUndefined();
  });
});

describe("SystemHeaderSheet", () => {
  test("the bar of a sheet draws no rule under itself", async () => {
    await showInStack(headerSheet());
    expect(fake.headerOptions.some((options) => options.headerShadowVisible === false)).toBe(true);
  });

  test("shows nothing while closed and its content once visible", async () => {
    const content = <span data-testid="content" />;
    const { rerender } = await showInStack(headerSheet({ visible: false, children: content }));
    expect(screen.queryByTestId("content")).toBeNull();
    expect(fake.dispatches).toHaveLength(0);
    rerender(headerSheet({ children: content }));
    await settle();
    screen.getByTestId("content");
  });

  test("a pull-down by the user reports onClose; closing by the caller does not", async () => {
    const onClose = mock(() => {});
    const sheet = (visible: boolean) =>
      headerSheet({ visible, onClose, children: <span data-testid="content" /> });
    const { rerender } = await showInStack(sheet(true));
    act(() => fake.setRoutes([{ key: "anchor", name: "anchor" }]));
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(sheet(false));
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("content")).toBeNull();
  });

  test("a row in the sheet takes a tap", async () => {
    const onPick = mock((_value: string) => {});
    const choices = (
      <ChoiceList
        options={[{ value: "a", label: "Anna" }]}
        isSelected={() => false}
        onPick={(o) => onPick(o.value)}
      />
    );
    await showInStack(headerSheet({ title: "Person", children: choices }));
    await tap("option", "Anna");
    expect(onPick).toHaveBeenCalledWith("a");
  });

  test("the content still reaches the form submit of the screen that opened the sheet", async () => {
    const submit = mock(() => {});
    await showInStack(
      <FormSubmitContext value={submit}>
        {headerSheet({ title: "Neu", children: <ReturnKey /> })}
      </FormSubmitContext>,
    );
    await tap("button", "Return");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  test.each<[string, boolean]>([
    ["closing the picker and opening a window from one handler is one step", false],
    ["the order of the sheets in the tree does not change the step", true],
  ])("%s", async (_name, windowFirst) => {
    await showInStack(<Flow windowFirst={windowFirst} />);
    expect(fake.dispatches.map(routeNames)).toEqual([["anchor", "sheet"]]);
    await tap("button", "New");
    await settle();
    expect(fake.dispatches.map(routeNames)).toEqual([
      ["anchor", "sheet"],
      ["anchor", "sheet"],
    ]);
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
    screen.getByTestId("window");
  });

  test("a sheet opened inside another one rises over it in the same stack", async () => {
    await showInStack(<Outer />);
    await tap("button", "Pick");
    await settle();
    expect(fake.dispatches.map(routeNames)).toEqual([
      ["anchor", "sheet"],
      ["anchor", "sheet", "sheet"],
    ]);
    screen.getByTestId("picker");
  });

  test("rendering the caller again changes nothing in the navigation", async () => {
    const sheet = (title: string) =>
      headerSheet({ title, children: <span data-testid="content">{title}</span> });
    const { rerender } = await showInStack(sheet("One"));
    rerender(sheet("Two"));
    await settle();
    expect(fake.dispatches).toHaveLength(1);
    expect(screen.getByTestId("content").textContent).toBe("Two");
  });
});

function ReturnKey(): ReactNode {
  const submitForm = useContext(FormSubmitContext);
  return (
    <button type="button" onClick={() => submitForm?.()}>
      Return
    </button>
  );
}

function OwnMainButton(): ReactNode {
  const header = useContext(SheetHeaderContext);
  useEffect(() => {
    header?.set({ label: "Save", disabled: false, loading: false, onPress: noop });
  }, [header]);
  return null;
}

describe("SystemHeaderSheet header buttons", () => {
  test("the sheet's own buttons and the plus of addAction are both in the bar", async () => {
    const addAction = { label: "New", onPress: noop };
    await showInStack(headerSheet({ title: "Person", addAction, children: <OwnMainButton /> }));
    expect(rightItems().map((item) => item.label)).toEqual(["Save", "New"]);
  });

  test("a sheet outside a stack host fails loudly instead of building its own", () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => render(headerSheet())).toThrow("outside its stack host");
    } finally {
      quiet.mockRestore();
    }
  });
});

describe("a form in a system sheet with unsaved edits", () => {
  onPlatform("ios");

  async function renderFormSheet(
    unsavedCount: number,
    onClose: () => void,
    dirtyBy: "count" | "flag" = "count",
  ) {
    const present = mock((_options: unknown, _onSelect: (index: number) => void) => {});
    const dirty = dirtyBy === "count" ? { unsavedCount } : { hasUnsavedChanges: unsavedCount > 0 };
    const inSheet = (sheet: ReactNode): ReactElement => (
      <ActionSheetPresenterContext value={present}>
        {sharedStack(sheet)}
      </ActionSheetPresenterContext>
    );
    const form = (
      <NativeForm
        onSubmit={noop}
        {...dirty}
        actions={<NativeButton type="submit">Anlegen</NativeButton>}
      >
        <span>Inhalt</span>
      </NativeForm>
    );
    const view = render(inSheet(headerSheet({ title: "Neu", onClose, children: form })));
    await settle();
    const closeByCaller = async () => {
      view.rerender(inSheet(headerSheet({ visible: false, title: "Neu", onClose })));
      await settle();
    };
    return { present, closeByCaller };
  }

  function pressCross(): void {
    const item = crossItem();
    if (item?.type !== "button") throw new Error("the cross is no plain button");
    act(() => item.onPress());
  }

  function discardEntry() {
    const item = crossItem();
    if (item?.type !== "menu") throw new Error("the cross is no menu");
    const [entry] = item.menu.items;
    if (entry?.type !== "action") throw new Error("no discard entry");
    return entry;
  }

  const swipeAllowed = () => latestOption("gestureEnabled");

  test("the cross opens a menu with one discard entry; leaving it closes nothing, discarding closes", async () => {
    const onClose = mock(() => {});
    const { present } = await renderFormSheet(2, onClose);
    const entry = discardEntry();
    expect(entry).toMatchObject({ destructive: true });
    expect(present).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    act(() => entry.onPress());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("an action form, which has no unsaved count, gets the menu too once it reports unsaved input", async () => {
    const onClose = mock(() => {});
    const { present } = await renderFormSheet(1, onClose, "flag");
    discardEntry();
    expect(present).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(swipeAllowed()).toBe(false);
  });

  test("the pull-down is switched off while edits are open", async () => {
    await renderFormSheet(1, noop);
    expect(swipeAllowed()).toBe(false);
  });

  test("without edits the cross closes at once and the pull-down stays on", async () => {
    const onClose = mock(() => {});
    const { present } = await renderFormSheet(0, onClose);
    pressCross();
    expect(present).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(swipeAllowed()).toBe(true);
  });

  test("after the form is sent the caller closes the sheet without a question", async () => {
    const onClose = mock(() => {});
    const { present, closeByCaller } = await renderFormSheet(1, onClose);
    await closeByCaller();
    expect(present).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("NativeFormSheet in the system header", () => {
  type FormSheetProps = Partial<ComponentProps<typeof NativeFormSheet>>;
  function formSheet({ children = <span />, ...props }: FormSheetProps): ReactElement {
    return (
      <NativeFormSheet
        open
        title="Antwort"
        onCancel={noop}
        onDone={noop}
        doneLabel="Fertig"
        {...props}
      >
        {children}
      </NativeFormSheet>
    );
  }

  test("shows the cross on the left and the done check on the right", async () => {
    const onCancel = mock(() => {});
    await showInStack(formSheet({ onCancel, children: <span data-testid="content" /> }));
    screen.getByTestId("content");
    expect(rightItems().map((item) => item.label)).toEqual(["Fertig"]);
    const cross = crossItem();
    if (cross?.type !== "button") throw new Error("no cross");
    act(() => cross.onPress());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test("doneDisabled locks the check, and it runs onDone once enabled", async () => {
    const onDone = mock(() => {});
    const { rerender } = await showInStack(formSheet({ onDone, doneDisabled: true }));
    expect(rightItems()[0]?.disabled).toBe(true);
    rerender(formSheet({ onDone, doneDisabled: false }));
    await settle();
    expect(rightItems()[0]?.disabled).toBeUndefined();
    const item = rightItems()[0];
    const press = item !== undefined && "onPress" in item ? item.onPress : undefined;
    if (typeof press !== "function") throw new Error("no done button");
    act(() => press());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test("without the system header the done button sits in the footer and honours doneDisabled", async () => {
    const onDone = mock(() => {});
    const view = render(formSheet({ onDone }));
    await tap("button", "Fertig");
    expect(onDone).toHaveBeenCalledTimes(1);
    view.rerender(formSheet({ onDone, doneDisabled: true }));
    expect(screen.getByTestId("sheet-done").getAttribute("aria-disabled")).toBe("true");
  });
});

const goBack = mock(() => {});

function ListWithRowPage(): ReactNode {
  const [open, setOpen] = useState<"action" | "add">();
  const sheets = useSheetStack();
  const [rowDetails] = useState(createRowDetailStore);
  const [detailKey] = useState(() =>
    rowDetails.put({
      title: "Product",
      row: { id: "p1", values: {} },
      entries: [],
      actions: [
        { id: "move", label: "Move", opensDrawer: true, onTrigger: () => setOpen("action") },
      ],
      origin: { nav: undefined, sheets },
    }),
  );
  const props = {
    route: { params: { detailKey } },
    navigation: { setOptions: noop, isFocused: () => true, goBack },
    rowDetails,
  } as unknown as ComponentProps<typeof RowDetailScreen>;
  return (
    <>
      <RowDetailScreen {...props} />
      <button type="button" onClick={() => setOpen("add")}>
        Add sub-row
      </button>
      {headerSheet({
        visible: open !== undefined,
        onClose: () => setOpen(undefined),
        children: (
          <button type="button" onClick={() => setOpen(undefined)}>
            Save
          </button>
        ),
      })}
    </>
  );
}

describe("the sheets over a row's page", () => {
  test("a cancelled action keeps the page open after adding a sub-row, a saved one leaves it", async () => {
    goBack.mockClear();
    await showInStack(<ListWithRowPage />);
    await userEvent.click(screen.getByTestId("row-detail-action-move"));
    await settle();
    const cross = crossItem();
    if (cross?.type !== "button") throw new Error("the sheet has no cross");
    act(() => cross.onPress());
    await settle();
    await tap("button", "Add sub-row");
    await settle();
    await tap("button", "Save");
    await settle();
    expect(goBack).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId("row-detail-action-move"));
    await settle();
    await tap("button", "Save");
    await settle();
    expect(goBack).toHaveBeenCalledTimes(1);
  });
});
