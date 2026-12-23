// WorkspaceSwitcher Render tests (test-gap integration).
//
// Dropdown built on Radix (like LanguageSwitcher/TenantSwitcher). Pins:
// no switcher at <= 1 workspace, trigger shows the active label, dropdown
// lists all workspaces with aria-checked on the active one, onSelect
// callback. Radix opens on pointerdown → userEvent instead of
// fireEvent.click, same as language-switcher.test.tsx.

import { describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  type WorkspaceSchema,
} from "../../../index.ts";
import { render, renderWithSidebar, screen } from "../../__tests__/test-utils.tsx";
import { WorkspaceSwitcher } from "../workspace-switcher.tsx";

function ws(id: string, label = id): WorkspaceSchema {
  return { definition: { id, label }, navMembers: [] };
}

const ALPHA_BETA = [ws("a", "Alpha"), ws("b", "Beta")];

function switcher(props: Partial<ComponentProps<typeof WorkspaceSwitcher>> = {}) {
  return <WorkspaceSwitcher workspaces={ALPHA_BETA} activeId="a" onSelect={() => {}} {...props} />;
}

async function openSwitcher() {
  const user = userEvent.setup();
  await user.click(screen.getByTestId("workspace-switcher-trigger"));
  return user;
}

const tabAttribute = (id: string, name: string) =>
  screen.getByTestId(`workspace-tab-${id}`).getAttribute(name);

describe("WorkspaceSwitcher — Render", () => {
  test("a single workspace → renders nothing (no useless switcher)", () => {
    const { container } = renderWithSidebar(switcher({ workspaces: [ws("a")] }));
    expect(container.querySelector('[data-testid="workspace-switcher-trigger"]')).toBeNull();
  });

  test("multiple workspaces → trigger shows active label", () => {
    renderWithSidebar(switcher({ activeId: "b", testId: "sw" }));
    screen.getByTestId("sw");
    screen.getByText("Beta");
  });

  test("Opening the dropdown lists all workspaces, aria-checked on the active one", async () => {
    renderWithSidebar(switcher({ activeId: "b" }));
    await openSwitcher();
    expect(tabAttribute("a", "aria-checked")).toBe("false");
    expect(tabAttribute("b", "aria-checked")).toBe("true");
  });

  test("entries carry role=menuitemradio (exclusive choice), not menuitemcheckbox", async () => {
    renderWithSidebar(switcher());
    await openSwitcher();
    expect(tabAttribute("a", "role")).toBe("menuitemradio");
    expect(tabAttribute("b", "role")).toBe("menuitemradio");
  });

  test("trigger has an accessible name beyond the active workspace label", () => {
    renderWithSidebar(switcher());
    expect(
      screen.getByTestId("workspace-switcher-trigger").getAttribute("aria-label"),
    ).toBeTruthy();
  });

  test("an activeId of no visible workspace → trigger shows a fallback label, no empty span", () => {
    renderWithSidebar(switcher({ activeId: "stale-id-not-in-list", testId: "sw" }));
    expect(screen.getByTestId("sw").textContent).not.toBe("");
    screen.getByText("Select workspace");
  });

  test("rendering outside a SidebarProvider throws — a real crash, not just documentation", () => {
    // SidebarMenuButton calls useSidebar() internally; without a
    // SidebarProvider ancestor that throws synchronously during render.
    // Silence the expected console.error noise React logs alongside it.
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => render(switcher())).toThrow(/useSidebar must be used within a SidebarProvider/);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("Clicking an entry calls onSelect with the workspace ID", async () => {
    const onSelect = mock((_id: string) => {});
    renderWithSidebar(switcher({ onSelect }));
    const user = await openSwitcher();
    await user.click(screen.getByTestId("workspace-tab-b"));
    expect(onSelect).toHaveBeenCalledWith("b");
  });
});

describe("WorkspaceSwitcher — i18n-Labels (Punkt-Konvention)", () => {
  test("Label with a period goes through t() and renders the translation", async () => {
    const bundle = { en: { "nav.adminArea": "Admin Area" } };
    renderWithSidebar(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[bundle]}
      >
        {switcher({
          workspaces: [ws("a", "nav.adminArea"), ws("b", "Plain Label")],
          onSelect: mock(),
        })}
      </LocaleProvider>,
    );
    // Trigger shows the translated active label.
    screen.getByText("Admin Area");
    await openSwitcher();
    // No dot: verbatim, no t() roundtrip.
    expect(screen.getByTestId("workspace-tab-b").textContent).toBe("Plain Label");
  });
});
