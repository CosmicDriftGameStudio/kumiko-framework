import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ContextType, ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { act } = await import("react");
const { NativeForm } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { headerOptionsOf } = await import("../header-bridge.ts");
const { presentationOf } = await import("../shell-presentation.ts");
const { runAsAppInitiatedLeave } = await import("../app-initiated-leave.ts");
const { AndroidDialogHost, showAndroidDialog } = await import("../android-dialog.tsx");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");
const {
  NavigationContainer,
  StackRouter,
  createNavigatorFactory,
  useNavigation,
  useNavigationBuilder,
} = await import("@react-navigation/native");

afterEach(cleanup);

const originalOs = Platform.OS;
function useAndroid(): void {
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
}

type Spec = Parameters<NonNullable<ContextType<typeof ScreenHeaderContext>>["setSpec"]>[0];

function pageForm(onSubmit: () => void, unsavedCount: number) {
  return (
    <NativeForm
      onSubmit={onSubmit}
      unsavedCount={unsavedCount}
      actions={
        <>
          <NativeButton type="button" testId="render-edit-discard">
            Verwerfen
          </NativeButton>
          <NativeButton type="submit" testId="save" disabled={unsavedCount === 0}>
            Speichern
          </NativeButton>
        </>
      }
      secondaryActions={
        <>
          <NativeButton variant="danger-ghost" testId="delete" onClick={() => {}}>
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

describe("a form on a pushed page on Android", () => {
  useAndroid();

  test("Save goes to the bar and stays active although nothing changed", () => {
    const specs: Spec[] = [];
    const onSubmit = mock(() => {});
    render(
      <ScreenHeaderContext
        value={{ setSpec: (spec) => void specs.push(spec), enableLargeTitle: () => {} }}
      >
        {pageForm(onSubmit, 0)}
      </ScreenHeaderContext>,
    );
    expect(specs.at(-1)?.buttons).toMatchObject([
      { key: "main", label: "Speichern", disabled: false },
    ]);
    specs.at(-1)?.buttons?.[0]?.onPress();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("there is no footer, and no cancel or discard button: the cross and Back ask instead", () => {
    render(
      <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
        {pageForm(() => {}, 2)}
      </ScreenHeaderContext>,
    );
    expect(screen.queryByTestId("form-footer")).toBeNull();
    expect(screen.queryByTestId("save")).toBeNull();
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();
    expect(screen.getByTestId("form-action-rows").contains(screen.getByTestId("delete"))).toBe(
      true,
    );
  });
});

describe("the rows at the end of a form on Android", () => {
  useAndroid();

  test("deleting stands last, after the other actions", () => {
    render(
      <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
        <NativeForm
          onSubmit={() => {}}
          // Side actions become rows only when the main action moved into the bar.
          actions={
            <NativeButton type="submit" testId="save">
              Speichern
            </NativeButton>
          }
          secondaryActions={
            <>
              <NativeButton variant="danger-ghost" testId="delete" onClick={() => {}}>
                Löschen
              </NativeButton>
              <NativeButton type="button" testId="move" onClick={() => {}}>
                Verschieben
              </NativeButton>
            </>
          }
        >
          <span>Inhalt</span>
        </NativeForm>
      </ScreenHeaderContext>,
    );
    const move = screen.getByTestId("move");
    expect(screen.getByTestId("form-action-rows").contains(move)).toBe(true);
    expect(move.compareDocumentPosition(screen.getByTestId("delete"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});

function Show({ node }: { readonly node: ReactNode }): ReactNode {
  return node;
}

describe("the Android bar", () => {
  useAndroid();
  const press = mock((_key: string) => {});
  const close = mock(() => {});
  const latest = { pressLatest: press, searchLatest: () => {}, closeLatest: close };
  const barProps = { canGoBack: true, tintColor: undefined };

  const mainActionBar = () =>
    headerOptionsOf({ buttons: [{ key: "main", label: "Speichern", onPress: () => {} }] }, latest);

  test("a form's main action is a filled text button", async () => {
    const options = mainActionBar();
    render(<Show node={options.headerRight?.(barProps)} />);
    expect(screen.getByRole("button", { name: "Speichern" }).textContent).toBe("Speichern");
    await userEvent.setup().click(screen.getByRole("button", { name: "Speichern" }));
    expect(press).toHaveBeenCalledWith("main");
  });

  test("a cross at the left of the main action closes the page", async () => {
    const options = mainActionBar();
    render(<Show node={options.headerLeft?.(barProps)} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Back" }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("a running save locks the text button", () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "main", label: "Speichern", disabled: true, onPress: () => {} }] },
      latest,
    );
    render(<Show node={options.headerRight?.(barProps)} />);
    expect(screen.getByRole("button", { name: "Speichern" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  test("the record's edit action is a pencil labelled Edit and leaves the left side alone", async () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "edit", label: "Bearbeiten", onPress: () => {} }] },
      latest,
    );
    expect(options.headerLeft).toBeUndefined();
    render(<Show node={options.headerRight?.(barProps)} />);
    const pencil = screen.getByRole("button", { name: "Bearbeiten" });
    expect(pencil.textContent).toBe("✎");
    await userEvent.setup().click(pencil);
    expect(press).toHaveBeenCalledWith("edit");
  });

  test("the create action is a plus that carries its label", async () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "create", label: "Neu", symbol: "plus", onPress: () => {} }] },
      latest,
    );
    expect(options.headerLeft).toBeUndefined();
    render(<Show node={options.headerRight?.(barProps)} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Neu" }));
    expect(press).toHaveBeenCalledWith("create");
  });

  test("Done stands on the right and leaves the back arrow alone", async () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "done", label: "Fertig", onPress: () => {} }] },
      latest,
    );
    expect(options.headerLeft).toBeUndefined();
    render(<Show node={options.headerRight?.(barProps)} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Fertig" }));
    expect(press).toHaveBeenCalledWith("done");
  });

  test("other buttons draw nothing of their own", () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "share", label: "Teilen", symbol: "checkmark", onPress: () => {} }] },
      latest,
    );
    expect(options.headerRight).toBeUndefined();
    expect(options.headerLeft).toBeUndefined();
  });

  test("the search field and its icon take the theme's colors, on Android only", () => {
    const spec = { search: { placeholder: "Suchen", onChangeText: () => {} } };
    const colored = { ...latest, searchColors: { text: "#eeeeee", hint: "#999999" } };
    expect(headerOptionsOf(spec, colored).headerSearchBarOptions).toMatchObject({
      headerIconColor: "#eeeeee",
      textColor: "#eeeeee",
      hintTextColor: "#999999",
    });
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    expect(headerOptionsOf(spec, colored).headerSearchBarOptions).not.toHaveProperty("textColor");
  });

  test("off Android the options carry no bar items", () => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    const options = headerOptionsOf(
      { buttons: [{ key: "main", label: "Speichern", onPress: () => {} }] },
      latest,
    );
    expect(options.headerRight).toBeUndefined();
    expect(options.headerLeft).toBeUndefined();
  });
});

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
const onSubmit = mock(() => {});
function Home() {
  return null;
}
function FormScreen({ unsavedCount }: { readonly unsavedCount: number }) {
  goBack = useNavigation().goBack;
  return (
    <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
      {pageForm(onSubmit, unsavedCount)}
    </ScreenHeaderContext>
  );
}
function FormInStack({ unsavedCount }: { readonly unsavedCount: number }) {
  return (
    <NavigationContainer initialState={{ routes: [{ name: "home" }, { name: "form" }], index: 1 }}>
      <AndroidDialogHost />
      <Stack.Navigator>
        <Stack.Screen name="home" component={Home} />
        <Stack.Screen name="form">{() => <FormScreen unsavedCount={unsavedCount} />}</Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

describe("leaving an Android form with changes", () => {
  useAndroid();
  beforeEach(() => onSubmit.mockClear());

  const tap = async (name: string): Promise<void> => {
    await userEvent.setup().click(screen.getByRole("button", { name }));
  };

  test("the Material dialog is titled by the unsaved state, has no message, offers Cancel, Discard and the form's own word", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    expect(screen.getByRole("heading", { name: "Changes not saved" }).textContent).toBe(
      "Changes not saved",
    );
    for (const name of ["Cancel", "Discard", "Speichern"]) {
      expect(screen.getByRole("button", { name }).textContent).toBe(name);
    }
    const surface = getComputedStyle(screen.getByTestId("android-dialog"));
    expect(surface.borderRadius).toBe("28px");
    expect(surface.padding).toBe("24px");
    screen.getByText("Inhalt");
  });

  test("Discard drops the page", async () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    await tap("Discard");
    expect(screen.queryByText("Inhalt")).toBeNull();
  });

  test("the form's own button submits it and keeps the page until the save itself leaves", async () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    await tap("Speichern");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    screen.getByText("Inhalt");
  });

  test("Cancel and a tap on the scrim keep the page and close the dialog", async () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    await tap("Cancel");
    await finishModalCloseAnimation();
    expect(screen.queryByRole("heading", { name: "Changes not saved" })).toBeNull();
    screen.getByText("Inhalt");
    act(() => goBack());
    await userEvent.setup().click(screen.getByTestId("android-dialog-scrim"));
    await finishModalCloseAnimation();
    expect(screen.queryByRole("heading", { name: "Changes not saved" })).toBeNull();
    screen.getByText("Inhalt");
  });

  test("without changes Back does not ask, and the app's own leave goes through", () => {
    render(<FormInStack unsavedCount={0} />);
    act(() => goBack());
    expect(screen.queryByTestId("android-dialog")).toBeNull();
    expect(screen.queryByText("Inhalt")).toBeNull();
    cleanup();
    render(<FormInStack unsavedCount={3} />);
    act(() => runAsAppInitiatedLeave(() => goBack()));
    expect(screen.queryByTestId("android-dialog")).toBeNull();
  });
});

function Opener({ onDelete }: { readonly onDelete: () => void }): ReactNode {
  return (
    <>
      <AndroidDialogHost />
      <button
        type="button"
        onClick={() =>
          showAndroidDialog({
            title: "Delete?",
            message: "This cannot be undone.",
            buttons: [
              { text: "Keep", style: "cancel" },
              { text: "Delete", style: "destructive", onPress: onDelete },
            ],
          })
        }
      >
        open
      </button>
    </>
  );
}

describe("the Material dialog", () => {
  useAndroid();

  test("shows title, message and text buttons in one right-aligned row, the destructive one in another color", async () => {
    const user = userEvent.setup();
    render(<Opener onDelete={() => {}} />);
    await user.click(screen.getByText("open"));
    expect(screen.getByRole("heading", { name: "Delete?" }).textContent).toBe("Delete?");
    screen.getByText("This cannot be undone.");
    const keepLabel = getComputedStyle(screen.getByText("Keep"));
    const deleteLabel = getComputedStyle(screen.getByText("Delete", { selector: "div" }));
    expect(keepLabel.color).not.toBe(deleteLabel.color);
    const keep = screen.getByRole("button", { name: "Keep" });
    expect(getComputedStyle(keep).marginRight).not.toBe("auto");
    expect(getComputedStyle(keep.parentElement ?? keep).justifyContent).toBe("flex-end");
    expect(keep.parentElement).toBe(screen.getByRole("button", { name: "Delete" }).parentElement);
  });

  test("the destructive button runs its handler and closes; the scrim cancels without it", async () => {
    const user = userEvent.setup();
    const onDelete = mock(() => {});
    render(<Opener onDelete={onDelete} />);
    await user.click(screen.getByText("open"));
    await user.click(screen.getByTestId("android-dialog-scrim"));
    await finishModalCloseAnimation();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Delete?" })).toBeNull();
    await user.click(screen.getByText("open"));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

describe("a create form", () => {
  test("is a full page on Android and a sheet elsewhere", () => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    expect(presentationOf(true)).toBe("card");
    expect(presentationOf(false)).toBe("card");
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    expect(presentationOf(true)).toBe("sheet");
    expect(presentationOf(false)).toBe("card");
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });
});
