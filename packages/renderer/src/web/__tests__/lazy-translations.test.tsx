import { describe, expect, spyOn, test } from "bun:test";
import { type ReactNode, useState } from "react";
import { createSwitchableLocaleResolver } from "../../__tests__/switchable-locale-resolver.ts";
import {
  type LazyBundle,
  LocaleProvider,
  type TranslationsByLocale,
  useTranslation,
} from "../../i18n.tsx";
import { act, fireEvent, render, screen } from "./test-utils.tsx";

function deferredTexts(bundles: TranslationsByLocale) {
  const { promise, resolve } = Promise.withResolvers<TranslationsByLocale>();
  return {
    loader: () => promise,
    arrive: () => act(async () => resolve(bundles)),
  };
}

const ENGLISH: TranslationsByLocale = { en: { greeting: "Hello", own: "Own" } };

function Form(): ReactNode {
  const t = useTranslation();
  const [name, setName] = useState("");
  return (
    <>
      <p data-testid="greeting">{t("greeting")}</p>
      <p data-testid="own">{t("own")}</p>
      <input data-testid="name" value={name} onChange={(event) => setName(event.target.value)} />
    </>
  );
}

const text = (testId: string) => screen.getByTestId(testId).textContent;

function renderForm(
  locale: string,
  translations: LazyBundle["translations"],
  appTexts: TranslationsByLocale = {},
) {
  const resolver = createSwitchableLocaleResolver(locale);
  render(
    <LocaleProvider
      resolver={resolver}
      fallbackBundles={[appTexts, ENGLISH]}
      lazyBundles={[{ translations, after: 1 }]}
    >
      <Form />
    </LocaleProvider>,
  );
  return resolver;
}

describe("LocaleProvider lazyBundles", () => {
  test("renders the children only once the start language is there, then in that language", async () => {
    const german = deferredTexts({ de: { greeting: "Hallo", own: "Paket" } });
    renderForm("de-AT", { de: german.loader }, { de: { own: "App" } });
    expect(screen.queryByTestId("greeting")).toBeNull();

    await german.arrive();

    expect(text("greeting")).toBe("Hallo");
    expect(text("own")).toBe("App");
  });

  test("a switch to an unloaded language keeps the input and shows the new texts on arrival", async () => {
    const spanish = deferredTexts({ es: { greeting: "Hola" } });
    const resolver = renderForm("en", { es: spanish.loader });
    fireEvent.change(screen.getByTestId("name"), { target: { value: "half typed" } });
    const input = screen.getByTestId("name");

    act(() => resolver.setLocale("es"));
    expect(text("greeting")).toBe("Hello");

    await spanish.arrive();

    expect(text("greeting")).toBe("Hola");
    expect(screen.getByDisplayValue("half typed")).toBe(input);
  });

  test("a failed load shows the fallback language, reports the error and is tried again on the next switch", async () => {
    const reported = spyOn(console, "error").mockImplementation(() => {});
    let attempts = 0;
    const flakyFrench = () =>
      ++attempts === 1
        ? Promise.reject(new Error("chunk missing"))
        : Promise.resolve({ fr: { greeting: "Bonjour" } });
    const resolver = renderForm("fr", { fr: flakyFrench });

    expect((await screen.findByTestId("greeting")).textContent).toBe("Hello");
    expect(reported).toHaveBeenCalledWith(
      "[kumiko] Loading translations failed",
      expect.any(Error),
    );

    await act(async () => resolver.setLocale("en"));
    await act(async () => resolver.setLocale("fr"));

    expect(text("greeting")).toBe("Bonjour");
    reported.mockRestore();
  });
});
