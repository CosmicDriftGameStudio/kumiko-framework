import { describe, expect, test } from "bun:test";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { agentErrorText, withResetDateParam } from "../reset-date-param.ts";
import type { Translate } from "../translate.ts";

const baseError: DispatcherError = {
  code: "cap_exceeded",
  httpStatus: 429,
  message: "cap exceeded",
  i18nKey: "ai-agent:errors.cap-exceeded",
};

describe("withResetDateParam", () => {
  test("formats resetAt per locale in UTC and keeps other params", () => {
    const error: DispatcherError = {
      ...baseError,
      i18nParams: { other: "x" },
      details: { resetAt: "2026-11-01T00:00:00.000Z" },
    };
    expect(withResetDateParam(error, "de").i18nParams).toEqual({
      other: "x",
      resetDate: "1. November 2026",
    });
    expect(withResetDateParam(error, "en").i18nParams?.["resetDate"]).toBe("November 1, 2026");
  });

  test("returns the error unchanged without a usable resetAt", () => {
    const missing = { ...baseError };
    const invalid = { ...baseError, details: { resetAt: "not-a-date" } };
    const wrongType = { ...baseError, details: { resetAt: 5 } };
    expect(withResetDateParam(missing, "de")).toBe(missing);
    expect(withResetDateParam(invalid, "de")).toBe(invalid);
    expect(withResetDateParam(wrongType, "de")).toBe(wrongType);
  });
});

describe("agentErrorText", () => {
  const translations: Record<string, string> = {
    "ai-agent:errors.cap-exceeded": "Limit, wieder ab {resetDate}.",
  };
  const t: Translate = (key, params) =>
    (translations[key] ?? key).replace("{resetDate}", String(params?.["resetDate"] ?? ""));

  test("translates the key with the formatted reset date", () => {
    const error = { ...baseError, details: { resetAt: "2026-11-01T00:00:00Z" } };
    expect(agentErrorText(t, "de", error)).toBe("Limit, wieder ab 1. November 2026.");
  });

  test("falls back to the sanitized message for an unknown key", () => {
    const error = { ...baseError, i18nKey: "ai-agent:errors.unknown", message: "boom\u0007  now" };
    expect(agentErrorText(t, "de", error)).toBe("boom now");
  });
});
