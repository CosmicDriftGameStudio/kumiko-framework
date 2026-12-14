import { describe, expect, mock, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { render as _render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { LocaleResolver } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../index.ts";
import { LanguageSwitcher } from "../layout/language-switcher.tsx";

// Tests exercise the LanguageSwitcher with both a stateful stub resolver
// (setLocale + subscribe) and a stateless resolver, covering the two
// branches: the switcher only renders when setLocale is present.
// Radix DropdownMenu opens on pointerdown, so userEvent is used instead of
// fireEvent.click.

function makeStatefulResolver(initial: string): LocaleResolver {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    translate: (key: string) => key,
    locale: () => current,
    timeZone: () => "UTC",
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    setLocale: mock((next: string) => {
      current = next;
      for (const l of listeners) l();
    }),
  };
}

function renderWithResolver(resolver: LocaleResolver, ui: ReactNode) {
  return _render(
    <LocaleProvider
      resolver={resolver}
      fallbackBundles={[{ de: localeDeBundle }, kumikoDefaultTranslations]}
    >
      {ui}
    </LocaleProvider>,
  );
}

const locales = [
  { code: "de", label: "Deutsch" },
  { code: "en", label: "English" },
];

describe("LanguageSwitcher", () => {
  test("renders nothing when resolver has no setLocale", () => {
    const resolver = createStaticLocaleResolver();
    const { container } = renderWithResolver(
      resolver,
      <LanguageSwitcher locales={locales} testId="lang" />,
    );
    expect(container.firstChild).toBeNull();
  });

  test("active locale shown via shorthand", () => {
    const resolver = makeStatefulResolver("de");
    renderWithResolver(resolver, <LanguageSwitcher locales={locales} testId="lang" />);
    // The trigger shows the locale code in the DOM. Tailwind only
    // uppercases it visually via CSS, the text node stays lowercase.
    // That is fine, getByText sees the DOM text.
    screen.getByText("de");
  });

  test("chip variant renders a bordered mono chip with the uppercase code and no icon", () => {
    renderWithResolver(
      makeStatefulResolver("de"),
      <LanguageSwitcher locales={locales} variant="chip" icon="X" testId="lang" />,
    );
    const trigger = screen.getByTestId("lang");
    expect(trigger.textContent).toBe("DE");
    expect(trigger.className).toContain("font-mono");
    expect(trigger.className).toContain("border");
  });

  test("default variant keeps the icon", () => {
    renderWithResolver(
      makeStatefulResolver("de"),
      <LanguageSwitcher locales={locales} testId="lang" />,
    );
    expect(screen.getByTestId("lang").textContent).toContain("🌐");
  });

  test("triggerContent label shows the active locale label, keeping aria-label", () => {
    renderWithResolver(
      makeStatefulResolver("de"),
      <LanguageSwitcher locales={locales} triggerContent="label" testId="lang" />,
    );
    const trigger = screen.getByTestId("lang");
    expect(trigger.textContent).toContain("Deutsch");
    expect(trigger.textContent).not.toContain("de");
    expect(trigger.getAttribute("aria-label")).toBe("Sprache");
    expect(trigger.getAttribute("title")).toBe("Sprache");
  });

  test("triggerContent label falls back to the code root for an unknown locale", () => {
    renderWithResolver(
      makeStatefulResolver("fr"),
      <LanguageSwitcher locales={locales} triggerContent="label" testId="lang" />,
    );
    expect(screen.getByTestId("lang").textContent).toContain("fr");
  });

  test("triggerContent icon-only shows neither code nor label", () => {
    renderWithResolver(
      makeStatefulResolver("de"),
      <LanguageSwitcher locales={locales} triggerContent="icon-only" icon="*" testId="lang" />,
    );
    const trigger = screen.getByTestId("lang");
    expect(trigger.textContent).toBe("*");
    expect(trigger.getAttribute("aria-label")).toBe("Sprache");
  });

  test("triggerContent code (default) shows the code, not the label", () => {
    renderWithResolver(
      makeStatefulResolver("de"),
      <LanguageSwitcher locales={locales} triggerContent="code" testId="lang" />,
    );
    expect(screen.getByTestId("lang").textContent).not.toContain("Deutsch");
  });

  test("opens dropdown and lists all locales with active marker", async () => {
    const user = userEvent.setup();
    const resolver = makeStatefulResolver("de");
    renderWithResolver(resolver, <LanguageSwitcher locales={locales} testId="lang" />);
    await user.click(screen.getByRole("button", { name: "Sprache" }));
    screen.getByText("Deutsch");
    screen.getByText("English");
  });

  test("onSelect reports the picked code after the resolver switched", async () => {
    const user = userEvent.setup();
    const resolver = makeStatefulResolver("de");
    const onSelect = mock((_code: string) => {});
    renderWithResolver(
      resolver,
      <LanguageSwitcher locales={locales} testId="lang" onSelect={onSelect} />,
    );
    await user.click(screen.getByRole("button", { name: "Sprache" }));
    await user.click(screen.getByText("English"));
    expect(onSelect).toHaveBeenCalledWith("en");
  });

  test("clicking a locale calls resolver.setLocale", async () => {
    const user = userEvent.setup();
    const resolver = makeStatefulResolver("de");
    renderWithResolver(resolver, <LanguageSwitcher locales={locales} testId="lang" />);
    await user.click(screen.getByRole("button", { name: "Sprache" }));
    await user.click(screen.getByText("English"));
    expect(resolver.setLocale).toHaveBeenCalledWith("en");
  });

  test("trigger accessible name follows the active locale (en → Language)", () => {
    const resolver = makeStatefulResolver("en");
    renderWithResolver(resolver, <LanguageSwitcher locales={locales} testId="lang" />);
    screen.getByRole("button", { name: "Language" });
  });

  test("matches active locale via language-root (de-AT → de)", async () => {
    const user = userEvent.setup();
    const resolver = makeStatefulResolver("de-AT");
    renderWithResolver(resolver, <LanguageSwitcher locales={locales} testId="lang" />);
    // The trigger shows "DE", derived from de-AT. The active marker in the
    // dropdown must sit on "Deutsch", not "English".
    await user.click(screen.getByRole("button", { name: "Sprache" }));
    await waitFor(() => {
      // Radix CheckboxItem marks active via aria-checked="true". The check
      // icon (lucide) lives in the ItemIndicator and is only visible when
      // checked, so the ARIA variant is robust against rendering quirks.
      const deItem = screen.getByText("Deutsch").closest('[role="menuitemcheckbox"]');
      expect(deItem?.getAttribute("aria-checked")).toBe("true");
      const enItem = screen.getByText("English").closest('[role="menuitemcheckbox"]');
      expect(enItem?.getAttribute("aria-checked")).toBe("false");
    });
  });

  // axe-core is not a dependency here; these assert the two DOM facts behind its
  // "aria-hidden-focus" and "region" violations for an open menu.
  describe("open menu accessibility", () => {
    async function openInsideLandmarks() {
      const user = userEvent.setup();
      renderWithResolver(
        makeStatefulResolver("de"),
        <div data-testid="app-root">
          <header>
            <LanguageSwitcher locales={locales} testId="lang" />
          </header>
          <main>content</main>
        </div>,
      );
      await user.click(screen.getByRole("button", { name: "Sprache" }));
      return { user, menu: await screen.findByRole("menu") };
    }

    test("the app root is not aria-hidden while the menu is open", async () => {
      await openInsideLandmarks();
      expect(screen.getByTestId("app-root").getAttribute("aria-hidden")).toBeNull();
      screen.getByRole("button", { name: "Sprache" });
    });

    test("the menu is rendered inside the header landmark", async () => {
      const { menu } = await openInsideLandmarks();
      expect(menu.closest("header")).not.toBeNull();
    });

    test("the menu is rendered inside a footer landmark", async () => {
      const user = userEvent.setup();
      renderWithResolver(
        makeStatefulResolver("de"),
        <div>
          <main>content</main>
          <footer>
            <LanguageSwitcher locales={locales} testId="lang" />
          </footer>
        </div>,
      );
      await user.click(screen.getByRole("button", { name: "Sprache" }));
      const menu = await screen.findByRole("menu");
      expect(menu.closest("footer")).not.toBeNull();
    });

    test("Escape closes the menu and returns focus to the trigger", async () => {
      const { user } = await openInsideLandmarks();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sprache" }));
    });
  });
});
