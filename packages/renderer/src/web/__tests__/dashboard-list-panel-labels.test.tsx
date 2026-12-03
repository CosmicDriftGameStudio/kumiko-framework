import { describe, test } from "bun:test";
import type { TranslationsByLocale } from "../../index.ts";
import { ok, renderDashboard } from "./_dashboard-test-helpers.tsx";
import { screen, waitFor } from "./test-utils.tsx";

const TRANSLATIONS: TranslationsByLocale = { en: { "demo.progress": "{done} of {total}" } };
const i18nOptions = { locale: "en", translations: TRANSLATIONS } as const;

describe("dashboard list panel title with labelParams", () => {
  test("list title takes its labelParams from fields of the query answer", async () => {
    renderDashboard(
      {
        id: "texts",
        type: "dashboard",
        panels: [
          {
            kind: "list",
            id: "steps",
            label: "demo.progress",
            labelParams: { done: "done", total: "total" },
            query: "demo:query:steps:rows",
            columns: ["name"],
          },
        ],
      },
      { "demo:query:steps:rows": () => ok({ done: 2, total: 5, rows: [{ name: "Step" }] }) },
      i18nOptions,
    );
    await waitFor(() => screen.getByText("2 of 5"));
  });
});
