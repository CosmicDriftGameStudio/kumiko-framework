import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import type { InputProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { COLORS } = await import("../palette.ts");
const { NativeThemeProvider } = await import("../theme.tsx");
const { onPlatform, setPlatform } = await import("./native-test-utils.tsx");

afterEach(() => {
  cleanup();
  setSystemTime();
});

// Half past midnight: a toISOString-based date would land on the previous day east of UTC.
const PICKED_DAY = Temporal.PlainDateTime.from("2026-06-09T00:30:00");
const PICKED_TIME = Temporal.PlainDateTime.from("2026-01-01T21:09:00");

type FakePickerProps = {
  readonly value: Temporal.PlainDateTime;
  readonly mode: "date" | "time";
  readonly minimumDate?: Temporal.PlainDateTime;
  readonly maximumDate?: Temporal.PlainDateTime;
  readonly disabled?: boolean;
  readonly accessibilityLabel: string;
  readonly accentColor?: string;
  readonly onChange: (next: Temporal.PlainDateTime) => void;
};

function FakePicker(props: FakePickerProps): ReactNode {
  return (
    <fieldset
      data-testid={`picker-${props.mode}`}
      data-label={props.accessibilityLabel}
      data-mode={props.mode}
      data-value={props.value.toString()}
      data-min={props.minimumDate?.toString()}
      data-max={props.maximumDate?.toString()}
      data-accent={props.accentColor}
    >
      <button
        type="button"
        aria-label={`pick ${props.mode}`}
        onClick={() => props.onChange(props.mode === "date" ? PICKED_DAY : PICKED_TIME)}
      />
      <button
        type="button"
        aria-label={`keep ${props.mode}`}
        onClick={() => props.onChange(props.value)}
      />
    </fieldset>
  );
}

function WithPicker({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <SystemControlsContext.Provider value={{ DateTimePicker: FakePicker }}>
      {children}
    </SystemControlsContext.Provider>
  );
}

const renderWithPicker = (ui: ReactNode) => render(<WithPicker>{ui}</WithPicker>);

type Emit<T> = (next: T) => void;
type Zoned = { readonly at: string; readonly tz: string };

const spy = <T = string | undefined>() => mock<Emit<T>>(() => {});
const noop = () => {};

function DateHarness({
  initial,
  onChange = noop,
  ...input
}: {
  readonly initial: string;
  readonly onChange?: Emit<string | undefined>;
  readonly min?: string;
  readonly max?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly locale?: string;
}): ReactNode {
  const [value, setValue] = useState(initial);
  return (
    <NativeField id="due" label="Due">
      <NativeInput
        kind="date"
        id="due"
        name="due"
        value={value}
        {...input}
        onChange={(next) => {
          setValue(next ?? "");
          onChange(next);
        }}
      />
    </NativeField>
  );
}

function TimestampHarness({
  initial,
  onChange = noop,
  ...input
}: {
  readonly initial: string;
  readonly onChange?: Emit<string | undefined>;
  readonly wallClock?: boolean;
  readonly min?: string;
  readonly max?: string;
  readonly locale?: string;
}): ReactNode {
  const [value, setValue] = useState(initial);
  return (
    <NativeField id="start" label="Start">
      <NativeInput
        kind="timestamp"
        id="start"
        name="start"
        value={value}
        {...input}
        onChange={(next) => {
          setValue(next ?? "");
          onChange(next);
        }}
      />
    </NativeField>
  );
}

type LocatedValue = Extract<InputProps, { kind: "locatedTimestamp" }>["value"];

function LocatedHarness(props: {
  readonly initial: LocatedValue;
  readonly onChange: Emit<Zoned | undefined>;
}): ReactNode {
  const [value, setValue] = useState<LocatedValue>(props.initial);
  return (
    <NativeField id="meet" label="Meeting">
      <NativeInput
        kind="locatedTimestamp"
        id="meet"
        name="meet"
        value={value}
        onChange={(next) => {
          setValue(next ?? "");
          props.onChange(next);
        }}
      />
    </NativeField>
  );
}

function TzHarness(props: { readonly onChange: Emit<string | undefined> }): ReactNode {
  const [value, setValue] = useState("");
  return (
    <NativeField id="zone" label="Zone">
      <NativeInput
        kind="tz"
        id="zone"
        name="zone"
        value={value}
        onChange={(next) => {
          setValue(next ?? "");
          props.onChange(next);
        }}
      />
    </NativeField>
  );
}

const lastEmit = <T,>(emitted: {
  readonly mock: { readonly calls: readonly (readonly [T])[] };
}): T | undefined => emitted.mock.calls.at(-1)?.[0];

const click = (name: string) => userEvent.setup().click(screen.getByRole("button", { name }));
const attribute = (testId: string, name: string) => screen.getByTestId(testId).getAttribute(name);
const textbox = (name: string) => screen.getByRole("textbox", { name });
const enter = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const local = (...parts: [number, number, number, number, number]) => new Date(...parts).getTime();
const instant = (emitted: string | undefined) => new Date(emitted ?? "").getTime();

describe("date input with a system picker", () => {
  test("shows the stored day and emits the picked day from local parts, without a zone shift", async () => {
    const onChange = spy();
    renderWithPicker(<DateHarness initial="2026-06-08" onChange={onChange} />);
    expect(attribute("picker-date", "data-mode")).toBe("date");
    expect(attribute("picker-date", "data-value")).toBe("2026-06-08T00:00:00");
    await click("pick date");
    expect(onChange).toHaveBeenCalledWith("2026-06-09");
  });

  test("an empty value shows the placeholder; pressing starts at today", async () => {
    setSystemTime(new Date(2026, 5, 8, 14, 20));
    const onChange = spy();
    renderWithPicker(<DateHarness initial="" onChange={onChange} />);
    expect(screen.queryByTestId("picker-date")).toBeNull();
    await click("Choose");
    expect(onChange).toHaveBeenCalledWith("2026-06-08");
    expect(attribute("picker-date", "data-value")).toBe("2026-06-08T00:00:00");
  });

  test("an optional value can be cleared and then started again", async () => {
    const onChange = spy();
    renderWithPicker(<DateHarness initial="2026-06-08" onChange={onChange} />);
    await click("Clear");
    expect(onChange).toHaveBeenCalledWith(undefined);
    expect(screen.queryByTestId("picker-date")).toBeNull();
    screen.getByRole("button", { name: "Choose" });
  });

  test("a required value has no clear button", () => {
    renderWithPicker(<DateHarness initial="2026-06-08" required />);
    screen.getByTestId("picker-date");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  test("a disabled empty field cannot be started", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = spy();
    renderWithPicker(<DateHarness initial="" disabled onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Choose" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  test("min and max reach the picker as local dates", () => {
    renderWithPicker(<DateHarness initial="2026-06-08" min="2026-01-01" max="2026-12-31" />);
    expect(attribute("picker-date", "data-min")).toBe("2026-01-01T00:00:00");
    expect(attribute("picker-date", "data-max")).toBe("2026-12-31T00:00:00");
  });
});

describe("timestamp input with a system picker", () => {
  test("a UTC instant keeps its day, takes the picked time and is emitted with Z", async () => {
    const onChange = spy();
    renderWithPicker(<TimestampHarness initial="2026-06-08T19:09:00Z" onChange={onChange} />);
    expect(attribute("picker-date", "data-mode")).toBe("date");
    expect(attribute("picker-time", "data-mode")).toBe("time");
    await click("pick time");
    const emitted = lastEmit(onChange);
    const shown = new Date("2026-06-08T19:09:00Z");
    const expected = local(shown.getFullYear(), shown.getMonth(), shown.getDate(), 21, 9);
    expect(emitted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(instant(emitted)).toBe(expected);
  });

  test("confirming the shown day of a stored instant with seconds emits nothing", async () => {
    const onChange = spy();
    renderWithPicker(<TimestampHarness initial="2026-12-09T06:26:41.512Z" onChange={onChange} />);
    await click("keep date");
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a wall-clock value is emitted without an offset", async () => {
    const onChange = spy();
    renderWithPicker(<TimestampHarness initial="2026-06-08T10:00" wallClock onChange={onChange} />);
    await click("pick time");
    expect(onChange).toHaveBeenCalledWith("2026-06-08T21:09");
    await click("pick date");
    expect(lastEmit(onChange)).toBe("2026-06-09T21:09");
  });

  test("an empty value starts at the next full hour", async () => {
    setSystemTime(new Date(2026, 5, 8, 14, 20));
    const utc = spy();
    renderWithPicker(<TimestampHarness initial="" onChange={utc} />);
    await click("Choose");
    expect(instant(lastEmit(utc))).toBe(local(2026, 5, 8, 15, 0));
    cleanup();
    const wall = spy();
    renderWithPicker(<TimestampHarness initial="" wallClock onChange={wall} />);
    await click("Choose");
    expect(wall).toHaveBeenCalledWith("2026-06-08T15:00");
  });

  describe("per platform and look", () => {
    onPlatform("ios");

    const brand = { ...COLORS, brandLook: true };
    const renderThemed = (theme: typeof COLORS, field: ReactNode) =>
      render(
        <NativeThemeProvider theme={theme}>
          <WithPicker>{field}</WithPicker>
        </NativeThemeProvider>,
      );

    test("date and time take the app's primary color as accent in the brand and system look, else the platform's own", () => {
      const accentOn = (os: "ios" | "android", theme: typeof COLORS): string | undefined => {
        setPlatform(os);
        const field = <TimestampHarness initial="2026-06-08T10:00:00Z" />;
        const { unmount } = renderThemed(theme, field);
        const accent = screen.getByTestId("picker-date").dataset["accent"];
        unmount();
        return accent;
      };
      expect(accentOn("android", brand)).toBe(COLORS.primary);
      expect(accentOn("ios", { ...COLORS })).toBe(COLORS.primary);
      expect(accentOn("android", { ...COLORS })).toBeUndefined();
    });

    test("an empty date is the tinted word without a grey pill on the system look, a pill in the brand look", () => {
      const pillOn = (theme: typeof COLORS): string => {
        setPlatform("ios");
        const { unmount } = renderThemed(theme, <DateHarness initial="" />);
        const { backgroundColor } = getComputedStyle(
          screen.getAllByRole("button", { name: "Choose" })[0] as HTMLElement,
        );
        unmount();
        return backgroundColor;
      };
      const system = pillOn({ ...COLORS });
      expect(system).toBe("rgba(0, 0, 0, 0.00)");
      expect(pillOn(brand)).not.toBe(system);
    });
  });

  test("min and max reach the date picker", () => {
    renderWithPicker(
      <TimestampHarness
        initial="2026-06-08T10:00"
        wallClock
        min="2026-06-01T08:00"
        max="2026-06-30T18:00"
      />,
    );
    expect(attribute("picker-date", "data-min")).toBe("2026-06-01T08:00:00");
    expect(attribute("picker-date", "data-max")).toBe("2026-06-30T18:00:00");
  });

  test("the time picker gets a bound only on the day of that bound", () => {
    renderWithPicker(
      <TimestampHarness
        initial="2026-06-01T10:00"
        wallClock
        min="2026-06-01T08:00"
        max="2026-06-30T18:00"
      />,
    );
    expect(attribute("picker-time", "data-min")).toBe("2026-06-01T08:00:00");
    expect(attribute("picker-time", "data-max")).toBeNull();
  });

  test("a picked time before the minimum is raised to it", async () => {
    const onChange = spy();
    renderWithPicker(
      <TimestampHarness
        initial="2026-06-08T10:00"
        wallClock
        min="2026-06-08T22:00"
        onChange={onChange}
      />,
    );
    await click("pick time");
    expect(onChange).toHaveBeenCalledWith("2026-06-08T22:00");
  });
});

describe("start value of an empty timestamp", () => {
  test("is not before the minimum", async () => {
    setSystemTime(new Date(2026, 5, 8, 7, 20));
    const onChange = spy();
    renderWithPicker(
      <TimestampHarness initial="" wallClock min="2026-06-08T23:00" onChange={onChange} />,
    );
    await click("Choose");
    expect(onChange).toHaveBeenCalledWith("2026-06-08T23:00");
  });
});

describe("timestamp row", () => {
  test("lets the value move under a name it does not fit beside", () => {
    renderWithPicker(<TimestampHarness initial="2026-06-08T10:00" wallClock />);
    const name = screen.getByText("Start").parentElement;
    const row = name?.parentElement;
    expect(row && getComputedStyle(row).flexWrap).toBe("wrap");
    expect(name && getComputedStyle(name).maxWidth).toBe("100%");
  });
});

describe("located timestamp input", () => {
  const berlin = (at: string) => ({ at, tz: "Europe/Berlin" });

  test("emits the wall clock and the zone as one pair", async () => {
    const onChange = spy<Zoned | undefined>();
    renderWithPicker(<LocatedHarness initial={berlin("2026-06-08T10:00")} onChange={onChange} />);
    await click("pick time");
    expect(onChange).toHaveBeenCalledWith(berlin("2026-06-08T21:09"));
    expect(screen.getByRole("combobox", { name: "Time zone" }).textContent).toContain(
      "Europe/Berlin",
    );
  });

  test("confirming the shown time of a located instant with seconds emits nothing", async () => {
    const onChange = spy<Zoned | undefined>();
    renderWithPicker(
      <LocatedHarness initial={berlin("2026-06-08T10:00:41")} onChange={onChange} />,
    );
    await click("keep date");
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("tz input", () => {
  test("searching and picking a zone reports its name", async () => {
    const user = userEvent.setup();
    const onChange = spy();
    render(<TzHarness onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Zone" }));
    await user.type(screen.getByPlaceholderText("Search…"), "Berlin");
    await user.click(screen.getByRole("option", { name: "Europe/Berlin" }));
    expect(onChange).toHaveBeenCalledWith("Europe/Berlin");
  });
});

describe("date and timestamp without a system picker", () => {
  test("a typed date in the locale's order is emitted as ISO", () => {
    const onChange = spy();
    render(<DateHarness initial="" locale="de-DE" onChange={onChange} />);
    enter(textbox("Due"), "09.06.2026");
    expect(onChange).toHaveBeenCalledWith("2026-06-09");
  });

  test("a stored date is shown in the locale's format", () => {
    render(<DateHarness initial="2026-06-08" locale="de-DE" />);
    expect((textbox("Due") as HTMLInputElement).value).toBe("08.06.2026");
  });

  test("text that is no date marks the field and drops the stored date; clearing emits undefined", () => {
    const onChange = spy();
    render(<DateHarness initial="2026-06-08" locale="de-DE" onChange={onChange} />);
    const field = textbox("Due");
    enter(field, "31.02.2026");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    enter(field, "");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  test("a year that is still being typed is not taken for a date", () => {
    const onChange = spy();
    render(<DateHarness initial="" locale="de-DE" onChange={onChange} />);
    const field = textbox("Due");
    enter(field, "09.06.2");
    enter(field, "09.06.202");
    expect(onChange.mock.calls.every(([next]) => next === undefined)).toBe(true);
    enter(field, "09.06.2026");
    expect(onChange).toHaveBeenLastCalledWith("2026-06-09");
  });

  test("date and time typed together are emitted like a picked timestamp", () => {
    const wall = spy();
    render(<TimestampHarness initial="" wallClock locale="de-DE" onChange={wall} />);
    enter(textbox("Start"), "09.06.2026 21:09");
    expect(wall).toHaveBeenCalledWith("2026-06-09T21:09");
    cleanup();
    const utc = spy();
    render(<TimestampHarness initial="" locale="de-DE" onChange={utc} />);
    enter(textbox("Start"), "09.06.2026 21:09");
    expect(instant(lastEmit(utc))).toBe(local(2026, 5, 9, 21, 9));
    expect(lastEmit(utc)).toMatch(/Z$/);
  });
});
