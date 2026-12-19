import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { render } from "@testing-library/react";
import { failureStatus, StatusBanner } from "../status-banner.tsx";

function textOf(error: unknown): string {
  const view = render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <StatusBanner status={failureStatus(error, "kumiko.actions.back")} />
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return view.container.textContent ?? "";
}

describe("StatusBanner with a failed write", () => {
  test("fills the values the message needs", () => {
    const text = textOf({
      i18nKey: "auth.errors.tenantMismatchNamed",
      i18nParams: { current: "Home Ltd" },
    });
    expect(text).toContain("Home Ltd");
    expect(text).not.toContain("{");
  });

  test("uses the fallback text when the failure names none", () => {
    expect(textOf(new Error("boom"))).toBe("Back");
  });
});
