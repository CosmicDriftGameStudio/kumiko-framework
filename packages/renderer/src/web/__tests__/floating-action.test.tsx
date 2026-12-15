import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { FloatingAction } from "../primitives/floating-action.tsx";

describe("FloatingAction", () => {
  test("marks the fixed button so the shell can keep room for it, and hides it from md up", () => {
    render(
      <FloatingAction>
        <button type="button">New</button>
      </FloatingAction>,
    );
    const wrapper = screen.getByRole("button", { name: "New" }).parentElement;
    expect(wrapper?.hasAttribute("data-floating-action")).toBe(true);
    expect(wrapper?.className).toContain("fixed");
    expect(wrapper?.className).toContain("md:hidden");
    expect(wrapper?.className).toContain("env(safe-area-inset-bottom)");
  });

  test("the stylesheet pads <main> with the safe area while such a button is mounted", () => {
    const css = readFileSync(join(import.meta.dir, "..", "styles.css"), "utf8");
    expect(css).toMatch(
      /:root:has\(\[data-floating-action\]\) main \{\s*padding-bottom: calc\([^)]*env\(safe-area-inset-bottom\)\)/,
    );
  });
});
