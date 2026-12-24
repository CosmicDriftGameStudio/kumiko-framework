import { afterEach, describe, expect, mock, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const trigger = mock((_type: string) => {});
mock.module("react-native-haptic-feedback", () => ({ default: { trigger } }));
mock.module("react-native-screens", () => ({ FullWindowOverlay: () => null }));
function MockMenuView({
  actions,
  onPressAction,
  children,
}: {
  readonly actions: readonly { id: string; title: string; state: string }[];
  readonly onPressAction: (event: { nativeEvent: { event: string } }) => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div data-testid="menu" data-actions={JSON.stringify(actions)}>
      <button
        type="button"
        data-testid="pick"
        onClick={() => onPressAction({ nativeEvent: { event: "b" } })}
      />
      {children}
    </div>
  );
}
mock.module("@react-native-menu/menu", () => ({ MenuView: MockMenuView }));
const PICKED = new Date(2026, 5, 8, 0, 30);
const PICKED_LOCAL = Temporal.PlainDateTime.from("2026-06-08T00:30");
function MockDateTimePicker(props: {
  readonly mode: string;
  readonly display: string;
  readonly disabled?: boolean;
  readonly locale?: string;
  readonly minimumDate?: Date;
  readonly value: Date;
  readonly accessibilityLabel: string;
  readonly accentColor?: string;
  readonly onValueChange: (event: { type: string }, date: Date) => void;
  readonly onDismiss?: () => void;
}): ReactNode {
  return (
    <div
      data-testid="picker"
      data-mode={props.mode}
      data-display={props.display}
      data-locale={props.locale}
      data-disabled={String(props.disabled)}
      data-min={props.minimumDate?.getTime()}
      data-value={`${props.value.getFullYear()}-${props.value.getMonth() + 1}-${props.value.getDate()} ${props.value.getHours()}:${props.value.getMinutes()}`}
      data-label={props.accessibilityLabel}
      data-accent={props.accentColor}
    >
      <button
        type="button"
        data-testid="set"
        onClick={() => props.onValueChange({ type: "set" }, PICKED)}
      />
      <button type="button" data-testid="dismiss" onClick={() => props.onDismiss?.()} />
    </div>
  );
}
// The module mock outlives this file when test files share a process, so it also carries the
// Android export the Android control tests import.
mock.module("@react-native-community/datetimepicker", () => ({
  default: MockDateTimePicker,
  DateTimePickerAndroid: { open: () => {} },
}));
function PassThrough({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}
function MockSegmentedControl(props: {
  readonly values: readonly string[];
  readonly selectedIndex: number;
  readonly accessibilityLabel?: string;
  readonly onChange: (event: { nativeEvent: { selectedSegmentIndex: number } }) => void;
}): ReactNode {
  return (
    <div
      data-testid="segments"
      data-values={JSON.stringify(props.values)}
      data-selected={props.selectedIndex}
      data-label={props.accessibilityLabel}
    >
      <button
        type="button"
        data-testid="segment-1"
        onClick={() => props.onChange({ nativeEvent: { selectedSegmentIndex: 1 } })}
      />
    </div>
  );
}
mock.module("@react-native-segmented-control/segmented-control", () => ({
  default: MockSegmentedControl,
}));
mock.module("react-native-gesture-handler", () => ({
  GestureHandlerRootView: PassThrough,
  GestureDetector: PassThrough,
  usePanGesture: () => ({}),
}));
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: PassThrough }));

await import("../../native/test-setup/react-native-web-alias.ts");
const { iosSystemControls, menuEntriesOf } = await import("../ios-system-controls.tsx");
const { sfSymbolFor } = await import("../symbols.ts");
const { NAV_ICON_KEYS } = await import("@cosmicdrift/kumiko-types/nav-icon");

afterEach(cleanup);

describe("iosSystemControls", () => {
  test("the menu maps actions to system menu entries and reports the picked id", () => {
    const { Menu } = iosSystemControls;
    const onPick = mock((_id: string) => {});
    if (Menu === undefined) throw new Error("no menu");
    render(
      <Menu
        actions={[
          { id: "a", title: "Alpha", checked: true },
          { id: "b", title: "Beta" },
        ]}
        onPick={onPick}
      >
        <span />
      </Menu>,
    );
    const actions = JSON.parse(screen.getByTestId("menu").getAttribute("data-actions") ?? "[]");
    expect(actions.map((a: { id: string; state: string }) => [a.id, a.state])).toEqual([
      ["a", "on"],
      ["b", "off"],
    ]);
    screen.getByTestId("pick").click();
    expect(onPick).toHaveBeenCalledWith("b");
  });

  test("destructive entries sit last in their own inline group, red", () => {
    const { Menu } = iosSystemControls;
    if (Menu === undefined) throw new Error("no menu");
    render(
      <Menu
        actions={[
          { id: "wipe", title: "Delete", destructive: true },
          { id: "open", title: "Open" },
        ]}
        onPick={() => {}}
      >
        <span />
      </Menu>,
    );
    const groups = JSON.parse(screen.getByTestId("menu").getAttribute("data-actions") ?? "[]");
    expect(
      groups.map((g: { displayInline: boolean; subactions: { id: string }[] }) => [
        g.displayInline,
        g.subactions.map((a) => a.id),
      ]),
    ).toEqual([
      [true, ["open"]],
      [true, ["wipe"]],
    ]);
    expect(groups[1].subactions[0].attributes.destructive).toBe(true);
  });

  test("haptic kinds map to the system feedback", () => {
    iosSystemControls.haptic?.("success");
    iosSystemControls.haptic?.("impact");
    expect(trigger.mock.calls.map((call) => call[0])).toEqual([
      "notificationSuccess",
      "impactMedium",
    ]);
  });

  test("the table translates a neutral key, knows every menu icon and draws nothing for the unknown", () => {
    expect(sfSymbolFor("bell")).toBe("bell");
    expect(sfSymbolFor("chevron-up-down")).toBe("chevron.up.chevron.down");
    expect(NAV_ICON_KEYS.filter((key) => sfSymbolFor(key) === undefined)).toEqual([]);
    expect(sfSymbolFor("no-such-icon")).toBeUndefined();
    expect(sfSymbolFor("constructor")).toBeUndefined();
    expect(iosSystemControls.Symbol).toBeUndefined();
  });
});

describe("iosSystemControls SegmentedControl", () => {
  test("shows the values with the selection and reports the picked index", () => {
    const { SegmentedControl } = iosSystemControls;
    if (SegmentedControl === undefined) throw new Error("no segmented control");
    const onChange = mock((_index: number) => {});
    render(
      <SegmentedControl
        values={["Alpha", "Beta"]}
        selectedIndex={0}
        onChange={onChange}
        accessibilityLabel="Tabs"
      />,
    );
    const segments = screen.getByTestId("segments");
    expect(segments.getAttribute("data-values")).toBe('["Alpha","Beta"]');
    expect(segments.getAttribute("data-selected")).toBe("0");
    expect(segments.getAttribute("data-label")).toBe("Tabs");
    screen.getByTestId("segment-1").click();
    expect(onChange).toHaveBeenCalledWith(1);
  });
});

describe("iosSystemControls DateTimePicker", () => {
  test("renders the compact system picker and passes the bounds through", () => {
    const { DateTimePicker } = iosSystemControls;
    if (DateTimePicker === undefined) throw new Error("no picker");
    const minimumDate = Temporal.PlainDateTime.from("2026-01-01T00:00");
    render(
      <DateTimePicker
        value={PICKED_LOCAL}
        mode="time"
        minimumDate={minimumDate}
        locale="de-DE"
        disabled
        accessibilityLabel="Start"
        accentColor="#7c3aed"
        onChange={() => {}}
      />,
    );
    const picker = screen.getByTestId("picker");
    expect(picker.getAttribute("data-mode")).toBe("time");
    expect(picker.getAttribute("data-display")).toBe("compact");
    expect(picker.getAttribute("data-locale")).toBe("de-DE");
    expect(picker.getAttribute("data-disabled")).toBe("true");
    expect(picker.getAttribute("data-min")).toBe(String(new Date(2026, 0, 1).getTime()));
    expect(picker.getAttribute("data-value")).toBe("2026-6-8 0:30");
    expect(picker.getAttribute("data-label")).toBe("Start");
    expect(picker.getAttribute("data-accent")).toBe("#7c3aed");
  });

  test("only a confirmed pick reaches onChange, a dismissal does not", () => {
    const { DateTimePicker } = iosSystemControls;
    if (DateTimePicker === undefined) throw new Error("no picker");
    const onChange = mock((_next: Temporal.PlainDateTime) => {});
    render(
      <DateTimePicker
        value={PICKED_LOCAL}
        mode="date"
        accessibilityLabel="Start"
        onChange={onChange}
      />,
    );
    screen.getByTestId("dismiss").click();
    expect(onChange).not.toHaveBeenCalled();
    screen.getByTestId("set").click();
    expect(onChange.mock.calls[0]?.[0]?.toString()).toBe("2026-06-08T00:30:00");
  });
});

describe("menuEntriesOf sections", () => {
  test("entries of one section become an inline group titled by it", () => {
    const entries = menuEntriesOf([
      { id: "a", title: "A", section: "Betrieb" },
      { id: "b", title: "B", section: "Betrieb" },
      { id: "c", title: "C", section: "Regeln" },
    ]);
    expect(entries.map((e) => [e.title, e.displayInline, e.subactions?.map((s) => s.id)])).toEqual([
      ["Betrieb", true, ["a", "b"]],
      ["Regeln", true, ["c"]],
    ]);
  });
});
