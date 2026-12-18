import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import type { InputProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeInput } = await import("../input.tsx");
const { NativeField } = await import("../field.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { COLORS } = await import("../palette.ts");
const { NativeThemeProvider } = await import("../theme.tsx");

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

type Emit<T> = (next: T) => void;

function DateHarness(props: {
  readonly initial: string;
  readonly onChange: Emit<string | undefined>;
  readonly min?: string;
  readonly max?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly locale?: string;
}): ReactNode {
  const [value, setValue] = useState(props.initial);
  return (
    <NativeField id="due" label="Due">
      <NativeInput
        kind="date"
        id="due"
        name="due"
        value={value}
        {...(props.min !== undefined && { min: props.min })}
        {...(props.max !== undefined && { max: props.max })}
        {...(props.disabled !== undefined && { disabled: props.disabled })}
        {...(props.required !== undefined && { required: props.required })}
        {...(props.locale !== undefined && { locale: props.locale })}
        onChange={(next) => {
          setValue(next ?? "");
          props.onChange(next);
        }}
      />
    </NativeField>
  );
}

function TimestampHarness(props: {
  readonly initial: string;
  readonly onChange: Emit<string | undefined>;
  readonly wallClock?: boolean;
  readonly min?: string;
  readonly max?: string;
  readonly locale?: string;
}): ReactNode {
  const [value, setValue] = useState(props.initial);
  return (
    <NativeField id="start" label="Start">
      <NativeInput
        kind="timestamp"
        id="start"
        name="start"
        value={value}
        wallClock={props.wallClock}
        {...(props.min !== undefined && { min: props.min })}
        {...(props.max !== undefined && { max: props.max })}
        {...(props.locale !== undefined && { locale: props.locale })}
        onChange={(next) => {
          setValue(next ?? "");
          props.onChange(next);
        }}
      />
    </NativeField>
  );
}

type LocatedValue = Extract<InputProps, { kind: "locatedTimestamp" }>["value"];

function LocatedHarness(props: {
  readonly initial: LocatedValue;
  readonly onChange: Emit<{ readonly at: string; readonly tz: string } | undefined>;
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

function lastEmit<T>(spy: {
  readonly mock: { readonly calls: readonly (readonly [T])[] };
}): T | undefined {
  return spy.mock.calls.at(-1)?.[0];
}

describe("date input with a system picker", () => {
  test("shows the stored day and emits the picked day from local parts, without a zone shift", async () => {
    const user = userEvent.setup();
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <DateHarness initial="2026-06-08" onChange={onChange} />
      </WithPicker>,
    );
    const picker = screen.getByTestId("picker-date");
    expect(picker.getAttribute("data-mode")).toBe("date");
    expect(picker.getAttribute("data-value")).toBe("2026-06-08T00:00:00");
    await user.click(screen.getByRole("button", { name: "pick date" }));
    expect(onChange).toHaveBeenCalledWith("2026-06-09");
  });

  test("an empty value shows the placeholder; pressing starts at today", async () => {
    setSystemTime(new Date(2026, 5, 8, 14, 20));
    const user = userEvent.setup();
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <DateHarness initial="" onChange={onChange} />
      </WithPicker>,
    );
    expect(screen.queryByTestId("picker-date")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Choose" }));
    expect(onChange).toHaveBeenCalledWith("2026-06-08");
    expect(screen.getByTestId("picker-date").getAttribute("data-value")).toBe(
      "2026-06-08T00:00:00",
    );
  });

  test("an optional value can be cleared and then started again", async () => {
    const user = userEvent.setup();
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <DateHarness initial="2026-06-08" onChange={onChange} />
      </WithPicker>,
    );
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
    expect(screen.queryByTestId("picker-date")).toBeNull();
    screen.getByRole("button", { name: "Choose" });
  });

  test("a required value has no clear button", () => {
    render(
      <WithPicker>
        <DateHarness initial="2026-06-08" required onChange={() => {}} />
      </WithPicker>,
    );
    screen.getByTestId("picker-date");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  test("a disabled empty field cannot be started", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <DateHarness initial="" disabled onChange={onChange} />
      </WithPicker>,
    );
    await user.click(screen.getByRole("button", { name: "Choose" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  test("min and max reach the picker as local dates", () => {
    render(
      <WithPicker>
        <DateHarness initial="2026-06-08" min="2026-01-01" max="2026-12-31" onChange={() => {}} />
      </WithPicker>,
    );
    const picker = screen.getByTestId("picker-date");
    expect(picker.getAttribute("data-min")).toBe("2026-01-01T00:00:00");
    expect(picker.getAttribute("data-max")).toBe("2026-12-31T00:00:00");
  });
});

describe("timestamp input with a system picker", () => {
  test("a UTC instant keeps its day, takes the picked time and is emitted with Z", async () => {
    const user = userEvent.setup();
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <TimestampHarness initial="2026-06-08T19:09:00Z" onChange={onChange} />
      </WithPicker>,
    );
    expect(
      [screen.getByTestId("picker-date"), screen.getByTestId("picker-time")].map((g) =>
        g.getAttribute("data-mode"),
      ),
    ).toEqual(["date", "time"]);
    await user.click(screen.getByRole("button", { name: "pick time" }));
    const emitted = lastEmit(onChange);
    const shown = new Date("2026-06-08T19:09:00Z");
    const expected = new Date(shown.getFullYear(), shown.getMonth(), shown.getDate(), 21, 9);
    expect(emitted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(new Date(emitted ?? "").getTime()).toBe(expected.getTime());
  });

  test("confirming the shown day of a stored instant with seconds emits nothing", async () => {
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <TimestampHarness initial="2026-12-09T06:26:41.512Z" onChange={onChange} />
      </WithPicker>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "keep date" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a wall-clock value is emitted without an offset", async () => {
    const user = userEvent.setup();
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <TimestampHarness initial="2026-06-08T10:00" wallClock onChange={onChange} />
      </WithPicker>,
    );
    await user.click(screen.getByRole("button", { name: "pick time" }));
    expect(onChange).toHaveBeenCalledWith("2026-06-08T21:09");
    await user.click(screen.getByRole("button", { name: "pick date" }));
    expect(lastEmit(onChange)).toBe("2026-06-09T21:09");
  });

  test("an empty value starts at the next full hour", async () => {
    setSystemTime(new Date(2026, 5, 8, 14, 20));
    const user = userEvent.setup();
    const utc = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <TimestampHarness initial="" onChange={utc} />
      </WithPicker>,
    );
    await user.click(screen.getByRole("button", { name: "Choose" }));
    expect(new Date(lastEmit(utc) ?? "").getTime()).toBe(new Date(2026, 5, 8, 15, 0).getTime());
    cleanup();
    const wall = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <TimestampHarness initial="" wallClock onChange={wall} />
      </WithPicker>,
    );
    await user.click(screen.getByRole("button", { name: "Choose" }));
    expect(wall).toHaveBeenCalledWith("2026-06-08T15:00");
  });

  test("date and time take the app's primary color as accent in the brand and system look, else the platform's own", () => {
    const field = (
      <WithPicker>
        <TimestampHarness initial="2026-06-08T10:00:00Z" onChange={() => {}} />
      </WithPicker>
    );
    const accentOn = (os: "ios" | "android", theme: typeof COLORS): string | undefined => {
      Object.defineProperty(Platform, "OS", { value: os, configurable: true });
      const { unmount } = render(<NativeThemeProvider theme={theme}>{field}</NativeThemeProvider>);
      const accent = screen.getByTestId("picker-date").dataset["accent"];
      unmount();
      return accent;
    };
    const original = Platform.OS;
    try {
      expect(accentOn("android", { ...COLORS, brandLook: true })).toBe(COLORS.primary);
      expect(accentOn("ios", { ...COLORS })).toBe(COLORS.primary);
      expect(accentOn("android", { ...COLORS })).toBeUndefined();
    } finally {
      Object.defineProperty(Platform, "OS", { value: original, configurable: true });
    }
  });

  test("an empty date is the tinted word without a grey pill on the system look, a pill in the brand look", () => {
    const pillOn = (os: "ios" | "android", theme: typeof COLORS): string => {
      Object.defineProperty(Platform, "OS", { value: os, configurable: true });
      const { unmount } = render(
        <NativeThemeProvider theme={theme}>
          <WithPicker>
            <DateHarness initial="" onChange={() => {}} />
          </WithPicker>
        </NativeThemeProvider>,
      );
      const { backgroundColor } = getComputedStyle(
        screen.getAllByRole("button", { name: "Choose" })[0] as HTMLElement,
      );
      unmount();
      return backgroundColor;
    };
    const original = Platform.OS;
    try {
      const system = pillOn("ios", { ...COLORS });
      expect(system).toBe("rgba(0, 0, 0, 0.00)");
      expect(pillOn("ios", { ...COLORS, brandLook: true })).not.toBe(system);
    } finally {
      Object.defineProperty(Platform, "OS", { value: original, configurable: true });
    }
  });

  test("min and max reach the date picker", () => {
    render(
      <WithPicker>
        <TimestampHarness
          initial="2026-06-08T10:00"
          wallClock
          min="2026-06-01T08:00"
          max="2026-06-30T18:00"
          onChange={() => {}}
        />
      </WithPicker>,
    );
    const picker = screen.getByTestId("picker-date");
    expect(picker.getAttribute("data-min")).toBe("2026-06-01T08:00:00");
    expect(picker.getAttribute("data-max")).toBe("2026-06-30T18:00:00");
  });

  test("the time picker gets a bound only on the day of that bound", () => {
    render(
      <WithPicker>
        <TimestampHarness
          initial="2026-06-01T10:00"
          wallClock
          min="2026-06-01T08:00"
          max="2026-06-30T18:00"
          onChange={() => {}}
        />
      </WithPicker>,
    );
    const time = screen.getByTestId("picker-time");
    expect(time.getAttribute("data-min")).toBe("2026-06-01T08:00:00");
    expect(time.getAttribute("data-max")).toBeNull();
  });

  test("a picked time before the minimum is raised to it", async () => {
    const user = userEvent.setup();
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(
      <WithPicker>
        <TimestampHarness
          initial="2026-06-08T10:00"
          wallClock
          min="2026-06-08T22:00"
          onChange={onChange}
        />
      </WithPicker>,
    );
    await user.click(screen.getByRole("button", { name: "pick time" }));
    expect(onChange).toHaveBeenCalledWith("2026-06-08T22:00");
  });
});

describe("located timestamp input", () => {
  test("a changed field shows the changed marker once, not again on the zone row", () => {
    render(
      <WithPicker>
        <NativeField id="meet" label="Meeting" testId="meet" changed>
          <NativeInput
            kind="locatedTimestamp"
            id="meet"
            name="meet"
            value={{ at: "2026-06-08T10:00", tz: "Europe/Berlin" }}
            onChange={() => {}}
          />
        </NativeField>
      </WithPicker>,
    );
    expect(screen.getAllByTestId("meet-changed")).toHaveLength(1);
  });

  test("emits the wall clock and the zone as one pair", async () => {
    const user = userEvent.setup();
    const onChange = mock<Emit<{ readonly at: string; readonly tz: string } | undefined>>(() => {});
    render(
      <WithPicker>
        <LocatedHarness
          initial={{ at: "2026-06-08T10:00", tz: "Europe/Berlin" }}
          onChange={onChange}
        />
      </WithPicker>,
    );
    await user.click(screen.getByRole("button", { name: "pick time" }));
    expect(onChange).toHaveBeenCalledWith({ at: "2026-06-08T21:09", tz: "Europe/Berlin" });
    expect(screen.getByRole("combobox", { name: "Time zone" }).textContent).toContain(
      "Europe/Berlin",
    );
  });
  test("confirming the shown time of a located instant with seconds emits nothing", async () => {
    const onChange = mock<Emit<{ readonly at: string; readonly tz: string } | undefined>>(() => {});
    render(
      <WithPicker>
        <LocatedHarness
          initial={{ at: "2026-06-08T10:00:41", tz: "Europe/Berlin" }}
          onChange={onChange}
        />
      </WithPicker>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "keep date" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("tz input", () => {
  test("searching and picking a zone reports its name", async () => {
    const user = userEvent.setup();
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(<TzHarness onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Zone" }));
    await user.type(screen.getByPlaceholderText("Search…"), "Berlin");
    await user.click(screen.getByRole("option", { name: "Europe/Berlin" }));
    expect(onChange).toHaveBeenCalledWith("Europe/Berlin");
  });
});

describe("date and timestamp without a system picker", () => {
  test("a typed date in the locale's order is emitted as ISO", () => {
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(<DateHarness initial="" locale="de-DE" onChange={onChange} />);
    const field = screen.getByRole("textbox", { name: "Due" });
    fireEvent.change(field, { target: { value: "09.06.2026" } });
    expect(onChange).toHaveBeenCalledWith("2026-06-09");
  });

  test("a stored date is shown in the locale's format", () => {
    render(<DateHarness initial="2026-06-08" locale="de-DE" onChange={() => {}} />);
    expect((screen.getByRole("textbox", { name: "Due" }) as HTMLInputElement).value).toBe(
      "08.06.2026",
    );
  });

  test("text that is no date marks the field and drops the stored date; clearing emits undefined", () => {
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(<DateHarness initial="2026-06-08" locale="de-DE" onChange={onChange} />);
    const field = screen.getByRole("textbox", { name: "Due" });
    fireEvent.change(field, { target: { value: "31.02.2026" } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(field, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  test("a year that is still being typed is not taken for a date", () => {
    const onChange = mock<Emit<string | undefined>>(() => {});
    render(<DateHarness initial="" locale="de-DE" onChange={onChange} />);
    const field = screen.getByRole("textbox", { name: "Due" });
    fireEvent.change(field, { target: { value: "09.06.2" } });
    fireEvent.change(field, { target: { value: "09.06.202" } });
    expect(onChange.mock.calls.every(([next]) => next === undefined)).toBe(true);
    fireEvent.change(field, { target: { value: "09.06.2026" } });
    expect(onChange).toHaveBeenLastCalledWith("2026-06-09");
  });

  test("date and time typed together are emitted like a picked timestamp", () => {
    const wall = mock<Emit<string | undefined>>(() => {});
    render(<TimestampHarness initial="" wallClock locale="de-DE" onChange={wall} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Start" }), {
      target: { value: "09.06.2026 21:09" },
    });
    expect(wall).toHaveBeenCalledWith("2026-06-09T21:09");
    cleanup();
    const utc = mock<Emit<string | undefined>>(() => {});
    render(<TimestampHarness initial="" locale="de-DE" onChange={utc} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Start" }), {
      target: { value: "09.06.2026 21:09" },
    });
    expect(new Date(lastEmit(utc) ?? "").getTime()).toBe(new Date(2026, 5, 9, 21, 9).getTime());
    expect(lastEmit(utc)).toMatch(/Z$/);
  });
});
