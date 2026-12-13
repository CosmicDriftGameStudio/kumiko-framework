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

  test("the theme's destructive color changes it, so a light/dark switch resets the header", () => {
    const spec = {
      buttons: [{ key: "x", label: "Löschen", destructive: true, onPress: () => {} }],
    };
    expect(headerSignature(spec, "#ff453a")).not.toBe(headerSignature(spec, "#ff3b30"));
  });

  test("the accent color changes it too", () => {
    const spec = {
      buttons: [{ key: "x", label: "Sichern", emphasis: "prominent" as const, onPress: () => {} }],
    };
    expect(headerSignature(spec, undefined, "#111111")).not.toBe(
      headerSignature(spec, undefined, "#222222"),
    );
  });
});

describe("headerOptionsOf", () => {
  test("only a button that opens a popover carries the mark the iPad shell looks for", () => {
    const filter = { key: "filter", label: "Filter", opensPopover: true, onPress: () => {} };
    const items = headerOptionsOf(
      {
        buttons: [
          filter,
          { ...filter, menu: [] },
          { key: "create", label: "Neu", symbol: "plus", onPress: () => {} },
        ],
      },
      latest,
    ).unstable_headerRightItems?.({ tintColor: undefined, canGoBack: false });
    expect(items?.[0]).toMatchObject({ type: "button", identifier: "kumiko-popover" });
    expect(items?.[1]).not.toHaveProperty("identifier");
    expect(items?.[2]).not.toHaveProperty("identifier");
  });

  test("a prominent button takes the accent unless destructive or disabled", () => {
    const base = {
      key: "save",
      label: "Sichern",
      emphasis: "prominent" as const,
      onPress: () => {},
    };
    const items = headerOptionsOf(
      {
        buttons: [
          base,
          { ...base, key: "del", destructive: true },
          { ...base, key: "off", disabled: true },
        ],
      },
      { ...latest, destructiveColor: "#d00", accentColor: "#0a0" },
    ).unstable_headerRightItems?.({ tintColor: undefined, canGoBack: false });
    expect(items?.[0]).toMatchObject({ tintColor: "#0a0" });
    expect(items?.[1]).toMatchObject({ tintColor: "#d00" });
    expect(items?.[2]).not.toHaveProperty("tintColor");
  });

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

  test("checked, destructive and disabled entries become menu states, a section an inline submenu", () => {
    const options = headerOptionsOf(
      {
        buttons: [
          {
            key: "more",
            label: "More",
            symbol: "ellipsis.circle",
            onPress: () => {},
            menu: [
              { key: "s:a", label: "A-Z", section: "Sort by", checked: true, onPress: () => {} },
              { key: "s:b", label: "Z-A", section: "Sort by", checked: false, onPress: () => {} },
              {
                key: "x",
                label: "Delete all",
                destructive: true,
                disabled: true,
                onPress: () => {},
              },
            ],
          },
        ],
      },
      latest,
    );
    const [item] =
      options.unstable_headerRightItems?.({ tintColor: undefined, canGoBack: false }) ?? [];
    if (item?.type !== "menu") throw new Error("no menu");
    expect(item.menu.items).toMatchObject([
      {
        type: "submenu",
        label: "Sort by",
        inline: true,
        items: [
          { label: "A-Z", state: "on" },
          { label: "Z-A", state: "off" },
        ],
      },
      { type: "action", label: "Delete all", destructive: true, disabled: true },
    ]);
  });

  test("the check state is part of the header's look", () => {
    const entry = { key: "s:a", label: "A-Z", onPress: () => {} };
    const spec = (checked: boolean) => ({
      buttons: [{ key: "more", label: "More", onPress: () => {}, menu: [{ ...entry, checked }] }],
    });
    expect(headerSignature(spec(true))).not.toBe(headerSignature(spec(false)));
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
    const store = sheetStoreOf(
      { setSpec: (spec) => void specs.push(spec) },
      { title: "Detail", saveLabel: "Speichern" },
    );
    store.set({ label: "Öffnen", disabled: false, loading: true, onPress: () => {} });
    store.set(null);
    expect(specs[0]).toMatchObject({
      buttons: [{ key: "main", label: "Öffnen", emphasis: "prominent", disabled: true }],
    });
    expect(specs[1]).toEqual({ buttons: [] });
  });

  test("a label that repeats the sheet title is announced as Save", () => {
    const specs: unknown[] = [];
    const store = sheetStoreOf(
      { setSpec: (spec) => void specs.push(spec) },
      { title: "Wartung planen", saveLabel: "Speichern" },
    );
    store.set({ label: "Wartung planen", disabled: false, loading: false, onPress: () => {} });
    expect(specs[0]).toMatchObject({ buttons: [{ key: "main", label: "Speichern" }] });
  });
});
