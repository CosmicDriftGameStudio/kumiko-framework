import { afterEach, describe, expect, mock, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactElement, type ReactNode, useSyncExternalStore } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

// A stand-in navigator: the real one needs native modules. It records which screen is shown.
const fake = {
  route: "anchor",
  listeners: new Set<() => void>(),
  closing: undefined as undefined | ((event: { data: { closing: boolean } }) => void),
  set(route: string): void {
    fake.route = route;
    for (const listener of fake.listeners) listener();
  },
};
const fakeRef = {
  getCurrentRoute: () => ({ name: fake.route }),
  navigate: (name: string) => fake.set(name),
  goBack: () => fake.set("anchor"),
};

function Passthrough({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}
function FakeContainer({
  children,
  onReady,
}: {
  readonly children: ReactNode;
  readonly onReady: () => void;
}): ReactNode {
  return (
    <div ref={() => onReady()} data-testid="container">
      {children}
    </div>
  );
}
function FakeScreen({
  name,
  children,
  listeners,
}: {
  readonly name: string;
  readonly children?: (props: { navigation: { setOptions: () => void } }) => ReactNode;
  readonly listeners?: { transitionEnd: (event: { data: { closing: boolean } }) => void };
}): ReactNode {
  const route = useSyncExternalStore(
    (listener) => {
      fake.listeners.add(listener);
      return () => fake.listeners.delete(listener);
    },
    () => fake.route,
  );
  if (name !== "sheet") return null;
  fake.closing = listeners?.transitionEnd;
  return route === "sheet" ? children?.({ navigation: { setOptions: () => {} } }) : null;
}
const FAKE_THEME = { dark: false, colors: {}, fonts: {} };
mock.module("@react-navigation/native", () => ({
  DarkTheme: FAKE_THEME,
  DefaultTheme: FAKE_THEME,
  NavigationContainer: FakeContainer,
  NavigationIndependentTree: Passthrough,
  useNavigationContainerRef: () => fakeRef,
}));
mock.module("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({ Navigator: Passthrough, Screen: FakeScreen }),
}));

await import("../test-setup/react-native-web-alias.ts");
const { SystemHeaderSheet, sheetPresentationOf } = await import("../system-sheet.tsx");
const { ChoiceList } = await import("../choice-list.tsx");

afterEach(() => {
  cleanup();
  fake.set("anchor");
});

const noop = (): void => {};

describe("sheetPresentationOf", () => {
  test("a picker opened from inside a sheet takes the sheet's place, a task of its own rises as a sheet", () => {
    expect(sheetPresentationOf(true, "back").presentation).toBe("containedModal");
    expect(sheetPresentationOf(true, "close").presentation).toBe("modal");
    expect(sheetPresentationOf(false, "back").presentation).toBe("modal");
  });
});

describe("SystemHeaderSheet", () => {
  test("renders nothing while closed and shows its content once visible", () => {
    const closed = render(
      <SystemHeaderSheet visible={false} title="T" onClose={noop}>
        <span data-testid="content" />
      </SystemHeaderSheet>,
    );
    expect(screen.queryByTestId("container")).toBeNull();
    closed.rerender(
      <SystemHeaderSheet visible title="T" onClose={noop}>
        <span data-testid="content" />
      </SystemHeaderSheet>,
    );
    screen.getByTestId("content");
  });

  test("a pull-down by the user reports onClose; closing by the caller does not", () => {
    const onClose = mock(() => {});
    const sheet = (visible: boolean): ReactElement => (
      <SystemHeaderSheet visible={visible} title="T" onClose={onClose}>
        <span data-testid="content" />
      </SystemHeaderSheet>
    );
    const view = render(sheet(true));
    fake.set("anchor");
    act(() => fake.closing?.({ data: { closing: true } }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fake.set("sheet");
    view.rerender(sheet(false));
    act(() => fake.closing?.({ data: { closing: true } }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("container")).toBeNull();
  });

  test("a row in the sheet takes a tap", async () => {
    const onPick = mock((_value: string) => {});
    render(
      <SystemHeaderSheet visible title="Person" onClose={noop}>
        <ChoiceList
          options={[{ value: "a", label: "Anna" }]}
          isSelected={() => false}
          onPick={(o) => onPick(o.value)}
        />
      </SystemHeaderSheet>,
    );
    await userEvent.setup().click(screen.getByRole("option", { name: "Anna" }));
    expect(onPick).toHaveBeenCalledWith("a");
  });
});
