import { describe, expect, test } from "bun:test";
import type { DispatcherError } from "../../headless/index.ts";
import { dispatcherErrorText, dispatcherErrorTextWithFieldIssues } from "../write-failed-error.ts";

const translations: Readonly<Record<string, string>> = {
  "errors.unprocessable": "Generic",
  "banking.invalid_iban": "The IBAN is not valid.",
  "errors.custom": "Custom",
};

function translate(key: string): string {
  return translations[key] ?? key;
}

function unprocessableError(overrides: Partial<DispatcherError> = {}): DispatcherError {
  return {
    code: "unprocessable",
    httpStatus: 422,
    i18nKey: "errors.unprocessable",
    message: "unprocessable: banking.invalid_iban",
    details: { reason: "banking.invalid_iban" },
    ...overrides,
  };
}

describe("dispatcherErrorText with an unprocessable reason", () => {
  test("a known reason is translated instead of the generic text", () => {
    expect(dispatcherErrorText(unprocessableError(), translate)).toBe("The IBAN is not valid.");
  });

  test("an unknown reason falls back to the generic text", () => {
    const error = unprocessableError({ details: { reason: "x.unknown" } });
    expect(dispatcherErrorText(error, translate)).toBe("Generic");
  });

  test("an untranslated reason falls back to a non-empty details.message", () => {
    const error = unprocessableError({
      details: { reason: "x.unknown", message: "The PDF has no pages." },
    });
    expect(dispatcherErrorText(error, translate)).toBe("The PDF has no pages.");
  });

  test("a translated reason wins over details.message", () => {
    const error = unprocessableError({
      details: { reason: "banking.invalid_iban", message: "raw text" },
    });
    expect(dispatcherErrorText(error, translate)).toBe("The IBAN is not valid.");
  });

  test("an empty details.message does not replace the generic text", () => {
    const error = unprocessableError({ details: { reason: "x.unknown", message: "" } });
    expect(dispatcherErrorText(error, translate)).toBe("Generic");
  });

  test("an explicit i18nKey on the error wins over the reason", () => {
    const error = unprocessableError({ i18nKey: "errors.custom" });
    expect(dispatcherErrorText(error, translate)).toBe("Custom");
  });

  test("a different error code ignores the reason", () => {
    const error = unprocessableError({ code: "unconfigured" });
    expect(dispatcherErrorText(error, translate)).toBe("Generic");
  });
});

describe("dispatcherErrorTextWithFieldIssues with an unprocessable reason", () => {
  test("uses the translated reason as headline", () => {
    expect(dispatcherErrorTextWithFieldIssues(unprocessableError(), translate)).toBe(
      "The IBAN is not valid.",
    );
  });
});

describe("dispatcherErrorText with an invalid state transition", () => {
  test("reads as the translated sentence, not the raw reason", async () => {
    const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");
    const error = unprocessableError({
      i18nKey: "errors.invalidTransition",
      message: "unprocessable: invalid_transition",
      details: { reason: "invalid_transition" },
    });
    const text = dispatcherErrorText(error, (key) =>
      String(kumikoDefaultTranslations["en"]?.[key] ?? key),
    );
    expect(text).toBe("This action is not possible in the current state.");
  });
});
