import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ContextType, ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Platform } = await import("react-native");
const { act } = await import("react");
const { NativeForm } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { headerOptionsOf } = await import("../header-bridge.ts");
const { presentationOf } = await import("../shell-presentation.ts");
const { runAsAppInitiatedLeave } = await import("../app-initiated-leave.ts");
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

describe("the Android bar", () => {
  useAndroid();
  const press = mock((_key: string) => {});
  const close = mock(() => {});
  const latest = { pressLatest: press, searchLatest: () => {}, closeLatest: close };
  const barProps = { canGoBack: true, tintColor: undefined };

  test("a form's main action is a filled text button, with a cross at the left that closes the page", async () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "main", label: "Speichern", onPress: () => {} }] },
      latest,
    );
    render(<>{options.headerRight?.(barProps)}</>);
    expect(screen.getByRole("button", { name: "Speichern" }).textContent).toBe("Speichern");
    await userEvent.setup().click(screen.getByRole("button", { name: "Speichern" }));
    expect(press).toHaveBeenCalledWith("main");
    cleanup();
    render(<>{options.headerLeft?.(barProps)}</>);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("a running save locks the text button", () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "main", label: "Speichern", disabled: true, onPress: () => {} }] },
      latest,
    );
    render(<>{options.headerRight?.(barProps)}</>);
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
    render(<>{options.headerRight?.(barProps)}</>);
    const pencil = screen.getByRole("button", { name: "Bearbeiten" });
    expect(pencil.textContent).toBe("✎");
    await userEvent.setup().click(pencil);
    expect(press).toHaveBeenCalledWith("edit");
  });

  test("other buttons draw nothing of their own", () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "create", label: "Neu", symbol: "plus", onPress: () => {} }] },
      latest,
    );
    expect(options.headerRight).toBeUndefined();
    expect(options.headerLeft).toBeUndefined();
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
      <Stack.Navigator>
        <Stack.Screen name="home" component={Home} />
        <Stack.Screen name="form">{() => <FormScreen unsavedCount={unsavedCount} />}</Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

describe("leaving an Android form with changes", () => {
  useAndroid();
  let alert: ReturnType<typeof spyOn<typeof Alert, "alert">>;
  beforeEach(() => {
    onSubmit.mockClear();
    alert = spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => alert.mockRestore());

  function askedButtons() {
    return alert.mock.calls[0]?.[2] ?? [];
  }

  test("the dialog is titled by the unsaved state, has no message, offers Cancel, Discard and Save, and a tap outside is allowed", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[0]).toBe("Changes not saved");
    expect(alert.mock.calls[0]?.[1]).toBeUndefined();
    expect(askedButtons().map((button) => [button.text, button.style])).toEqual([
      ["Cancel", "cancel"],
      ["Discard", "destructive"],
      ["Save", undefined],
    ]);
    expect(alert.mock.calls[0]?.[3]).toEqual({ cancelable: true });
    screen.getByText("Inhalt");
  });

  test("Discard drops the page", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    act(() => askedButtons()[1]?.onPress?.());
    expect(screen.queryByText("Inhalt")).toBeNull();
  });

  test("Save submits the form and keeps the page until the save itself leaves", () => {
    render(<FormInStack unsavedCount={2} />);
    act(() => goBack());
    act(() => askedButtons()[2]?.onPress?.());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    screen.getByText("Inhalt");
  });

  test("without changes Back does not ask, and the app's own leave goes through", () => {
    render(<FormInStack unsavedCount={0} />);
    act(() => goBack());
    expect(alert).not.toHaveBeenCalled();
    expect(screen.queryByText("Inhalt")).toBeNull();
    cleanup();
    render(<FormInStack unsavedCount={3} />);
    act(() => runAsAppInitiatedLeave(() => goBack()));
    expect(alert).not.toHaveBeenCalled();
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
