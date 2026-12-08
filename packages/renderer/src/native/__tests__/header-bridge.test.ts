import { describe, expect, mock, test } from "bun:test";

await import("../test-setup/react-native-web-alias.ts");
const { headerOptionsOf, headerSignature, sheetStoreOf } = await import("../header-bridge.ts");

const press = mock((_key: string) => {});
const latest = { pressLatest: press, searchLatest: mock((_text: string) => {}) };

describe("headerSignature", () => {
  test("handlers do not change it, label and lock do", () => {
    const button = { key: "create", label: "Neu", symbol: "plus" as const, onPress: () => {} };
    const same = headerSignature({ buttons: [button] });
    expect(headerSignature({ buttons: [{ ...button, onPress: () => {} }] })).toBe(same);
    expect(headerSignature({ buttons: [{ ...button, disabled: true }] })).not.toBe(same);
    expect(headerSignature({ buttons: [{ ...button, label: "Anlegen" }] })).not.toBe(same);
  });
});

describe("headerOptionsOf", () => {
  test("a create button is a system item with the plus symbol and the action's label", () => {
    const options = headerOptionsOf(
      { buttons: [{ key: "create", label: "Vorfall öffnen", symbol: "plus", onPress: () => {} }] },
      latest,
    );
    const [item] =
      options.unstable_headerRightItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    expect(item).toMatchObject({
      type: "button",
      label: "Vorfall öffnen",
      accessibilityLabel: "Vorfall öffnen",
      icon: { type: "sfSymbol", name: "plus" },
    });
    if (item?.type !== "button") throw new Error("no button");
    item.onPress();
    expect(press).toHaveBeenCalledWith("create");
  });

  test("a menu entry carries its symbol into the system menu", () => {
    const options = headerOptionsOf(
      {
        buttons: [
          {
            key: "create",
            label: "Neu",
            symbol: "plus",
            onPress: () => {},
            menu: [{ key: "create:a", label: "Notiz", symbol: "bell", onPress: () => {} }],
          },
        ],
      },
      latest,
    );
    const [item] =
      options.unstable_headerRightItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    if (item?.type !== "menu") throw new Error("no menu");
    expect(item.menu.items[0]).toMatchObject({
      label: "Notiz",
      icon: { type: "sfSymbol", name: "bell" },
    });
  });

  test("menu entries of one section become an inline submenu titled by it", () => {
    const entry = (key: string, section?: string) => ({
      key,
      label: key,
      ...(section !== undefined && { section }),
      onPress: () => {},
    });
    const options = headerOptionsOf(
      {
        buttons: [
          {
            key: "create",
            label: "Neu",
            onPress: () => {},
            menu: [entry("a", "Betrieb"), entry("b", "Betrieb"), entry("c", "Regeln")],
          },
        ],
      },
      latest,
    );
    const [item] =
      options.unstable_headerRightItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    if (item?.type !== "menu") throw new Error("no menu");
    expect(item.menu.items).toMatchObject([
      { type: "submenu", label: "Betrieb", inline: true, items: [{ label: "a" }, { label: "b" }] },
      { type: "submenu", label: "Regeln", inline: true, items: [{ label: "c" }] },
    ]);
  });

  test("a search spec becomes the system search field with the placeholder", () => {
    const options = headerOptionsOf(
      { search: { placeholder: "Suchen…", onChangeText: () => {} } },
      latest,
    );
    expect(options.headerSearchBarOptions).toMatchObject({
      placeholder: "Suchen…",
      placement: "automatic",
    });
  });
});

describe("sheetStoreOf", () => {
  test("the main action is one prominent button, locked while it loads, and null removes it", () => {
    const specs: unknown[] = [];
    const store = sheetStoreOf({ setSpec: (spec) => void specs.push(spec) });
    store.set({ label: "Öffnen", disabled: false, loading: true, onPress: () => {} });
    store.set(null);
    expect(specs[0]).toMatchObject({
      buttons: [{ key: "main", label: "Öffnen", emphasis: "prominent", disabled: true }],
    });
    expect(specs[1]).toEqual({ buttons: [] });
  });
});
