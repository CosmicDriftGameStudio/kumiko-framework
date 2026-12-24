import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ContextType, ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeForm } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { SheetHeaderContext } = await import("../sheet-header-context.ts");
const { runAsAppInitiatedLeave } = await import("../app-initiated-leave.ts");
const { ActionSheetPresenterContext } = await import("../row-action-sheet.ts");

afterEach(cleanup);

type Spec = Parameters<NonNullable<ContextType<typeof ScreenHeaderContext>>["setSpec"]>[0];

function pageForm(onSubmit: () => void, onDelete: () => void, unsavedCount = 0) {
  return (
    <NativeForm
      onSubmit={onSubmit}
      unsavedCount={unsavedCount}
      actions={
        <NativeButton type="submit" testId="save" disabled={unsavedCount === 0}>
          Änderungen speichern
        </NativeButton>
      }
      secondaryActions={
        <>
          <NativeButton variant="danger-ghost" testId="delete" onClick={onDelete}>
            Löschen
          </NativeButton>
          <NativeButton type="button" testId="render-edit-cancel">
            Abbrechen
          </NativeButton>
        </>
      }
    >
      <span>Inhalt</span>
    </NativeForm>
  );
}

function renderOnPage(form: ReturnType<typeof pageForm>) {
  const specs: Spec[] = [];
  const view = render(
    <ScreenHeaderContext
      value={{ setSpec: (spec) => void specs.push(spec), enableLargeTitle: () => {} }}
    >
      {form}
    </ScreenHeaderContext>,
  );
  return { specs, view };
}

describe("a form on a pushed page on iOS", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  test("the main action sits in the bar with its label and lock, not in the form", () => {
    const onSubmit = mock(() => {});
    const { specs } = renderOnPage(pageForm(onSubmit, () => {}, 0));
    expect(specs.at(-1)?.buttons).toMatchObject([
      { key: "main", label: "Änderungen speichern", disabled: true },
    ]);
    expect(screen.queryByTestId("save")).toBeNull();
    specs.at(-1)?.buttons?.[0]?.onPress();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("the bar is emptied when the form goes", () => {
    const { specs, view } = renderOnPage(
      pageForm(
        () => {},
        () => {},
      ),
    );
    view.unmount();
    expect(specs.at(-1)?.buttons).toEqual([]);
  });

  test("delete is a row in a card, cancel and the footer with the unsaved line are gone", async () => {
    const onDelete = mock(() => {});
    renderOnPage(pageForm(() => {}, onDelete, 2));
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
    expect(screen.queryByTestId("form-footer")).toBeNull();
    expect(screen.queryByText(/ungespeichert|unsaved/i)).toBeNull();
    screen.getByTestId("form-action-rows");
    await userEvent.setup().click(screen.getByTestId("delete"));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

describe("a form on a pushed page off iOS", () => {
  test("save, delete, cancel and the unsaved line stay in the footer and the bar gets nothing", () => {
    const { specs } = renderOnPage(
      pageForm(
        () => {},
        () => {},
        1,
      ),
    );
    const footer = screen.getByTestId("form-footer");
    expect(footer.contains(screen.getByTestId("save"))).toBe(true);
    expect(footer.contains(screen.getByTestId("delete"))).toBe(true);
    expect(footer.contains(screen.getByTestId("render-edit-cancel"))).toBe(true);
    expect(screen.queryByTestId("form-action-rows")).toBeNull();
    expect(specs).toEqual([]);
  });
});

const {
  NavigationContainer,
  StackRouter,
  createNavigationContainerRef,
  useNavigation,
  useNavigationBuilder,
} = await import("@react-navigation/native");
const { runNavigation } = await import("../navigation-run.ts");
const { NativeSheet } = await import("../sheet.tsx");
const { createNavigatorFactory } = await import("@react-navigation/native");
const { Alert } = await import("react-native");
const { act } = await import("react");

function PlainNavigator({ children }: { readonly children: ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, {
    children,
  });
  const route = state.routes[state.index];
  return (
    <NavigationContent>
      {route === undefined ? null : descriptors[route.key]?.render()}
    </NavigationContent>
  );
}
const Stack = createNavigatorFactory(PlainNavigator)();

let goBack: () => void = () => {};
function Home() {
  return null;
}
function FormScreen({
  unsavedCount,
  asSheet = false,
}: {
  readonly unsavedCount: number;
  readonly asSheet?: boolean;
}) {
  goBack = useNavigation().goBack;
  const form = pageForm(
    () => {},
    () => {},
    unsavedCount,
  );
  // A stack route presented as a sheet gets a sheet store without its own leave question, like navigation.tsx.
  return asSheet ? (
    <SheetHeaderContext value={{ set: () => {} }}>{form}</SheetHeaderContext>
  ) : (
    <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
      {form}
    </ScreenHeaderContext>
  );
}
const containerRef = createNavigationContainerRef();
function FormInStack({
  unsavedCount,
  asSheet = false,
}: {
  readonly unsavedCount: number;
  readonly asSheet?: boolean;
}) {
  return (
    <NavigationContainer
      ref={containerRef}
      initialState={{ routes: [{ name: "home" }, { name: "form" }], index: 1 }}
    >
      <Stack.Navigator>
        <Stack.Screen name="home" component={Home} />
        <Stack.Screen name="screen" component={Home} />
        <Stack.Screen name="form">
          {() => <FormScreen unsavedCount={unsavedCount} asSheet={asSheet} />}
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

describe("a form that is a screen of a navigator", () => {
  let alert: ReturnType<typeof spyOn<typeof Alert, "alert">>;
  beforeEach(() => {
    alert = spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => alert.mockRestore());

  test("a stack route shown as a sheet asks before its changes go", () => {
    render(<FormInStack unsavedCount={1} asSheet />);
    act(() => goBack());
    expect(alert).toHaveBeenCalledTimes(1);
    screen.getByText("Inhalt");
  });

  test("going back with changes asks first and keeps the page", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[0]).toBe("Discard changes?");
    screen.getByText("Inhalt");
  });

  test("on iOS the question is the action sheet, and its first entry drops the page", () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    const present = mock((_options: unknown, _onSelect: (index: number) => void) => {});
    render(
      <ActionSheetPresenterContext value={present}>
        <FormInStack unsavedCount={1} />
      </ActionSheetPresenterContext>,
    );
    act(() => goBack());
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    expect(alert).not.toHaveBeenCalled();
    expect(present.mock.calls[0]?.[0]).toMatchObject({
      options: ["Discard Changes", "Keep Editing"],
      destructiveButtonIndex: [0],
      cancelButtonIndex: 1,
    });
    act(() => present.mock.calls[0]?.[1](0));
    expect(screen.queryByText("Inhalt")).toBeNull();
  });

  test("a leave the app itself runs after a save or delete goes through without asking", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => runAsAppInitiatedLeave(() => goBack()));
    expect(alert).not.toHaveBeenCalled();
    expect(screen.queryByText("Inhalt")).toBeNull();
  });

  test("a navigation from outside the screens, like a tapped notification, still asks", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() =>
      runNavigation(
        containerRef,
        undefined,
        { kind: "replace", target: { screenId: "x" } },
        false,
        false,
      ),
    );
    expect(alert).toHaveBeenCalledTimes(1);
    screen.getByText("Inhalt");
  });

  test("the same navigation from a screen's own NavApi lets the leave through", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() =>
      runNavigation(
        containerRef,
        undefined,
        { kind: "replace", target: { screenId: "x" } },
        false,
        true,
      ),
    );
    expect(alert).not.toHaveBeenCalled();
    expect(screen.queryByText("Inhalt")).toBeNull();
  });

  test("going back without changes does not ask", () => {
    render(<FormInStack unsavedCount={0} />);
    act(() => goBack());
    expect(alert).not.toHaveBeenCalled();
    expect(screen.queryByText("Inhalt")).toBeNull();
  });
});

function formNamed(label: string, saveId: string) {
  return (
    <NativeForm
      onSubmit={() => {}}
      unsavedCount={1}
      actions={
        <NativeButton type="submit" testId={saveId}>
          {label}
        </NativeButton>
      }
    >
      <span>{label}</span>
    </NativeForm>
  );
}

function PageWithSheet({
  header,
  open,
}: {
  readonly header: NonNullable<ContextType<typeof ScreenHeaderContext>>;
  readonly open: boolean;
}) {
  return (
    <ScreenHeaderContext value={header}>
      {formNamed("Seite sichern", "page-save")}
      <NativeSheet visible={open} title="Neu" onClose={() => {}}>
        {formNamed("Blatt sichern", "sheet-save")}
      </NativeSheet>
    </ScreenHeaderContext>
  );
}

describe("a form in a drawn sheet over a pushed page", () => {
  test("the sheet's form keeps its own save and the page's bar keeps its check after the sheet closes", () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    const specs: Spec[] = [];
    const header = { setSpec: (spec: Spec) => void specs.push(spec), enableLargeTitle: () => {} };
    const view = render(<PageWithSheet header={header} open />);
    screen.getByTestId("sheet-save");
    expect(specs.at(-1)?.buttons).toMatchObject([{ key: "main", label: "Seite sichern" }]);
    view.rerender(<PageWithSheet header={header} open={false} />);
    expect(specs.at(-1)?.buttons).toMatchObject([{ key: "main", label: "Seite sichern" }]);
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
});

describe("a form in a sheet over a pushed page", () => {
  test("the sheet header takes the main action, the page bar stays untouched", () => {
    const sheetCalls: unknown[] = [];
    const { specs } = (() => {
      const specs: Spec[] = [];
      render(
        <ScreenHeaderContext
          value={{ setSpec: (spec) => void specs.push(spec), enableLargeTitle: () => {} }}
        >
          <SheetHeaderContext value={{ set: (action) => void sheetCalls.push(action) }}>
            {pageForm(
              () => {},
              () => {},
              1,
            )}
          </SheetHeaderContext>
        </ScreenHeaderContext>,
      );
      return { specs };
    })();
    expect(sheetCalls.at(-1)).toMatchObject({ label: "Änderungen speichern" });
    expect(specs).toEqual([]);
  });
});

describe("a form with a discard button next to save", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  function editForm(onDiscard: () => void) {
    return (
      <NativeForm
        onSubmit={() => {}}
        unsavedCount={1}
        actions={
          <>
            <NativeButton
              type="button"
              variant="ghost"
              testId="render-edit-discard"
              onClick={onDiscard}
            >
              Verwerfen
            </NativeButton>
            <NativeButton type="submit" testId="save">
              Änderungen speichern
            </NativeButton>
          </>
        }
        secondaryActions={
          <NativeButton type="button" testId="render-edit-cancel">
            Abbrechen
          </NativeButton>
        }
      >
        <span>Inhalt</span>
      </NativeForm>
    );
  }

  test("save goes to the bar, the reset button is gone because Back asks, the footer is gone", () => {
    const { specs } = renderOnPage(editForm(() => {}));
    expect(specs.at(-1)?.buttons).toMatchObject([{ key: "main", label: "Änderungen speichern" }]);
    expect(screen.queryByTestId("save")).toBeNull();
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();
    expect(screen.queryByTestId("form-footer")).toBeNull();
  });

  test("in a sheet, which has no Back guard, the reset button stays", () => {
    render(<SheetHeaderContext value={{ set: () => {} }}>{editForm(() => {})}</SheetHeaderContext>);
    screen.getByTestId("render-edit-discard");
  });

  test("two submit buttons stay in the footer", () => {
    const { specs } = renderOnPage(
      <NativeForm
        onSubmit={() => {}}
        actions={
          <>
            <NativeButton type="submit" testId="a">
              Eins
            </NativeButton>
            <NativeButton type="submit" testId="b">
              Zwei
            </NativeButton>
          </>
        }
      >
        <span>Inhalt</span>
      </NativeForm>,
    );
    expect(specs).toEqual([]);
    screen.getByTestId("a");
    screen.getByTestId("b");
  });
});

describe("a form whose side actions are action buttons with a confirm dialog", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  test("every one is a row at the end and the footer is gone", async () => {
    const { RenderEditActionButton } = await import(
      "../../components/render-edit-action-button.tsx"
    );
    const renew = mock(() => {});
    const noDialog = (): ReactNode => null;
    const action = (id: string, label: string, onPress: () => void, style?: "danger") => (
      <RenderEditActionButton
        key={id}
        action={{ id, label, onPress, ...(style !== undefined && { style }) }}
        Button={NativeButton}
        Dialog={noDialog}
        onError={() => {}}
        iconOnly
      />
    );
    renderOnPage(
      <NativeForm
        onSubmit={() => {}}
        unsavedCount={0}
        actions={
          <NativeButton type="submit" testId="save">
            Speichern
          </NativeButton>
        }
        secondaryActions={
          <>
            {action("renew", "Secret erneuern", renew)}
            {action("delete", "Löschen", () => {}, "danger")}
          </>
        }
      >
        <span>Inhalt</span>
      </NativeForm>,
    );
    expect(screen.queryByTestId("form-footer")).toBeNull();
    const rows = screen.getByTestId("form-action-rows");
    expect(rows.contains(screen.getByTestId("render-edit-action-renew"))).toBe(true);
    expect(rows.contains(screen.getByTestId("render-edit-action-delete"))).toBe(true);
    expect(rows.textContent).toContain("Secret erneuern");
    expect(rows.textContent).toContain("Löschen");
    await userEvent.setup().click(screen.getByTestId("render-edit-action-renew"));
    expect(renew).toHaveBeenCalledTimes(1);
  });
});
