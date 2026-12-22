import { afterEach, describe, expect, test } from "bun:test";
import { type ReactElement, type ReactNode, useEffect } from "react";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";
import type { HeaderButtonSpec, HeaderSpec } from "../header-bridge.ts";

await import("../test-setup/react-native-web-alias.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { useScreenBar } = await import("../screen-bar.ts");

afterEach(cleanup);

type Seen = {
  buttons: HeaderButtonSpec[][];
  titles: { title: string; look?: "small" }[];
  largeTitle: number;
  specs: HeaderSpec[];
  order: string[];
};

function inBar(seen: Seen, node: ReactNode): ReactElement {
  return (
    <ScreenHeaderContext
      value={{
        setSpec: (spec) => seen.specs.push(spec),
        enableLargeTitle: () => {
          seen.largeTitle += 1;
          seen.order.push("large-title");
        },
        setTitle: (title, look) => seen.titles.push({ title, ...(look && { look }) }),
        setExtraButtons: (buttons) => seen.buttons.push([...buttons]),
      }}
    >
      {node}
    </ScreenHeaderContext>
  );
}

function Inline(): ReactNode {
  useScreenBar({ title: "Reply", titleMode: "inline" });
  return null;
}

const newSeen = (): Seen => ({ buttons: [], titles: [], largeTitle: 0, specs: [], order: [] });

function Screen({ disabled }: { readonly disabled: boolean }): ReactNode {
  useScreenBar({
    title: "New report",
    titleMode: "large",
    buttons: [
      {
        key: "save",
        label: "Save",
        symbol: "checkmark",
        emphasis: "prominent",
        disabled,
        onPress: () => {},
      },
    ],
    menu: [{ key: "discard", label: "Discard", destructive: true, onPress: () => {} }],
  });
  return null;
}

function Probe({ seen }: { readonly seen: Seen }): ReactNode {
  useScreenBar({ title: "List", titleMode: "large" });
  useEffect(() => {
    seen.order.push("passive-effect");
  }, [seen]);
  return null;
}

function Searching({ tag, typed }: { readonly tag: string; readonly typed: string[] }): ReactNode {
  useScreenBar({
    title: "List",
    search: { placeholder: "Search...", onChangeText: (text) => typed.push(`${tag}:${text}`) },
  });
  return null;
}

function InlineOnly(): ReactNode {
  useScreenBar({ titleMode: "inline" });
  return null;
}

describe("useScreenBar", () => {
  test("sets the title, the locked confirm button and the menu as the last button", () => {
    const seen = newSeen();
    render(inBar(seen, <Screen disabled />));
    expect(seen.largeTitle).toBe(1);
    expect(seen.titles).toEqual([{ title: "New report" }]);
    const bar = seen.buttons.at(-1) ?? [];
    expect(bar.map((button) => button.key)).toEqual(["save", "screen-bar-menu"]);
    expect(bar[0]).toMatchObject({ symbol: "checkmark", emphasis: "prominent", disabled: true });
    expect(bar[1]?.menu?.map((entry) => entry.key)).toEqual(["discard"]);
  });

  test("follows a change and clears the bar on unmount", () => {
    const seen = newSeen();
    const view = render(inBar(seen, <Screen disabled />));
    view.rerender(inBar(seen, <Screen disabled={false} />));
    expect(seen.buttons.at(-1)?.[0]?.disabled).toBe(false);
    view.unmount();
    expect(seen.buttons.at(-1)).toEqual([]);
  });

  test("an inline title stays small and outside a navigator nothing happens", () => {
    const seen = newSeen();
    render(inBar(seen, <Inline />));
    expect(seen.titles).toEqual([{ title: "Reply", look: "small" }]);
    expect(seen.largeTitle).toBe(0);
    cleanup();
    expect(() => render(<Inline />)).not.toThrow();
  });

  test("inline without an own title keeps the known title small, without a known one nothing happens", () => {
    const titles: unknown[] = [];
    const control = {
      setSpec: () => {},
      enableLargeTitle: () => {},
      setTitle: (title: string, look?: "small") => titles.push({ title, look }),
    };
    render(
      <ScreenHeaderContext value={control}>
        <InlineOnly />
      </ScreenHeaderContext>,
    );
    expect(titles).toEqual([]);
    cleanup();
    render(
      <ScreenHeaderContext value={{ ...control, title: "Inbox" }}>
        <InlineOnly />
      </ScreenHeaderContext>,
    );
    expect(titles).toEqual([{ title: "Inbox", look: "small" }]);
  });

  test("the large title is on before passive effects run, i.e. before the first paint", () => {
    const seen = newSeen();
    render(inBar(seen, <Probe seen={seen} />));
    expect(seen.order).toEqual(["large-title", "passive-effect"]);
  });

  test("search reaches the header, reports input with the newest handler and goes on unmount", () => {
    const seen = newSeen();
    const typed: string[] = [];
    const view = render(inBar(seen, <Searching tag="a" typed={typed} />));
    const shown = (): HeaderSpec | undefined => seen.specs.at(-1);
    expect(shown()?.search?.placeholder).toBe("Search");
    view.rerender(inBar(seen, <Searching tag="b" typed={typed} />));
    shown()?.search?.onChangeText("abc");
    expect(typed).toEqual(["b:abc"]);
    view.unmount();
    expect(seen.specs.at(-1)).toEqual({});
  });

  test("without search the header spec stays untouched", () => {
    const seen = newSeen();
    render(inBar(seen, <Screen disabled />));
    expect(seen.specs).toEqual([]);
  });
});
