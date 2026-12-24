import { describe, expect, mock, test } from "bun:test";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactElement } from "react";
import type { LocaleResolver } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../index.ts";
import { LanguageSwitcher } from "../layout/language-switcher.tsx";
import { classesOf } from "./_primitives-helpers.tsx";
import { click, render, screen, waitFor } from "./test-utils.tsx";

// The switcher shows only when the resolver can change its locale.
function makeStatefulResolver(initial: string): LocaleResolver {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    translate: (key) => key,
    locale: () => current,
    timeZone: () => "UTC",
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setLocale: mock((next: string) => {
      current = next;
      for (const listener of listeners) listener();
    }),
  };
}

const locales = [
  { code: "de", label: "Deutsch" },
  { code: "en", label: "English" },
];

function mountSwitcher(
  resolver: LocaleResolver,
  props: Partial<ComponentProps<typeof LanguageSwitcher>> = {},
  frame = (switcher: ReactElement): ReactElement => switcher,
) {
  return render(
    <LocaleProvider
      resolver={resolver}
      fallbackBundles={[{ de: localeDeBundle }, kumikoDefaultTranslations]}
    >
      {frame(<LanguageSwitcher locales={locales} testId="lang" {...props} />)}
    </LocaleProvider>,
  );
}

const trigger = () => screen.getByRole("button", { name: "Sprache" });
const isMarked = (label: string) =>
  screen.getByText(label).closest('[role="menuitemcheckbox"]')?.getAttribute("aria-checked");

describe("LanguageSwitcher", () => {
  test("renders nothing when the resolver has no setLocale", () => {
    const { container } = mountSwitcher(createStaticLocaleResolver());
    expect(container.firstChild).toBeNull();
  });

  test.each([
    ["by default icon and code", "de", {}, "🌐de"],
    ["as chip the bare uppercase code", "de", { variant: "chip", icon: "X" }, "DE"],
    ["as label the language", "de", { triggerContent: "label", icon: "*" }, "*Deutsch"],
    ["as label the code of an unknown one", "fr", { triggerContent: "label", icon: "*" }, "*fr"],
    ["as code the code", "de", { triggerContent: "code", icon: "*" }, "*de"],
    ["as icon-only the icon", "de", { triggerContent: "icon-only", icon: "*" }, "*"],
  ] as const)("the trigger shows %s", (_what, locale, props, text) => {
    mountSwitcher(makeStatefulResolver(locale), props);
    expect(screen.getByTestId("lang").textContent).toBe(text);
  });

  test.each([
    ["de", "Sprache"],
    ["en", "Language"],
  ])("in %s the trigger is named %s even without text", (locale, name) => {
    mountSwitcher(makeStatefulResolver(locale), { triggerContent: "icon-only" });
    expect(screen.getByTestId("lang").getAttribute("aria-label")).toBe(name);
    expect(screen.getByTestId("lang").getAttribute("title")).toBe(name);
  });

  test("the chip is bordered and monospaced", () => {
    mountSwitcher(makeStatefulResolver("de"), { variant: "chip" });
    expect(classesOf("lang")).toEqual(expect.arrayContaining(["font-mono", "border"]));
  });

  test("picking a language switches the resolver and reports the code", async () => {
    const resolver = makeStatefulResolver("de");
    const onSelect = mock((_code: string) => {});
    mountSwitcher(resolver, { onSelect });
    await click(trigger());
    await click(screen.getByText("English"));
    expect(resolver.setLocale).toHaveBeenCalledWith("en");
    expect(onSelect).toHaveBeenCalledWith("en");
  });

  test.each(["de", "de-AT"])("under %s the menu marks Deutsch", async (locale) => {
    mountSwitcher(makeStatefulResolver(locale));
    await click(trigger());
    expect(isMarked("Deutsch")).toBe("true");
    expect(isMarked("English")).toBe("false");
  });

  // The DOM facts behind axe's "aria-hidden-focus" and "region" for an open menu.
  test.each(["header", "footer"] as const)(
    "the open menu stays in its %s and hides nothing; Escape returns the focus",
    async (Landmark) => {
      mountSwitcher(makeStatefulResolver("de"), {}, (switcher) => (
        <div data-testid="app-root">
          <Landmark>{switcher}</Landmark>
          <main>content</main>
        </div>
      ));
      await click(trigger());
      expect((await screen.findByRole("menu")).closest(Landmark)).not.toBeNull();
      expect(screen.getByTestId("app-root").getAttribute("aria-hidden")).toBeNull();
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(document.activeElement).toBe(trigger());
    },
  );
});
