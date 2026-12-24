import { expect, test } from "bun:test";
import { configScreen, showConfig } from "./_config-edit-stage.tsx";
import { screen } from "./test-utils.tsx";

test("a compact configEdit caps its column and draws no origin line or accent bar", async () => {
  const fields = { siteName: { type: "text" }, supportEmail: { type: "text" } } as const;
  await showConfig(configScreen(fields, { compact: true }), {
    overridden: { siteName: ["Acme", ""] },
  });
  const form = screen.getByTestId("render-edit-form");
  const compact = screen.getByTestId("config-edit-compact");
  const cappedColumn = form.querySelector('[class~="max-w-[940px]"]');
  expect(cappedColumn?.className).toContain("mx-0");
  expect(cappedColumn?.textContent).toContain("Basics");
  expect(compact.querySelector("svg.pointer-events-none")).toBeNull();
  expect(compact.className).toContain("h-full");
  // The save bar is pinned below the capped column: full width, separator line, not inside the cap.
  const bar = screen.getByTestId("render-edit-form-unsaved").closest(".border-t");
  expect(bar?.closest("form") === form).toBe(true);
  expect(form.firstElementChild?.contains(bar)).toBe(false);
  expect(cappedColumn?.contains(bar)).toBe(false);
  expect(screen.queryByTestId("config-cascade")).toBeNull();
  expect(document.querySelector("[data-testid$='-accent']")).toBeNull();
});
