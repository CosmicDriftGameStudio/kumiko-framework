import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls, SystemMenuAction } from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { SidebarSearchRow } = await import("../sidebar-search.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");

afterEach(cleanup);

type MenuProps = ComponentProps<NonNullable<NativeSystemControls["Menu"]>>;
const seen: (readonly SystemMenuAction[])[] = [];
let pick: (id: string) => void = () => {};

function RecordingMenu({ actions, onPick, children }: MenuProps) {
  seen.push(actions);
  pick = onPick;
  return <>{children}</>;
}

describe("SidebarSearchRow plus menu", () => {
  test("a disabled entry reaches the system menu disabled and is never picked", () => {
    const onPress = mock(() => {});
    render(
      <SystemControlsContext value={{ Menu: RecordingMenu }}>
        <SidebarSearchRow
          placeholder="Search"
          onChangeText={() => {}}
          createButton={{
            key: "create",
            label: "New",
            symbol: "plus",
            onPress: () => {},
            menu: [{ key: "a", label: "New note", disabled: true, onPress }],
          }}
        />
      </SystemControlsContext>,
    );
    expect(seen.at(-1)?.[0]).toMatchObject({ id: "a", disabled: true });
    pick("a");
    expect(onPress).not.toHaveBeenCalled();
  });
});
