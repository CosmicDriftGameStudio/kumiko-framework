// What a user reads after a failed write or query: the sentence, and the id to quote to support.

import { afterEach, describe, expect, test } from "bun:test";
import type { DispatcherError } from "../../headless/index.ts";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { act, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { ErrorReference, errorNoticeOf } from "../error-reference.tsx";
import { QueryErrorBanner } from "../query-state-banners.tsx";
import {
  dispatcherErrorText,
  dispatcherErrorTextWithFieldIssues,
  WriteFailedError,
} from "../write-failed-error.ts";

describe("dispatcherErrorText", () => {
  const texts: Readonly<Record<string, string>> = {
    "errors.unprocessable": "Generic",
    "banking.invalid_iban": "The IBAN is not valid.",
    "errors.custom": "Custom",
  };
  const translate = (key: string): string => texts[key] ?? key;
  const invalidIban: DispatcherError = {
    code: "unprocessable",
    httpStatus: 422,
    i18nKey: "errors.unprocessable",
    message: "unprocessable: banking.invalid_iban",
    details: { reason: "banking.invalid_iban" },
  };
  const iban = "The IBAN is not valid.";
  test.each<[string, Partial<DispatcherError>, string]>([
    ["a known reason is translated", {}, iban],
    [
      "a translated reason wins over details.message",
      { details: { reason: "banking.invalid_iban", message: "raw text" } },
      iban,
    ],
    [
      "an unknown reason reads as the generic text",
      { details: { reason: "x.unknown" } },
      "Generic",
    ],
    [
      "an unknown reason with a message reads as that message",
      { details: { reason: "x.unknown", message: "The PDF has no pages." } },
      "The PDF has no pages.",
    ],
    [
      "an empty message does not replace the generic text",
      { details: { reason: "x.unknown", message: "" } },
      "Generic",
    ],
    ["an own i18nKey wins over the reason", { i18nKey: "errors.custom" }, "Custom"],
    ["another error code ignores the reason", { code: "unconfigured" }, "Generic"],
  ])("%s", (_name, overrides, text) => {
    expect(dispatcherErrorText({ ...invalidIban, ...overrides }, translate)).toBe(text);
  });

  test("the text with field issues has the translated reason as headline", () => {
    expect(dispatcherErrorTextWithFieldIssues(invalidIban, translate)).toBe(iban);
  });

  test("an invalid state transition reads as a sentence, not as the raw reason", () => {
    const error = {
      ...invalidIban,
      i18nKey: "errors.invalidTransition",
      details: { reason: "invalid_transition" },
    };
    const english = (key: string) => String(kumikoDefaultTranslations["en"]?.[key] ?? key);
    expect(dispatcherErrorText(error, english)).toBe(
      "This action is not possible in the current state.",
    );
  });
});

const requestId = "7f9c2a1e-0000-4000-8000-123456789abc";
const withoutId: DispatcherError = {
  code: "boom",
  httpStatus: 500,
  i18nKey: "errors.boom",
  message: "Server exploded",
};
const serverError = { ...withoutId, requestId };
const errorId = () => screen.queryByTestId("error-reference-id")?.textContent;

describe("ErrorReference", () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  afterEach(() => {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });

  test("shows the full request id and copies it", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    });
    render(<ErrorReference requestId={requestId} />);
    expect(errorId()).toBe(`Error ID: ${requestId}`);
    await act(async () => {
      fireEvent.click(screen.getByTestId("error-reference-copy"));
    });
    expect(copied).toEqual([requestId]);
  });

  test("renders nothing without a request id", () => {
    expect(render(<ErrorReference requestId={undefined} />).container.textContent).toBe("");
  });
});

test.each<[string, unknown, ReturnType<typeof errorNoticeOf>]>([
  [
    "a failed write",
    new WriteFailedError(serverError, "Server exploded"),
    { message: "Server exploded", requestId },
  ],
  ["a plain error", new Error("plain"), { message: "plain" }],
  ["a thrown text", "text", { message: "text" }],
])("errorNoticeOf %s", (_name, error, notice) => {
  expect(errorNoticeOf(error)).toEqual(notice);
});

test.each<[string, DispatcherError, string | undefined]>([
  ["shows the request id", serverError, `Error ID: ${requestId}`],
  ["stays unchanged without one", withoutId, undefined],
])("the banner of a failed query %s", (_name, error, id) => {
  render(<QueryErrorBanner error={error} translate={(key) => key} onRetry={() => undefined} />);
  const banner = screen.getByTestId("kumiko-screen-error");
  expect(banner.contains(screen.queryByTestId("error-reference-id"))).toBe(id !== undefined);
  expect(errorId()).toBe(id);
});
