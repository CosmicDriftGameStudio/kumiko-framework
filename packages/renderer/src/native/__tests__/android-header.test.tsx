import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { act, fireEvent } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { CollapsingControl } from "../header-spec.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Animated, Platform, View } = await import("react-native");
const { androidBarOptionsOf } = await import("../android-header.tsx");
const { CollapsingTitleContext } = await import("../collapsing-title.tsx");
const { NativeDataTable } = await import("../data-table.tsx");
const { useHeaderBridge } = await import("../header-bridge.ts");
const { doneButtonSpec, LARGE_TITLE_HEIGHT } = await import("../header-spec.ts");
const { COLORS } = await import("../palette.ts");
const { largeTitleOptions, ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { surfaceContainerOf } = await import("../surface-container.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

const originalOs = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
});

const latest = { pressLatest: () => {}, closeLatest: () => {} };

function barTitleOf(options: NativeStackNavigationOptions): ReactNode {
  const { headerTitle } = options;
  if (typeof headerTitle !== "function") throw new Error("no bar title");
  return headerTitle({ children: "Titel" });
}

function BarTitle({ options }: { readonly options: NativeStackNavigationOptions }): ReactNode {
  return barTitleOf(options);
}

type Bridge = ReturnType<typeof useHeaderBridge>;

function BridgeHarness({
  navigation,
  onBridge,
}: {
  readonly navigation: { readonly setOptions: (options: NativeStackNavigationOptions) => void };
  readonly onBridge: (bridge: Bridge) => void;
}): ReactNode {
  onBridge(useHeaderBridge(navigation, () => ({}), "Mietverträge"));
  return null;
}

function LargeTitleHarness({
  navigation,
  onBridge,
}: Parameters<typeof BridgeHarness>[0]): ReactNode {
  onBridge(useHeaderBridge(navigation, largeTitleOptions));
  return null;
}

test("a search field takes the new hint color when only the muted foreground changes", () => {
  const calls: NativeStackNavigationOptions[] = [];
  const navigation = {
    setOptions: (options: NativeStackNavigationOptions) => calls.push(options),
  };
  let bridge: Bridge | undefined;
  const page = (mutedForeground: string): ReactElement => (
    <NativeThemeProvider theme={{ ...COLORS, mutedForeground }}>
      <BridgeHarness navigation={navigation} onBridge={(made) => (bridge = made)} />
    </NativeThemeProvider>
  );
  const view = render(page("#999999"));
  act(() => bridge?.setSpec({ search: { placeholder: "Suchen", onChangeText: () => {} } }));
  expect(calls.at(-1)?.headerSearchBarOptions).toMatchObject({ hintTextColor: "#999999" });

  view.rerender(page("#555555"));
  expect(calls.at(-1)?.headerSearchBarOptions).toMatchObject({ hintTextColor: "#555555" });
});

test("a long record title that arrives after the page is up is set smaller", () => {
  const calls: NativeStackNavigationOptions[] = [];
  const navigation = {
    setOptions: (options: NativeStackNavigationOptions) => calls.push(options),
  };
  let bridge: Bridge | undefined;
  render(<LargeTitleHarness navigation={navigation} onBridge={(made) => (bridge = made)} />);

  bridge?.setTitle?.("Zahlungsdienst seit heute früh langsam");
  expect(calls.at(-1)).not.toHaveProperty("headerLargeTitleStyle");

  bridge?.enableLargeTitle();
  bridge?.setTitle?.("Zahlungsdienst seit heute früh langsam");
  expect(calls.at(-1)).toMatchObject({
    title: "Zahlungsdienst seit heute früh langsam",
    headerLargeTitleStyle: { fontSize: 20 },
  });

  bridge?.setTitle?.("3 ausgewählt");
  expect(calls.at(-1)?.headerLargeTitleStyle).toEqual({});
});

describe("the collapsing title in the bar", () => {
  test("the bar's small title is hidden at the top and fully shown once the large title has scrolled away", () => {
    const scrollY = new Animated.Value(0);
    const options = androidBarOptionsOf(
      {
        collapse: { title: "Mietverträge", scrollY, barFill: COLORS.background, collapsed: false },
      },
      latest,
    );
    render(<BarTitle options={options} />);
    const title = screen.getByTestId("bar-title");
    expect(title.textContent).toBe("Mietverträge");
    expect(title.style.opacity).toBe("0");
    act(() => scrollY.setValue(LARGE_TITLE_HEIGHT + 10));
    expect(title.style.opacity).toBe("1");
  });

  test("the bar takes the fill the spec names", () => {
    const options = androidBarOptionsOf(
      {
        collapse: {
          title: "Mietverträge",
          scrollY: new Animated.Value(0),
          barFill: "#abcdef",
          collapsed: true,
        },
      },
      latest,
    );
    expect(options.headerStyle).toEqual({ backgroundColor: "#abcdef" });
  });

  test("a bar without a large title keeps the page's fill and names the page on up to two lines", () => {
    const options = androidBarOptionsOf({}, latest);
    expect(options.headerStyle).toBeUndefined();
    render(<BarTitle options={options} />);
    expect(screen.getByTestId("bar-title").textContent).toBe("Titel");
  });
});

describe("the bridge follows the scroll offset", () => {
  test("the bar changes to surfaceContainer once the large title has scrolled away, and back at the top", () => {
    const calls: NativeStackNavigationOptions[] = [];
    const navigation = {
      setOptions: (options: NativeStackNavigationOptions) => calls.push(options),
    };
    let control: Bridge | undefined;
    render(
      <BridgeHarness
        navigation={navigation}
        onBridge={(bridge) => {
          control = bridge;
        }}
      />,
    );
    const collapsing = control?.collapsing;
    if (collapsing === undefined) throw new Error("no bridge");
    act(() => collapsing.setActive(true));
    expect(calls.at(-1)?.headerStyle).toEqual({ backgroundColor: COLORS.background });
    act(() => collapsing.scrollY.setValue(LARGE_TITLE_HEIGHT + 1));
    expect(calls.at(-1)?.headerStyle).toEqual({ backgroundColor: surfaceContainerOf(COLORS) });
    expect(surfaceContainerOf(COLORS)).not.toBe(COLORS.background);
    act(() => collapsing.scrollY.setValue(0));
    expect(calls.at(-1)?.headerStyle).toEqual({ backgroundColor: COLORS.background });
  });
});

describe("the large title on a list", () => {
  function listWith(collapsing: CollapsingControl | undefined): ReactElement {
    return (
      <ScreenTitleContext value="Mietverträge">
        <ScreenHeaderContext value={{ setSpec: () => {}, enableLargeTitle: () => {} }}>
          <CollapsingTitleContext value={collapsing}>
            <NativeDataTable
              testId="lease-list"
              columns={LEASE_COLUMNS}
              rows={LEASE_ROWS}
              toolbarTitle="Mietverträge"
            />
          </CollapsingTitleContext>
        </ScreenHeaderContext>
      </ScreenTitleContext>
    );
  }

  test("the list opens with the large title, switches the collapse on and feeds the scroll offset", () => {
    const scrollY = new Animated.Value(0);
    const active: boolean[] = [];
    render(listWith({ scrollY, title: "Mietverträge", setActive: (value) => active.push(value) }));
    expect(screen.getByTestId("large-title").textContent).toBe("Mietverträge");
    expect(active).toEqual([true]);
    const seen: number[] = [];
    scrollY.addListener(({ value }) => seen.push(value));
    fireEvent.scroll(screen.getByTestId("lease-list"), { target: { scrollTop: 80 } });
    expect(seen.at(-1)).toBe(80);
  });

  test("a stack entry without the collapse leaves the list without a large title", () => {
    render(listWith(undefined));
    expect(screen.queryByTestId("large-title")).toBeNull();
  });
});

describe("a list's filter and more menus in the app bar", () => {
  test("each menu button is drawn in the bar; without a menu binding its entries open as rows", () => {
    const picked: string[] = [];
    const options = androidBarOptionsOf(
      {
        buttons: [
          {
            key: "more",
            label: "More",
            iconKey: "more-horizontal",
            onPress: () => {},
            menu: [{ key: "sort:a", label: "A-Z", checked: true, onPress: () => {} }],
          },
        ],
      },
      { pressLatest: (key) => picked.push(key), closeLatest: () => {} },
    );
    const { headerRight } = options;
    if (typeof headerRight !== "function") throw new Error("no bar actions");
    render(<View>{headerRight({ canGoBack: true })}</View>);
    fireEvent.click(screen.getByTestId("bar-more"));
    fireEvent.click(screen.getByText("A-Z"));
    expect(picked).toEqual(["sort:a"]);
  });

  test("the button that ends a mode is drawn with its word and keeps the back arrow", () => {
    const pressed: string[] = [];
    const { headerLeft, headerRight } = androidBarOptionsOf(
      { buttons: [doneButtonSpec("Done", () => {})] },
      { pressLatest: (key) => pressed.push(key), closeLatest: () => {} },
    );
    if (typeof headerRight !== "function") throw new Error("no bar actions");
    render(<View>{headerRight({ canGoBack: true })}</View>);
    fireEvent.click(screen.getByText("Done"));
    expect(pressed).toEqual(["done"]);
    expect(headerLeft).toBeUndefined();
  });

  test.each([
    { key: "filter", label: "Filter", iconKey: "filter", opensPopover: true },
    { key: "create", label: "New lease", iconKey: "plus" },
  ])("the button $key is drawn and pressed like a menu button", (button) => {
    const pressed: string[] = [];
    const { headerRight } = androidBarOptionsOf(
      { buttons: [{ ...button, onPress: () => {} }] },
      { pressLatest: (key) => pressed.push(key), closeLatest: () => {} },
    );
    if (typeof headerRight !== "function") throw new Error("no bar actions");
    render(<View>{headerRight({ canGoBack: true })}</View>);
    fireEvent.click(screen.getByRole("button", { name: button.label }));
    expect(pressed).toEqual([button.key]);
  });

  test("the fallback sheet heads each section and checks the chosen rows", () => {
    const options = androidBarOptionsOf(
      {
        buttons: [
          {
            key: "filter",
            label: "Filter",
            iconKey: "filter",
            onPress: () => {},
            menu: [
              {
                key: "f:type:rent",
                label: "Rent",
                section: "Type",
                checked: true,
                onPress: () => {},
              },
              {
                key: "f:type:weg",
                label: "WEG",
                section: "Type",
                checked: false,
                onPress: () => {},
              },
              {
                key: "f:status:on",
                label: "Active",
                section: "Status",
                checked: false,
                onPress: () => {},
              },
            ],
          },
        ],
      },
      { pressLatest: () => {}, closeLatest: () => {} },
    );
    const { headerRight } = options;
    if (typeof headerRight !== "function") throw new Error("no bar actions");
    render(<View>{headerRight({ canGoBack: true })}</View>);
    fireEvent.click(screen.getByTestId("bar-filter"));
    expect(screen.getAllByRole("heading").map((node) => node.textContent)).toEqual([
      "Filter",
      "Type",
      "Status",
    ]);
    expect(screen.getByTestId("list-more-f:type:rent").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("list-more-f:type:weg").getAttribute("aria-checked")).toBe("false");
  });
});

function HideBackHarness({
  navigation,
  hideBack,
  onBridge,
}: Parameters<typeof BridgeHarness>[0] & { readonly hideBack: boolean }): ReactNode {
  onBridge(useHeaderBridge(navigation, () => ({}), "Titel", hideBack));
  return null;
}

describe("the back arrow the bridge keeps hidden", () => {
  const selection = {
    title: "2 ausgewählt",
    endLabel: "Auswahl beenden",
    onEnd: () => {},
    overflowLabel: "Mehr",
    overflow: [],
  };
  const editButton = { key: "edit", label: "Bearbeiten", onPress: () => {} };

  // setOptions merges like React Navigation: a later key, even undefined, replaces the earlier one.
  function mountBridge(hideBack: boolean): {
    readonly bridge: () => Bridge;
    readonly merged: () => NativeStackNavigationOptions;
  } {
    let options: NativeStackNavigationOptions = {};
    const navigation = {
      setOptions: (next: NativeStackNavigationOptions) => {
        options = { ...options, ...next };
      },
    };
    let bridge: Bridge | undefined;
    render(
      <HideBackHarness
        navigation={navigation}
        hideBack={hideBack}
        onBridge={(made) => (bridge = made)}
      />,
    );
    return {
      bridge: () => {
        if (bridge === undefined) throw new Error("no bridge");
        return bridge;
      },
      merged: () => options,
    };
  }

  test("stays hidden through header buttons and selection mode, on and off", () => {
    const { bridge, merged } = mountBridge(true);
    act(() => bridge().setSpec({ buttons: [editButton] }));
    expect(merged().headerBackVisible).toBe(false);
    act(() => bridge().setSpec({ selection }));
    expect(merged().headerBackVisible).toBe(false);
    act(() => bridge().setSpec({ buttons: [editButton] }));
    expect(merged().headerBackVisible).toBe(false);
  });

  test("without the hint the arrow returns once selection mode ends", () => {
    const { bridge, merged } = mountBridge(false);
    act(() => bridge().setSpec({ selection }));
    expect(merged().headerBackVisible).toBe(false);
    act(() => bridge().setSpec({ buttons: [editButton] }));
    expect(merged().headerBackVisible).toBeUndefined();
  });
});
