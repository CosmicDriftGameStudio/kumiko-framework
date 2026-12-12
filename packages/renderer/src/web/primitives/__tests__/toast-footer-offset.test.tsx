import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { screen } from "@testing-library/react";
import { render } from "../../__tests__/test-utils.tsx";
import { ToastProvider } from "../toast.tsx";

const STYLES_CSS = resolve(dirname(fileURLToPath(import.meta.url)), "../../styles.css");

describe("toast viewport above the sticky footer", () => {
  test("the viewport offsets by --shell-footer-height instead of a fixed length", () => {
    render(<ToastProvider>{null}</ToastProvider>);
    const viewport = screen.getByRole("list");
    expect(viewport.className).toContain("sm:bottom-(--shell-footer-height)");
    expect(viewport.className).not.toContain("sm:bottom-16");
  });

  test("the variable is 0 by default and set while a pinned footer is on the page", async () => {
    const css = await readFile(STYLES_CSS, "utf8");
    expect(css).toMatch(/:root \{[^}]*--shell-footer-height: 0px/);
    expect(css).toMatch(
      /:root:has\(\[data-kumiko-sticky-footer\]\)\s*\{[^}]*--shell-footer-height: 4rem/,
    );
  });
});
