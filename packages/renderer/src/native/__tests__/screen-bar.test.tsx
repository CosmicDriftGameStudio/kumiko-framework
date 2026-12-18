import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement, ReactNode } from "react";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";
import type { HeaderButtonSpec } from "../header-bridge.ts";

await import("../test-setup/react-native-web-alias.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { useScreenBar } = await import("../screen-bar.ts");

afterEach(cleanup);

type Seen = {
  buttons: HeaderButtonSpec[][];
  titles: { title: string; look?: "small" }[];
  largeTitle: number;
};

function inBar(seen: Seen, node: ReactNode): ReactElement {
  return (
    <ScreenHeaderContext
      value={{
        setSpec: () => {},
        enableLargeTitle: () => {
          seen.largeTitle += 1;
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

const newSeen = (): Seen => ({ buttons: [], titles: [], largeTitle: 0 });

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
});
