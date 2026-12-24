import { describe, expect, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  type TranslationsByLocale,
} from "../../../index.ts";
import { DateField } from "../date-field.tsx";

function mountDateField(locale: string, value: string, bundles: TranslationsByLocale[] = []): void {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale })}
      fallbackBundles={[...bundles, kumikoDefaultTranslations]}
    >
      <DateField id="date" name="date" value={value} onChange={() => {}} locale={locale} />
    </LocaleProvider>,
  );
}

test.each([
  ["de-DE", "TT.MM.JJJJ"],
  ["en-US", "MM/DD/YYYY"],
])("%s: the placeholder %s comes from the translations", (locale, placeholder) => {
  mountDateField(locale, "", [{ de: localeDeBundle }]);
  expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe(placeholder);
});

describe("calendar popover", () => {
  async function openCalendar(locale: string): Promise<void> {
    mountDateField(locale, "2026-03-15");
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    await screen.findByRole("grid");
  }

  // rdp marks the weekday <thead> aria-hidden, so role queries cannot see it.
  const weekdayHeaders = () =>
    Array.from(document.querySelectorAll("th[scope='col']"), (th) => th.textContent);

  test("de → Monday-first German weekday header and German month names", async () => {
    await openCalendar("de");
    const headers = weekdayHeaders();
    expect(headers[0]).toBe("Mo");
    expect(headers[6]).toBe("So");
    const monthSelect = screen.getByRole("combobox", { name: "Monat auswählen" });
    const months = Array.from(monthSelect.querySelectorAll("option"), (o) => o.textContent);
    expect(months).toContain("März");
  });

  test("en → Sunday-first weekday header", async () => {
    await openCalendar("en");
    expect(weekdayHeaders()[0]).toBe("Su");
  });

  test("prev/next buttons flank the caption, outside the dropdown container", async () => {
    await openCalendar("de");
    const prev = screen.getByRole("button", { name: "Zum vorherigen Monat" });
    const next = screen.getByRole("button", { name: "Zum nächsten Monat" });
    const monthSelect = screen.getByRole("combobox", { name: "Monat auswählen" });
    expect(prev.parentElement).toBe(next.parentElement);
    expect(prev.parentElement?.contains(monthSelect)).toBe(true);
    expect(prev.contains(monthSelect)).toBe(false);
    expect(prev.nextElementSibling?.contains(monthSelect)).toBe(true);
    expect(monthSelect.closest("[class*='absolute']")).toBeNull();
    expect(prev.querySelector("svg")?.getAttribute("class")).toContain("fill-current");
  });
});
