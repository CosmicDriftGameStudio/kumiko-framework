// Date quick choices and text chips of a form field.

import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { EditFieldSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { CurrentUserProvider } from "../../current-user.tsx";
import { DispatcherProvider, RenderEdit } from "../../index.ts";
import { noteServerClock, resetServerClock } from "../../server-clock.ts";
import {
  editScreen,
  entityWith,
  okWrite,
  section,
  type TestValues,
} from "./_render-edit-stage.tsx";
import { click, createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const user = { id: "u1", email: "a@example.com", displayName: "A", timeZone: "Europe/Berlin" };

const due: EditFieldSpec = {
  field: "due",
  quickChoices: [
    { label: "Tomorrow", addDays: 1 },
    { label: "In 1 week", addDays: 7 },
  ],
};
const note: EditFieldSpec = {
  field: "note",
  textChips: [{ label: "No answer", text: "Called, nobody answered." }],
};

function mountForm(initial: Partial<TestValues>, dueLimits: { min?: string; max?: string } = {}) {
  const dispatcher = createMockDispatcher({ write: okWrite() });
  render(
    <CurrentUserProvider user={user}>
      <DispatcherProvider dispatcher={dispatcher}>
        <RenderEdit<TestValues>
          screen={editScreen({ sections: [section("Task", due, note)] })}
          entity={entityWith({
            due: { type: "date", ...dueLimits },
            note: { type: "text", multiline: true },
          })}
          featureName="tasks"
          writeCommand="task:create"
          initial={initial}
        />
      </DispatcherProvider>
    </CurrentUserProvider>,
  );
  return dispatcher;
}

const chip = (addDays: number) => screen.getByTestId(`field-quick-choice-due-${addDays}`);
const writtenDate = () => screen.queryByTestId("field-quick-choices-date-due")?.textContent;

afterEach(() => {
  setSystemTime();
});

describe("date quick choices", () => {
  test("the day follows the app clock, not the device clock", async () => {
    setSystemTime(new Date("2026-01-31T12:00:00Z"));
    noteServerClock(new Headers({ "x-kumiko-now": "2026-06-10T12:00:00Z" }));
    try {
      mountForm({ due: "", note: "" });
      await click(chip(1));
      expect(writtenDate()).toBe("Thursday, June 11");
    } finally {
      resetServerClock();
    }
  });

  test("shortly before midnight in Berlin a tap counts from the user's day, across the month end", async () => {
    // 23:50 on March 31 in Berlin, still March 31 in UTC.
    setSystemTime(new Date("2026-03-31T21:50:00Z"));
    const dispatcher = mountForm({ due: "", note: "" });
    expect(writtenDate()).toBeUndefined();
    expect(chip(7).getAttribute("aria-pressed")).toBe("false");

    await click(chip(7));

    expect(chip(7).getAttribute("aria-pressed")).toBe("true");
    expect(chip(1).getAttribute("aria-pressed")).toBe("false");
    expect(writtenDate()).toBe("Tuesday, April 7");
    await click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(dispatcher.sent[0]?.payload).toMatchObject({ due: "2026-04-07" }));
  });

  test("a stored date that equals a choice marks it; another date does not", async () => {
    setSystemTime(new Date("2026-01-31T12:00:00Z"));
    mountForm({ due: "2026-02-01", note: "" });
    expect(chip(1).getAttribute("aria-pressed")).toBe("true");
    expect(writtenDate()).toBe("Sunday, February 1");
  });

  test("a date of another year is written with the year and marks the date chooser", async () => {
    setSystemTime(new Date("2026-01-31T12:00:00Z"));
    mountForm({ due: "2027-02-01", note: "" });
    expect(chip(1).getAttribute("aria-pressed")).toBe("false");
    expect(writtenDate()).toBe("Monday, February 1, 2027");
    expect(screen.getByRole("button", { name: "Choose date" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

test("a choice outside the field's limits cannot be tapped", () => {
  setSystemTime(new Date("2026-01-31T12:00:00Z"));
  mountForm({ due: "", note: "" }, { min: "2026-01-31", max: "2026-02-03" });
  expect(chip(1).hasAttribute("disabled")).toBe(false);
  expect(chip(7).hasAttribute("disabled")).toBe(true);
});

describe("text chips", () => {
  const tap = () => click(screen.getByTestId("field-text-chip-note-No answer"));
  const noteValue = () => screen.getByTestId("field-note").querySelector("textarea")?.value;

  test("writes the text into an empty field without sending anything", async () => {
    const dispatcher = mountForm({ due: "", note: "" });
    await tap();
    expect(noteValue()).toBe("Called, nobody answered.");
    expect(dispatcher.sent).toEqual([]);
  });

  test("goes in front of existing text, once", async () => {
    mountForm({ due: "", note: "Ask again." });
    await tap();
    await tap();
    expect(noteValue()).toBe("Called, nobody answered.\nAsk again.");
  });
});
