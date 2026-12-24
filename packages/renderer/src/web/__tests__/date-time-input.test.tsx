// The date, timestamp and located-timestamp inputs: what they show and what they emit. The emitted
// strings are checked against the server schemas of schema-builder.ts.

import { describe, expect, mock, test } from "bun:test";
import { type ComponentProps, type ReactNode, useState } from "react";
import * as z from "zod";
import {
  inputValueToTimestamp,
  timestampToInputValue,
} from "../../headless/format/timestamp-value.ts";
import { DateInput } from "../primitives/date-input.tsx";
import { Input } from "./_primitives-helpers.tsx";
import { click, fireEvent, render, screen, within } from "./test-utils.tsx";

describe("DateInput", () => {
  /** April 23, 2026 in German notation unless a test says otherwise. */
  function showDate(props: Partial<ComponentProps<typeof DateInput>> = {}) {
    const onChange = mock();
    render(
      <DateInput
        id="d"
        name="d"
        value="2026-04-23"
        onChange={onChange}
        locale="de-DE"
        {...props}
      />,
    );
    return {
      onChange,
      input: screen.getByRole<HTMLInputElement>("textbox"),
      trigger: screen.getByRole<HTMLButtonElement>("button"),
    };
  }
  const dayButton = async (day: RegExp) =>
    within(await screen.findByRole("gridcell", { name: day })).getByRole<HTMLButtonElement>(
      "button",
    );

  test.each([
    ["de-DE", "2026-04-23", "23.04.2026"],
    ["en-US", "2026-04-23", "04/23/2026"],
    ["de-DE", "", ""],
  ])("in %s the value %p shows as %p", (locale, value, shown) => {
    const { input } = showDate({ locale, value });
    expect(input.value).toBe(shown);
    expect(input.type).not.toBe("date");
  });

  test("typing a date emits ISO yyyy-mm-dd", () => {
    const { input, onChange } = showDate({ value: "" });
    fireEvent.change(input, { target: { value: "23.04.2026" } });
    expect(onChange).toHaveBeenCalledWith("2026-04-23");
  });

  test("the calendar button sits inside the field, at its right", () => {
    const { input, trigger } = showDate();
    expect(trigger.parentElement).toBe(input.parentElement);
    expect(input.parentElement?.className).toContain("relative");
    expect(trigger.className).toContain("absolute");
    expect(trigger.className).not.toContain("border");
    expect(input.className).toContain("pr-9");
    expect(trigger.getAttribute("aria-label")).not.toBeNull();
  });

  test("hasError and disabled reach the calendar button", () => {
    const { trigger } = showDate({ hasError: true, disabled: true });
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.disabled).toBe(true);
  });

  // The way ISO → Date → ISO must keep the calendar day in every timezone.
  test("choosing a calendar day emits its ISO date", async () => {
    const { trigger, onChange } = showDate({ locale: "en-US" });
    await click(trigger);
    fireEvent.click(await dayButton(/25/));
    expect(onChange).toHaveBeenCalledWith("2026-04-25");
  });

  test("min and max limit the year dropdown", async () => {
    const { trigger } = showDate({ value: "2023-06-15", min: "2020-01-01", max: "2026-12-31" });
    await click(trigger);
    const dropdowns = await screen.findAllByRole("combobox");
    const choices = dropdowns.map((dropdown) =>
      within(dropdown)
        .getAllByRole("option")
        .map((option) => option.textContent),
    );
    expect(choices).toContainEqual(["2020", "2021", "2022", "2023", "2024", "2025", "2026"]);
  });

  test("days after max are disabled", async () => {
    const { trigger } = showDate({ locale: "en-US", value: "2026-04-05", max: "2026-04-10" });
    await click(trigger);
    expect((await dayButton(/^25$/)).disabled).toBe(true);
  });
});

type Emit<Value> = (next: Value | undefined) => void;
type HeldProps<Value> = {
  readonly initial: Value | "";
  readonly draw: (value: Value | "", change: Emit<Value>) => ReactNode;
};

/** Keeps the emitted value like a form does. */
function Held<Value>({ initial, draw }: HeldProps<Value>): ReactNode {
  const [value, setValue] = useState(initial);
  return draw(value, (next) => setValue(next ?? ""));
}

const timeInput = () => document.querySelector<HTMLInputElement>("input[type=time]");
function enter(date: string, time: string): void {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: date } });
  enterTime(time);
}
function enterTime(value: string): void {
  const input = timeInput();
  if (input === null) throw new Error("expected a time input");
  fireEvent.change(input, { target: { value } });
}

const utcSchema = z.iso.datetime();
const wallClockSchema = z.iso.datetime({ local: true });

describe("Input kind=locatedTimestamp", () => {
  type Located = { readonly at: string; readonly tz: string; readonly utc?: string };
  function showLocated(initial: Located | "") {
    const emitted: (Located | undefined)[] = [];
    render(
      <Held
        initial={initial}
        draw={(value, change: Emit<Located>) => (
          <Input
            kind="locatedTimestamp"
            id="lt"
            name="lt"
            value={value}
            onChange={(next) => {
              emitted.push(next);
              change(next);
            }}
          />
        )}
      />,
    );
    return emitted;
  }
  const tz = "Europe/Lisbon";

  // Pure wall-clock time: the input converts nothing to UTC and adds no offset.
  test("date and time give the wall clock with its zone", () => {
    const emitted = showLocated({ at: "", tz });
    enter("2026-04-03", "10:00");
    expect(emitted.at(-1)).toEqual({ at: "2026-04-03T10:00", tz });
    expect(wallClockSchema.safeParse(emitted.at(-1)?.at).success).toBe(true);
  });

  test("a stored value with seconds shows and is emitted without offset and utc", () => {
    const emitted = showLocated({ at: "2026-04-03T10:00:00", tz, utc: "2026-04-03T09:00:00Z" });
    expect(timeInput()?.value).toBe("10:00");
    enterTime("11:30");
    expect(emitted).toStrictEqual([{ at: "2026-04-03T11:30", tz }]);
  });

  test("emits nothing before an input, and undefined once date and time are cleared", () => {
    const emitted = showLocated("");
    expect(emitted).toStrictEqual([]);
    enter("2026-04-03", "10:00");
    expect(emitted.at(-1)?.at).toBe("2026-04-03T10:00");
    enter("", "");
    expect(emitted.at(-1)).toBeUndefined();
  });

  test("tells that the time is local to the zone", () => {
    showLocated("");
    expect(document.body.textContent).toMatch(/lokal|local/i);
  });
});

// Without a zone the server wants UTC with `Z`; a local time without offset ended in a 422.
describe("Input kind=timestamp", () => {
  test.each([
    [
      "a UTC instant",
      false,
      new Date("2026-06-08T21:09").toISOString().replace(".000", ""),
      utcSchema,
    ],
    ["the wall clock with wallClock", true, "2026-06-08T21:09", wallClockSchema],
  ])("date and time give %s", (_name, wallClock, expected, schema) => {
    const emitted: unknown[] = [];
    render(
      <Held
        initial=""
        draw={(value, change: Emit<string>) => (
          <Input
            kind="timestamp"
            id="ts"
            name="ts"
            value={value}
            wallClock={wallClock}
            onChange={(next) => {
              emitted.push(next);
              change(next);
            }}
          />
        )}
      />,
    );
    enter("2026-06-08", "21:09");
    expect(emitted.at(-1)).toBe(expected);
    expect(schema.safeParse(emitted.at(-1)).success).toBe(true);
    expect(inputValueToTimestamp("2026-06-08T21:09", wallClock)).toBe(expected);
    expect(inputValueToTimestamp("", wallClock)).toBeUndefined();
  });

  test("a UTC instant shows as the local wall clock", () => {
    const shown = timestampToInputValue("2026-06-08T19:09:00.000Z");
    expect(shown).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(new Date(shown).getTime()).toBe(new Date("2026-06-08T19:09:00.000Z").getTime());
  });

  test("a value without offset is only cut to minutes", () => {
    expect(timestampToInputValue("2026-06-08T21:09:33")).toBe("2026-06-08T21:09");
    expect(timestampToInputValue("")).toBe("");
  });
});
