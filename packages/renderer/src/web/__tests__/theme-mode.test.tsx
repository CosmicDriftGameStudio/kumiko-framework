// The theme choice: its two controls, the stored preference and "auto", which follows the OS live.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { type ThemeMode, type ThemePreference, TokensProvider } from "../../index.ts";
import { DEFAULT_COLOR_SCHEME_VARIABLE } from "../default-color-scheme.ts";
import { ThemeMenuItem } from "../layout/theme-menu-item.tsx";
import { ThemeToggle } from "../layout/theme-toggle.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../primitives/dropdown-menu.tsx";
import {
  __resetStoredModeAppliedForTests,
  applyStoredThemeMode,
  defaultTokens,
  THEME_STORAGE_KEY,
  useBrowserTokensApi,
} from "../tokens.ts";
import { act, click, fireEvent, render, screen } from "./test-utils.tsx";

function renderInMode(mode: ThemeMode, control: ReactNode) {
  const toggleMode = mock();
  const api = { tokens: defaultTokens, mode, setMode: () => {}, toggleMode };
  return { ...render(<TokensProvider value={api}>{control}</TokensProvider>), toggleMode };
}

describe("ThemeToggle", () => {
  test.each([
    { mode: "light", shown: "☾", hidden: "☀", title: "to dark" },
    { mode: "dark", shown: "☀", hidden: "☾", title: "to light" },
  ] as const)(
    "in $mode mode it shows $shown and is named $title",
    ({ mode, shown, hidden, title }) => {
      renderInMode(mode, <ThemeToggle testId="t" titleInLight="to dark" titleInDark="to light" />);
      const button = screen.getByTestId("t");
      expect(button.textContent).toContain(shown);
      expect(button.textContent).not.toContain(hidden);
      expect(button.getAttribute("aria-label")).toBe(title);
      expect(button.getAttribute("title")).toBe(title);
    },
  );

  test("own icons replace the defaults: light mode shows the dark icon", () => {
    renderInMode("light", <ThemeToggle testId="t" lightIcon={<b>L</b>} darkIcon={<b>D</b>} />);
    expect(screen.getByTestId("t").textContent).toBe("D");
  });

  test("a click toggles the mode once", () => {
    const { toggleMode } = renderInMode("light", <ThemeToggle testId="t" />);
    fireEvent.click(screen.getByTestId("t"));
    expect(toggleMode).toHaveBeenCalledTimes(1);
  });
});

test.each([
  ["light", "Dark theme"],
  ["dark", "Light theme"],
] as const)("in %s mode the menu item offers %s and toggles on select", async (mode, label) => {
  const { toggleMode } = renderInMode(
    mode,
    <DropdownMenu>
      <DropdownMenuTrigger>open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <ThemeMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  await click(screen.getByText("open"));
  await click(screen.getByText(label));
  expect(toggleMode).toHaveBeenCalledTimes(1);
});

function installMatchMedia(initialDark: boolean) {
  let systemDark = initialDark;
  const listeners = new Set<() => void>();
  window.matchMedia = ((query: string) => ({
    media: query,
    get matches() {
      return systemDark;
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  return (dark: boolean) => {
    systemDark = dark;
    for (const listener of listeners) listener();
  };
}

function Probe(): ReactNode {
  const api = useBrowserTokensApi();
  return (
    <TokensProvider value={api}>
      <span data-testid="mode">{api.mode}</span>
      <span data-testid="preference">{api.preference}</span>
      <button type="button" onClick={() => api.setPreference?.("auto")}>
        choose auto
      </button>
      <button type="button" onClick={() => api.setMode("light")}>
        choose light
      </button>
      <button type="button" onClick={api.toggleMode}>
        flip mode
      </button>
      <ThemeToggle testId="toggle" />
    </TokensProvider>
  );
}

const store = (preference: string | null) =>
  preference === null
    ? window.localStorage.removeItem(THEME_STORAGE_KEY)
    : window.localStorage.setItem(THEME_STORAGE_KEY, preference);
const stored = () => window.localStorage.getItem(THEME_STORAGE_KEY);
const isDark = () => document.documentElement.classList.contains("dark");
const press = (label: string) => fireEvent.click(screen.getByText(label));
const shownTheme = () => ({
  preference: screen.getByTestId("preference").textContent,
  mode: screen.getByTestId("mode").textContent,
  dark: isDark(),
});
const themeOf = (preference: ThemePreference, mode: ThemeMode) => ({
  preference,
  mode,
  dark: mode === "dark",
});

describe("theme preference", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    __resetStoredModeAppliedForTests();
    store(null);
    document.documentElement.classList.remove("dark");
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    document.documentElement.style.removeProperty(DEFAULT_COLOR_SCHEME_VARIABLE);
  });

  test("auto starts with the OS scheme and follows live changes", () => {
    const setSystemDark = installMatchMedia(true);
    store("auto");
    render(<Probe />);
    expect(shownTheme()).toEqual(themeOf("auto", "dark"));

    act(() => setSystemDark(false));
    expect(shownTheme()).toEqual(themeOf("auto", "light"));

    act(() => setSystemDark(true));
    expect(shownTheme()).toEqual(themeOf("auto", "dark"));
  });

  test("an explicit choice is stored and ignores OS changes", () => {
    const setSystemDark = installMatchMedia(true);
    store("auto");
    render(<Probe />);
    press("choose light");
    expect(stored()).toBe("light");

    act(() => setSystemDark(false));
    act(() => setSystemDark(true));
    expect(shownTheme()).toEqual(themeOf("light", "light"));
  });

  test("choosing auto stores it and applies the current OS scheme", () => {
    installMatchMedia(true);
    store("light");
    render(<Probe />);
    expect(shownTheme()).toEqual(themeOf("light", "light"));

    press("choose auto");
    expect(stored()).toBe("auto");
    expect(shownTheme()).toEqual(themeOf("auto", "dark"));
  });

  test("toggling the mode stores each choice", () => {
    render(<Probe />);
    expect(shownTheme()).toEqual(themeOf("light", "light"));

    press("flip mode");
    expect(stored()).toBe("dark");
    expect(isDark()).toBe(true);

    press("flip mode");
    expect(stored()).toBe("light");
  });

  test("the toggle steps light, dark, auto and back", () => {
    installMatchMedia(false);
    store("light");
    render(<Probe />);
    const toggle = screen.getByTestId("toggle");
    const announced = () => [shownTheme().preference, toggle.getAttribute("aria-label")];
    expect(announced()).toEqual(["light", "Dark theme"]);

    fireEvent.click(toggle);
    expect(announced()).toEqual(["dark", "Automatic theme"]);

    fireEvent.click(toggle);
    expect(announced()).toEqual(["auto", "Light theme"]);
    expect(stored()).toBe("auto");

    fireEvent.click(toggle);
    expect(announced()).toEqual(["light", "Dark theme"]);
  });

  // The page mounts with fresh HTML and an OS in dark mode.
  test.each([
    {
      name: "the app default applies",
      appDefault: "auto",
      choice: null,
      shown: themeOf("auto", "dark"),
    },
    {
      name: "a choice beats it",
      appDefault: "auto",
      choice: "light",
      shown: themeOf("light", "light"),
    },
    {
      name: "a choice is restored",
      appDefault: "",
      choice: "dark",
      shown: themeOf("dark", "dark"),
    },
    {
      name: "with neither the HTML stays",
      appDefault: "",
      choice: null,
      shown: themeOf("light", "light"),
    },
  ])("on the first mount $name", ({ appDefault, choice, shown }) => {
    installMatchMedia(true);
    document.documentElement.style.setProperty(DEFAULT_COLOR_SCHEME_VARIABLE, appDefault);
    store(choice);
    render(<Probe />);
    expect(shownTheme()).toEqual(shown);
  });

  test.each([
    { name: "the stored choice", choice: "dark", before: false, after: true },
    { name: "the HTML as it is without one", choice: null, before: true, after: true },
    { name: "the HTML as it is on a broken one", choice: "neon", before: false, after: false },
  ])("applyStoredThemeMode shows $name", ({ choice, before, after }) => {
    document.documentElement.classList.toggle("dark", before);
    store(choice);
    applyStoredThemeMode();
    expect(isDark()).toBe(after);
  });
});
