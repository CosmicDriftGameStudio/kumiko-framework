import { afterEach, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { createStaticLocaleResolver, LocaleProvider, useTranslation } from "../../i18n.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { nativeTextBundles } from "../text-bundles.ts";

afterEach(cleanup);

const feature: FeatureSchema = {
  featureName: "ps",
  entities: {},
  screens: [],
  translations: {
    "ps:limit": { en: "Please upgrade." },
    "ps:title": { en: "Status page" },
  },
};

function Texts(): ReactNode {
  const t = useTranslation();
  return <p data-testid="texts">{[t("ps:limit"), t("ps:title")].join(" | ")}</p>;
}

test("the app's text wins over the server's, the server's fills the rest", () => {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={nativeTextBundles([feature], [{ en: { "ps:limit": "Not in your plan." } }])}
    >
      <Texts />
    </LocaleProvider>,
  );
  expect(screen.getByTestId("texts").textContent).toBe("Not in your plan. | Status page");
});
