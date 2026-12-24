import { describe, expect, test } from "bun:test";
import { type ReactNode, useEffect } from "react";
import { render } from "../../web/__tests__/test-utils.tsx";
import type { HeaderButtonSpec } from "../header-bridge.ts";
import type { ScreenBarOptions } from "../screen-bar.ts";
import { recordedHeader, renderNative } from "./native-test-utils.tsx";

const { useScreenBar } = await import("../screen-bar.ts");

function Bar({
  options,
  onEffect,
}: {
  options: ScreenBarOptions;
  onEffect?: () => void;
}): ReactNode {
  useScreenBar(options);
  useEffect(() => onEffect?.(), [onEffect]);
  return null;
}

/** `title` is the one the header already knows. */
function renderBar(options: ScreenBarOptions, title?: string) {
  const { specs, setSpec } = recordedHeader();
  const buttons: HeaderButtonSpec[][] = [];
  const titles: { title: string; look: "small" | undefined }[] = [];
  const order: string[] = [];
  const header = {
    setSpec,
    enableLargeTitle: () => void order.push("large title"),
    setTitle: (title: string, look?: "small") => void titles.push({ title, look }),
    setExtraButtons: (next: readonly HeaderButtonSpec[]) => void buttons.push([...next]),
    ...(title !== undefined && { title }),
  };
  const onEffect = () => void order.push("passive effect");
  const view = renderNative(<Bar options={options} onEffect={onEffect} />, { header });
  const update = (next: ScreenBarOptions) =>
    view.update(<Bar options={next} onEffect={onEffect} />);
  return { specs, buttons, titles, order, update, unmount: view.unmount };
}

const report = (disabled: boolean): ScreenBarOptions => ({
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

describe("useScreenBar", () => {
  test("sets the title, the locked confirm button and the menu as the last button", () => {
    const seen = renderBar(report(true));
    // The large title is on before passive effects run, i.e. before the first paint.
    expect(seen.order).toEqual(["large title", "passive effect"]);
    expect(seen.titles).toEqual([{ title: "New report", look: undefined }]);
    const bar = seen.buttons.at(-1) ?? [];
    expect(bar.map((button) => button.key)).toEqual(["save", "screen-bar-menu"]);
    expect(bar[0]).toMatchObject({ symbol: "checkmark", emphasis: "prominent", disabled: true });
    expect(bar[1]?.menu?.map((entry) => entry.key)).toEqual(["discard"]);
    // Without search the header spec stays untouched.
    expect(seen.specs).toEqual([]);
  });

  test("follows a change and clears the bar on unmount", () => {
    const seen = renderBar(report(true));
    seen.update(report(false));
    expect(seen.buttons.at(-1)?.[0]?.disabled).toBe(false);
    seen.unmount();
    expect(seen.buttons.at(-1)).toEqual([]);
  });

  test.each<[string, ScreenBarOptions, known: string | undefined, small: string[]]>([
    ["with an own title", { title: "Reply", titleMode: "inline" }, undefined, ["Reply"]],
    ["without an own title keeps the known one", { titleMode: "inline" }, "Inbox", ["Inbox"]],
    ["without any title sets nothing", { titleMode: "inline" }, undefined, []],
  ])("an inline bar %s small", (_name, options, known, small) => {
    const seen = renderBar(options, known);
    expect(seen.titles).toEqual(small.map((title) => ({ title, look: "small" })));
    expect(seen.order).not.toContain("large title");
  });

  test("outside a navigator nothing happens", () => {
    const options = { title: "Reply", titleMode: "inline" } as const;
    expect(() => render(<Bar options={options} />)).not.toThrow();
  });

  test("search reaches the header, reports to the newest handler and goes on unmount", () => {
    const typed: string[] = [];
    const searching = (tag: string): ScreenBarOptions => ({
      title: "List",
      search: { placeholder: "Search...", onChangeText: (text) => typed.push(`${tag}:${text}`) },
    });
    const seen = renderBar(searching("a"));
    expect(seen.specs.at(-1)?.search?.placeholder).toBe("Search");
    seen.update(searching("b"));
    seen.specs.at(-1)?.search?.onChangeText("abc");
    expect(typed).toEqual(["b:abc"]);
    seen.unmount();
    expect(seen.specs.at(-1)).toEqual({});
  });
});
